"""Training-only landmark extraction and fold-level temporal standardization."""

from dataclasses import dataclass
from typing import Iterable

import numpy as np


EVENT_NAMES = ("arrival", "upstroke", "peak", "washout", "late")


@dataclass(frozen=True)
class EventLabelConfig:
    baseline_fraction: float = 0.10
    baseline_max_frames: int = 8
    baseline_min_frames: int = 3
    top_fraction: float = 0.005
    min_top_voxels: int = 128
    max_top_voxels: int = 4096
    chunk_voxels: int = 65536
    arrival_fraction: float = 0.10
    arrival_min_rise_hu: float = 3.0
    wash_level_fraction: float = 0.60
    wash_slope_fraction: float = 0.08
    late_level_fraction: float = 0.25
    late_slope_fraction: float = 0.05
    first_pass_peak_fraction: float = 0.80
    stable_window: int = 3


def fixed_clock(event_seconds, durations):
    """Use elapsed times [N,4] and full scan durations [N] from one training fold."""
    events = np.asarray(event_seconds, dtype=np.float64)
    durations = np.asarray(durations, dtype=np.float64)
    if durations.ndim != 1 or durations.size == 0 or events.shape != (durations.size, 4):
        raise ValueError("Expected event seconds [N,4] and durations [N]")
    if not np.all(np.isfinite(durations) & (durations > 0)):
        raise ValueError("Invalid acquisition duration")
    phases = events / durations[:, None]
    if not (np.all((phases > 0) & (phases <= 1)) and np.all(np.diff(phases, axis=1) > 0)):
        raise ValueError("Landmarks must be ordered within the acquisition")
    return np.median(phases, axis=0) * np.median(durations)


def detect_landmarks(delta_hu, brain, times, fitted_curves=None, cfg=EventLabelConfig()):
    """Return four frame indices and the smoothed pseudo-AIF.

    Inputs are aligned enhancement [T,D,H,W], a brain mask [D,H,W] and
    frame times [T] in seconds. Supply fitted regional curves [R,T] to
    reconcile the candidate indices with the fitted enhancement profiles.
    """
    times = np.asarray(times, dtype=np.float32)
    if times.ndim != 1 or times.size < 5 or not np.all(np.diff(times) > 0):
        raise ValueError("Expected at least five ordered frame times")
    if delta_hu.shape != (times.size, *brain.shape) or not np.any(brain > 0):
        raise ValueError("Expected a nonempty brain mask aligned to the CTP series")
    stats = _top_voxel_statistics(delta_hu, brain, times, cfg)
    indices, weights = _select_top_dynamic_voxels(stats, cfg)
    base_n = baseline_frame_count(times.size, cfg)
    curve = smooth_curve(_weighted_curve(_load_flat_curves(delta_hu, indices), weights, base_n))
    slope = finite_gradient(curve, times)
    raw_peak = int(np.nanargmax(rolling_mean3(curve)))
    base = float(np.median(curve[:base_n]))
    height = max(float(curve[raw_peak]) - base, 0.0)
    arrival = _find_arrival(curve, slope, raw_peak, base, height, cfg)
    peak = _find_first_pass_peak(curve, arrival, raw_peak, base, height, cfg)
    height = max(float(curve[peak]) - base, 0.0)
    up = _find_upstroke(slope, arrival, peak)
    wash = _find_washout(curve, slope, peak, base, height, times, cfg)
    late = _find_late(curve, slope, wash, base, height, times, cfg)
    labels = dict(zip(EVENT_NAMES, (arrival, up, peak, wash, late)))
    labels, _ = _enforce_event_order(labels, times.size)
    events = np.array([labels[key] for key in EVENT_NAMES[1:]], dtype=np.int32)
    if fitted_curves is not None:
        if np.shape(fitted_curves)[-1] != times.size:
            raise ValueError("Fitted profiles must use the CTP time grid")
        events = _consensus(events, fitted_curves)
    if np.any(np.diff(events) <= 0):
        raise ValueError("Degenerate landmarks. Check the curve or provide regional fits.")
    return events, curve


