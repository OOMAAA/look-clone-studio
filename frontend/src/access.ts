// Acceso por clave con vencimiento. Las claves las firma tools/claves.mjs con una llave privada
// que no está en el repo; aquí solo se verifica la firma con la llave pública.
import {PUBLIC_KEY} from './access-public-key';

export type Access = {id: string; expires: number};
const STORE = 'lcs-clave';
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
let keyPromise: Promise<CryptoKey> | null = null;

/** Hora del servidor (cabecera Date del propio sitio) para que cambiar el reloj del PC no alargue la clave. */
export async function trustedNow(): Promise<number> {
  try {
    const r = await fetch(location.href, {method: 'HEAD', cache: 'no-store'});
    const d = Date.parse(r.headers.get('date') || '');
    if (Number.isFinite(d)) return Math.max(d, Date.now());
  } catch { /* sin red: usar el reloj local */ }
  return Date.now();
}

export async function verify(raw: string): Promise<Access> {
  const clave = raw.trim().replace(/^.*[?&]clave=/, '').replace(/[&#].*$/, '');
  const m = /^LCS-([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(clave);
  if (!m) throw new Error('Esa clave no tiene el formato correcto.');
  const payload = new TextDecoder().decode(fromB64u(m[1]));
  const [id, exp36] = payload.split('.');
  keyPromise ??= crypto.subtle.importKey('jwk', PUBLIC_KEY, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
  const ok = await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, await keyPromise, fromB64u(m[2]), new TextEncoder().encode(payload));
  const expires = parseInt(exp36, 36) * 1000;
  if (!ok || !id || !Number.isFinite(expires)) throw new Error('Clave inválida.');
  if (expires <= await trustedNow()) throw new Error('Esta clave venció el ' + new Date(expires).toLocaleString('es-CL', {dateStyle: 'short', timeStyle: 'short'}) + '. Pide una nueva.');
  return {id, expires};
}

export const saved = () => { try { return localStorage.getItem(STORE); } catch { return null; } };
export const save = (clave: string) => { try { localStorage.setItem(STORE, clave.trim()); } catch { /* modo privado */ } };
export const forget = () => { try { localStorage.removeItem(STORE); } catch { /* */ } };

export function remaining(ms: number) {
  if (ms <= 0) return 'vencida';
  const h = Math.floor(ms / 3.6e6), d = Math.floor(h / 24);
  return d ? `${d}d ${h % 24}h` : h ? `${h}h ${Math.floor(ms / 6e4) % 60}m` : `${Math.max(1, Math.floor(ms / 6e4))}m`;
}
