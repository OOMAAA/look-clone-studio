// CPU ports of the original analysis (profile, LOOK DNA report and palette), run in the browser.
import type {Profile, Report} from './types';

const WP = [0.950456, 1, 1.088754];
const lin = new Float64Array(256).map((_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

/** Per-channel Lab mean/std of an RGBA buffer (original: 480×270 frame, OpenCV float sRGB→Lab). */
export function labStats(data: Uint8ClampedArray): Profile {
  const n = data.length / 4; const sum = [0, 0, 0]; const sq = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    const r = lin[data[i]], g = lin[data[i + 1]], b = lin[data[i + 2]];
    const X = (0.412453 * r + 0.35758 * g + 0.180423 * b) / WP[0];
    const Y = 0.212671 * r + 0.71516 * g + 0.072169 * b;
    const Z = (0.019334 * r + 0.119193 * g + 0.950227 * b) / WP[2];
    const fx = f(X), fy = f(Y), fz = f(Z);
    const L = Y > 0.008856 ? 116 * fy - 16 : 903.3 * Y; const A = 500 * (fx - fy); const B = 200 * (fy - fz);
    sum[0] += L; sum[1] += A; sum[2] += B; sq[0] += L * L; sq[1] += A * A; sq[2] += B * B;
  }
  const mean = new Float64Array(sum.map(s => s / n));
  const std = new Float64Array(sq.map((s, i) => Math.sqrt(Math.max(0, s / n - mean[i] * mean[i]))));
  return {mean, std};
}

export function averageProfiles(ps: Profile[]): Profile {
  const mean = new Float64Array(3), std = new Float64Array(3);
  for (const p of ps) for (let i = 0; i < 3; i++) { mean[i] += p.mean[i] / ps.length; std[i] += p.std[i] / ps.length; }
  return {mean, std};
}

const reflect = (i: number, n: number) => (i < 0 ? -i : i >= n ? 2 * n - 2 - i : i);

function gray(data: Uint8ClampedArray, n: number) {
  const g = new Float64Array(n);
  for (let i = 0; i < n; i++) g[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
  return g;
}
function laplacian(g: Float64Array, w: number, h: number) {
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    out[y * w + x] = g[reflect(y - 1, h) * w + x] + g[reflect(y + 1, h) * w + x] + g[y * w + reflect(x - 1, w)] + g[y * w + reflect(x + 1, w)] - 4 * g[y * w + x];
  return out;
}
function gaussian5(g: Float64Array, w: number, h: number) {
  const sigma = 1.1; const k = [-2, -1, 0, 1, 2].map(i => Math.exp(-(i * i) / (2 * sigma * sigma)));
  const s = k.reduce((a, b) => a + b); k.forEach((v, i) => (k[i] = v / s));
  const tmp = new Float64Array(w * h), out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let i = -2; i <= 2; i++) a += g[y * w + reflect(x + i, w)] * k[i + 2]; tmp[y * w + x] = a; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let a = 0; for (let i = -2; i <= 2; i++) a += tmp[reflect(y + i, h) * w + x] * k[i + 2]; out[y * w + x] = Math.round(a); }
  return out;
}
const variance = (a: ArrayLike<number>) => { let m = 0; for (let i = 0; i < a.length; i++) m += a[i]; m /= a.length || 1; let v = 0; for (let i = 0; i < a.length; i++) v += (a[i] - m) ** 2; return v / (a.length || 1); };
const r2 = (v: number) => Math.round(v * 100) / 100;

/** LOOK DNA: Lab averages, contrast, sharpness (Laplacian variance) and noise estimate on the first frame (480×270). */
export function report(profile: Profile, first: Uint8ClampedArray, w = 480, h = 270): Report {
  const g = gray(first, w * h);
  const blur = gaussian5(g, w, h);
  const mask = laplacian(blur, w, h);
  const residual: number[] = [];
  for (let i = 0; i < g.length; i++) if (Math.abs(mask[i]) < 3) residual.push(g[i] - blur[i]);
  return {
    'L media': r2(profile.mean[0]), 'a media': r2(profile.mean[1]), 'b media': r2(profile.mean[2]),
    'Contraste L': r2(profile.std[0]),
    'Nitidez Laplaciano': r2(variance(laplacian(g, w, h))),
    'Ruido estimado': residual.length ? r2(Math.sqrt(variance(residual))) : 0,
  };
}

/** Five dominant colours from an 80×80 thumbnail (3-bit bins per channel). */
export function palette(data: Uint8ClampedArray): string[] {
  const counts = new Array(512).fill(0), sums = Array.from({length: 512}, () => [0, 0, 0]);
  for (let i = 0; i < data.length; i += 4) {
    const k = (data[i] >> 5) * 64 + (data[i + 1] >> 5) * 8 + (data[i + 2] >> 5);
    counts[k]++; sums[k][0] += data[i]; sums[k][1] += data[i + 1]; sums[k][2] += data[i + 2];
  }
  return counts.map((c, k) => [c, k]).filter(([c]) => c > 0).sort((a, b) => b[0] - a[0]).slice(0, 5)
    .map(([c, k]) => '#' + sums[k].map(s => Math.floor(s / c).toString(16).padStart(2, '0')).join(''));
}
