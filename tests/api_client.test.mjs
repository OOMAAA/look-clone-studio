import test from 'node:test';
import assert from 'node:assert/strict';
import {AccessError, createApiClient, readApiJson} from '../frontend/src/api-client.js';

test('403 plain text becomes an invitation message, never a JSON syntax error',async()=>{
 await assert.rejects(readApiJson(new Response('Enlace privado.',{status:403})),AccessError);
});
test('HTML gateway failure and oversized upload get readable messages',async()=>{
 await assert.rejects(readApiJson(new Response('<html>Bad Gateway</html>',{status:502})),/motor no responde/);
 await assert.rejects(readApiJson(new Response('<html>Too large</html>',{status:413})),/archivo.*tamaño/);
});
test('JSON API validation messages remain visible',async()=>{
 await assert.rejects(readApiJson(new Response(JSON.stringify({detail:'Video superior a 120 segundos'}),{status:400})),/120 segundos/);
 assert.deepEqual(await readApiJson(new Response(JSON.stringify({id:'uploaded'}))),{id:'uploaded'});
});
test('expired session is renewed once and the original upload is retried intact',async()=>{
 const body=new FormData();body.append('file',new Blob(['video']),'demo.mp4');
 const calls=[];let authorized=false;let saved;
 const client=createApiClient({readAccess:()=> 'demo-invitation',onAuthorized:t=>saved=t,fetchImpl:async(url,options)=>{
  calls.push([url,options]);
  if(url.startsWith('/api/invite')){authorized=true;return new Response(null,{status:204})}
  return authorized?new Response(JSON.stringify({id:'asset'})):new Response('Enlace privado.',{status:403});
 }});
 assert.deepEqual(await readApiJson(await client.request('/api/upload',{method:'POST',body})),{id:'asset'});
 assert.equal(calls.length,3);assert.equal(calls[0][1].body,body);assert.equal(calls[2][1].body,body);
 assert.equal(calls[2][1].credentials,'same-origin');assert.equal(saved,'demo-invitation');
});
test('missing invite requests access without repeatedly submitting the upload',async()=>{
 let requests=0;let gate=0;
 const client=createApiClient({onAccessRequired:()=>gate++,fetchImpl:async()=>{requests++;return new Response('Enlace privado.',{status:403})}});
 await assert.rejects(client.request('/api/upload',{method:'POST'}),AccessError);
 assert.equal(requests,1);assert.equal(gate,1);
});
test('invalid invitation ends recovery instead of looping',async()=>{
 let requests=0;
 const client=createApiClient({readAccess:()=> 'expired',fetchImpl:async()=>{requests++;return new Response('Enlace privado.',{status:403})}});
 await assert.rejects(client.request('/api/health'),AccessError);assert.equal(requests,2);
});
test('parallel previews share a single invitation renewal',async()=>{
 let invites=0,authorized=false;
 const client=createApiClient({readAccess:()=> 'demo',fetchImpl:async(url)=>{
  if(url.startsWith('/api/invite')){invites++;await new Promise(resolve=>setTimeout(resolve,10));authorized=true;return new Response(null,{status:204})}
  return authorized?new Response('{}'):new Response('Enlace privado.',{status:403});
 }});
 const responses=await Promise.all([client.request('/api/frame/a'),client.request('/api/preview',{method:'POST'})]);
 assert.equal(invites,1);assert.ok(responses.every(r=>r.ok));
});
