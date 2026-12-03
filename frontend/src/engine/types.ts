export const defaults = {exposure:0, temperature:0, tint:0, contrast:0, highlights:0, shadows:0, whites:0, blacks:0, saturation:0, strength:85, sharpen:0, denoise:0, grain:0};
export type LookSettings = typeof defaults;
export type Profile = {mean: Float64Array; std: Float64Array};
export type Report = Record<string, number>;

export type Asset = {
  id: string;
  name: string;
  file: File;
  /** Blob actually decoded by the browser (the original file, or an H.264 proxy for AVI/MXF/ProRes…). */
  media: Blob;
  proxy: boolean;
  video: boolean;
  duration: number;
  width: number;
  height: number;
  fps: number;
  url: string;
  /** Still image source (images only). */
  bitmap?: ImageBitmap;
  profile: Profile;
  report: Report;
  palette: string[];
  thumbs: string[];
};

export const MAX_DURATION = 120;