def baseline_frame_count(dim_t: int, cfg: EventLabelConfig) -> int:
    count = int(round(float(dim_t) * float(cfg.baseline_fraction)))
    count = max(int(cfg.baseline_min_frames), count)
    count = min(int(cfg.baseline_max_frames), count, int(dim_t))
    return max(count, 1)


def smooth_curve(curve: np.ndarray, passes: int = 2) -> np.ndarray:
    out = np.asarray(curve, dtype=np.float32).reshape(-1).copy()
    if out.size < 3:
        return out
    kernel = np.asarray([0.25, 0.50, 0.25], dtype=np.float32)
    for _ in range(max(int(passes), 0)):
        padded = np.pad(out, (1, 1), mode="edge")
        out = np.convolve(padded, kernel, mode="valid").astype(np.float32)
    return out


def rolling_mean3(curve: np.ndarray) -> np.ndarray:
    curve = np.asarray(curve, dtype=np.float32)
    if curve.size < 3:
        return curve.copy()
    padded = np.pad(curve, (1, 1), mode="edge")
    return ((padded[:-2] + padded[1:-1] + padded[2:]) / 3.0).astype(np.float32)


def robust_z(values: np.ndarray) -> np.ndarray:
    x = np.asarray(values, dtype=np.float32)
    finite = np.isfinite(x)
    out = np.zeros_like(x, dtype=np.float32)
    if int(finite.sum()) == 0:
        return out
    med = float(np.median(x[finite]))
    mad = float(np.median(np.abs(x[finite] - med)))
    scale = 1.4826 * mad
    if not np.isfinite(scale) or scale < 1.0e-6:
        q75, q25 = np.percentile(x[finite], [75, 25])
        scale = float(q75 - q25) / 1.349
    if not np.isfinite(scale) or scale < 1.0e-6:
        scale = float(np.std(x[finite]))
    if not np.isfinite(scale) or scale < 1.0e-6:
        return out
    out[finite] = (x[finite] - med) / scale
    return np.clip(out, -8.0, 8.0).astype(np.float32)


def finite_gradient(curve: np.ndarray, times: np.ndarray) -> np.ndarray:
    curve = np.asarray(curve, dtype=np.float32).reshape(-1)
    times = np.asarray(times, dtype=np.float32).reshape(-1)
    if curve.size < 2:
        return np.zeros_like(curve, dtype=np.float32)
    if times.size != curve.size or not np.all(np.isfinite(times)) or not np.all(np.diff(times) > 0):
        times = np.arange(curve.size, dtype=np.float32)
    return np.gradient(curve, times).astype(np.float32)


def trapezoid_integral(values: np.ndarray, x: np.ndarray, axis: int = 0) -> np.ndarray:
    if hasattr(np, "trapezoid"):
        return np.trapezoid(values, x=x, axis=axis)
    return np.trapz(values, x=x, axis=axis)


def _iter_mask_chunks(ctp: np.ndarray, mask: np.ndarray, chunk_voxels: int) -> Iterable[np.ndarray]:
    flat_idx = np.flatnonzero(np.asarray(mask).reshape(-1) > 0)
    chunk = max(int(chunk_voxels), 1024)
    for start in range(0, flat_idx.size, chunk):
        yield flat_idx[start : start + chunk]


def _load_flat_curves(ctp: np.ndarray, flat_indices: np.ndarray) -> np.ndarray:
    dim_t = int(ctp.shape[0])
    flat = np.reshape(ctp, (dim_t, -1))
    return np.asarray(flat[:, flat_indices], dtype=np.float32)


