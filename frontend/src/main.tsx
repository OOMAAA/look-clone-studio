import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import {AccessError, createApiClient, readApiJson} from './api-client.js';

const defaults = {exposure:0, temperature:0, tint:0, contrast:0, highlights:0, shadows:0, whites:0, blacks:0, saturation:0, strength:85, sharpen:0, denoise:0, grain:0};
type Settings = typeof defaults;
type Asset = {id:string; name:string; video:boolean; duration:number; report:Record<string,number>; palette?:string[]};
type View = 'slider'|'parallel'|'original'|'processed';
const labels:Record<keyof Settings,string> = {exposure:'Exposición',temperature:'Temperatura',tint:'Matiz',contrast:'Contraste',highlights:'Altas luces',shadows:'Sombras',whites:'Blancos',blacks:'Negros',saturation:'Saturación',strength:'Intensidad del look',sharpen:'Nitidez',denoise:'Reducción de ruido',grain:'Grano'};
const colorKeys:(keyof Settings)[] = ['exposure','temperature','tint','contrast','highlights','shadows','whites','blacks','saturation','strength'];
const detailKeys:(keyof Settings)[] = ['sharpen','denoise','grain'];
const clamp=(x:number)=>Math.max(0,Math.min(100,x));
const clock=(t:number)=>`${String(Math.floor(t/3600)).padStart(2,'0')}:${String(Math.floor(t/60)%60).padStart(2,'0')}:${String(Math.floor(t)%60).padStart(2,'0')}:${String(Math.floor((t%1)*25)).padStart(2,'0')}`;
const shortTime=(t:number)=>`${String(Math.floor(t/60)).padStart(2,'0')}:${String(Math.floor(t)%60).padStart(2,'0')}`;

function Landscape({warm=false}:{warm?:boolean}) {
 const colors=warm?['#9b9a9d','#b8aaa1','#79716e','#9e9180','#b99a80','#393944']:['#8299a7','#a6b2af','#76817d','#969782','#aaa189','#444b4a'];
 return <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id={warm?'warm-sky':'cool-sky'} x2="0" y2="1"><stop stopColor={colors[0]}/><stop offset="1" stopColor={colors[1]}/></linearGradient></defs><path fill={`url(#${warm?'warm-sky':'cool-sky'})`} d="M0 0H1600V900H0Z"/><path fill={colors[2]} d="M0 570 200 310 375 435 575 165 920 540 1100 220 1380 440 1600 300V900H0Z"/><path fill={colors[3]} d="M0 600 250 425 450 555 740 390 1000 530 1310 400 1600 565V900H0Z"/><path fill={colors[4]} d="M0 600 1600 580V900H0Z"/><path fill={colors[5]} d="M760 585H825L1330 900H275Z"/><path fill="#e5d2aa" d="M790 585H796L815 900H765Z"/><path fill="#fff1d0" d="M791 585H794V900H787Z"/></svg>;
}

