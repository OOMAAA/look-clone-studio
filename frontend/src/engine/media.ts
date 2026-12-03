// Loads a reference/material entirely in the browser and computes what the old /api/upload returned.
import {averageProfiles, labStats, palette, report} from './analyze';
import {makeProxy} from './ffmpeg';
import {MAX_DURATION, type Asset} from './types';

export const VIDEO_EXT = ['.mp4', '.mov', '.mkv', '.avi', '.webm', '.mxf'];
export const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.webp'];
export const ACCEPT = [...IMAGE_EXT, ...VIDEO_EXT].join(',');

const ext = (name: string) => (name.match(/\.[^.]+$/)?.[0] || '').toLowerCase();

function canvas2d(w: number, h: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', {willReadFrequently: true})!;
  ctx.imageSmoothingQuality = 'medium';
  return {c, ctx};
}
function pixels(src: CanvasImageSource, w: number, h: number) {
  const {ctx} = canvas2d(w, h); ctx.drawImage(src, 0, 0, w, h); return ctx.getImageData(0, 0, w, h).data;
}
function thumb(src: CanvasImageSource, sw: number, sh: number) {
  const h = 180, w = Math.max(1, Math.round(h * sw / sh));
  const {c, ctx} = canvas2d(w, h); ctx.drawImage(src, 0, 0, w, h); return c.toDataURL('image/jpeg', 0.7);
}

async function decodeTiff(file: File): Promise<ImageBitmap> {
  const UTIF: any = (await import('utif')).default ?? (await import('utif'));
  const buf = await file.arrayBuffer();
  const ifds = UTIF.decode(buf); if (!ifds.length) throw new Error();
  UTIF.decodeImage(buf, ifds[0]);
  const rgba = new Uint8ClampedArray(UTIF.toRGBA8(ifds[0]));
  return createImageBitmap(new ImageData(rgba, ifds[0].width, ifds[0].height));
}

export function openVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous';
    const timer = setTimeout(() => fail(), 15000);
    const done = () => { clearTimeout(timer); v.onloadeddata = v.onerror = null; };
    const fail = () => { done(); reject(new Error('El navegador no puede decodificar este video')); };
    v.onerror = fail;
    v.onloadeddata = () => { done(); v.videoWidth > 0 ? resolve(v) : fail(); };
    v.src = url;
  });
}

export function seek(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise(resolve => {
    if (Math.abs(v.currentTime - t) < 1e-4 && v.readyState >= 2) return resolve();
    const done = () => { v.removeEventListener('seeked', done); resolve(); };
    v.addEventListener('seeked', done);
    v.currentTime = t;
  });
}

async function frameRate(media: Blob) {
  try {
    const {Input, BlobSource, ALL_FORMATS} = await import('mediabunny');
    const input = new Input({source: new BlobSource(media), formats: ALL_FORMATS});
    const track = await input.getPrimaryVideoTrack();
    const stats = await track?.computePacketStats(60);
    input.dispose?.();
    if (stats && Number.isFinite(stats.averagePacketRate) && stats.averagePacketRate > 0) return stats.averagePacketRate;
  } catch { /* keep default */ }
  return 25;
}

export async function loadAsset(file: File, onStatus: (s: string) => void): Promise<Asset> {
  const e = ext(file.name);
  const video = VIDEO_EXT.includes(e);
  if (!video && !IMAGE_EXT.includes(e)) throw new Error('Formato no compatible');
  const id = crypto.randomUUID().replace(/-/g, '');

  if (!video) {
    let bitmap: ImageBitmap;
    try { bitmap = e === '.tif' || e === '.tiff' ? await decodeTiff(file) : await createImageBitmap(file); }
    catch { throw new Error('Imagen no compatible'); }
    const profile = labStats(pixels(bitmap, 480, 270));
    return {
      id, name: file.name, file, media: file, proxy: false, video: false, duration: 0,
      width: bitmap.width, height: bitmap.height, fps: 0, url: URL.createObjectURL(file), bitmap,
      profile, report: report(profile, pixels(bitmap, 480, 270)), palette: palette(pixels(bitmap, 80, 80)), thumbs: [thumb(bitmap, bitmap.width, bitmap.height)],
    };
  }

  let media: Blob = file, proxy = false, url = URL.createObjectURL(file), v: HTMLVideoElement;
  try { v = await openVideo(url); }
  catch {
    URL.revokeObjectURL(url);
    onStatus(`${file.name}: formato que el navegador no lee directo. Convirtiendo en tu equipo…`);
    try { media = await makeProxy(file, p => onStatus(`Convirtiendo ${file.name} · ${Math.round(p * 100)}%`)); }
    catch (err: any) { throw new Error('Video inválido o no compatible. ' + (err?.message || '')); }
    proxy = true; url = URL.createObjectURL(media);
    try { v = await openVideo(url); } catch { URL.revokeObjectURL(url); throw new Error('Video inválido o no compatible'); }
  }
  const duration = v.duration;
  if (!Number.isFinite(duration) || !(duration > 0 && duration <= MAX_DURATION)) {
    URL.revokeObjectURL(url); throw new Error(`Video inválido o superior a ${MAX_DURATION} segundos`);
  }
  onStatus(`Analizando ${file.name}…`);
  const [w, h] = [v.videoWidth, v.videoHeight];
  const stats = [];
  let first: Uint8ClampedArray | null = null;
  for (let i = 0; i < 8; i++) {
    await seek(v, Math.max(0, duration - 0.2) * i / 7);
    const px = pixels(v, 480, 270); if (!first) first = px;
    stats.push(labStats(px));
  }
  await seek(v, 0);
  const pal = palette(pixels(v, 80, 80));
  const thumbs: string[] = [];
  for (let i = 0; i < 12; i++) { await seek(v, Math.min(duration - 0.04, duration * i / 12)); thumbs.push(thumb(v, w, h)); }
  v.removeAttribute('src'); v.load();
  const profile = averageProfiles(stats);
  return {
    id, name: file.name, file, media, proxy, video: true, duration, width: w, height: h, fps: await frameRate(media), url,
    profile, report: report(profile, first!), palette: pal, thumbs,
  };
}
