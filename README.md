# LOOK CLONE STUDIO

App para transferir la estética de una imagen o video de referencia a otro material.
Interfaz en español con comparador 16:9, slider, timeline y controles de color y detalle.
Videos de hasta 120 segundos inclusive; exportación PNG, H.264 y ProRes.

## Publicación

Vercel compila `frontend/` y publica su `dist/` a partir de la rama `main`.
Las rutas `/api/*` se envían al motor local por un túnel HTTPS privado.
La PC, Python/FFmpeg y el túnel deben permanecer activos para procesar medios.
Esta versión no funciona independientemente de la PC.

La URL del túnel en `vercel.json` es temporal. Si cambia, actualizarla y crear
un nuevo commit. El token de invitación se comparte por separado y no está
en el repositorio. `sharing/gateway.py` crea su secreto local al ejecutarse.
En `sharing/vercel-origins.json` (ignorado por Git), configurar una lista de
dominios exactos autorizados, por ejemplo el dominio de producción de Vercel.

## Desarrollo

Frontend: Node.js, `npm ci --prefix frontend`, `npm run build --prefix frontend`.
Backend: Python 3.11, entorno virtual y `backend/requirements.lock.txt`.
Instalar FFmpeg y ffprobe y agregarlos al PATH. `RUN.ps1` admite herramientas
locales en `.tools`. Ver `README.txt` para comandos de Windows.

El repositorio excluye imágenes, videos, proyectos, logs, dependencias y secretos.
El código conserva los archivos originales y procesa color SDR de 8 bits en CPU.
NVENC solo acelera codificación en un equipo NVIDIA compatible.

## Validación

`tests/smoke.py`: 49 comprobaciones sobre un servidor local y medios sintéticos.
`tests/color_controls.py`: paleta y controles de blancos/negros.
No se garantiza rendimiento en hardware no probado. El comparador reproduce
una vista previa por fotogramas, sin audio en tiempo real.

## Historial y publicación automática

Repositorio privado: `peporeyesguzman-wq/look-clone-studio`.
Proyecto Vercel: `ia-brothers/look-clone-studio-ia-brothers`.
Los commits de la rama `main` publican la interfaz en producción; los cambios
al motor Python requieren actualizar y reiniciar el servidor local por separado.
Las revisiones se conservan como commits para poder consultar o recuperar versiones.

## Enlaces de prueba privados

Compartir el enlace completo con su parámetro `access`. La app conserva esa
invitación en la dirección y durante la sesión de la pestaña para renovar el
acceso cuando caduca la cookie. Si se abre una dirección sin acceso, solicita
pegar el enlace de invitación. Nunca se incluye un token real en este repositorio.

`node --test tests/api_client.test.mjs` verifica acceso, reintentos y errores
de API, incluyendo respuestas de texto o HTML que no contienen JSON.