def _top_voxel_statistics(
    ctp: np.ndarray,
    mask: np.ndarray,
    times: np.ndarray,
    cfg: EventLabelConfig,
) -> dict[str, np.ndarray]:
    dim_t = int(ctp.shape[0])
    base_n = baseline_frame_count(dim_t, cfg)
    flat_parts: list[np.ndarray] = []
    peak_parts: list[np.ndarray] = []
    auc_parts: list[np.ndarray] = []
    ttp_parts: list[np.ndarray] = []
    wash_parts: list[np.ndarray] = []

    for flat_idx in _iter_mask_chunks(ctp, mask, cfg.chunk_voxels):
        if flat_idx.size == 0:
            continue
        values = _load_flat_curves(ctp, flat_idx)
        base = np.median(values[:base_n], axis=0, keepdims=True).astype(np.float32)
        contrast = values - base
        peak_idx = np.argmax(contrast, axis=0).astype(np.int32)
        peak = np.take_along_axis(contrast, peak_idx[None], axis=0)[0].astype(np.float32)
        auc = trapezoid_integral(np.maximum(contrast, 0.0), x=times[:dim_t], axis=0).astype(np.float32)
        wash = (contrast[-1] - peak).astype(np.float32)
        flat_parts.append(flat_idx.astype(np.int64))
        peak_parts.append(peak)
        auc_parts.append(auc)
        ttp_parts.append(times[peak_idx].astype(np.float32))
        wash_parts.append(wash)

    if not flat_parts:
        return {
            "flat_indices": np.zeros((0,), dtype=np.int64),
            "peak": np.zeros((0,), dtype=np.float32),
            "auc": np.zeros((0,), dtype=np.float32),
            "ttp": np.zeros((0,), dtype=np.float32),
            "wash": np.zeros((0,), dtype=np.float32),
        }
    return {
        "flat_indices": np.concatenate(flat_parts),
        "peak": np.concatenate(peak_parts),
        "auc": np.concatenate(auc_parts),
        "ttp": np.concatenate(ttp_parts),
        "wash": np.concatenate(wash_parts),
    }


def _select_top_dynamic_voxels(stats: dict[str, np.ndarray], cfg: EventLabelConfig) -> tuple[np.ndarray, np.ndarray]:
    flat_indices = stats["flat_indices"]
    n_vox = int(flat_indices.size)
    if n_vox == 0:
        return flat_indices, np.zeros((0,), dtype=np.float32)
    score = (
        robust_z(stats["peak"])
        + robust_z(stats["auc"])
        - 0.50 * robust_z(stats["ttp"])
        + 0.25 * robust_z(-stats["wash"])
    )
    score = np.nan_to_num(score, nan=-1.0e6, posinf=1.0e6, neginf=-1.0e6)
    k = max(int(cfg.min_top_voxels), int(round(n_vox * float(cfg.top_fraction))))
    k = min(max(k, 1), n_vox)
    if int(cfg.max_top_voxels) > 0:
        k = min(k, int(cfg.max_top_voxels))
    local = np.argpartition(score, -k)[-k:]
    local = local[np.argsort(score[local])[::-1]]
    return flat_indices[local], score[local].astype(np.float32)


def _weighted_curve(curves: np.ndarray, weights: np.ndarray, base_n: int) -> np.ndarray:
    if curves.size == 0:
        return np.zeros((0,), dtype=np.float32)
    base = np.median(curves[:base_n], axis=0, keepdims=True).astype(np.float32)
    contrast = curves - base
    w = np.asarray(weights, dtype=np.float32).reshape(-1)
    w = w - float(np.nanmin(w)) + 1.0e-3
    if w.size != contrast.shape[1] or not np.isfinite(w).any() or float(np.nansum(w)) <= 0.0:
        return np.mean(contrast, axis=1).astype(np.float32)
    w = np.nan_to_num(w, nan=0.0, posinf=0.0, neginf=0.0)
    return ((contrast * w[None]).sum(axis=1) / max(float(w.sum()), 1.0e-6)).astype(np.float32)


