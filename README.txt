LOOK CLONE STUDIO - V1 local / Revision de arranque

ABRIR: doble clic en START.bat. Espera /api/health antes de abrir navegador.
URL: http://127.0.0.1:8000 (solo esta PC).
DETENER: STOP.bat. Los logs quedan en logs/.
DIAGNOSTICO: CHECK.bat.
RECOMPILAR: BUILD.bat.
DEPENDENCIAS: INSTALL.bat. Usa entorno .venv y npm ci con lockfile.
INSTALAR Y ABRIR: SETUP_AND_START.bat.

Esta carpeta tiene herramientas locales en .tools: Python 3.11, Node, npm,
FFmpeg y ffprobe. No eliminar .tools ni .venv. No depende de winget.
No mover .venv entre carpetas: al mover el proyecto, eliminar/recrear el entorno.
Instalacion requiere internet; procesamiento de medios local, sin servicios remotos.

Comandos PowerShell desde la carpeta del proyecto:
  powershell -NoProfile -ExecutionPolicy Bypass -File .\RUN.ps1 -Action Check
  powershell -NoProfile -ExecutionPolicy Bypass -File .\RUN.ps1 -Action Start -NoBrowser
  .\.venv\Scripts\python.exe tests\smoke.py

Carga referencia y material. Pulsa CLONAR / ACTUALIZAR VISTA PREVIA
despues de cambiar controles o fotograma. Exporta PNG o video.
El servidor conserva IDs en memoria: tras reiniciarlo, vuelve a cargar archivos.

Limites: maximo 120 segundos, SDR 8 bits, color LAB global fijo por clip.
OpenCV CPU; NVENC solo codifica. Sin proteccion de piel, HDR/LOG,
reproduccion sincronizada, LUT completa ni modelos neuronales.
Nitidez y ruido son estimaciones; grano sintetico. Audio AAC, video CFR.
ProRes 10 bits no recupera precision perdida por el procesamiento de 8 bits.
Full HD/4K preservan proporcion mediante bandas cuando corresponde.
Exportacion limitada a un trabajo simultaneo. API de cancelacion disponible.
Los originales nunca se sobrescriben; copias y resultados en projects/.
No exponer servidor a la red. Rendimiento profesional pendiente de medicion.

Carga de material: pestana Cargar video (hasta 120 segundos inclusive)
o Imagen. Muestra duracion, estado de analisis y errores de carga.

Interfaz segun referencia: referencia y LOOK DNA a la izquierda; comparador
16:9, transporte y timeline al centro; controles Color/Detalle/Auto a la derecha.
Carga del material: boton CARGAR MATERIAL o menu PROYECTO. Hasta 120 s.
Exportacion: boton EXPORTAR superior. Presets JSON desde menu PRESETS.
El paisaje inicial y su paleta estan marcados como ejemplo. Las mediciones se
muestran al cargar una referencia real. La reproduccion es por fotogramas;
no es un reproductor de comparacion de video con audio en tiempo real.
