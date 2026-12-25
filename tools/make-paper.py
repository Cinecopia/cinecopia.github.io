"""Regenerates paper-light.png and paper-dark.png, the paper texture tiles behind every tab.
Run from the repo root: python3 tools/make-paper.py  (needs numpy and Pillow)"""
import numpy as np
from PIL import Image
N = 384
fy = np.fft.fftfreq(N)[:, None]; fx = np.fft.fftfreq(N)[None, :]
def filt(sx, sy, seed):
    w = np.random.default_rng(seed).standard_normal((N, N))
    r = np.real(np.fft.ifft2(np.fft.fft2(w) * np.exp(-((fx / sx) ** 2 + (fy / sy) ** 2) / 2)))
    return (r - r.mean()) / r.std()
grain = filt(.45, .45, 1)
fib = 0.6 * filt(.03, .22, 2) + 0.6 * filt(.22, .03, 3)
mot = filt(.012, .012, 4)
def make(name, k, dark, light, wg, wf, wm):
    n = wg * grain + wf * fib + wm * mot; a = np.clip(np.abs(n) * k, 0, 1); pos = n > 0
    img = np.zeros((N, N, 4), np.uint8)
    for c in range(3): img[..., c] = np.where(pos, dark[c], light[c])
    img[..., 3] = (a * 255).astype(np.uint8); Image.fromarray(img, 'RGBA').save(name, optimize=True)
make('paper-light.png', .06, (70, 40, 25), (255, 250, 240), .6, .3, .22)
make('paper-dark.png', .045, (0, 0, 0), (240, 215, 190), .6, .25, .18)
