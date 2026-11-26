import cv2, numpy as np, subprocess as sp, json, uuid, shutil, threading
from pathlib import Path
from fastapi import FastAPI, UploadFile, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from typing import Literal
import math, os, time
ROOT=Path(__file__).resolve().parents[1]; DATA=ROOT/'projects'; DATA.mkdir(exist_ok=True)
app=FastAPI(); jobs={}; assets={}; render_lock=threading.Lock(); control_id=uuid.uuid4().hex
class Settings(BaseModel):
 reference:str=''
 target:str
 strength:float=Field(85,ge=0,le=100,allow_inf_nan=False)
 exposure:float=Field(0,ge=-2,le=2,allow_inf_nan=False)
 contrast:float=Field(0,ge=-100,le=100,allow_inf_nan=False)
 temperature:float=Field(0,ge=-100,le=100,allow_inf_nan=False)
 tint:float=Field(0,ge=-100,le=100,allow_inf_nan=False)
 whites:float=Field(0,ge=-100,le=100,allow_inf_nan=False)
 blacks:float=Field(0,ge=-100,le=100,allow_inf_nan=False)
 saturation:float=Field(0,ge=-100,le=100,allow_inf_nan=False)
 highlights:float=Field(0,ge=-100,le=100,allow_inf_nan=False)
 shadows:float=Field(0,ge=-100,le=100,allow_inf_nan=False)
 sharpen:float=Field(0,ge=0,le=100,allow_inf_nan=False)
 grain:float=Field(0,ge=0,le=100,allow_inf_nan=False)
 denoise:float=Field(0,ge=0,le=100,allow_inf_nan=False)
 resolution:Literal['original','1080','4k']='original'
 codec:Literal['h264','nvenc','prores']='h264'
 time:float=Field(0,ge=0,allow_inf_nan=False)

def asset(id):
 if id not in assets: raise HTTPException(404,'Archivo no encontrado; vuelve a cargarlo si reiniciaste la app')
 return assets[id]

def validate(s):
 a=asset(s.target)
 if s.reference: asset(s.reference)
 if a['video'] and s.time>=a['duration']: raise HTTPException(422,'Fotograma fuera de la duración del video')
 return a

@app.get('/api/health')
def health():
 return {'app':'LOOK CLONE STUDIO','status':'ok','ffmpeg':bool(shutil.which('ffmpeg')),'ffprobe':bool(shutil.which('ffprobe')),'processing':'CPU','max_duration':120,'pid':os.getpid(),'project_root':str(ROOT),'control_id':control_id}


def frame(a,t=0):
 if a['video']:
  c=cv2.VideoCapture(str(a['path']))
  try:
   fps=c.get(cv2.CAP_PROP_FPS); count=c.get(cv2.CAP_PROP_FRAME_COUNT)
   if fps>0 and count>0: c.set(cv2.CAP_PROP_POS_FRAMES,min(int(t*fps),int(count)-1))
   else: c.set(cv2.CAP_PROP_POS_MSEC,t*1000)
   ok,f=c.read()
  finally: c.release()
  if not ok: raise ValueError('No se pudo leer fotograma')
  return f
 f=cv2.imread(str(a['path']));
 if f is None: raise ValueError('Imagen no compatible')
 return f

def stats(f):
 f=cv2.resize(f,(480,270)); lab=cv2.cvtColor(f.astype(np.float32)/255,cv2.COLOR_BGR2LAB); return lab.reshape(-1,3).mean(0),lab.reshape(-1,3).std(0)
def profile(a):
 if 'profile' in a: return a['profile']
 fs=[frame(a,t) for t in (np.linspace(0,max(0,a['duration']-.2),8) if a['video'] else [0])]; ss=[stats(f) for f in fs]; a['profile']=(np.mean([s[0] for s in ss],0),np.mean([s[1] for s in ss],0)); return a['profile']
