# LOOK CLONE STUDIO

App para transferir la estética de una imagen o video de referencia a otro material.
Interfaz en español con comparador 16:9 (slider, paralelo, original, procesado), timeline,
LOOK DNA, controles de color y detalle, presets JSON y exportación PNG, H.264 y ProRes HQ.
Videos de hasta 120 segundos inclusive.

## Cómo funciona (v2)

Todo el proceso corre **en el navegador del equipo que abre la app**. No hay servidor,
túnel ni backend: los archivos nunca salen del computador del usuario.

| Parte | Dónde corre |
| --- | --- |
| Análisis (perfil Lab, LOOK DNA, paleta) | CPU del navegador (`src/engine/analyze.ts`) |
| Color, transferencia de look, nitidez, ruido, grano | GPU con WebGL2 (`src/engine/renderer.ts`) |
| Vista previa | Tiempo real con audio, sobre el video del propio navegador |
| Exportación H.264 + AAC | WebCodecs vía Mediabunny; "GPU" usa NVENC / Quick Sync / AMF si existen |
| Salida de video | BT.709, rango TV (16–235), 4:2:0, convertido en la GPU |
| ProRes HQ (MOV, 4:2:2 10 bits) | ffmpeg.wasm, cargado solo cuando se pide (~30 MB, queda en caché) |
| Entradas AVI / MXF / ProRes / DNx | Proxy H.264 local con ffmpeg.wasm |

El shader replica la matemática del motor Python original (conversión Lab de OpenCV,
`transform()`, filtro bilateral, GaussianBlur σ 1,2). Diferencia medida contra el original:
0,07 niveles de 255 en promedio.

Límites del navegador: ProRes HQ se escribe en la memoria de ffmpeg.wasm, así que se bloquea
cuando el archivo estimado supera ~1,4 GB (≈ 50 s en 1080p). Para eso usa H.264 o Full HD.
Navegador recomendado: Chrome o Edge actualizados (Firefox no codifica H.264 con WebCodecs
en todas las plataformas).

## Desarrollo

```
cd frontend
npm ci
npm run dev      # http://localhost:5173
npm run build    # genera frontend/dist (sitio estático)
```

## Publicación

Cualquier hosting estático sirve (Vercel, GitHub Pages, Netlify). `vercel.json` compila
`frontend/` y publica `frontend/dist`. Ya no hay que dejar ningún PC encendido.

## Historial

La v1 (motor FastAPI + OpenCV en un PC, expuesto con túnel de Cloudflare y enlace de
invitación) queda en el historial de Git.
