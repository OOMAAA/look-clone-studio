// GPU port of backend/main.py transform(): bilateral denoise → LAB look transfer →
// exposure/contrast/temperature/tint/saturation/tones → unsharp mask → grain.
// Runs entirely in the viewer's browser with WebGL2.
import type {LookSettings, Profile} from './types';

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;

const HEAD = `#version 300 es
precision highp float;
uniform sampler2D src; uniform vec2 size; out vec4 o;
vec2 uvAt(vec2 frag){ return frag/size; }`;

// Pass 1: bilateral filter (OpenCV d=5: radius 2, circular window, L1 colour distance).
const DENOISE = HEAD + `
uniform float sigmaColor; uniform int enabled;
void main(){
 vec2 uv = uvAt(gl_FragCoord.xy);
 vec3 c0 = texture(src, uv).rgb;
 if(enabled==0){ o=vec4(c0,1.); return; }
 vec2 px = 1./size; vec3 sum=vec3(0.); float wsum=0.;
 float cc=-0.5/(sigmaColor*sigmaColor); float sc=-0.5/9.;
 for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){
  float r2=float(i*i+j*j); if(r2>4.) continue;
  vec3 c=texture(src, clamp(uv+vec2(i,j)*px, px*.5, 1.-px*.5)).rgb;
  vec3 d=abs(c-c0); float l1=d.r+d.g+d.b;
  float w=exp(r2*sc+l1*l1*cc); sum+=c*w; wsum+=w;
 }
 o=vec4(sum/wsum,1.);
}`;

// Pass 2: colour. Matches OpenCV float sRGB<->Lab (D65) used by the original engine.
const COLOR = HEAD + `
uniform int useRef; uniform vec3 refMean, refStd, srcMean, srcStd; uniform float strength;
uniform float exposure, contrast, temperature, tint, saturation, highlights, shadows, whites, blacks;
const mat3 M = mat3(0.412453,0.212671,0.019334, 0.357580,0.715160,0.119193, 0.180423,0.072169,0.950227);
const mat3 Mi = mat3(3.240479,-0.969256,0.055648, -1.53715,1.875991,-0.204043, -0.498535,0.041556,1.057311);
const vec3 WP = vec3(0.950456,1.,1.088754);
vec3 toLin(vec3 v){ v=clamp(v,0.,1.); return mix(v/12.92, pow((v+.055)/1.055, vec3(2.4)), step(vec3(.04045), v)); }
vec3 toGam(vec3 v){ v=clamp(v,0.,1.); return mix(12.92*v, 1.055*pow(v, vec3(1./2.4))-.055, step(vec3(.0031308), v)); }
float f(float t){ return t>.008856 ? pow(t,1./3.) : 7.787*t+16./116.; }
float fi(float t){ return t>.206893 ? t*t*t : (t-16./116.)/7.787; }
vec3 rgb2lab(vec3 c){
 vec3 xyz = (M*toLin(c))/WP;
 float fx=f(xyz.x), fy=f(xyz.y), fz=f(xyz.z);
 float L = xyz.y>.008856 ? 116.*fy-16. : 903.3*xyz.y;
 return vec3(L, 500.*(fx-fy), 200.*(fy-fz));
}
vec3 lab2rgb(vec3 l){
 float Y, fy;
 if(l.x<=7.9996){ Y=l.x/903.3; fy=7.787*Y+16./116.; } else { fy=(l.x+16.)/116.; Y=fy*fy*fy; }
 vec3 xyz = vec3(fi(fy+l.y/500.)*WP.x, Y, fi(fy-l.z/200.)*WP.z);
 return toGam(Mi*xyz);
}
void main(){
 vec3 x = texture(src, uvAt(gl_FragCoord.xy)).rgb;
 if(useRef==1){
  vec3 l = rgb2lab(x);
  vec3 y = (l-srcMean)*clamp(refStd/max(srcStd,vec3(1.)), .5, 2.)+refMean;
  l = l+(y-l)*strength;
  l.x=clamp(l.x,0.,100.); l.yz=clamp(l.yz,-127.,127.);
  x = lab2rgb(l);
 }
 x = x*exp2(exposure);
 x = (x-.5)*(1.+contrast)+.5;
 x.r += temperature; x.b -= temperature; x.g += tint;
 float lum = (x.r+x.g+x.b)/3.; float cl = clamp(lum,0.,1.); float il=1.-cl;
 x = lum+(x-lum)*(1.+saturation);
 x += highlights*cl*cl + shadows*il*il;
 x += whites*cl*cl*cl*cl + blacks*il*il*il*il;
 o = vec4(x,1.);
}`;

