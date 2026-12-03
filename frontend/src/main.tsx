import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import {LookRenderer} from './engine/renderer';
import {ACCEPT, loadAsset, seek as seekVideo} from './engine/media';
import {exportImage, exportVideo, outputSize, proResAllowed, type Codec, type Resolution} from './engine/export';
import {defaults, MAX_DURATION, type Asset, type LookSettings as Settings} from './engine/types';
import {forget, remaining, save, saved, verify, type Access} from './access';

type View = 'slider' | 'parallel' | 'original' | 'processed';
const labels: Record<keyof Settings, string> = {exposure:'Exposición',temperature:'Temperatura',tint:'Matiz',contrast:'Contraste',highlights:'Altas luces',shadows:'Sombras',whites:'Blancos',blacks:'Negros',saturation:'Saturación',strength:'Intensidad del look',sharpen:'Nitidez',denoise:'Reducción de ruido',grain:'Grano'};
const colorKeys: (keyof Settings)[] = ['exposure','temperature','tint','contrast','highlights','shadows','whites','blacks','saturation','strength'];
const detailKeys: (keyof Settings)[] = ['sharpen','denoise','grain'];
const unipolar = (k: keyof Settings) => ['strength','sharpen','denoise','grain'].includes(k);
const range = (k: keyof Settings) => ({min: unipolar(k) ? 0 : k === 'exposure' ? -2 : -100, max: k === 'exposure' ? 2 : 100, step: k === 'exposure' ? .1 : 1});
const clamp = (x: number) => Math.max(0, Math.min(100, x));
const clock = (t: number) => `${String(Math.floor(t/3600)).padStart(2,'0')}:${String(Math.floor(t/60)%60).padStart(2,'0')}:${String(Math.floor(t)%60).padStart(2,'0')}:${String(Math.floor((t%1)*25)).padStart(2,'0')}`;
const shortTime = (t: number) => `${String(Math.floor(t/60)).padStart(2,'0')}:${String(Math.floor(t)%60).padStart(2,'0')}`;
const PREVIEW_WIDTH = 1280;

function Landscape({warm=false}:{warm?:boolean}) {
 const colors=warm?['#9b9a9d','#b8aaa1','#79716e','#9e9180','#b99a80','#393944']:['#8299a7','#a6b2af','#76817d','#969782','#aaa189','#444b4a'];
 return <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id={warm?'warm-sky':'cool-sky'} x2="0" y2="1"><stop stopColor={colors[0]}/><stop offset="1" stopColor={colors[1]}/></linearGradient></defs><path fill={`url(#${warm?'warm-sky':'cool-sky'})`} d="M0 0H1600V900H0Z"/><path fill={colors[2]} d="M0 570 200 310 375 435 575 165 920 540 1100 220 1380 440 1600 300V900H0Z"/><path fill={colors[3]} d="M0 600 250 425 450 555 740 390 1000 530 1310 400 1600 565V900H0Z"/><path fill={colors[4]} d="M0 600 1600 580V900H0Z"/><path fill={colors[5]} d="M760 585H825L1330 900H275Z"/><path fill="#e5d2aa" d="M790 585H796L815 900H765Z"/><path fill="#fff1d0" d="M791 585H794V900H787Z"/></svg>;
}

function capabilities() {
 const c = document.createElement('canvas');
 const webgl = !!c.getContext('webgl2');
 const webcodecs = typeof (window as any).VideoEncoder === 'function' && typeof (window as any).VideoDecoder === 'function';
 return {webgl, webcodecs, cores: navigator.hardwareConcurrency || 0};
}

