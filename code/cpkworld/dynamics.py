"""Anchor-preserving latent trajectory completion."""

import torch
from torch import nn


class StateODE(nn.Module):
    """Shared pointwise vector field for a 32-channel residual R_k(u)."""

    def __init__(self):
        super().__init__()
        self.field = nn.Sequential(
            nn.Conv3d(3 * 32 + 3, 8, 1), nn.SiLU(), nn.Conv3d(8, 32, 1)
        )
        # Start every interval at the linear interpolant.
        nn.init.zeros_(self.field[-1].weight)
        nn.init.zeros_(self.field[-1].bias)

    def derivative(self, residual, left, right, initial, k, u, duration):
        linear = (1 - u) * left + u * right
        token = residual.new_tensor([k / 2, u, duration / 10])
        token = token.view(1, 3, 1, 1, 1).expand(len(left), -1, *left.shape[2:])
        inputs = torch.cat((residual, linear, initial, token), dim=1)
        return torch.tanh(self.field(inputs))

    def integrate(self, left, right, initial, k, duration, coordinates):
        """Midpoint RK2 with steps of at most 1/4 in normalized time."""
        residual = torch.zeros_like(left)
        u = 0.0
        for v in coordinates:
            if not u <= v <= 1:
                raise ValueError("Expected ordered coordinates in [0, 1]")
            while u < v:
                end = min(u + 0.25, v)
                step = end - u
                rate = self.derivative(residual, left, right, initial, k, u, duration)
                mid = residual + step / 2 * rate
                residual = residual + step * self.derivative(
                    mid, left, right, initial, k, u + step / 2, duration
                )
                u = end
            yield (1 - v) * left + v * right + v * (1 - v) * residual

    def forward(self, left, right, initial, k, duration, details=False):
        """B_k reduces to right - left when the residual vanishes."""
        *interior, endpoint = self.integrate(
            left, right, initial, k, duration, (0.25, 0.5, 0.75, 1.0)
        )
        summary = (2 / 3) * sum(state - left for state in interior)
        if details:
            return summary, endpoint, torch.stack(interior, dim=1)
        return summary