def transform(f,s,ref=None,src=None,seed=0):
 x=f.astype(np.float32)/255
 if s.denoise>0: x=cv2.bilateralFilter(x,5,0.02+s.denoise/500,3)
 if ref is not None:
  l=cv2.cvtColor(x,cv2.COLOR_BGR2LAB); m,d=src; rm,rd=ref; y=(l-m)*np.clip(rd/np.maximum(d,1),.5,2)+rm; l=l+(y-l)*s.strength/100; l[:,:,0]=np.clip(l[:,:,0],0,100); l[:,:,1:]=np.clip(l[:,:,1:],-127,127); x=cv2.cvtColor(l,cv2.COLOR_LAB2BGR)
 x=x*2**s.exposure; x=(x-.5)*(1+s.contrast/100)+.5; x[:,:,2]+=s.temperature/400; x[:,:,0]-=s.temperature/400; x[:,:,1]+=s.tint/400
 lum=x.mean(2,keepdims=True); x=lum+(x-lum)*(1+s.saturation/100); x+=s.highlights/200*np.clip(lum,0,1)**2+s.shadows/200*(1-np.clip(lum,0,1))**2
 x+=s.whites/200*np.clip(lum,0,1)**4+s.blacks/200*(1-np.clip(lum,0,1))**4
 if s.sharpen: x+=s.sharpen/100*(x-cv2.GaussianBlur(x,(0,0),1.2))
 if s.grain: x+=np.random.default_rng(seed).normal(0,s.grain/1500,(*x.shape[:2],1)).astype(np.float32)
 return np.uint8(np.clip(x,0,1)*255+.5)
def profiles(s):
 return (profile(assets[s.reference]),profile(assets[s.target])) if s.reference else (None,None)
