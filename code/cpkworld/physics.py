"""Training-only tracer-kinetic calibration and supervision, sampled every second."""

import numpy as np
import torch
from torch.nn import functional as F


def calibrate(training_samples):
    """Fit kappa and the peak-to-Tmax affine on training patients only.

    Each entry contains AIF [T], tissue curves [T,N] and maps [2,N]
    from valid calibration voxels with CBF > 1.
    """
    ratios, peaks, targets = [], [], []
    for aif, curves, maps in training_samples:
        aif = np.asarray(aif, dtype=np.float64)
        curves = np.asarray(curves, dtype=np.float64)
        flow, tmax = np.asarray(maps, dtype=np.float64)
        if aif.ndim != 1 or not np.all(np.isfinite(aif) & (aif >= 0)) or not aif.any():
            raise ValueError("Expected a nonnegative, nonzero arterial input")
        if curves.shape != (len(aif), flow.size) or not flow.size or not np.all(flow > 1):
            raise ValueError("Check calibration voxel support and CBF threshold")
        t = np.arange(len(aif))
        lag = t[:, None] - t[None, :]
        matrix = np.where(lag >= 0, aif[lag.clip(min=0)], 0)
        ridge = 0.01 * np.linalg.norm(matrix, ord=2) ** 2
        inverse = np.linalg.solve(matrix.T @ matrix + ridge * np.eye(len(aif)), matrix.T)
        response = inverse @ curves
        ratio = np.median(response.clip(min=0).max(axis=0) / flow)
        if not np.isfinite(ratio) or ratio <= 0:
            raise ValueError("Invalid response amplitude")
        ratios.append(ratio)
        peaks.extend(response.argmax(axis=0))
        targets.extend(tmax)
    if not ratios:
        raise ValueError("Missing calibration samples")
    design = np.column_stack((peaks, np.ones(len(peaks))))
    affine = np.linalg.lstsq(design, targets, rcond=None)[0]
    if not np.isfinite(affine).all() or affine[0] <= 0:
        raise ValueError("Invalid peak-to-Tmax calibration")
    return {"kappa": float(np.median(ratios)), "tmax_affine": affine.tolist()}


def reconstruct(response_head, out, sample, calibration):
    """Predict tissue curves and calibrated response peaks at sampled voxels."""
    if out["maps"].shape[0] != 1:
        raise ValueError("Each microbatch uses its own arterial input. Use batch size one.")
    idx = sample["indices"]
    aif = sample["aif"].float()
    if idx.ndim != 1 or not idx.numel() or aif.ndim != 1:
        raise ValueError("Expected flattened voxel indices [N] and an AIF [T]")
    features = out["map_features"].float().flatten(2)[0, :, idx]
    flow, tmax = out["maps"].float().flatten(2)[0, :, idx]
    t = torch.arange(len(aif), device=features.device, dtype=torch.float32)
    context = features.T[:, :, None].expand(-1, -1, len(t))
    query = (t / 60)[None, None].expand(len(idx), 1, -1)
    q = F.softplus(response_head(torch.cat((context, query), dim=1))[:, 0]).T + 1e-5
    amplitude = q.amax(dim=0, keepdim=True)
    response = calibration["kappa"] * flow[None] * q / amplitude.clamp_min(1e-5)

    # Causal AIF convolution with a one-second integration step.
    lag = t[:, None].long() - t[None, :].long()
    matrix = torch.where(lag >= 0, aif[lag.clamp_min(0)], 0.0)
    curve = matrix @ response
    weights = (30 * q / amplitude.detach()).softmax(dim=0)
    peak = (weights * t[:, None]).sum(dim=0)
    slope, intercept = calibration["tmax_affine"]
    return curve, slope * peak + intercept, tmax


def physics_loss(response_head, out, sample, calibration):
    curve, calibrated_peak, tmax = reconstruct(response_head, out, sample, calibration)
    valid = sample["valid"]
    if valid.shape != curve.shape or sample["curve"].shape != curve.shape or not valid.any():
        raise ValueError("Expected tissue curves and nonempty validity mask of shape [T,N]")
    error = (curve - sample["curve"]).abs()[valid].mean() / 50
    peak_loss = F.smooth_l1_loss(tmax / 7, calibrated_peak / 7)
    return error + 0.1 * peak_loss
