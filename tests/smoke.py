"""Integration checks against the running local app, using synthetic media only."""
from pathlib import Path
import time, json, subprocess, hashlib, os
import httpx, cv2, numpy as np

ROOT=Path(__file__).resolve().parents[1]
MEDIA=ROOT/'tests'/'media'
MEDIA.mkdir(parents=True,exist_ok=True)
ffmpeg=next((ROOT/'.tools'/'ffmpeg').rglob('ffmpeg.exe'))
ffprobe=ffmpeg.with_name('ffprobe.exe')
c=httpx.Client(base_url='http://127.0.0.1:8000',timeout=120)
results=[]

def check(name, condition):
 if not condition: raise AssertionError(name)
 results.append(name)
 print('PASS',name,flush=True)

def video(name,duration=2,audio=False,size='160x90',fps=8):
 p=MEDIA/name
 args=[str(ffmpeg),'-y','-v','error','-f','lavfi','-i',f'testsrc2=size={size}:rate={fps}']
 if audio: args+=['-f','lavfi','-i','sine=frequency=440:sample_rate=48000']
 args+=['-t',str(duration),'-c:v','libx264','-pix_fmt','yuv420p']
 if audio: args+=['-c:a','aac']
 subprocess.run(args+[str(p)],check=True)
 return p

def upload(p,expect=200):
 with p.open('rb') as f: r=c.post('/api/upload',files={'file':(p.name,f)})
 check('upload '+p.name+' HTTP '+str(expect),r.status_code==expect)
 return r.json()

def export(payload,label):
 r=c.post('/api/export',json=payload)
 check(label+' accepted',r.status_code==200)
 job=r.json()['id']; started=time.monotonic()
 while time.monotonic()-started<180:
  j=c.get('/api/job/'+job).json()
  if j['status']=='Listo': break
  if j['status'].startswith('Error'): raise AssertionError(label+': '+j['status'])
  time.sleep(.15)
 check(label+' ready',j['status']=='Listo' and j['progress']==100)
 r=c.get('/api/download/'+job)
 check(label+' downloadable',r.status_code==200 and len(r.content)>100)
 p=MEDIA/(label+('.png' if label=='image' else '.mov' if payload.get('codec')=='prores' else '.mp4'))
 p.write_bytes(r.content)
 if p.suffix=='.png':
  check('image dimensions retained',cv2.imread(str(p)).shape[:2]==(180,320))
 else:
  info=json.loads(subprocess.check_output([str(ffprobe),'-v','error','-show_streams','-show_format','-of','json',str(p)]))
  check(label+' video stream',any(x['codec_type']=='video' for x in info['streams']))
  if label=='h264_audio': check('audio retained',any(x['codec_type']=='audio' for x in info['streams']))
 return p

check('health',c.get('/api/health').json().get('status')=='ok')
check('frontend',c.get('/').status_code==200 and 'root' in c.get('/').text)
for route in ['/api/frame/missing','/api/job/missing','/api/download/missing']:
 check('invalid ID '+route,c.get(route).status_code==404)
image=MEDIA/'target.png'; reference=MEDIA/'reference.png'
y,x=np.indices((180,320)); a=np.stack([x*255/319,y*255/179,np.full_like(x,120)],axis=2).astype('uint8')
cv2.imwrite(str(image),a); cv2.imwrite(str(reference),np.clip(a.astype(float)*[.65,.85,1.3]+[10,0,12],0,255).astype('uint8'))
original_hash=hashlib.sha256(image.read_bytes()).hexdigest()
img=upload(image); ref=upload(reference)
clip=upload(video('clip_audio.mp4',audio=True)); clipref=upload(video('clip_reference.mp4'))
for rr,tt,name in [(ref,img,'image-image'),(ref,clip,'image-video'),(clipref,img,'video-image'),(clipref,clip,'video-video')]:
 r=c.post('/api/preview',json={'reference':rr['id'],'target':tt['id']})
 decoded=cv2.imdecode(np.frombuffer(r.content,np.uint8),cv2.IMREAD_COLOR) if r.status_code==200 else None
 check('preview '+name,r.status_code==200 and decoded is not None)
 if name=='image-image': check('look changes pixels',np.mean(np.abs(decoded.astype(float)-a))>3)
check('settings bounds',c.post('/api/preview',json={'target':img['id'],'strength':101}).status_code==422)
check('missing target',c.post('/api/preview',json={'target':'missing'}).status_code==404)
check('invalid time',c.get('/api/frame/'+clip['id'],params={'time':1000}).status_code==422)
for seconds,expected in [(119,200),(120,200),(121,400)]: upload(video(f'limit_{seconds}.mp4',seconds,fps=1),expected)
bad=MEDIA/'corrupt.png'; bad.write_bytes(b'not an image'); upload(bad,400)
export({'reference':ref['id'],'target':img['id']},'image')
export({'reference':ref['id'],'target':clip['id'],'codec':'h264'},'h264_audio')
export({'reference':ref['id'],'target':clipref['id'],'codec':'prores'},'prores')
export({'reference':ref['id'],'target':clip['id'],'codec':'nvenc'},'nvenc')
for resolution,size in [('1080',(1920,1080)),('4k',(3840,2160))]:
 out=export({'target':clipref['id'],'resolution':resolution},resolution)
 cap=cv2.VideoCapture(str(out)); check(resolution+' dimensions',(int(cap.get(3)),int(cap.get(4)))==size); cap.release()
check('original untouched',hashlib.sha256(image.read_bytes()).hexdigest()==original_hash)
report={'passed':len(results),'checks':results,'demo_reference':ref['id'],'demo_target':clip['id']}
(ROOT/'logs'/'test-results.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps(report,indent=2),flush=True)