@app.post('/api/upload')
def upload(file:UploadFile):
 ext=Path(file.filename or '').suffix.lower(); video=ext in ['.mp4','.mov','.mkv','.avi','.webm','.mxf'];
 if not video and ext not in ['.png','.jpg','.jpeg','.tif','.tiff','.webp']: raise HTTPException(400,'Formato no compatible')
 id=uuid.uuid4().hex; p=DATA/(id+ext)
 with p.open('wb') as out: shutil.copyfileobj(file.file,out)
 duration=0
 if video:
  try:
   info=json.loads(sp.check_output(['ffprobe','-v','error','-show_format','-show_streams','-of','json',str(p)])); duration=float(info['format']['duration']);
   if not math.isfinite(duration) or not 0<duration<=120: raise ValueError('Duración inválida')
  except Exception: p.unlink(missing_ok=True); raise HTTPException(400,'Video inválido o superior a 120 segundos')
 a={'path':p,'video':video,'duration':duration}; assets[id]=a
 try:
  f=frame(a); m,d=profile(a); g=cv2.cvtColor(cv2.resize(f,(480,270)),cv2.COLOR_BGR2GRAY); blur=cv2.GaussianBlur(g,(5,5),0); residual=g.astype(float)-blur; mask=cv2.Laplacian(blur,cv2.CV_64F); flat=np.abs(mask)<3
  report={'L media':round(float(m[0]),2),'a media':round(float(m[1]),2),'b media':round(float(m[2]),2),'Contraste L':round(float(d[0]),2),'Nitidez Laplaciano':round(float(cv2.Laplacian(g,cv2.CV_64F).var()),2),'Ruido estimado':round(float(residual[flat].std()),2) if flat.any() else 0}
 except Exception as e:
  assets.pop(id,None); p.unlink(missing_ok=True); raise HTTPException(400,str(e))
 colors=cv2.cvtColor(cv2.resize(f,(80,80)),cv2.COLOR_BGR2RGB).reshape(-1,3)
 bins=(colors//32).astype(np.int32); keys=bins[:,0]*64+bins[:,1]*8+bins[:,2]; counts=np.bincount(keys,minlength=512); order=np.argsort(counts)[::-1]; palette=[]
 for key in order:
  if counts[key]==0 or len(palette)==5: break
  sample=colors[keys==key].mean(0).astype(int); palette.append('#'+''.join(f'{v:02x}' for v in sample))
 return {'id':id,'video':video,'duration':duration,'name':file.filename,'report':report,'palette':palette}
@app.get('/api/frame/{id}')
def original(id:str,time:float=Query(0,ge=0,allow_inf_nan=False)):
 from fastapi.responses import Response
 a=validate(Settings(target=id,time=time)); f=frame(a,time); return Response(cv2.imencode('.jpg',f)[1].tobytes(),media_type='image/jpeg')
@app.post('/api/preview')
def preview(s:Settings):
 from fastapi.responses import Response
 a=validate(s); f=frame(a,s.time); r,t=profiles(s); f=cv2.resize(f,(min(1280,f.shape[1]),round(f.shape[0]*min(1280,f.shape[1])/f.shape[1]))); return Response(cv2.imencode('.jpg',transform(f,s,r,t))[1].tobytes(),media_type='image/jpeg')
@app.post('/api/export')
def export(s:Settings):
 validate(s)
 if not render_lock.acquire(blocking=False): raise HTTPException(409,'Ya hay una exportación en curso')
 id=uuid.uuid4().hex; jobs[id]={'status':'Procesando','progress':0,'cancel':False}; threading.Thread(target=render,args=(id,s),daemon=True).start(); return {'id':id}
def render(id,s):
 j=jobs[id]; proc=None; cap=None; log=None; p=None
 try:
  a=asset(s.target); r,t=profiles(s)
  if not a['video']:
   p=DATA/(id+'.png'); ok=cv2.imwrite(str(p),transform(frame(a),s,r,t))
   if not ok: raise RuntimeError('No se pudo escribir PNG')
  else:
   cap=cv2.VideoCapture(str(a['path'])); fps=cap.get(cv2.CAP_PROP_FPS); w=int(cap.get(3)); h=int(cap.get(4)); total=max(1,cap.get(7));
   if not math.isfinite(fps) or fps<=0: raise ValueError('FPS inválido')
   if s.resolution!='original': w,h=(1920,1080) if s.resolution=='1080' else (3840,2160)
   w=w//2*2; h=h//2*2; p=DATA/(id+('.mov' if s.codec=='prores' else '.mp4')); codec=['-c:v','prores_ks','-profile:v','3','-pix_fmt','yuv422p10le'] if s.codec=='prores' else ['-c:v','h264_nvenc' if s.codec=='nvenc' else 'libx264','-pix_fmt','yuv420p']
   log=(DATA/(id+'.log')).open('wb'); proc=sp.Popen(['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','bgr24','-s',f'{w}x{h}','-r',str(fps),'-i','-','-i',str(a['path']),'-map','0:v','-map','1:a?',*codec,'-c:a','aac','-b:a','320k',str(p)],stdin=sp.PIPE,stderr=log)
   i=0
   while True:
    ok,f=cap.read()
    if not ok: break
    if j['cancel']: raise RuntimeError('Cancelado')
    f=transform(f,s,r,t,i); scale=min(w/f.shape[1],h/f.shape[0]); nw,nh=max(1,round(f.shape[1]*scale)),max(1,round(f.shape[0]*scale)); canvas=np.zeros((h,w,3),np.uint8); xx=(w-nw)//2; yy=(h-nh)//2; canvas[yy:yy+nh,xx:xx+nw]=cv2.resize(f,(nw,nh)); proc.stdin.write(canvas.tobytes()); i+=1; j['progress']=min(99,int(i/total*100))
   proc.stdin.close(); code=proc.wait(); log.close();
   if code: raise RuntimeError('FFmpeg falló; revisar archivo log en projects')
  j.update(status='Listo',progress=100,path=str(p))
 except Exception as e:
  j.update(status='Cancelado' if str(e)=='Cancelado' else 'Error: '+str(e))
 finally:
  if cap: cap.release()
  if proc and proc.poll() is None: proc.kill(); proc.wait()
  if proc and proc.stdin and not proc.stdin.closed:
   try: proc.stdin.close()
   except OSError: pass
  if log and not log.closed: log.close()
  if p and j['status']!='Listo': p.unlink(missing_ok=True)
  render_lock.release()
@app.get('/api/job/{id}')
def job(id:str):
 if id not in jobs: raise HTTPException(404,'Trabajo no encontrado')
 return {k:v for k,v in jobs[id].items() if k!='path'}

@app.post('/api/job/{id}/cancel')
def cancel(id:str):
 if id not in jobs: raise HTTPException(404,'Trabajo no encontrado')
 jobs[id]['cancel']=True
 return {'status':'Cancelación solicitada'}
@app.get('/api/download/{id}')
def download(id:str):
 if id not in jobs: raise HTTPException(404,'Trabajo no encontrado')
 if jobs[id]['status']!='Listo': raise HTTPException(409,'La exportación todavía no está lista')
 return FileResponse(jobs[id]['path'],filename=Path(jobs[id]['path']).name)
def watch_stop():
 signal=ROOT/'logs'/'stop.request'
 while True:
  time.sleep(.5)
  try:
   if signal.exists() and signal.read_text(encoding='utf-8-sig').strip()==control_id:
    for j in list(jobs.values()): j['cancel']=True
    while render_lock.locked(): time.sleep(.2)
    os._exit(0)
  except OSError: pass

threading.Thread(target=watch_stop,daemon=True).start()

app.mount('/',StaticFiles(directory=ROOT/'frontend'/'dist',html=True),name='web')