function App() {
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
 const [frames,setFrames]=useState({original:'',processed:''});
 const [status,setStatus]=useState('Carga una referencia y tu material para comenzar.');
 const [error,setError]=useState(false);
 const [uploading,setUploading]=useState(false);
 const [previewBusy,setPreviewBusy]=useState(false);
 const [modal,setModal]=useState<'project'|'presets'|'export'|'settings'|null>(null);
 const [resolution,setResolution]=useState('original');
 const [codec,setCodec]=useState('h264');
 const [job,setJob]=useState('');
 const [jobStatus,setJobStatus]=useState('');
 const [progress,setProgress]=useState(0);
 const [health,setHealth]=useState<any>(null);
 const [accessRequired,setAccessRequired]=useState(false);
 const [accessLink,setAccessLink]=useState('');
 const [accessBusy,setAccessBusy]=useState(false);
 const [accessMessage,setAccessMessage]=useState('');
 const referenceInput=useRef<HTMLInputElement>(null);
 const targetInput=useRef<HTMLInputElement>(null);
 const presetInput=useRef<HTMLInputElement>(null);
 const viewer=useRef<HTMLDivElement>(null);
 const frameUrls=useRef({original:'',processed:''});
 const previewGeneration=useRef(0);
 const exporting=!!job&& !['Listo','Cancelado','Error'].includes(jobStatus);
 const duration=target?.video?target.duration:0;
 const report=reference?.report;

 const apiRef=useRef<ReturnType<typeof createApiClient>|null>(null);
 if(!apiRef.current)apiRef.current=createApiClient({
  readAccess:()=>{const access=new URL(window.location.href).searchParams.get('access');if(access)return access;try{return sessionStorage.getItem('look-invitation')}catch{return null}},
  onAccessRequired:()=>{setAccessRequired(true);setPlaying(false);setHealth(null)},
  onAuthorized:(token:string)=>{
   try{sessionStorage.setItem('look-invitation',token)}catch{}
   const url=new URL(window.location.href);url.searchParams.set('access',token);
   window.history.replaceState(null,'',url.pathname+url.search+url.hash);
   setAccessRequired(false);
  }
 });
 const api=apiRef.current;

 useEffect(()=>{
  let alive=true;
  async function connect(){
   const access=new URL(window.location.href).searchParams.get('access');
   if(access)await api.authorize(access);
   const data=await readApiJson(await api.request('/api/health'));
   if(alive)setHealth(data);
  }
  connect().catch(e=>{if(alive){setError(true);setStatus(e instanceof Error?e.message:String(e))}});
  return()=>{alive=false;Object.values(frameUrls.current).forEach(u=>{if(u)URL.revokeObjectURL(u)})};
 },[]);

 async function enterInvitation(e:React.FormEvent){
  e.preventDefault();setAccessBusy(true);setAccessMessage('');
  try{
   let token=accessLink.trim();
   if(token.includes('://'))token=new URL(token).searchParams.get('access')||'';
   if(!/^[A-Za-z0-9_-]{32,256}$/.test(token))throw Error('Pega el enlace completo que recibiste, incluida su invitación.');
   await api.authorize(token);
   const data=await readApiJson(await api.request('/api/health'));setHealth(data);
   setAccessRequired(false);setAccessLink('');setError(false);setStatus('Acceso confirmado. Ya puedes cargar tu referencia y tu material.');
  }catch(e){setAccessRequired(true);setAccessMessage(e instanceof AccessError?'La invitación no es válida. Pide al propietario el enlace completo.':e instanceof Error?e.message:String(e))}
  finally{setAccessBusy(false)}
 }

 async function upload(file:File,kind:'reference'|'target') {
  setPlaying(false);setUploading(true);setError(false);setStatus(`Cargando y analizando ${kind==='reference'?'referencia':'material'}…`);
  try {
   const data=new FormData();data.append('file',file);
   const r=await api.request('/api/upload',{method:'POST',body:data});const asset=await readApiJson(r);
   if(kind==='reference'){setReference(asset);setAnalyzed(true);setApplied(false)}
   else {setTarget(asset);setTime(0);setApplied(false);setFrames({original:'',processed:''});setJob('');setJobStatus('')}
   setStatus(asset.video?`${asset.name} · ${asset.duration.toFixed(2)} s · máximo 120 s`:asset.name);
   setModal(null);
  }catch(e){setError(true);setStatus(e instanceof Error?e.message:String(e))}
  finally{setUploading(false)}
 }

 // Decode and swap both comparison frames together to keep the slider aligned.
 useEffect(()=>{
  if(!target)return;
  const controller=new AbortController();const generation=++previewGeneration.current;
  const timer=setTimeout(async()=>{
   setPreviewBusy(true);
   try {
    const requests=[api.request(`/api/frame/${target.id}?time=${time}`,{signal:controller.signal})];
    if(applied)requests.push(api.request('/api/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...settings,reference:reference?.id||'',target:target.id,time}),signal:controller.signal}));
    const responses=await Promise.all(requests);
    for(const r of responses)if(!r.ok)await readApiJson(r)
    const blobs=await Promise.all(responses.map(r=>r.blob()));
    if(controller.signal.aborted||generation!==previewGeneration.current)return;
    const next={original:URL.createObjectURL(blobs[0]),processed:blobs[1]?URL.createObjectURL(blobs[1]):''};
    const old=frameUrls.current;frameUrls.current=next;setFrames(next);
    Object.values(old).forEach(u=>{if(u)URL.revokeObjectURL(u)});
    setError(false);
   }catch(e){if(!controller.signal.aborted){setPlaying(false);setError(true);setStatus(e instanceof Error?e.message:String(e))}}
   finally{if(generation===previewGeneration.current)setPreviewBusy(false)}
  },playing?0:100);
  return()=>{clearTimeout(timer);controller.abort()};
 },[target,reference,time,settings,applied]);

 useEffect(()=>{
  if(!playing||!target?.video||previewBusy)return;
  const timer=setTimeout(()=>setTime(t=>{const next=t+.25;if(next>=Math.max(0,duration-.04)){setPlaying(false);return Math.max(0,duration-.04)}return next}),250);
  return()=>clearTimeout(timer);
 },[playing,previewBusy,frames,target,duration]);

 useEffect(()=>{
  if(!job||['Listo','Cancelado','Error'].includes(jobStatus))return;
  let alive=true;
  const timer=setInterval(async()=>{
   try{const r=await api.request('/api/job/'+job);const d=await readApiJson(r);if(!alive)return;setProgress(d.progress);setJobStatus(d.status.startsWith('Error')?'Error':d.status);setStatus(d.status==='Listo'?'Exportación lista. Ya puedes descargar el resultado.':`${d.status} · ${d.progress}%`);setError(d.status.startsWith('Error'))}
   catch(e){if(alive){setJobStatus('Error');setError(true);setStatus(String(e))}}
  },700);
  return()=>{alive=false;clearInterval(timer)};
 },[job,jobStatus]);

 async function render() {
  if(!target)return;
  setPlaying(false);setError(false);
  try {
   const r=await api.request('/api/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...settings,strength:applied?settings.strength:0,reference:applied?(reference?.id||''):'',target:target.id,time,resolution,codec})});
   const d=await readApiJson(r);
   setJob(d.id);setJobStatus('Procesando');setProgress(0);setStatus('Exportando…');
  }catch(e){setError(true);setStatus(e instanceof Error?e.message:String(e))}
 }
 function clone(){if(!target||!reference)return;setPlaying(false);setApplied(true);setError(false);setStatus('Estética aplicada. Ajusta los controles y compara el resultado.')}
 function reset(){setPlaying(false);setSettings({...defaults,strength:85});setApplied(false);setStatus('Ajustes restablecidos.')}
 function savePreset(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({version:1,name:'Look personalizado',settings},null,2)],{type:'application/json'}));a.download='look-clone-preset.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
 async function loadPreset(file:File){try{const d=JSON.parse(await file.text());if(!d.settings)throw Error('El archivo no contiene ajustes');const next={...defaults};for(const k of Object.keys(next) as (keyof Settings)[]){if(d.settings[k]===undefined)continue;const n=d.settings[k];const lo=['strength','sharpen','denoise','grain'].includes(k)?0:k==='exposure'?-2:-100;const hi=k==='exposure'?2:100;if(typeof n!=='number'||!Number.isFinite(n)||n<lo||n>hi)throw Error(`Valor inválido: ${labels[k]}`);next[k]=n}setSettings(next);setApplied(true);setStatus('Ajustes cargados. La referencia se selecciona por separado.');setError(false);setModal(null)}catch(e){setError(true);setStatus(String(e))}}
 function seek(t:number){setPlaying(false);setTime(Math.min(Math.max(0,duration-.04),Math.max(0,t)))}
 function moveSplit(e:React.PointerEvent){const rect=viewer.current!.getBoundingClientRect();setSplit(clamp((e.clientX-rect.left)/rect.width*100))}
 function control(k:keyof Settings){return <label className="control" key={k}><span>{labels[k]}<output>{settings[k]}{k==='exposure'?' EV':''}</output></span><input aria-label={labels[k]} type="range" min={['strength','sharpen','denoise','grain'].includes(k)?0:k==='exposure'?-2:-100} max={k==='exposure'?2:100} step={k==='exposure'?.1:1} value={settings[k]} onChange={e=>{setPlaying(false);setSettings({...settings,[k]:+e.target.value});if(target)setApplied(true)}}/></label>}
 const metrics=report?[
  {name:'Colorimetría',value:clamp(Math.hypot(report['a media'],report['b media'])*1.5),text:`a ${report['a media']} · b ${report['b media']}`},
  {name:'Contraste',value:clamp(report['Contraste L']*3),text:`${report['Contraste L']} · σ L`},
  {name:'Luminosidad',value:clamp(report['L media']),text:`${report['L media']} · L*`},
  {name:'Nitidez',value:clamp(Math.log10(1+report['Nitidez Laplaciano'])*25),text:`${report['Nitidez Laplaciano']} · Laplaciano`},
  {name:'Ruido / textura',value:clamp(report['Ruido estimado']*8),text:`${report['Ruido estimado']} · estimado`}
 ]:[];
 const ticks=[0,.25,.5,.75,1];

 return <div className="studio">
  {accessRequired&&<div className="modal-backdrop access-gate"><section className="dialog" role="dialog" aria-modal="true" aria-label="Acceso a la prueba privada">
   <h2>ACCESO A LA PRUEBA</h2><p>Esta versión de LOOK CLONE STUDIO es privada. Pega el enlace completo que recibiste por WhatsApp.</p>
   <form onSubmit={enterInvitation}><label>Enlace de invitación<input autoFocus type="text" value={accessLink} onChange={e=>setAccessLink(e.target.value)} placeholder="https://…/?access=…" autoComplete="off" disabled={accessBusy}/></label><button className="primary" type="submit" disabled={accessBusy||!accessLink.trim()}>{accessBusy?'Conectando…':'Entrar a la app'}</button></form>
   <p className="has-error" role="alert">{accessMessage}</p><p className="dialog-note">El propietario debe mantener el motor de video encendido.</p>
  </section></div>}
  <input ref={referenceInput} className="file-input" type="file" aria-label="Cargar referencia de imagen o video" accept=".png,.jpg,.jpeg,.webp,.tif,.tiff,.mp4,.mov,.mkv,.avi,.webm,.mxf" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)upload(f,'reference')}}/>
  <input ref={targetInput} className="file-input" type="file" aria-label="Cargar material de hasta 120 segundos" accept=".png,.jpg,.jpeg,.webp,.tif,.tiff,.mp4,.mov,.mkv,.avi,.webm,.mxf" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)upload(f,'target')}}/>
  <input ref={presetInput} className="file-input" type="file" accept=".json" aria-label="Cargar ajustes JSON" onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';if(f)loadPreset(f)}}/>
  <header className="topbar"><div className="brand"><span className="brand-mark"/>LOOK CLONE STUDIO</div><nav aria-label="Menú principal"><button onClick={()=>setModal('project')}>PROYECTO</button><button onClick={()=>setModal('presets')}>PRESETS</button><button onClick={()=>setModal('settings')}>AJUSTES</button></nav><button className="export-top primary" disabled={!target||uploading} onClick={()=>{setPlaying(false);setModal('export')}}>EXPORTAR <span>↗</span></button></header>
  <main className="workspace">
   <aside className="panel reference-panel">
    <h2>REFERENCIA</h2>
    <div className="reference-image">{reference?<img src={'/api/frame/'+reference.id} alt="Referencia estética"/>:<><Landscape warm/><span className="sample-tag">EJEMPLO</span></>}</div>
    <button className="secondary reference-load" disabled={uploading} onClick={()=>referenceInput.current?.click()}>Imagen / Video <span>＋</span></button>
    {reference&&<p className="file-name" title={reference.name}>{reference.name}</p>}
    <div className="dna-heading"><h2>LOOK DNA</h2><span>{analyzed?'ANALIZADO':'SIN ANALIZAR'}</span></div>
    <div className="palette" aria-label="Paleta de colores de referencia">{(reference?.palette||['#363f42','#636c60','#969071','#bda36e','#dcd0ad']).map((c,i)=><span key={i} style={{background:c}} title={reference?c:'Paleta de ejemplo'}/>)}</div>
    {analyzed&&report?metrics.map(m=><div className="dna-metric" key={m.name} title={m.text}><span>{m.name}<small>{m.name==='Luminosidad'?Math.round(m.value)+'%':''}</small></span><div className="meter"><i style={{width:m.value+'%'}}/></div></div>):['Colorimetría','Contraste','Luminosidad','Nitidez','Grano','Ruido'].map(name=><div className="dna-metric empty-metric" key={name}><span>{name}<small>—</small></span><div className="meter"/></div>)}
    <p className="dna-note">{analyzed?'Nitidez y ruido son estimaciones. Grano y textura no se identifican por separado.':'Carga una referencia para analizar su estética.'}</p>
    <button className="primary analyze" disabled={!reference||uploading} onClick={()=>{setAnalyzed(true);setError(false);setStatus('Referencia analizada. Pulsa Clonar estética para aplicar su look.')}}>ANALIZAR LOOK</button>
   </aside>

   <section className="center-panel" aria-label="Comparador y timeline">
    <div className="viewer-toolbar"><div role="tablist" aria-label="Modo de comparación">{([['slider','SLIDER'],['parallel','PARALELO'],['original','ORIGINAL'],['processed','PROCESADO']] as const).map(([v,label])=><button role="tab" aria-selected={view===v} key={v} onClick={()=>setView(v)}>{label}</button>)}</div><span>AJUSTAR · 16:9</span></div>
    <div className={'viewer view-'+view} ref={viewer}>
     {target? <>
      {view==='parallel'?<div className="parallel-frames"><div><img src={frames.original||`/api/frame/${target.id}?time=0`} alt="Material original"/></div><div><img src={frames.processed||frames.original||`/api/frame/${target.id}?time=0`} alt="Material procesado"/></div></div>:<>
       {view!=='processed'&&<img className="frame" src={frames.original||`/api/frame/${target.id}?time=0`} alt="Material original"/>}
       {(view==='processed'||view==='slider')&&<img className="frame processed-frame" src={frames.processed||frames.original||`/api/frame/${target.id}?time=0`} style={view==='slider'?{clipPath:`inset(0 0 0 ${split}%)`}:undefined} alt="Material procesado"/>}
      </>}
     </>:<><div className="sample-scene"><Landscape/></div><div className="sample-scene" style={{clipPath:`inset(0 0 0 ${view==='original'?100:view==='processed'?0:split}%)`}}><Landscape warm/></div><div className="empty-view"><button disabled={uploading} onClick={()=>targetInput.current?.click()}>＋ Cargar video o imagen</button><p>Hasta 120 segundos · Procesamiento local</p></div></>}
     {view!=='processed'&&<span className="frame-label original-label">ORIGINAL</span>}
     {view!=='original'&&<span className="frame-label processed-label">{target&&!applied?'SIN APLICAR':'PROCESADO'}</span>}
     {view==='slider'&&<div className="split-line" style={{left:split+'%'}}><button className="split-handle" aria-label="Deslizar comparación" onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);moveSplit(e)}} onPointerMove={e=>{if(e.buttons===1)moveSplit(e)}} onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();setSplit(s=>clamp(s+(e.key==='ArrowLeft'?-2:2)))}}}>↔</button></div>}
     {previewBusy&&<span className="preview-busy">ACTUALIZANDO…</span>}
    </div>
    <div className="transport"><button className="play" aria-label={playing?'Pausar vista previa':'Reproducir vista previa por fotogramas'} disabled={!target?.video||uploading} onClick={()=>{if(time>=duration-.04)setTime(0);setPlaying(!playing)}}>{playing?'Ⅱ':'▶'}</button><span className="timecode">{clock(time)}</span><span className="preview-type">PREVIEW {target?.video?'· FOTOGRAMAS':''}</span><button className="replace-material" disabled={uploading} onClick={()=>targetInput.current?.click()}>{target?'CAMBIAR MATERIAL':'CARGAR MATERIAL'}</button></div>
    <div className="timeline">
     <div className="timeline-info"><span title={target?.name}>{target?.name||'MATERIAL ORIGINAL'}</span><span>{target?.video?`${duration.toFixed(2)} s / 120 s`:'VIDEO / IMAGEN · MÁX. 120 S'}</span></div>
     <div className="timeline-ticks">{ticks.map(t=><span key={t}>{shortTime(t*(duration||120))}</span>)}</div>
     <div className="timeline-track"><div className="filmstrip">{Array.from({length:12},(_,i)=><div key={i}>{target?<img src={`/api/frame/${target.id}?time=${target.video?Math.min(duration-.04,duration*i/12):0}`} alt="" loading="lazy"/>:<Landscape warm/>}</div>)}</div><span className="playhead" style={{left:(duration?time/duration*100:0)+'%'}}/><input aria-label="Posición del video" type="range" min="0" max={Math.max(0,duration-.04)} step="0.04" disabled={!target?.video} value={time} onChange={e=>seek(+e.target.value)}/></div>
    </div>
    <div className={'status-line'+(error?' has-error':'')} role="status" aria-live="polite"><span className={uploading||previewBusy?'status-dot busy':'status-dot'}/>{status}{jobStatus==='Listo'&&<a href={'/api/download/'+job}>DESCARGAR ↗</a>}</div>
   </section>

   <aside className="panel controls-panel"><h2>CONTROLES</h2><div className="control-tabs" role="tablist" aria-label="Controles de estética">{['color','detalle','auto'].map(tab=><button role="tab" aria-selected={controlTab===tab} key={tab} onClick={()=>setControlTab(tab)}>{tab.toUpperCase()}</button>)}</div>
    <div className="control-body">{controlTab==='color'&&colorKeys.map(control)}{controlTab==='detalle'&&<><p className="control-intro">Ajusta la textura sin cambiar la geometría de tu material.</p>{detailKeys.map(control)}<p className="control-note">La nitidez refuerza bordes; no recupera detalles que no existen.</p></>}{controlTab==='auto'&&<><div className="auto-card"><span>ADAPTAR REFERENCIA</span><p>Transfiere color y contraste con el perfil analizado.</p><button className="secondary" disabled={!target||!reference||uploading} onClick={clone}>Aplicar look</button></div><div className="auto-card"><span>DETALLE SUAVE</span><p>Reducción de ruido y nitidez moderadas. Puedes afinarlas en Detalle.</p><button className="secondary" disabled={!target||uploading} onClick={()=>{setSettings(s=>({...s,denoise:15,sharpen:15}));setApplied(true);setStatus('Detalle suave aplicado. Revisa el resultado en el comparador.')}}>Mejorar detalle</button></div></>}
    </div><div className="control-actions"><button className="primary" disabled={!target||!reference||uploading} onClick={clone}>CLONAR ESTÉTICA</button><button className="secondary" onClick={reset}>RESTABLECER</button></div>
   </aside>
  </main>
  <footer><span className="local-indicator">● {health?'MOTOR LOCAL · CPU / NVENC':'CONECTANDO MOTOR LOCAL'}</span><span>LOOK CLONE STUDIO V1.0</span></footer>

  {modal&&<div className="modal-backdrop" onClick={()=>{if(!exporting)setModal(null)}}><section className="dialog" role="dialog" aria-modal="true" aria-label={modal==='export'?'Exportar resultado':modal==='project'?'Proyecto':modal==='presets'?'Presets':'Ajustes'} onClick={e=>e.stopPropagation()}><div className="dialog-heading"><h2>{modal==='export'?'EXPORTAR RESULTADO':modal==='project'?'PROYECTO':modal==='presets'?'PRESETS':'AJUSTES'}</h2><button aria-label="Cerrar" onClick={()=>setModal(null)}>×</button></div>
   {modal==='project'&&<><p>Carga una referencia y el material al que quieres aplicar su estética.</p><button className="secondary" disabled={uploading} onClick={()=>referenceInput.current?.click()}>Cargar referencia · Imagen / Video</button><button className="primary" disabled={uploading} onClick={()=>targetInput.current?.click()}>Cargar material · Máximo 120 segundos</button><p className="dialog-note">Las imágenes y los videos se procesan en tu PC.</p></>}
   {modal==='presets'&&<><p>Guarda tus controles para reutilizarlos. La imagen o el video de referencia se carga por separado.</p><button className="primary" onClick={savePreset}>Guardar ajustes JSON</button><button className="secondary" onClick={()=>presetInput.current?.click()}>Cargar ajustes JSON</button></>}
   {modal==='settings'&&<><p>Motor local · Color SDR de 8 bits · Máximo 120 segundos por video.</p><p>El color se procesa en CPU. NVIDIA NVENC acelera la codificación cuando lo seleccionas al exportar.</p><p className="dialog-note">La reproducción del comparador es una vista previa por fotogramas. La exportación conserva el FPS nominal del video.</p></>}
   {modal==='export'&&<><p>{target?.name}</p>{target?.video&&<><label>Resolución<select value={resolution} disabled={exporting} onChange={e=>setResolution(e.target.value)}><option value="original">Resolución original</option><option value="1080">Full HD · 1920 × 1080</option><option value="4k">4K UHD · 3840 × 2160</option></select></label><label>Formato<select value={codec} disabled={exporting} onChange={e=>setCodec(e.target.value)}><option value="h264">H.264 · CPU</option><option value="nvenc">H.264 · NVIDIA NVENC</option><option value="prores">ProRes HQ · MOV</option></select></label></>}{!target?.video&&<p>Imagen PNG · Resolución original</p>}{!applied&&<p className="dialog-note">El look de referencia todavía no está aplicado. Exportarás con tus ajustes actuales.</p>}{exporting?<><progress max="100" value={progress}/><p>Procesando · {progress}%</p><button className="secondary" onClick={()=>api.request(`/api/job/${job}/cancel`,{method:'POST'}).catch(e=>{setError(true);setStatus(String(e))})}>Cancelar exportación</button></>:<button className="primary" disabled={uploading} onClick={render}>Exportar {target?.video?'video':'PNG'}</button>}{jobStatus==='Listo'&&<a className="download-result" href={'/api/download/'+job}>Descargar resultado ↗</a>}<p className={error?'dialog-note has-error':'dialog-note'}>{status}</p></>}
  </section></div>}
 </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);

