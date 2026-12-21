"""Fold-specific enhancement autoencoder and latent anchoring."""

import torch
from torch import nn
from torch.nn import functional as F


class ReferenceAE(nn.Module):
    """Local 3D autoencoder for individual enhancement frames divided by 50 HU."""

    def __init__(self):
        super().__init__()
        self.encoder = nn.Sequential(
            nn.Conv3d(1, 16, (1, 3, 3), padding=(0, 1, 1)), nn.SiLU(),
            nn.Conv3d(16, 24, 3, stride=(1, 2, 2), padding=1), nn.SiLU(),
            nn.Conv3d(24, 32, 3, stride=2, padding=1), nn.SiLU(),
            nn.Conv3d(32, 32, 3, padding=1),
        )
        self.mid = nn.Sequential(nn.Conv3d(32, 16, 3, padding=1), nn.SiLU())
        self.high = nn.Sequential(
            nn.Conv3d(16, 8, 3, padding=1), nn.SiLU(), nn.Conv3d(8, 1, 1)
        )

    def forward(self, x):
        z = self.encoder(x)
        size = (x.shape[2], x.shape[3] // 2, x.shape[4] // 2)
        mid = self.mid(F.interpolate(z, size=size, mode="trilinear", align_corners=False))
        high = F.interpolate(mid, size=x.shape[2:], mode="trilinear", align_corners=False)
        return self.high(high), z


@torch.no_grad()
def reference_targets(ae, batch):
    """Retain locations with >95% valid support in the encoder receptive field."""
    codes, masks = [], []
    for phase in range(4):
        x = batch["keyframes"][:, phase:phase + 1].float() / 50
        valid = batch["kf_valid"][:, phase:phase + 1].float()
        codes.append(ae.encoder(x))
        support = F.avg_pool3d(valid, (9, 17, 17), stride=(2, 4, 4), padding=(4, 8, 8))
        masks.append(support > 0.95)
    mask = torch.stack(masks, 1)
    if not mask.flatten(2).any(2).all():
        raise ValueError("Each landmark needs valid latent support")
    return torch.stack(codes, 1), mask


@torch.no_grad()
def latent_statistics(ae, training_batches):
    """Compute 32 channel moments, weighting each patient and phase equally."""
    first, second = [], []
    for batch in training_batches:
        codes, mask = reference_targets(ae, batch)
        count = mask.flatten(3).sum(-1)
        first.append(((codes * mask).flatten(3).sum(-1) / count).mean(1))
        second.append(((codes.square() * mask).flatten(3).sum(-1) / count).mean(1))
    mean = torch.cat(first).mean(0)
    variance = torch.cat(second).mean(0) - mean.square()
    return {"mean": mean, "std": variance.clamp_min(0).sqrt().clamp_min(1e-3)}


def latent_loss(projected, ae, batch, stats):
    codes, mask = reference_targets(ae, batch)
    mean, std = [
        torch.as_tensor(stats[key], device=codes.device, dtype=codes.dtype).view(1, 1, 32, 1, 1, 1)
        for key in ("mean", "std")
    ]
    target = (codes - mean) / std
    error = F.smooth_l1_loss(projected.float(), target, reduction="none")
    mass = mask.expand_as(error).flatten(2).sum(2)
    return (torch.where(mask, error, 0.0).flatten(2).sum(2) / mass).mean()