def _find_arrival(curve: np.ndarray, deriv: np.ndarray, peak_idx: int, baseline: float, amplitude: float, cfg: EventLabelConfig) -> int:
    threshold = baseline + max(float(cfg.arrival_min_rise_hu), float(cfg.arrival_fraction) * float(amplitude))
    end = max(int(peak_idx), 1)
    consec = max(2, min(int(cfg.stable_window), 4))
    for idx in range(0, end + 1):
        j1 = min(curve.size, idx + consec)
        if np.mean(curve[idx:j1] >= threshold) >= 0.67 and np.nanmean(deriv[idx:j1]) > 0.0:
            return int(idx)
    hits = np.where(curve[: end + 1] >= threshold)[0]
    return int(hits[0]) if hits.size else max(int(peak_idx) - 2, 0)


def _find_upstroke(deriv: np.ndarray, arrival_idx: int, peak_idx: int) -> int:
    start = int(max(arrival_idx, 0))
    end = int(max(peak_idx, start))
    if end <= start:
        return start
    segment = deriv[start : end + 1]
    if segment.size == 0 or not np.isfinite(segment).any():
        return start
    return int(start + int(np.nanargmax(segment)))


def _find_first_pass_peak(
    curve: np.ndarray,
    arrival_idx: int,
    raw_peak_idx: int,
    baseline: float,
    raw_amplitude: float,
    cfg: EventLabelConfig,
) -> int:
    dim_t = int(curve.size)
    if dim_t < 3:
        return int(raw_peak_idx)
    threshold = baseline + float(cfg.first_pass_peak_fraction) * float(raw_amplitude)
    start = max(int(arrival_idx), 1)
    end = dim_t - 2
    for idx in range(start, end + 1):
        is_local_max = curve[idx] >= curve[idx - 1] and curve[idx] >= curve[idx + 1]
        if bool(is_local_max) and curve[idx] >= threshold:
            return int(idx)
    return int(raw_peak_idx)