// Pass 3/4: separable Gaussian (sigma 1.2, 11 taps, same as cv2.GaussianBlur(x,(0,0),1.2) on float).
const BLUR = HEAD + `
uniform vec2 dir; uniform float k[6];
void main(){
 vec2 uv=uvAt(gl_FragCoord.xy); vec2 px=dir/size;
 vec3 s=texture(src,uv).rgb*k[0];
 for(int i=1;i<6;i++){ s+=(texture(src,uv+px*float(i)).rgb+texture(src,uv-px*float(i)).rgb)*k[i]; }
 o=vec4(s,1.);
}`;

// Pass 5: unsharp mask + monochrome gaussian grain, clip.
const FINISH = HEAD + `
uniform sampler2D blurred; uniform float sharpen, grain, seed;
float h(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031+seed*.1373); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
void main(){
 vec2 uv=uvAt(gl_FragCoord.xy);
 vec3 x=texture(src,uv).rgb;
 if(sharpen>0.) x+=sharpen*(x-texture(blurred,uv).rgb);
 if(grain>0.){
  float u1=max(h(gl_FragCoord.xy),1e-6), u2=h(gl_FragCoord.xy+71.7);
  x+=grain*sqrt(-2.*log(u1))*cos(6.2831853*u2);
 }
 o=vec4(clamp(x,0.,1.),1.);
}`;

// Pass 6: fit (contain, letterboxed) into the output canvas; flips to screen orientation.
const BLIT = `#version 300 es
precision highp float; uniform sampler2D src; uniform vec4 rect; uniform vec2 canvasSize; uniform float flip; out vec4 o;
void main(){
 vec2 p=vec2(gl_FragCoord.x, flip>.5 ? canvasSize.y-gl_FragCoord.y : gl_FragCoord.y);
 vec2 uv=(p-rect.xy)/rect.zw;
 if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))){ o=vec4(0.,0.,0.,1.); return; }
 o=vec4(texture(src,uv).rgb,1.);
}`;

// Pass 7 (export): pack BT.709 limited-range ("TV", 16–235) I420 planes into an RGBA8 target so a
// single readPixels returns a ready Y/U/V buffer. Width must be a multiple of 4, height of 4.
const I420 = `#version 300 es
precision highp float; uniform sampler2D src; uniform ivec2 dim; out vec4 o;
vec3 px(int x,int y){ return texelFetch(src, ivec2(x,y), 0).rgb; }
float luma(vec3 c){ return 16./255. + 219./255.*dot(c, vec3(.2126,.7152,.0722)); }
vec2 chroma(int cx,int cy){
 vec3 c=(px(2*cx,2*cy)+px(2*cx+1,2*cy)+px(2*cx,2*cy+1)+px(2*cx+1,2*cy+1))*.25;
 float y=dot(c,vec3(.2126,.7152,.0722));
 return vec2(128./255.+224./255.*(c.b-y)/1.8556, 128./255.+224./255.*(c.r-y)/1.5748);
}
void main(){
 int W=dim.x, H=dim.y; ivec2 t=ivec2(gl_FragCoord.xy); vec4 r;
 if(t.y<H){ for(int k=0;k<4;k++) r[k]=luma(px(t.x*4+k, t.y)); }
 else {
  int plane=(t.y-H)/(H/4); int base=((t.y-H)%(H/4)*(W/4)+t.x)*4;
  for(int k=0;k<4;k++){ int i=base+k; vec2 uv=chroma(i%(W/2), i/(W/2)); r[k]= plane==0 ? uv.x : uv.y; }
 }
 o=r;
}`;