function App({access}:{access:Access}) {
 const [reference,setReference]=useState<Asset|null>(null);
 const [target,setTarget]=useState<Asset|null>(null);
 const [settings,setSettings]=useState<Settings>(defaults);
 const [view,setView]=useState<View>('slider');
 const [controlTab,setControlTab]=useState('color');
 const [split,setSplit]=useState(50);
 const [time,setTime]=useState(0);
 const [playing,setPlaying]=useState(false);
 const [applied,setApplied]=useState(false);
 const [analyzed,setAnalyzed]=useState(false);
 const [status,setStatus]=useState('Carga una referencia y tu material para comenzar.');
 const [error,setError]=useState(false);
 const [uploading,setUploading]=useState(false);
 const [previewBusy,setPreviewBusy]=useState(false);
 const [modal,setModal]=useState<'project'|'presets'|'export'|'settings'|null>(null);
 const [resolution,setResolution]=useState<Resolution>('original');
 const [codec,setCodec]=useState<Codec>('h264');
 const [jobStatus,setJobStatus]=useState('');
 const [progress,setProgress]=useState(0);
 const [result,setResult]=useState<{url:string;filename:string}|null>(null);
 const caps=useMemo(capabilities,[]);
 const referenceInput=useRef<HTMLInputElement>(null);
 const targetInput=useRef<HTMLInputElement>(null);
 const presetInput=useRef<HTMLInputElement>(null);
 const viewer=useRef<HTMLDivElement>(null);
 const videoRef=useRef<HTMLVideoElement>(null);
 const originalCanvas=useRef<HTMLCanvasElement>(null);
 const processedCanvas=useRef<HTMLCanvasElement>(null);
 const renderer=useRef<LookRenderer|null>(null);
 const abortRef=useRef<AbortController|null>(null);
 const seekGeneration=useRef(0);
 const exporting=jobStatus==='Procesando';
 const duration=target?.video?target.duration:0;
 const report=reference?.report;

 useEffect(()=>{
  if(!caps.webgl){setError(true);setStatus('Tu navegador no tiene WebGL2. Abre la app en Chrome o Edge actualizados.');return}
  try{renderer.current=new LookRenderer(processedCanvas.current!)}catch(e){setError(true);setStatus(String(e))}
  return()=>renderer.current?.dispose();
 },[]);
 useEffect(()=>()=>{[reference,target].forEach(a=>{if(a)URL.revokeObjectURL(a.url)})},[]);

 // Paint both comparison layers from the current source frame (all on this machine's GPU).
 const draw=useCallback(()=>{
  const r=renderer.current,o=originalCanvas.current;if(!r||!o||!target)return;
  const v=videoRef.current;
  const src:CanvasImageSource&TexImageSource|undefined=target.video?(v&&v.readyState>=2?v:undefined):target.bitmap;
  if(!src)return;
  const w=Math.min(PREVIEW_WIDTH,target.width),h=Math.round(target.height*w/target.width);
  if(o.width!==w)o.width=w;if(o.height!==h)o.height=h;
  o.getContext('2d')!.drawImage(src,0,0,w,h);
  r.setSource(src,target.width,target.height);
  const now=target.video&&v?v.currentTime:0;
  r.render(applied?settings:defaults,{profiles:reference?[reference.profile,target.profile]:null,applyLook:applied,workWidth:PREVIEW_WIDTH,seed:Math.round(now*(target.fps||25))});
 },[target,reference,settings,applied]);

 useEffect(()=>{draw()},[draw]);

 // Scrub: seek the hidden video, then paint.
 useEffect(()=>{
  const v=videoRef.current;if(!target?.video||!v){setPreviewBusy(false);return}if(playing)return;
  const gen=++seekGeneration.current;setPreviewBusy(true);
  seekVideo(v,time).then(()=>{if(gen===seekGeneration.current){draw();setPreviewBusy(false)}});
 },[time,target,playing]);

 // Real-time playback with audio; each decoded frame goes through the shader.
 useEffect(()=>{
  const v=videoRef.current;if(!playing||!v||!target?.video)return;
  let alive=true,handle=0;
  const rvfc=(v as any).requestVideoFrameCallback?.bind(v);
  const tick=()=>{if(!alive)return;draw();setTime(v.currentTime);handle=rvfc?rvfc(tick):requestAnimationFrame(tick)};
  v.muted=false;
  v.play().then(()=>{handle=rvfc?rvfc(tick):requestAnimationFrame(tick)}).catch(e=>{setPlaying(false);setError(true);setStatus(String(e))});
  const end=()=>{setPlaying(false);setTime(Math.max(0,duration-.04))};
  v.addEventListener('ended',end);
  return()=>{alive=false;v.pause();v.removeEventListener('ended',end);if(rvfc)(v as any).cancelVideoFrameCallback?.(handle);else cancelAnimationFrame(handle)};
 },[playing,target,draw,duration]);

 async function upload(file:File,kind:'reference'|'target'){
  setPlaying(false);setUploading(true);setError(false);setStatus(`Cargando y analizando ${kind==='reference'?'referencia':'material'}…`);
  try{
   const asset=await loadAsset(file,setStatus);
   if(kind==='reference'){if(reference)URL.revokeObjectURL(reference.url);setReference(asset);setAnalyzed(true);setApplied(false)}
   else{if(target)URL.revokeObjectURL(target.url);setTarget(asset);setTime(0);setApplied(false);setJobStatus('');setResult(null)}
   setStatus(asset.video?`${asset.name} · ${asset.duration.toFixed(2)} s · máximo ${MAX_DURATION} s${asset.proxy?' · convertido a proxy H.264 en tu equipo':''}`:asset.name);
   setModal(null);
  }catch(e){setError(true);setStatus(e instanceof Error?e.message:String(e))}
  finally{setUploading(false)}
 }

 async function render(){
  if(!target)return;
  setPlaying(false);setError(false);setProgress(0);setJobStatus('Procesando');setStatus('Exportando en este equipo…');
  if(result){URL.revokeObjectURL(result.url);setResult(null)}
  const abort=new AbortController();abortRef.current=abort;
  const opts={settings:{...settings,strength:applied?settings.strength:0},applyLook:applied&&!!reference,profiles:reference?[reference.profile,target.profile] as [typeof target.profile,typeof target.profile]:null,resolution,codec};
  try{
   const out=target.video
    ?await exportVideo(target,opts,(p,phase)=>{const pc=Math.round(p*100);setProgress(pc);setStatus(`${phase} · ${pc}%`)},abort.signal)
    :await exportImage(target,opts);
   setResult({url:URL.createObjectURL(out.blob),filename:out.filename});setProgress(100);setJobStatus('Listo');
   setStatus(out.warning?`Exportación lista. ${out.warning}`:'Exportación lista. Ya puedes descargar el resultado.');setError(false);
  }catch(e){
   const msg=e instanceof Error?e.message:String(e);
   if(msg==='Cancelado'){setJobStatus('Cancelado');setStatus('Exportación cancelada.')}
   else{setJobStatus('Error');setError(true);setStatus('Error: '+msg)}
  }finally{abortRef.current=null}
 }
 function clone(){if(!target||!reference)return;setPlaying(false);setApplied(true);setError(false);setStatus('Estética aplicada. Ajusta los controles y compara el resultado.')}
 function reset(){setPlaying(false);setSettings({...defaults,strength:85});setApplied(false);setStatus('Ajustes restablecidos.')}
 function savePreset(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,name:'Look personalizado',settings},null,2)],{type:'application/json'}));a.download='look-clone-preset.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
 async function loadPreset(file:File){try{const d=JSON.parse(await file.text());if(!d.settings)throw Error('El archivo no contiene ajustes');const next={...defaults};for(const k of Object.keys(next) as (keyof Settings)[]){if(d.settings[k]===undefined)continue;const n=d.settings[k];const {min,max}=range(k);if(typeof n!=='number'||!Number.isFinite(n)||n<min||n>max)throw Error(`Valor inválido: ${labels[k]}`);next[k]=n}setSettings(next);setApplied(true);setStatus('Ajustes cargados. La referencia se selecciona por separado.');setError(false);setModal(null)}catch(e){setError(true);setStatus(e instanceof Error?e.message:String(e))}}
 function seek(t:number){setPlaying(false);setTime(Math.min(Math.max(0,duration-.04),Math.max(0,t)))}
 function moveSplit(e:React.PointerEvent){const rect=viewer.current!.getBoundingClientRect();setSplit(clamp((e.clientX-rect.left)/rect.width*100))}
 function control(k:keyof Settings){
  const {min,max,step}=range(k);const v=settings[k];
  const pos=(v-min)/(max-min)*100,zero=(0-min)/(max-min)*100;
  const fill=unipolar(k)?`linear-gradient(90deg,var(--ui) ${pos}%,var(--ln2) ${pos}%)`:`linear-gradient(90deg,var(--ln2) ${Math.min(pos,zero)}%,var(--ui) ${Math.min(pos,zero)}%,var(--ui) ${Math.max(pos,zero)}%,var(--ln2) ${Math.max(pos,zero)}%)`;
  return <label className="control" key={k}><span>{labels[k]}<output>{v>0&&!unipolar(k)?'+':''}{v}{k==='exposure'?' EV':''}</output></span><input aria-label={labels[k]} type="range" min={min} max={max} step={step} value={v} style={{background:fill}} onDoubleClick={()=>{setSettings({...settings,[k]:defaults[k]})}} onChange={e=>{setPlaying(false);setSettings({...settings,[k]:+e.target.value});if(target)setApplied(true)}}/></label>;
 }
 const metrics=report?[
  {name:'Colorimetría',value:clamp(Math.hypot(report['a media'],report['b media'])*1.5),text:`a ${report['a media']} · b ${report['b media']}`},
  {name:'Contraste',value:clamp(report['Contraste L']*3),text:`${report['Contraste L']} · σ L`},
  {name:'Luminosidad',value:clamp(report['L media']),text:`${report['L media']} · L*`},
  {name:'Nitidez',value:clamp(Math.log10(1+report['Nitidez Laplaciano'])*25),text:`${report['Nitidez Laplaciano']} · Laplaciano`},
  {name:'Ruido / textura',value:clamp(report['Ruido estimado']*8),text:`${report['Ruido estimado']} · estimado`}
 ]:[];
 const ticks=[0,.25,.5,.75,1];
 const proresOk=!target?.video||proResAllowed(target,resolution);
 const [ow,oh]=target?outputSize(target,resolution):[0,0];
 const engineOk=caps.webgl&&caps.webcodecs;

 return <div className="app">
  <input ref={referenceInput} className="file-input" type="file" aria-label="Cargar referencia de imagen o video" accept={ACCEPT} onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)upload(f,'reference')}}/>
  <input ref={targetInput} className="file-input" type="file" aria-label={`Cargar material de hasta ${MAX_DURATION} segundos`} accept={ACCEPT} onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)upload(f,'target')}}/>
  <input ref={presetInput} className="file-input" type="file" accept=".json" aria-label="Cargar ajustes JSON" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)loadPreset(f)}}/>
  <video ref={videoRef} className="hidden-video" src={target?.video?target.url:undefined} preload="auto" playsInline muted onLoadedData={()=>draw()}/>

  <header className="topbar">
   <div className="brand">LOOK CLONE STUDIO<small>V2</small></div>
   <nav aria-label="Menú principal"><button className="chip" onClick={()=>setModal('project')}>Proyecto</button><button className="chip" onClick={()=>setModal('presets')}>Presets</button><button className="chip" onClick={()=>setModal('settings')}>Ajustes</button></nav>
   <div className="sp"/>
   <span className={'key-chip'+(access.expires-Date.now()<864e5?' soon':'')} title={'Clave '+access.id+' · vence '+new Date(access.expires).toLocaleString('es-CL')}>CLAVE · {remaining(access.expires-Date.now())}</span>
   <span className={'engine'+(engineOk?'':' warn')}><i className={'dot '+(engineOk?'ok':'warn')}/>{engineOk?'MOTOR LOCAL · GPU':'MOTOR LIMITADO'}</span>
   <button className="btn pri export-top" disabled={!target||uploading} onClick={()=>{setPlaying(false);setModal('export')}}>Exportar <span aria-hidden="true">↗</span></button>
  </header>

  <main className="workspace">
   <aside className="col reference-panel">
    <div className="h">Referencia</div>
    <div className="pad">
     <div className="reference-image">{reference?<img src={reference.video?reference.thumbs[0]:reference.url} alt="Referencia estética"/>:<><Landscape warm/><span className="sample-tag">EJEMPLO</span></>}</div>
     <button className="btn reference-load" disabled={uploading} onClick={()=>referenceInput.current?.click()}>Imagen / Video <span aria-hidden="true">＋</span></button>
     {reference&&<p className="file-name" title={reference.name}>{reference.name}</p>}
    </div>
    <div className="h dna-heading">Look DNA<span className={analyzed?'tag on':'tag'}>{analyzed?'ANALIZADO':'SIN ANALIZAR'}</span></div>
    <div className="pad grow">
     <div className="palette" aria-label="Paleta de colores de referencia">{(reference?.palette||['#363f42','#636c60','#969071','#bda36e','#dcd0ad']).map((c,i)=><span key={i} style={{background:c}} title={reference?c:'Paleta de ejemplo'}/>)}</div>
     {analyzed&&report?metrics.map(m=><div className="dna-metric" key={m.name} title={m.text}><span>{m.name}<small>{m.name==='Luminosidad'?Math.round(m.value)+'%':m.text.split(' · ')[0]}</small></span><div className="meter"><i style={{width:m.value+'%'}}/></div></div>):['Colorimetría','Contraste','Luminosidad','Nitidez','Grano','Ruido'].map(name=><div className="dna-metric empty-metric" key={name}><span>{name}<small>—</small></span><div className="meter"/></div>)}
     <p className="dna-note">{analyzed?'Nitidez y ruido son estimaciones. Grano y textura no se identifican por separado.':'Carga una referencia para analizar su estética.'}</p>
     <button className="btn pri analyze" disabled={!reference||uploading} onClick={()=>{setAnalyzed(true);setError(false);setStatus('Referencia analizada. Pulsa Clonar estética para aplicar su look.')}}>Analizar look</button>
    </div>
   </aside>

   <section className="center-panel" aria-label="Comparador y timeline">
    <div className="mon">
     <div className="monh">
      <div className="seg sm" role="tablist" aria-label="Modo de comparación">{([['slider','SLIDER'],['parallel','PARALELO'],['original','ORIGINAL'],['processed','PROCESADO']] as const).map(([v,label])=><button role="tab" aria-selected={view===v} className={view===v?'on':''} key={v} onClick={()=>setView(v)}>{label}</button>)}</div>
      <span className="lbl">{target?`${target.width}×${target.height}${target.video?` · ${target.fps.toFixed(2)} fps`:''}`:'AJUSTAR · 16:9'}</span>
     </div>
     <div className={'viewer view-'+view} ref={viewer}>
      <div className={'layer original-layer'+(target?'':' off')}><canvas ref={originalCanvas} aria-label="Material original"/></div>
      <div className={'layer processed-layer'+(target?'':' off')} style={view==='slider'?{clipPath:`inset(0 0 0 ${split}%)`}:undefined}><canvas ref={processedCanvas} aria-label="Material procesado"/></div>
      {!target&&<><div className="sample-scene"><Landscape/></div><div className="sample-scene" style={{clipPath:`inset(0 0 0 ${view==='original'?100:view==='processed'?0:split}%)`}}><Landscape warm/></div><div className="empty-view"><button className="btn pri" disabled={uploading||!caps.webgl} onClick={()=>targetInput.current?.click()}>＋ Cargar video o imagen</button><p>Hasta {MAX_DURATION} segundos · Se procesa en tu equipo, nada se sube</p></div></>}
      {view!=='processed'&&<span className="frame-label original-label">ORIGINAL</span>}
      {view!=='original'&&<span className={'frame-label processed-label'+(target&&!applied?' idle':'')}>{target&&!applied?'SIN APLICAR':'PROCESADO'}</span>}
      {view==='slider'&&<div className="split-line" style={{left:split+'%'}}><button className="split-handle" aria-label="Deslizar comparación" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);moveSplit(e)}} onPointerMove={e=>{if(e.buttons===1)moveSplit(e)}} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setSplit(s=>clamp(s+(e.key==='ArrowLeft'?-2:2)))}}}>↔</button></div>}
      {previewBusy&&!playing&&<span className="preview-busy">ACTUALIZANDO…</span>}
     </div>
     <div className="transport"><button className="play" aria-label={playing?'Pausar vista previa':'Reproducir vista previa'} disabled={!target?.video||uploading} onClick={()=>{if(time>=duration-.05)setTime(0);setPlaying(!playing)}}>{playing?'❚❚':'▶'}</button><span className="timecode">{clock(time)}</span><span className="preview-type">PREVIEW {target?.video?'· TIEMPO REAL':''}</span><button className="replace-material" disabled={uploading} onClick={()=>targetInput.current?.click()}>{target?'CAMBIAR MATERIAL':'CARGAR MATERIAL'}</button></div>
    </div>
    <div className="timeline">
     <div className="timeline-info"><span className="h" title={target?.name}>{target?.name||'Material original'}</span><span>{target?.video?`${duration.toFixed(2)} s / ${MAX_DURATION} s`:`VIDEO / IMAGEN · MÁX. ${MAX_DURATION} S`}</span></div>
     <div className="timeline-ticks">{ticks.map(t=><span key={t}>{shortTime(t*(duration||MAX_DURATION))}</span>)}</div>
     <div className="timeline-track"><div className="filmstrip">{Array.from({length:12},(_,i)=><div key={i}>{target?<img src={target.thumbs[target.video?i:0]} alt=""/>:<Landscape warm/>}</div>)}</div><span className="playhead" style={{left:(duration?time/duration*100:0)+'%'}}/><input aria-label="Posición del video" type="range" min="0" max={Math.max(0,duration-.04)} step="0.04" disabled={!target?.video} value={time} onChange={e=>seek(+e.target.value)}/></div>
    </div>
    <div className={'status-line'+(error?' has-error':'')} role="status" aria-live="polite"><span className={uploading||previewBusy||exporting?'dot warn busy':error?'dot bad':'dot ok'}/>{status}{jobStatus==='Listo'&&result&&<a href={result.url} download={result.filename}>DESCARGAR ↗</a>}</div>
   </section>

   <aside className="col controls-panel">
    <div className="h">Controles</div>
    <div className="pad"><div className="seg" role="tablist" aria-label="Controles de estética">{['color','detalle','auto'].map(tab=><button role="tab" aria-selected={controlTab===tab} className={controlTab===tab?'on':''} key={tab} onClick={()=>setControlTab(tab)}>{tab.toUpperCase()}</button>)}</div></div>
    <div className="control-body pad">{controlTab==='color'&&colorKeys.map(control)}{controlTab==='detalle'&&<><p className="control-intro">Ajusta la textura sin cambiar la geometría de tu material.</p>{detailKeys.map(control)}<p className="control-note">La nitidez refuerza bordes; no recupera detalles que no existen.</p></>}{controlTab==='auto'&&<><div className="auto-card"><span>ADAPTAR REFERENCIA</span><p>Transfiere color y contraste con el perfil analizado.</p><button className="btn" disabled={!target||!reference||uploading} onClick={clone}>Aplicar look</button></div><div className="auto-card"><span>DETALLE SUAVE</span><p>Reducción de ruido y nitidez moderadas. Puedes afinarlas en Detalle.</p><button className="btn" disabled={!target||uploading} onClick={()=>{setSettings(s=>({...s,denoise:15,sharpen:15}));setApplied(true);setStatus('Detalle suave aplicado. Revisa el resultado en el comparador.')}}>Mejorar detalle</button></div></>}
    </div>
    <div className="control-actions pad"><button className="btn pri" disabled={!target||!reference||uploading} onClick={clone}>Clonar estética</button><button className="btn" onClick={reset}>Restablecer</button></div>
   </aside>
  </main>
  <footer><span className="mono">{caps.webgl?'COLOR · WebGL2':'SIN WebGL2'} · {caps.webcodecs?'CODIFICACIÓN · WebCodecs':'SIN WebCodecs'}{caps.cores?` · ${caps.cores} HILOS`:''}</span><span className="mono">LOOK CLONE STUDIO V2.0</span></footer>

  {modal&&<div className="ov" onClick={()=>{if(!exporting)setModal(null)}}><section className="modal" role="dialog" aria-modal="true" aria-label={modal==='export'?'Exportar resultado':modal==='project'?'Proyecto':modal==='presets'?'Presets':'Ajustes'} onClick={e=>e.stopPropagation()}><h2>{modal==='export'?'Exportar resultado':modal==='project'?'Proyecto':modal==='presets'?'Presets':'Ajustes'}<button aria-label="Cerrar" disabled={exporting} onClick={()=>setModal(null)}>×</button></h2><div className="mb">
   {modal==='project'&&<><p className="hint">Carga una referencia y el material al que quieres aplicar su estética.</p><button className="btn" disabled={uploading} onClick={()=>referenceInput.current?.click()}>Cargar referencia · Imagen / Video</button><button className="btn pri" disabled={uploading} onClick={()=>targetInput.current?.click()}>Cargar material · Máximo {MAX_DURATION} segundos</button><p className="hint small">Las imágenes y los videos se procesan en este equipo, dentro del navegador. No se suben a ningún servidor.</p></>}
   {modal==='presets'&&<><p className="hint">Guarda tus controles para reutilizarlos. La imagen o el video de referencia se carga por separado.</p><button className="btn pri" onClick={savePreset}>Guardar ajustes JSON</button><button className="btn" onClick={()=>presetInput.current?.click()}>Cargar ajustes JSON</button></>}
   {modal==='settings'&&<><div className="spec"><span>Color</span><b>GPU · WebGL2 · {caps.webgl?'disponible':'no disponible'}</b></div><div className="spec"><span>Codificación</span><b>WebCodecs · {caps.webcodecs?'disponible':'no disponible'}</b></div><div className="spec"><span>Duración máx.</span><b>{MAX_DURATION} s por video</b></div><p className="hint">Todo corre en el navegador del equipo que abre la app: el color en la GPU y la exportación con el codificador del equipo (NVENC, Quick Sync o AMF cuando eliges GPU). AVI, MXF y ProRes de entrada se convierten primero a un proxy H.264 local.</p><p className="hint small">El comparador reproduce en tiempo real con audio. La exportación conserva el FPS del video y el audio en AAC 320 kb/s. Usa Chrome o Edge para mejor compatibilidad.</p></>}
   {modal==='export'&&<><p className="mono file-line">{target?.name}</p>{target?.video&&<><div><div className="lab">Resolución<span>{ow}×{oh}</span></div><div className="seg">{([['original','Original'],['1080','Full HD'],['4k','4K UHD']] as const).map(([v,l])=><button key={v} className={resolution===v?'on':''} disabled={exporting} onClick={()=>setResolution(v)}>{l}</button>)}</div></div><div><div className="lab">Formato</div><div className="seg">{([['h264','H.264 · CPU'],['gpu','H.264 · GPU'],['prores','ProRes HQ · MOV']] as const).map(([v,l])=><button key={v} className={codec===v?'on':''} disabled={exporting||(v==='prores'&&!proresOk)} title={v==='prores'&&!proresOk?'Clip demasiado pesado para ProRes en el navegador':''} onClick={()=>setCodec(v)}>{l}</button>)}</div>{codec==='prores'&&<p className="hint small">ProRes se codifica con ffmpeg dentro del navegador: es más lento y la primera vez descarga ~30 MB.</p>}{!proresOk&&<p className="hint small">ProRes no disponible para este clip a esta resolución (superaría 1,4 GB). Prueba Full HD o un clip más corto.</p>}</div></>}{!target?.video&&<p className="hint">Imagen PNG · Resolución original</p>}{!applied&&<p className="hint small">El look de referencia todavía no está aplicado. Exportarás con tus ajustes actuales.</p>}{exporting?<><div className="progress"><i style={{width:progress+'%'}}/></div><p className="mono">Procesando · {progress}%</p><button className="btn" onClick={()=>abortRef.current?.abort()}>Cancelar exportación</button></>:<button className="btn pri" disabled={uploading||(codec==='prores'&&!!target?.video&&!proresOk)} onClick={render}>Exportar {target?.video?'video':'PNG'}</button>}{jobStatus==='Listo'&&result&&<a className="download-result" href={result.url} download={result.filename}>Descargar {result.filename} ↗</a>}<p className={error?'hint small has-error':'hint small'}>{status}</p></>}
  </div></section></div>}
 </div>;
}