def _find_washout(curve: np.ndarray, deriv: np.ndarray, peak_idx: int, baseline: float, amplitude: float, times: np.ndarray, cfg: EventLabelConfig) -> int:
    dim_t = int(curve.size)
    if peak_idx >= dim_t - 1:
        return dim_t - 1
    duration = max(float(times[-1] - times[0]) if times.size > 1 else float(dim_t - 1), 1.0)
    wash_level = baseline + float(cfg.wash_level_fraction) * float(amplitude)
    neg_thr = -float(cfg.wash_slope_fraction) * float(amplitude) / duration
    consec = max(2, min(int(cfg.stable_window), 4))
    remaining = dim_t - 1 - int(peak_idx)
    min_offset = max(2, int(round(0.10 * max(remaining, 1))))
    start_idx = min(dim_t - 1, int(peak_idx) + min_offset)
    relaxed_level = baseline + 0.85 * float(amplitude)
    for idx in range(start_idx, dim_t):
        j1 = min(dim_t, idx + consec)
        sustained_neg = np.nanmean(deriv[idx:j1]) <= neg_thr
        below_level = curve[idx] <= wash_level
        relaxed_falling = bool(sustained_neg) and curve[idx] <= relaxed_level
        if bool(below_level) or relaxed_falling:
            return int(idx)
    return int(min(dim_t - 1, int(peak_idx) + max(1, (dim_t - 1 - int(peak_idx)) // 3)))


def _find_late(curve: np.ndarray, deriv: np.ndarray, washout_idx: int, baseline: float, amplitude: float, times: np.ndarray, cfg: EventLabelConfig) -> int:
    dim_t = int(curve.size)
    if washout_idx >= dim_t - 1:
        return dim_t - 1
    duration = max(float(times[-1] - times[0]) if times.size > 1 else float(dim_t - 1), 1.0)
    late_level = baseline + float(cfg.late_level_fraction) * float(amplitude)
    stable_thr = float(cfg.late_slope_fraction) * float(amplitude) / duration
    window = max(2, min(int(cfg.stable_window), 5))
    for idx in range(int(washout_idx) + 1, dim_t):
        j1 = min(dim_t, idx + window)
        stable = np.nanmean(np.abs(deriv[idx:j1])) <= stable_thr
        low = curve[idx] <= late_level
        if bool(stable) and bool(low):
            return int(idx)
    return dim_t - 1


def _enforce_event_order(events: dict[str, int], dim_t: int) -> tuple[dict[str, int], bool]:
    original = dict(events)
    last = 0
    fixed: dict[str, int] = {}
    for name in EVENT_NAMES:
        idx = int(np.clip(events.get(name, last), 0, max(dim_t - 1, 0)))
        idx = max(idx, last)
        fixed[name] = idx
        last = idx
    if fixed["peak"] >= dim_t - 1:
        fixed["washout"] = fixed["peak"]
        fixed["late"] = fixed["peak"]
    else:
        fixed["washout"] = max(fixed["washout"], fixed["peak"] + 1)
        fixed["late"] = max(fixed["late"], fixed["washout"] + 1) if fixed["washout"] < dim_t - 1 else fixed["washout"]
        fixed["washout"] = min(fixed["washout"], dim_t - 1)
        fixed["late"] = min(fixed["late"], dim_t - 1)
    changed = any(int(original.get(k, -1)) != int(v) for k, v in fixed.items())
    return fixed, not changed


def _consensus(label_event_times: np.ndarray, c_fit_all: np.ndarray) -> np.ndarray:
    label_event_times = np.asarray(label_event_times, dtype=np.int32).reshape(4)
    c_fit_all = np.asarray(c_fit_all, dtype=np.float32)
    if c_fit_all.ndim != 2 or int(c_fit_all.shape[0]) < 1 or int(c_fit_all.shape[1]) < 4:
        raise RuntimeError(f"cannot select consensus events from C_fit shape {tuple(c_fit_all.shape)}")
    if not np.all(np.isfinite(c_fit_all)):
        raise RuntimeError("cannot select consensus events from non-finite C_fit")

    t_len = int(c_fit_all.shape[1])
    label = np.clip(label_event_times.astype(np.int32), 0, t_len - 1)
    label_up, label_peak, label_wash, label_late = [int(v) for v in label.tolist()]
    best: tuple[float, int, int, int, int] | None = None

    for peak_idx in range(1, t_len - 2):
        up_candidates: list[int] = []
        if label_up < peak_idx and np.all(c_fit_all[:, peak_idx] > c_fit_all[:, label_up]):
            up_candidates.append(int(label_up))
        for up_idx in range(0, peak_idx):
            if up_idx == label_up:
                continue
            if np.all(c_fit_all[:, peak_idx] > c_fit_all[:, up_idx]):
                up_candidates.append(int(up_idx))
        if not up_candidates:
            continue

        for wash_idx in range(peak_idx + 1, t_len - 1):
            if not np.all(c_fit_all[:, wash_idx] < c_fit_all[:, peak_idx]):
                continue
            late_idx = max(label_late, wash_idx + 1)
            if late_idx >= t_len:
                late_idx = t_len - 1
            if late_idx <= wash_idx:
                continue

            for up_idx in up_candidates:
                rise_margin = float(np.min(c_fit_all[:, peak_idx] - c_fit_all[:, up_idx]))
                wash_margin = float(np.min(c_fit_all[:, peak_idx] - c_fit_all[:, wash_idx]))
                label_distance = (
                    abs(int(up_idx) - label_up)
                    + 2.0 * abs(int(peak_idx) - label_peak)
                    + 1.5 * abs(int(wash_idx) - label_wash)
                    + 0.25 * abs(int(late_idx) - label_late)
                )
                spacing_penalty = 0.05 * (max(0, 2 - (peak_idx - up_idx)) + max(0, 2 - (wash_idx - peak_idx)))
                score = -float(label_distance) - float(spacing_penalty) + 1.0e-3 * (rise_margin + wash_margin)
                if best is None or score > best[0]:
                    best = (score, int(up_idx), int(peak_idx), int(wash_idx), int(late_idx))

    if best is None:
        raise RuntimeError("no global fitted-curve event times satisfy peak>upstroke and washout<peak for all ROIs")

    selected = np.asarray(best[1:], dtype=np.int32)
    return selected
