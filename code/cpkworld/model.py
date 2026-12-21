"""CPKWorld from bilateral NCCT to landmark states, trajectory and readouts."""

import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.checkpoint import checkpoint

from .dynamics import StateODE


def bilateral_input(ncct_hu):
    """Brain-masked, midline-aligned [B,1,D,H,W] in HU. Crop after reflection."""
    if ncct_hu.ndim != 5 or ncct_hu.shape[1] != 1:
        raise ValueError("Expected NCCT of shape [B,1,D,H,W]")
    x = ncct_hu.float().clamp(0, 100) / 50 - 1
    mirror = x.flip(-1)
    return torch.cat((x, mirror, x - mirror), dim=1)


class ResidualBlock(nn.Module):
    def __init__(self, channels, kernel=3):
        super().__init__()
        padding = tuple(k // 2 for k in kernel) if isinstance(kernel, tuple) else kernel // 2
        self.block = nn.Sequential(
            nn.GroupNorm(4, channels), nn.SiLU(),
            nn.Conv3d(channels, channels, kernel, padding=padding, bias=False),
            nn.GroupNorm(4, channels), nn.SiLU(),
            nn.Conv3d(channels, channels, kernel, padding=padding, bias=False))

    def forward(self, value):
        return value + self.block(value)


class Decoder(nn.Module):
    """Upsample a latent volume with the two shallow NCCT skip features."""

    def __init__(self, channels, out):
        super().__init__()
        self.deep = nn.Sequential(nn.Conv3d(channels, 32, 1), ResidualBlock(32))
        self.mid = nn.Sequential(
            nn.Conv3d(64, 32, 3, padding=1), nn.GroupNorm(4, 32), nn.SiLU()
        )
        self.high = nn.Sequential(
            nn.Conv3d(48, 16, 3, padding=1), nn.GroupNorm(4, 16), nn.SiLU()
        )
        self.out = nn.Conv3d(16, out, 1)

    def features(self, z, h0, h1):
        z = F.interpolate(self.deep(z), size=h1.shape[2:], mode="trilinear", align_corners=False)
        z = self.mid(torch.cat((z, h1), dim=1))
        z = F.interpolate(z, size=h0.shape[2:], mode="trilinear", align_corners=False)
        return self.high(torch.cat((z, h0), dim=1))

    def forward(self, z, h0, h1):
        return self.out(self.features(z, h0, h1))


class CPKWorld(nn.Module):
    """Four landmark states on a fixed training-fold clock in seconds."""

    def __init__(self, times, *, checkpointed=True):
        super().__init__()
        times = torch.as_tensor(times, dtype=torch.float32).detach().clone()
        if times.shape != (4,) or not times.isfinite().all() or not (times.diff() > 0).all():
            raise ValueError("Four finite, strictly increasing landmark times required")
        self.register_buffer("stage_times", times)
        self.checkpointed = checkpointed
        self.encoder = nn.Sequential(
            nn.Conv3d(3, 16, (1, 3, 3), padding=(0, 1, 1), bias=False),
            ResidualBlock(16, (1, 3, 3)),
            nn.Conv3d(16, 32, 3, stride=(1, 2, 2), padding=1, bias=False),
            ResidualBlock(32),
            nn.Conv3d(32, 64, 3, stride=2, padding=1, bias=False),
            ResidualBlock(64))
        self.initial_state = nn.Conv3d(64, 32, 1)
        self.time_embedding = nn.Sequential(nn.Linear(2, 16), nn.SiLU(), nn.Linear(16, 8))
        self.phase_embedding = nn.Embedding(3, 8)
        self.transition = nn.Sequential(
            nn.Conv3d(80, 32, 1, bias=False), nn.GroupNorm(4, 32), nn.SiLU(),
            nn.Conv3d(32, 32, 3, padding=1),
        )
        self.ode = StateODE()
        self.observation = Decoder(32, 2)
        self.map_decoder = Decoder(128, 2)

        # Auxiliary supervision during joint training.
        self.lesion_head = nn.Sequential(
            nn.Conv3d(128, 32, 1), nn.GroupNorm(4, 32), nn.SiLU(), nn.Conv3d(32, 2, 1)
        )
        self.latent_projection = nn.Conv3d(32, 32, 1)
        nn.init.normal_(self.latent_projection.weight, std=0.001)
        nn.init.zeros_(self.latent_projection.bias)
        self.response = nn.Sequential(nn.Conv1d(17, 8, 1), nn.SiLU(), nn.Conv1d(8, 1, 1))

    def _call(self, fn, *args):
        if self.checkpointed and self.training and torch.is_grad_enabled():
            return checkpoint(fn, *args, use_reentrant=False)
        return fn(*args)

    def landmarks(self, x):
        """Encode bilateral context and roll out S0, S1, S2 and S3."""
        if x.ndim != 5 or x.shape[1] != 3:
            raise ValueError("Use bilateral_input on a full NCCT before cropping")
        h0 = self._call(lambda v: self.encoder[1](self.encoder[0](v)), x)
        h1 = self._call(lambda v: self.encoder[3](self.encoder[2](v)), h0)
        h2 = self._call(lambda v: self.encoder[5](self.encoder[4](v)), h1)
        s0 = self.initial_state(h2)
        states = [s0]
        times = self.stage_times
        for k in range(3):
            timing = torch.stack((times[k + 1] - times[k], times[k + 1] - times[0]))
            time = self.time_embedding(timing.expand(len(x), -1) / 10)
            stage = self.phase_embedding.weight[k].expand(len(x), -1)
            token = torch.cat((time, stage), dim=1).to(s0.dtype)
            token = token[:, :, None, None, None].expand(-1, -1, *s0.shape[2:])
            inputs = torch.cat((states[-1], s0, token), dim=1)
            states.append(states[-1] + torch.tanh(self._call(self.transition, inputs)))
        return states, h0, h1

    def trajectory(self, states):
        """G = Concat(S0, B0, B1, B2) on the latent grid."""
        parts = [states[0]]
        for k, dt in enumerate(self.stage_times.diff().tolist()):
            parts.append(self._call(self.ode, states[k], states[k + 1], states[0], k, dt))
        return torch.cat(parts, dim=1)

    def forward(self, x, *, auxiliary=None):
        states, h0, h1 = self.landmarks(x)
        g = self.trajectory(states)
        observations = torch.stack(
            [self._call(self.observation, s, h0, h1) for s in states], dim=1
        ).float()
        features = self._call(self.map_decoder.features, g, h0, h1)
        raw = self.map_decoder.out(features).float()
        outputs = {
            "states": torch.stack(states, dim=1),
            "map_trajectory": g,
            "keyframes": 50 * observations[:, :, 0],
            "asymmetry": 50 * observations[:, :, 1],
            "maps": torch.stack((35 * F.softplus(raw[:, 0]), 7 * raw[:, 1]), dim=1),
        }
        if auxiliary is None:
            auxiliary = self.training
        if auxiliary:
            # The lesion head uses raw increments, while the map decoder uses G.
            increments = [b - a for a, b in zip(states, states[1:])]
            z = torch.cat([states[0], *increments], dim=1)
            outputs.update(
                latent=z, lesion_logits=self.lesion_head(z), map_features=features,
                projected_latent=torch.stack([self.latent_projection(s).float() for s in states], 1),
            )
        return outputs

    @torch.no_grad()
    def render(self, x, subdivisions=4):
        """Render a uniform phase grid, counting each shared endpoint once."""
        if not isinstance(subdivisions, int) or subdivisions < 1:
            raise ValueError("subdivisions must be a positive integer")
        states, h0, h1 = self.landmarks(x)
        frames = [self.observation(states[0], h0, h1)[:, 0].float()]
        grid = [i / subdivisions for i in range(1, subdivisions + 1)]
        for k, dt in enumerate(self.stage_times.diff().tolist()):
            for s in self.ode.integrate(states[k], states[k + 1], states[0], k, dt, grid):
                frames.append(self.observation(s, h0, h1)[:, 0].float())
        return 50 * torch.stack(frames, dim=1)
