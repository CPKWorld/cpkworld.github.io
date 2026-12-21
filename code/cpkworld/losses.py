"""Joint supervision for CPKWorld. All validity masks are boolean tensors."""

import torch
from torch.nn import functional as F

from .physics import physics_loss
from .reference import latent_loss


def masked_mae(pred, truth, valid):
    """Average over valid voxels first, then patients and channels."""
    mass = valid.flatten(2).sum(-1)
    if not (mass > 0).all():
        raise ValueError("Empty reference support")
    error = torch.where(valid, (pred.float() - truth.float()).abs(), 0.0)
    return (error.flatten(2).sum(-1) / mass).mean()


def observation_loss(out, batch):
    losses = []
    for name, mask in (("keyframes", "kf_valid"), ("asymmetry", "asym_valid")):
        pred, truth, valid = out[name], batch[name], batch[mask]
        frame = masked_mae(pred, truth, valid)
        transition = masked_mae(
            pred.diff(dim=1), truth.diff(dim=1), valid[:, 1:] & valid[:, :-1]
        )
        losses.append((frame + 0.2 * transition) / 50)
    return sum(losses) / 2


def concordance(pred, truth, valid):
    x, y = pred[valid], truth[valid]
    if y.numel() < 2 or y.var(unbiased=False) < 1e-8:
        return None
    mx, my = x.mean(), y.mean()
    dx, dy = x - mx, y - my
    denom = dx.square().mean() + dy.square().mean() + (mx - my).square()
    return 2 * (dx * dy).mean() / (denom + 1e-8)


def gaussian_ssim(pred, truth, valid, data_range):
    """Masked 3D SSIM with a separable Gaussian of radius 3 and sigma 1.5."""
    x = torch.where(valid, pred.float(), 0.0)
    y = torch.where(valid, truth.float(), 0.0)
    moments = torch.stack((valid.float(), x, y, x * x, y * y, x * y), 1)
    grid = torch.arange(-3, 4, device=x.device, dtype=torch.float32)
    kernel = torch.exp(-0.5 * (grid / 1.5).square())
    kernel = kernel / kernel.sum()
    for axis in range(3):
        shape, pad = [1, 1, 1], [0, 0, 0]
        shape[axis], pad[axis] = 7, 3
        weight = kernel.reshape(1, 1, *shape).expand(6, 1, *shape).contiguous()
        moments = F.conv3d(moments, weight, padding=tuple(pad), groups=6)
    means = moments[:, 1:] / moments[:, :1].clamp_min(1e-8)
    mx, my, xx, yy, xy = means.unbind(1)
    vx = (xx - mx.square()).clamp_min(0)
    vy = (yy - my.square()).clamp_min(0)
    cov = xy - mx * my
    c1, c2 = (0.01 * data_range) ** 2, (0.03 * data_range) ** 2
    score = ((2 * mx * my + c1) * (2 * cov + c2)) / (
        (mx.square() + my.square() + c1) * (vx + vy + c2)
    )
    return ((score * valid).flatten(1).sum(1) / valid.flatten(1).sum(1).clamp_min(1)).mean()


def perfusion_loss(out, batch):
    terms = []
    # Channel order is CBF, signed Tmax. Ranges are fixed across patients.
    for channel, (scale, span) in enumerate(((35, 120), (7, 60))):
        pred = out["maps"][:, channel].float() / scale
        truth = batch["maps"][:, channel].float() / scale
        valid = batch["map_valid"][:, channel]
        mae = masked_mae(pred[:, None], truth[:, None], valid[:, None])
        ccc = concordance(pred, truth, valid)
        ssim = gaussian_ssim(pred, truth, valid, span / scale)
        term = 0.25 * mae + 0.1 * (1 - ssim)
        if ccc is not None:
            term = term + 1 - ccc
        terms.append(term)
    return sum(terms) / 2


def lesion_dice_ce(logits, target, valid):
    if not (((target == 0) | (target == 1) | (valid <= 0)).all()):
        raise ValueError('lesion must be hard 0/1 labels')
    target = target[:, 0].long()
    mask = valid[:, 0].float()
    ce = (F.cross_entropy(logits.float(), target.clamp(0, 1), reduction='none') * mask).flatten(1).sum(1)
    ce = ce / mask.flatten(1).sum(1).clamp_min(1)
    probability = torch.softmax(logits.float(), dim=1)[:, 1] * mask
    truth = target.float() * mask
    intersection = (probability * truth).flatten(1).sum(1)
    dice_loss = 1 - (2 * intersection + 1e-5) / (probability.flatten(1).sum(1) + truth.flatten(1).sum(1) + 1e-5)
    present = mask.flatten(1).sum(1) > 0
    return ((ce + dice_loss) * present).sum() / present.sum().clamp_min(1)


def joint_loss(model, out, batch, ae, stats, calibration, physical, step):
    """Return the differentiable objective and detached, unweighted components."""
    ramp = min(1.0, max(0.0, (step - 500) / 1000))
    obs = observation_loss(out, batch)
    maps = perfusion_loss(out, batch)
    lat = phys = obs.new_zeros(())
    if ramp > 0:
        lat = latent_loss(out["projected_latent"], ae, batch, stats)
        phys = physics_loss(model.response, out, physical, calibration)
    logits = F.interpolate(
        out["lesion_logits"].float(), size=batch["lesion"].shape[2:],
        mode="trilinear", align_corners=False,
    )
    lesion = lesion_dice_ce(logits, batch["lesion"], batch["lesion_valid"])
    total = obs + maps + ramp * (0.05 * lat + 0.02 * phys + 0.10 * lesion)
    terms = dict(obs=obs, map=maps, lat=lat, phys=phys, les=lesion)
    return total, {name: value.detach() for name, value in terms.items()}
