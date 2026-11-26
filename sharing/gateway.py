"""Temporary capability-link gateway for the local LOOK CLONE STUDIO demo."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
import hashlib, hmac, json, secrets, threading

ROOT=Path(__file__).resolve().parent
SECRET_FILE=ROOT/'share-secret.txt'
if not SECRET_FILE.exists(): SECRET_FILE.write_text(secrets.token_urlsafe(32),encoding='ascii')
SECRET=SECRET_FILE.read_text(encoding='ascii').strip()
COOKIE=hmac.new(SECRET.encode(),b'look-clone-demo-session',hashlib.sha256).hexdigest()
HOP={'host','connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade','cookie'}
CAPACITY=threading.BoundedSemaphore(12)

class Gateway(BaseHTTPRequestHandler):
 protocol_version='HTTP/1.1'
 def log_message(self,*args): pass
 def reply(self,status,body):
  data=(json.dumps({'detail':body},ensure_ascii=False) if self.path.startswith('/api/') else body).encode('utf-8');self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8' if self.path.startswith('/api/') else 'text/plain; charset=utf-8');self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-store');self.send_header('Connection','close');self.end_headers()
  if self.command!='HEAD':self.wfile.write(data)
  self.close_connection=True
 def do_GET(self):self.proxy()
 def do_HEAD(self):self.proxy()
 def do_POST(self):self.proxy()
 def proxy(self):
  parsed=urlsplit(self.path);query=parse_qs(parsed.query)
  if parsed.path in ['/', '/api/invite'] and (parsed.path=='/api/invite' or 'access' in query):
   if not hmac.compare_digest(query.get('access',[''])[0],SECRET):self.reply(403,'Invitación inválida. Abre el enlace completo.');return
   self.send_response(204 if parsed.path=='/api/invite' else 303);
   if parsed.path=='/':self.send_header('Location','/')
   self.send_header('Set-Cookie',f'look_demo={COOKIE}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=28800');self.send_header('Cache-Control','no-store');self.send_header('Referrer-Policy','no-referrer');self.send_header('Content-Length','0');self.end_headers();return
  cookies=SimpleCookie()
  try:cookies.load(self.headers.get('Cookie',''))
  except Exception:pass
  auth=cookies.get('look_demo')
  if not auth or not hmac.compare_digest(auth.value,COOKIE):self.reply(403,'Enlace privado. Abre el enlace completo que te compartieron por WhatsApp.');return
  if parsed.path in ['/docs','/redoc','/openapi.json'] or not (parsed.path=='/' or parsed.path.startswith(('/assets/','/api/frame/','/api/preview','/api/upload','/api/export','/api/job/','/api/download/')) or parsed.path=='/api/health'):
   self.reply(404,'No encontrado');return
  if self.command=='POST':
   origin=self.headers.get('Origin')
   permitted=[]
   try:permitted=json.loads((ROOT/'vercel-origins.json').read_text(encoding='utf-8-sig'))
   except (OSError,ValueError):pass
   if origin and urlsplit(origin).netloc!=self.headers.get('Host') and urlsplit(origin).netloc not in permitted:self.reply(403,'Origen no permitido');return
  try:length=int(self.headers.get('Content-Length','0'))
  except ValueError:self.reply(400,'Solicitud invalida');return
  if length<0 or length>2*1024**3:self.reply(413,'Archivo demasiado grande para esta prueba (maximo 2 GB).');return
  if self.headers.get('Transfer-Encoding'):self.reply(400,'Se requiere Content-Length');return
  if not CAPACITY.acquire(blocking=False):self.reply(503,'Prueba de nuevo en unos segundos');return
  upstream=HTTPConnection('127.0.0.1',8000,timeout=180)
  try:
   upstream.putrequest(self.command,self.path,skip_accept_encoding=True)
   for key,value in self.headers.items():
    if key.lower() not in HOP:upstream.putheader(key,value)
   upstream.putheader('Connection','close');upstream.endheaders()
   remaining=length
   while remaining:
    chunk=self.rfile.read(min(65536,remaining))
    if not chunk:raise ConnectionError('Upload interrupted')
    upstream.send(chunk);remaining-=len(chunk)
   response=upstream.getresponse()
   if parsed.path=='/api/health':
    health=json.loads(response.read());health={k:health[k] for k in ['app','status','ffmpeg','ffprobe','processing','max_duration'] if k in health}
    body=json.dumps(health).encode();self.send_response(response.status);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store');self.send_header('Referrer-Policy','no-referrer');self.end_headers()
    if self.command!='HEAD':self.wfile.write(body)
    return
   self.send_response(response.status)
   for key,value in response.getheaders():
    if key.lower() not in HOP|{'content-security-policy','server','date','cache-control'}:self.send_header(key,value)
   self.send_header('Cache-Control','no-store');self.send_header('Referrer-Policy','no-referrer');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Connection','close');self.end_headers()
   if self.command!='HEAD':
    while True:
     chunk=response.read(65536)
     if not chunk:break
     self.wfile.write(chunk)
  except (BrokenPipeError,ConnectionResetError):pass
  except Exception:
   try:self.reply(502,'La app local no responde. Su propietario debe mantenerla encendida.')
   except OSError:pass
  finally:upstream.close();self.close_connection=True;CAPACITY.release()

if __name__=='__main__':
 print('LOOK CLONE STUDIO private gateway ready on 127.0.0.1:8001',flush=True)
 ThreadingHTTPServer(('127.0.0.1',8001),Gateway).serve_forever()

