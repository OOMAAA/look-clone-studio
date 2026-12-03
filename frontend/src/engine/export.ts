// Export on the viewer's machine: PNG for stills; video decoded/encoded with WebCodecs (GPU when available)
// via Mediabunny, keeping the source audio as AAC 320 kb/s; ProRes HQ via ffmpeg.wasm.
import {LookRenderer} from './renderer';
import {toProRes} from './ffmpeg';
import type {Asset, LookSettings, Profile} from './types';

export type Resolution = 'original' | '1080' | '4k';
export type Codec = 'h264' | 'gpu' | 'prores';
export type ExportOptions = {settings: LookSettings; applyLook: boolean; profiles: [Profile, Profile] | null; resolution: Resolution; codec: Codec};
export type ExportResult = {blob: Blob; filename: string; warning?: string};

const BT709: VideoColorSpaceInit = {primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false};
const base = (name: string) => name.replace(/\.[^.]+$/, '') || 'resultado';
// ProRes is written inside ffmpeg.wasm memory; keep well under its 2 GB address space.
const PRORES_LIMIT = 1.4e9;

export function outputSize(a: Asset, r: Resolution): [number, number] {
  let [w, h] = r === 'original' ? [a.width, a.height] : r === '1080' ? [1920, 1080] : [3840, 2160];
  return [Math.floor(w / 2) * 2, Math.floor(h / 2) * 2];
}
export function estimateProResBytes(a: Asset, r: Resolution) {
  const [w, h] = outputSize(a, r);
  return (3.54 * w * h * (a.fps || 25) * a.duration) / 8; // ≈ 220 Mb/s at 1080p29.97
}
export function proResAllowed(a: Asset, r: Resolution) { return estimateProResBytes(a, r) <= PRORES_LIMIT; }

export async function exportImage(a: Asset, o: ExportOptions): Promise<ExportResult> {
  const r = new LookRenderer();
  try {
    r.setSource(a.bitmap!, a.width, a.height);
    const c = r.render(o.settings, {profiles: o.profiles, applyLook: o.applyLook}) as HTMLCanvasElement;
    const blob = await new Promise<Blob | null>(res => c.toBlob(res, 'image/png'));
    if (!blob) throw new Error('No se pudo escribir PNG');
    return {blob, filename: base(a.name) + '_look.png'};
  } finally { r.dispose(); }
}

export async function exportVideo(a: Asset, o: ExportOptions, onProgress: (p: number, phase: string) => void, signal: AbortSignal): Promise<ExportResult> {
  const mb = await import('mediabunny');
  const [w, h] = outputSize(a, o.resolution);
  if (!(a.fps > 0)) throw new Error('FPS inválido');
  if (o.codec === 'prores' && !proResAllowed(a, o.resolution))
    throw new Error(`ProRes HQ de este clip pesaría ~${(estimateProResBytes(a, o.resolution) / 1e9).toFixed(1)} GB y supera lo que el navegador puede escribir (1,4 GB). Usa H.264, una resolución menor o un clip más corto.`);
  if (!(await mb.canEncodeVideo('avc', {width: w, height: h})))
    throw new Error('Este navegador no puede codificar H.264 a ' + w + '×' + h + '. Usa Chrome o Edge actualizados.');

  const intermediate = o.codec === 'prores';
  const wantHw = o.codec === 'gpu';
  // Without a hardware encoder (or in VMs) 'prefer-hardware' is rejected: fall back to whatever the browser has.
  const accel: ('prefer-hardware' | 'prefer-software' | 'no-preference')[] = wantHw ? ['prefer-hardware', 'no-preference'] : o.codec === 'h264' ? ['prefer-software', 'no-preference'] : ['no-preference'];
  let output!: InstanceType<typeof mb.Output>, lostAudio = false, usedFallback = false;
  for (const [attempt, hardwareAcceleration] of accel.entries()) {
    const input = new mb.Input({source: new mb.BlobSource(a.media), formats: mb.ALL_FORMATS});
    output = new mb.Output({format: new mb.Mp4OutputFormat({fastStart: 'in-memory'}), target: new mb.BufferTarget()});
    const sourceAudio = (await input.getPrimaryAudioTrack())?.codec;
    const renderer = new LookRenderer();
    let frame = 0;
    const isUnsupported = (e: any) => /unsupported|not supported|isConfigSupported/i.test(String(e?.message || e));
    let conversion: Awaited<ReturnType<typeof mb.Conversion.init>>;
    try { conversion = await mb.Conversion.init({
      input, output,
      video: {
        codec: 'avc', forceTranscode: true,
        ...(intermediate ? {bitrate: Math.min(240e6, w * h * a.fps * 0.6)} : {quality: mb.QUALITY_HIGH}),
        hardwareAcceleration,
        processedWidth: w, processedHeight: h,
        process: sample => {
          const vf = sample.toVideoFrame();
          try { renderer.setSource(vf, vf.displayWidth, vf.displayHeight); } finally { vf.close(); }
          const look = {profiles: o.profiles, applyLook: o.applyLook, out: [w, h] as [number, number], seed: frame++};
          // Broadcast-safe: BT.709 limited range (16–235) 4:2:0, converted on the GPU.
          const yuv = renderer.renderI420(o.settings, look);
          if (yuv) return new mb.VideoSample(yuv, {format: 'I420', codedWidth: w, codedHeight: h, timestamp: sample.timestamp, duration: sample.duration, colorSpace: BT709});
          const canvas = renderer.render(o.settings, look);
          return new mb.VideoSample(canvas as HTMLCanvasElement, {timestamp: sample.timestamp, duration: sample.duration});
        },
      },
      // AAC sources are copied untouched; anything else is encoded to AAC 320 kb/s like the original engine.
      audio: sourceAudio === 'aac' ? {codec: 'aac'} : {codec: 'aac', bitrate: 320_000},
      showWarnings: false,
    }); } catch (e) {
      renderer.dispose(); input.dispose();
      if (isUnsupported(e) && attempt < accel.length - 1) continue;
      throw e;
    }
    if (!conversion.isValid) { renderer.dispose(); input.dispose(); throw new Error('No se puede convertir este video en el navegador: ' + conversion.discardedTracks.map(t => t.reason).join(', ')); }
    lostAudio = conversion.discardedTracks.some(t => t.track.type === 'audio');
    const abort = () => conversion.cancel();
    signal.addEventListener('abort', abort);
    const share = intermediate ? 0.6 : 1;
    conversion.onProgress = p => onProgress(Math.min(0.99, p) * share, intermediate ? 'Procesando color' : 'Procesando');
    try {
      await conversion.execute();
      usedFallback = attempt > 0;
      break;
    } catch (e: any) {
      if (signal.aborted) throw new Error('Cancelado');
      if (!isUnsupported(e) || attempt === accel.length - 1) throw e;
    } finally { signal.removeEventListener('abort', abort); renderer.dispose(); input.dispose(); }
  }
  const mp4 = new Blob([(output.target as InstanceType<typeof mb.BufferTarget>).buffer!], {type: 'video/mp4'});
  const notes = [];
  if (lostAudio) notes.push('El audio no se pudo codificar en este navegador; el video se exportó sin audio.');
  if (usedFallback && wantHw) notes.push('Este equipo no ofreció codificador por GPU; se usó el del navegador.');
  const warning = notes.join(' ') || undefined;
  if (!intermediate) return {blob: mp4, filename: base(a.name) + '_look.mp4', warning};
  const mov = await toProRes(mp4, p => onProgress(0.6 + p * 0.39, 'Codificando ProRes HQ'), signal);
  return {blob: mov, filename: base(a.name) + '_look.mov', warning};
}
