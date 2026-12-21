# CPKWorld

**Contrast-Free Cerebral Perfusion Kinetics World Model for Acute Ischemic Stroke**

[Project page](https://cpkworld.github.io/)

CPKWorld predicts a latent contrast-enhancement trajectory from a single non-contrast CT (NCCT) volume. A shared observation decoder renders enhancement frames. A second decoder estimates cerebral blood flow (CBF) and time to maximum (Tmax) from the trajectory embedding and shallow NCCT features.

This directory contains the model and its joint training objective. It starts from spatially aligned tensors. The examples use synthetic inputs. Patient data, trained weights and dataset-specific preprocessing are outside the scope of this release.

## Method

| Paper component | Implementation |
| --- | --- |
| AIF-guided landmark selection and standardized clock | [landmarks.py](cpkworld/landmarks.py) · `detect_landmarks`, `fixed_clock` |
| Bilateral encoder and shared transitions | [model.py](cpkworld/model.py) · `bilateral_input`, `CPKWorld.landmarks` |
| Anchor-preserving neural ODE | [dynamics.py](cpkworld/dynamics.py) · `StateODE.integrate`, `StateODE.forward` |
| Kinetic trajectory embedding and readouts | [model.py](cpkworld/model.py) · `trajectory`, `forward`, `render` |
| Tracer-kinetic consistency | [physics.py](cpkworld/physics.py) · `calibrate`, `reconstruct`, `physics_loss` |
| Frozen keyframe autoencoder | [reference.py](cpkworld/reference.py) · `ReferenceAE`, `latent_statistics`, `latent_loss` |
| Observation, perfusion and auxiliary losses | [losses.py](cpkworld/losses.py) · `joint_loss` |

## Run a forward pass

Use Python 3.10 or later. From this directory, install the package with `python -m pip install -e .` or import it directly with NumPy and PyTorch installed.

```python
import torch
from cpkworld import CPKWorld, bilateral_input

# Example clock in seconds and synthetic NCCT in HU. Weights are random.
model = CPKWorld(times=[8, 14, 21, 36]).eval()
ncct = torch.rand(1, 1, 12, 24, 24) * 100
x = bilateral_input(ncct)

with torch.inference_mode():
    out = model(x)
    frames = model.render(x)  # [1, 13, 12, 24, 24], delta HU
    cbf, tmax = out["maps"].unbind(1)
    G = out["map_trajectory"]  # [1, 128, 6, 6, 6]
    torch.testing.assert_close(frames[:, ::4], out["keyframes"])
```

Use a brain-masked, midline-aligned volume in `[batch, channel, depth, height, width]` order. The last axis runs left to right. `bilateral_input` clips NCCT to [0, 100] HU, scales to [−1, 1] and stacks the image, its reflection and their signed difference. Apply reflection before extracting patches. A trained model stores the four fixed times in its `stage_times` buffer. Inference requires only NCCT.

### Latent dynamics and readouts

The four landmark states represent upstroke, peak, washout and late enhancement. Each has 32 channels at spatial stride (2, 4, 4). The transition network receives the current state, the initial state, an interval embedding and a stage embedding.

For each interval, the ODE integrates a residual from zero using four midpoint Runge–Kutta steps. The factor `u(1-u)` preserves both endpoints. The default rendering grid has 13 frames, with landmarks at indices 0, 4, 8 and 12. The intermediate points are equally spaced **in phase within each interval**. The elapsed seconds between frames can differ across intervals.

| Output | Meaning |
| --- | --- |
| `states` | Four 32-channel landmark states |
| `map_trajectory` | 128-channel G formed from the initial state and three interval summaries |
| `keyframes`, `asymmetry` | Four enhancement volumes and four signed contralateral differences in delta HU |
| `maps` | CBF in mL/100 g/min and signed Tmax in seconds, in that order |

Each interval summary equals twice the mean displacement from its starting state at normalized coordinates 0.25, 0.50 and 0.75. The auxiliary lesion head uses the initial state and three **endpoint increments**. These two 128-channel representations coincide when the ODE residual vanishes.

## Joint training

Prepare the following quantities separately for each training fold.

1. **Landmarks.** Subtract the mean of the first three aligned CTP frames and clip enhancement to [−30, 150] HU. `detect_landmarks` constructs a weighted pseudo-AIF from dynamic voxels and returns four frame indices. Pass externally fitted regional profiles as `fitted_curves` for the fit-consensus step. Without them, the function returns the initial ordered labels. Use the indices for supervision. Compute the shared clock with `fixed_clock(event_seconds, durations)`, which multiplies each median normalized landmark phase by the median acquisition duration.
2. **Latent targets.** Train `ReferenceAE` for 1,500 updates on individual training keyframes divided by 50, using masked absolute reconstruction error. Freeze it with `ae.requires_grad_(False).eval()`. Call `latent_statistics(ae, training_batches)` on one central patch per training patient with all four phases.
3. **Physics.** Supply an independently extracted arterial input function (AIF) from arterial voxel selection and gamma-variate fitting. The pseudo-AIF above is used for landmark detection. The physics branch uses a one-second grid with at most 55 frames. Pass one NumPy tuple `(aif, curves, maps)` per training patient to `calibrate` using 512 valid brain voxels with CBF > 1. The returned amplitude scale and peak-time calibration stay fixed during training.

### Tensor contract

Use one patient per microbatch. For spatial shape `D,H,W`, the entries below are PyTorch tensors on the model device. Zero-fill invalid image values and supply boolean validity masks.

| Dictionary | Keys | Shape |
| --- | --- | --- |
| `batch` | `x` | [1, 3, D, H, W] |
| `batch` | `keyframes`, `kf_valid`, `asymmetry`, `asym_valid` | [1, 4, D, H, W] |
| `batch` | `maps`, `map_valid` | [1, 2, D, H, W] |
| `batch` | `lesion` (binary), `lesion_valid` | [1, 1, D, H, W] |
| `physical` | `indices` (flat spatial indices, int64), `aif` | [N], [T] |
| `physical` | `curve` (delta HU), `valid` | [T, N] |

Compute asymmetry as the full keyframe minus its reflection on joint valid support. Sample up to 512 valid brain voxels per patch for the physics term. The order of columns in `curve` must match `indices` after cropping and augmentation.

```python
from cpkworld import joint_loss

# One update given two (batch, physical) pairs and frozen fold-specific targets.
def update(model, optimizer, pairs, ae, stats, calibration, step):
    model.train()
    optimizer.zero_grad(set_to_none=True)
    for group in optimizer.param_groups:
        group["lr"] = 3e-4 * min(1.0, step / 100)
    for batch, physical in pairs:
        out = model(batch["x"])
        loss, terms = joint_loss(model, out, batch, ae, stats, calibration, physical, step)
        (loss / 2).backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0, error_if_nonfinite=True)
    optimizer.step()
```

The joint schedule uses AdamW (learning rate 0.0003, weight decay 0.0001), 10,000 updates, two accumulated patches per update and a patch size of 48 × 192 × 192. Count updates from one. The latent, physics and auxiliary lesion weights increase linearly from zero at update 500 to 0.05, 0.02 and 0.10 at update 1,500. The lesion objective combines foreground soft Dice and two-class cross-entropy.