function gaussian(sigma: number) {
  const k = Array.from({length: 6}, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma)));
  const sum = k[0] + 2 * k.slice(1).reduce((a, b) => a + b, 0);
  return k.map(v => v / sum);
}
const KERNEL = gaussian(1.2);

type Target = {tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number};

export class LookRenderer {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private programs: Record<string, WebGLProgram> = {};
  private source: WebGLTexture;
  private targets: Target[] = [];
  private floatFormat: number;
  private srcW = 0;
  private srcH = 0;

  constructor(canvas?: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas || document.createElement('canvas');
    const gl = this.canvas.getContext('webgl2', {premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: false}) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('Tu navegador no tiene WebGL2. Usa Chrome, Edge o Firefox actualizados.');
    this.gl = gl;
    this.floatFormat = gl.getExtension('EXT_color_buffer_float') ? gl.RGBA16F : gl.RGBA8;
    const vs = this.shader(gl.VERTEX_SHADER, VERT);
    for (const [name, fs] of Object.entries({DENOISE, COLOR, BLUR, FINISH, BLIT, I420})) {
      const p = gl.createProgram()!;
      gl.attachShader(p, vs); gl.attachShader(p, this.shader(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'shader link');
      this.programs[name] = p;
    }
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.source = this.texture();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  }

  private shader(type: number, src: string) {
    const gl = this.gl; const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  }
  private texture() {
    const gl = this.gl; const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  private ensureTargets(w: number, h: number) {
    if (this.targets.length && this.targets[0].w === w && this.targets[0].h === h) return;
    const gl = this.gl;
    for (const t of this.targets) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
    this.targets = Array.from({length: 5}, (_, i) => {
      const tex = this.texture();
      const fmt = i === 4 ? gl.RGBA8 : this.floatFormat;
      gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
      const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return {tex, fbo, w, h};
    });
  }

  /** Upload a frame (video element, VideoFrame, ImageBitmap, canvas…). */
  setSource(img: TexImageSource, w: number, h: number) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.source);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    this.srcW = w; this.srcH = h;
  }