function Gate() {
 const [access,setAccess]=useState<Access|null>(null);
 const [checking,setChecking]=useState(true);
 const [input,setInput]=useState('');
 const [message,setMessage]=useState('');
 const [busy,setBusy]=useState(false);
 const [,tick]=useState(0);
 useEffect(()=>{
  const url=new URL(location.href);const fromUrl=url.searchParams.get('clave');
  if(fromUrl){url.searchParams.delete('clave');history.replaceState(null,'',url.pathname+url.search+url.hash)}
  const candidate=fromUrl||saved();
  if(!candidate){setChecking(false);return}
  verify(candidate).then(a=>{save(candidate);setAccess(a)}).catch(e=>{forget();setMessage(e instanceof Error?e.message:String(e))}).finally(()=>setChecking(false));
 },[]);
 // Al vencer en plena sesión, la app se bloquea.
 useEffect(()=>{
  if(!access)return;
  const t=setInterval(()=>{if(Date.now()>=access.expires){forget();setAccess(null);setMessage('Tu clave venció. Pide una nueva para seguir usando la app.')}else tick(x=>x+1)},30000);
  return()=>clearInterval(t);
 },[access]);
 async function submit(e:React.FormEvent){
  e.preventDefault();setBusy(true);setMessage('');
  try{const a=await verify(input);save(input);setAccess(a);setInput('')}
  catch(err){setMessage(err instanceof Error?err.message:String(err))}
  finally{setBusy(false)}
 }
 if(access)return <App access={access}/>;
 return <div className="gate">
  <div className="gate-bg" aria-hidden="true"><Landscape/><div className="gate-split"><Landscape warm/></div></div>
  <form className="gate-card" onSubmit={submit}>
   <div className="brand">LOOK CLONE STUDIO<small>V2</small></div>
   <p className="gate-lead">Clona la estética de una referencia sobre tu material. Todo se procesa en tu equipo.</p>
   {checking?<p className="mono gate-check"><i className="dot warn busy"/> VERIFICANDO ACCESO…</p>:<>
    <label className="lab" htmlFor="clave">Clave de acceso<span>válida por 3 días</span></label>
    <input id="clave" className="gate-input mono" autoFocus autoComplete="off" spellCheck={false} placeholder="LCS-…" value={input} onChange={e=>setInput(e.target.value)} disabled={busy}/>
    <button className="btn pri" type="submit" disabled={busy||!input.trim()}>{busy?'Verificando…':'Entrar'}</button>
    <p className={'gate-msg'+(message?' on':'')} role="alert">{message||' '}</p>
   </>}
  </form>
 </div>;
}
createRoot(document.getElementById('root')!).render(<Gate/>);
