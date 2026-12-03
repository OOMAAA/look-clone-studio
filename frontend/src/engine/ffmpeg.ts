// ffmpeg.wasm, loaded on demand (≈30 MB, cached by the browser) only for what the browser
// cannot do natively: decoding AVI/MXF/ProRes/DNx sources and encoding ProRes HQ.
import type {FFmpeg} from '@ffmpeg/ffmpeg';

const CORES = ['https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm', 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm'];
let loading: Promise<FFmpeg> | null = null;

export function getFFmpeg(onStatus?: (s: string) => void): Promise<FFmpeg> {
  if (!loading) {
    loading = (async () => {
      onStatus?.('Descargando motor de conversión (solo la primera vez)…');
      const [{FFmpeg}, {toBlobURL}] = await Promise.all([import('@ffmpeg/ffmpeg'), import('@ffmpeg/util')]);
      const ff = new FFmpeg();
      let last: unknown;
      for (const core of CORES) {
        try {
          await ff.load({
            coreURL: await toBlobURL(`${core}/ffmpeg-core.js`, 'text/javascript'),
            wasmURL: await toBlobURL(`${core}/ffmpeg-core.wasm`, 'application/wasm'),
          });
          return ff;
        } catch (e) { last = e; }
      }
      throw last;
    })().catch(e => { loading = null; throw new Error('No se pudo cargar el motor de conversión: ' + (e?.message || e)); });
  }
  return loading;
}

let counter = 0;
/** Run ffmpeg with `input` mounted read-only (no copy into wasm memory). Returns the output file. */
async function run(input: Blob, inputName: string, args: string[], outName: string, mime: string, onProgress?: (p: number) => void, signal?: AbortSignal) {
  const ff = await getFFmpeg();
  const dir = `/job${++counter}`;
  await ff.createDir(dir);
  const file = input instanceof File ? input : new File([input], inputName);
  await ff.mount('WORKERFS' as any, {files: [file]}, dir);
  const progress = ({progress}: {progress: number}) => onProgress?.(Math.max(0, Math.min(1, progress)));
  ff.on('progress', progress);
  const abort = () => ff.terminate();
  signal?.addEventListener('abort', abort);
  try {
    const code = await ff.exec(['-y', '-v', 'error', '-i', `${dir}/${file.name}`, ...args, outName]);
    if (signal?.aborted) throw new Error('Cancelado');
    if (code !== 0) throw new Error('La conversión falló (código ' + code + ').');
    const data = await ff.readFile(outName) as Uint8Array<ArrayBuffer>;
    await ff.deleteFile(outName);
    return new Blob([data], {type: mime});
  } catch (e) {
    if (signal?.aborted) { loading = null; throw new Error('Cancelado'); }
    throw e;
  } finally {
    signal?.removeEventListener('abort', abort);
    if (!signal?.aborted) { ff.off('progress', progress); await ff.unmount(dir).catch(() => {}); await ff.deleteDir(dir).catch(() => {}); }
  }
}

/** Intra-friendly H.264 proxy the browser can decode, for formats it cannot read (AVI, MXF, ProRes, DNx…). */
export function makeProxy(file: File, onProgress?: (p: number) => void) {
  // -t caps the work for over-long files; anything longer than 120 s is rejected after probing the proxy.
  return run(file, file.name, ['-t', '121', '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-g', '12', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart'], 'proxy.mp4', 'video/mp4', onProgress);
}

/** Same encoder settings as the original engine: prores_ks profile 3 (HQ), yuv422p10le, AAC audio. */
export function toProRes(intermediate: Blob, onProgress?: (p: number) => void, signal?: AbortSignal) {
  return run(intermediate, 'intermedio.mp4', ['-map', '0:v:0', '-map', '0:a?', '-c:v', 'prores_ks', '-profile:v', '3', '-pix_fmt', 'yuv422p10le', '-c:a', 'copy'], 'salida.mov', 'video/quicktime', onProgress, signal);
}