  private pass(name: string, target: Target | null, inputs: WebGLTexture[], uniforms: Record<string, number | number[]>, size: [number, number]) {
    const gl = this.gl; const p = this.programs[name];
    gl.useProgram(p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, size[0], size[1]);
    inputs.forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.uniform1i(gl.getUniformLocation(p, 'src'), 0);
    if (inputs[1]) gl.uniform1i(gl.getUniformLocation(p, 'blurred'), 1);
    const sz = gl.getUniformLocation(p, 'size'); if (sz) gl.uniform2f(sz, size[0], size[1]);
    for (const [k, v] of Object.entries(uniforms)) {
      const loc = gl.getUniformLocation(p, k); if (!loc) continue;
      if (Array.isArray(v)) {
        if (k === 'k') gl.uniform1fv(loc, v);
        else if (v.length === 2) gl.uniform2fv(loc, v); else if (v.length === 3) gl.uniform3fv(loc, v); else gl.uniform4fv(loc, v);
      } else if (k === 'useRef' || k === 'enabled') gl.uniform1i(loc, v); else gl.uniform1f(loc, v);
    }
    if (uniforms.dimX !== undefined) gl.uniform2i(gl.getUniformLocation(p, 'dim'), uniforms.dimX as number, uniforms.dimY as number);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Process the current source.
   * workWidth: processing width (preview uses ≤1280 like the original engine; export uses the source width).
   * out: output canvas size; the processed image is fitted (contain) and letterboxed in black.
   */
  render(s: LookSettings, opts: {profiles?: [Profile, Profile] | null; applyLook: boolean; workWidth?: number; out?: [number, number]; seed?: number}) {
    const gl = this.gl;
    const ww = Math.max(1, Math.round(Math.min(opts.workWidth ?? this.srcW, this.srcW)));
    const wh = Math.max(1, Math.round(this.srcH * ww / this.srcW));
    this.ensureTargets(ww, wh);
    const [t0, t1, t2, t3, t4] = this.targets;
    const size: [number, number] = [ww, wh];
    this.pass('DENOISE', t0, [this.source], {enabled: s.denoise > 0 ? 1 : 0, sigmaColor: 0.02 + s.denoise / 500}, size);
    const prof = opts.applyLook && opts.profiles ? opts.profiles : null;
    this.pass('COLOR', t1, [t0.tex], {
      useRef: prof ? 1 : 0,
      refMean: prof ? Array.from(prof[0].mean) : [0, 0, 0], refStd: prof ? Array.from(prof[0].std) : [1, 1, 1],
      srcMean: prof ? Array.from(prof[1].mean) : [0, 0, 0], srcStd: prof ? Array.from(prof[1].std) : [1, 1, 1],
      strength: (opts.applyLook ? s.strength : 0) / 100,
      exposure: s.exposure, contrast: s.contrast / 100, temperature: s.temperature / 400, tint: s.tint / 400,
      saturation: s.saturation / 100, highlights: s.highlights / 200, shadows: s.shadows / 200, whites: s.whites / 200, blacks: s.blacks / 200,
    }, size);
    if (s.sharpen > 0) {
      this.pass('BLUR', t2, [t1.tex], {dir: [1, 0], k: KERNEL}, size);
      this.pass('BLUR', t3, [t2.tex], {dir: [0, 1], k: KERNEL}, size);
    }
    this.pass('FINISH', t4, [t1.tex, t3.tex], {sharpen: s.sharpen / 100, grain: s.grain / 1500, seed: (opts.seed ?? 0) % 9973}, size);
    const [cw, ch] = opts.out ?? [ww, wh];
    if (this.canvas.width !== cw) this.canvas.width = cw;
    if (this.canvas.height !== ch) this.canvas.height = ch;
    this.pass('BLIT', null, [t4.tex], {rect: this.fit(ww, wh, cw, ch), canvasSize: [cw, ch], flip: 1}, [cw, ch]);
    return this.canvas;
  }

  private fit(ww: number, wh: number, cw: number, ch: number) {
    const scale = Math.min(cw / ww, ch / wh);
    const nw = Math.max(1, Math.round(ww * scale)), nh = Math.max(1, Math.round(wh * scale));
    return [Math.floor((cw - nw) / 2), Math.floor((ch - nh) / 2), nw, nh];
  }

  private yuv?: {fit: Target; packed: Target; w: number; h: number};
  /**
   * Export path: process, fit into w×h and return the frame as BT.709 limited-range I420 bytes
   * (what broadcast tools expect). Returns null when w/h are not multiples of 4.
   */
  renderI420(s: LookSettings, opts: {profiles?: [Profile, Profile] | null; applyLook: boolean; out: [number, number]; seed?: number}): Uint8Array | null {
    const [w, h] = opts.out;
    if (w % 4 || h % 4) return null;
    this.render(s, {...opts, out: [1, 1]});
    const gl = this.gl;
    if (!this.yuv || this.yuv.w !== w || this.yuv.h !== h) {
      const mk = (tw: number, th: number): Target => {
        const tex = this.texture(); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, tw, th);
        const fbo = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        return {tex, fbo, w: tw, h: th};
      };
      this.yuv = {fit: mk(w, h), packed: mk(w / 4, h * 1.5), w, h};
    }
    const t4 = this.targets[4];
    this.pass('BLIT', this.yuv.fit, [t4.tex], {rect: this.fit(t4.w, t4.h, w, h), canvasSize: [w, h], flip: 0}, [w, h]);
    this.pass('I420', this.yuv.packed, [this.yuv.fit.tex], {dimX: w, dimY: h}, [w / 4, h * 1.5]);
    const out = new Uint8Array(w * h * 1.5);
    gl.readPixels(0, 0, w / 4, h * 1.5, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  dispose() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
