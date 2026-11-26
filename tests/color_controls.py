from pathlib import Path
import cv2, numpy as np, httpx
root=Path(__file__).resolve().parents[1]
c=httpx.Client(base_url='http://127.0.0.1:8000',timeout=20)
f=root/'tests/media/target.png'
r=c.post('/api/upload',files={'file':(f.name,f.read_bytes())});r.raise_for_status();a=r.json()
assert len(a['palette'])==5 and all(len(x)==7 and x.startswith('#') for x in a['palette'])
print('PASS paleta real de cinco colores')
def preview(extra):
 r=c.post('/api/preview',json={'target':a['id'],**extra});r.raise_for_status()
 return cv2.imdecode(np.frombuffer(r.content,np.uint8),cv2.IMREAD_COLOR)
base=preview({})
for key in ['whites','blacks']:
 up=preview({key:50}); down=preview({key:-50})
 assert up.mean()>base.mean()>down.mean()
 assert c.post('/api/preview',json={'target':a['id'],key:101}).status_code==422
 print('PASS',key,'cambia pixeles y valida rangos')
print('PASS backend de controles del nuevo diseño')

