#!/usr/bin/env node
// Generador de claves de acceso de LOOK CLONE STUDIO.
//
//   node tools/claves.mjs init                 crea el par de llaves (una sola vez)
//   node tools/claves.mjs nueva [dias] [n] [etiqueta]
//                                              genera n claves que vencen en `dias` (por defecto 3)
//
// La llave PRIVADA queda fuera del repo (../claves-privadas/). Nunca la subas a GitHub:
// con ella cualquiera puede fabricar claves. La app solo lleva la llave pública.
import {webcrypto as crypto} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PRIVATE_DIR = process.env.LCS_KEYS_DIR || resolve(ROOT, '..', 'claves-privadas');
const PRIVATE_FILE = join(PRIVATE_DIR, 'look-clone-llave-privada.json');
const LOG_FILE = join(PRIVATE_DIR, 'claves-entregadas.csv');
const PUBLIC_TS = join(ROOT, 'frontend', 'src', 'access-public-key.ts');
const ALG = {name: 'ECDSA', namedCurve: 'P-256'};
const b64u = buf => Buffer.from(buf).toString('base64url');

async function init() {
  if (existsSync(PRIVATE_FILE)) throw new Error('Ya existe ' + PRIVATE_FILE + '. Si la reemplazas, todas las claves anteriores dejan de servir.');
  const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  mkdirSync(PRIVATE_DIR, {recursive: true});
  writeFileSync(PRIVATE_FILE, JSON.stringify(priv, null, 2));
  writeFileSync(PUBLIC_TS, `// Generado por tools/claves.mjs init. Llave PÚBLICA: solo verifica claves, no puede crearlas.\nexport const PUBLIC_KEY: JsonWebKey = ${JSON.stringify({kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y})};\n`);
  console.log('Llave privada: ' + PRIVATE_FILE + '  (guárdala, no la subas a GitHub)');
  console.log('Llave pública escrita en ' + PUBLIC_TS + '  (esta sí va en el repo)');
}

async function nueva(dias = 3, n = 1, etiqueta = 'clave') {
  if (!existsSync(PRIVATE_FILE)) throw new Error('No existe la llave privada. Ejecuta primero: node tools/claves.mjs init');
  const key = await crypto.subtle.importKey('jwk', JSON.parse(readFileSync(PRIVATE_FILE, 'utf8')), ALG, false, ['sign']);
  const exp = Math.floor(Date.now() / 1000 + dias * 86400);
  if (!existsSync(LOG_FILE)) writeFileSync(LOG_FILE, 'etiqueta,clave,vence\n');
  for (let i = 1; i <= n; i++) {
    const id = (n > 1 ? `${etiqueta}${i}` : etiqueta).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'clave';
    const payload = `${id}.${exp.toString(36)}`;
    const sig = await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, key, new TextEncoder().encode(payload));
    const clave = `LCS-${b64u(payload)}.${b64u(sig)}`;
    const vence = new Date(exp * 1000).toLocaleString('es-CL', {timeZone: 'America/Santiago'});
    appendFileSync(LOG_FILE, `${id},${clave},${vence}\n`);
    console.log(`${id}  ·  vence ${vence}\n${clave}\n`);
  }
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === 'init') await init();
  else if (cmd === 'nueva') await nueva(Number(args[0] || 3), Number(args[1] || 1), args[2]);
  else console.log('Uso:\n  node tools/claves.mjs init\n  node tools/claves.mjs nueva [dias=3] [cantidad=1] [etiqueta]');
} catch (e) { console.error('ERROR: ' + e.message); process.exit(1); }
