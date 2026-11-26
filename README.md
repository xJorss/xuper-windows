# XuperTV para Windows

Cliente de escritorio **portable** para el catálogo XuperTV, empaquetado para Windows 10/11.
No requiere instalar nada: Node.js y FFmpeg van embebidos en la carpeta.

![Reproductor de XuperTV](docs/screenshots/reproductor-02.png)

---

## Índice

- [Qué es](#qué-es)
- [Características](#características)
- [Requisitos](#requisitos)
- [Instalación y uso](#instalación-y-uso)
- [Atajos de teclado](#atajos-de-teclado)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Cómo funciona](#cómo-funciona)
- [API local](#api-local)
- [Configuración](#configuración)
- [Solución de problemas](#solución-de-problemas)
- [Desarrollo](#desarrollo)
- [Aviso](#aviso)

---

## Qué es

XuperTV para Windows es un envoltorio de escritorio sobre el catálogo web de XuperTV.
Al abrir la aplicación se levanta un **servidor HTTP local** (`127.0.0.1:8910`) que:

1. Sirve la interfaz web (`app/`) y expone una pequeña API en JSON.
2. Hace de puente con el portal: crea una sesión anónima, pide catálogo, detalle,
   búsqueda, canales en vivo y radios.
3. Enruta los streams a través de un **relay FFmpeg** local (`127.0.0.1:8787`) cuando el
   origen entrega MPEG-TS o HEVC, para que el navegador pueda reproducirlo sin pantalla negra.

La ventana que ves es el navegador instalado (Brave, Edge o Chrome) lanzado en modo
`--app` con un perfil propio, así que no comparte pestañas, cookies ni sesión con tu
navegación normal. Al cerrar la ventana, el servidor se apaga solo.

## Características

- **Sin cuenta ni contraseña**: la sesión de invitado se crea y renueva automáticamente.
- **Sin caducidad**: la sesión se guarda y se reactiva en cada arranque.
- **Catálogo dinámico**: películas, series, anime, infantil, gratis y canales en vivo
  se piden al portal en tiempo real.
- **Búsqueda con teclado físico** y filtros por tipo, género y año.
- **Recién visto / continuar viendo** guardado en `localStorage` (últimos 25 títulos).
- **Reproductor propio**: barra de progreso con duración real, salto a minuto exacto,
  ±10 s, ±5 min, control de volumen y subtítulos.
- **Selección de pista de audio y subtítulos** (SRT/WebVTT) cuando el origen los ofrece.
- **Pantalla completa** con tecla `F` y **ventana flotante (PiP)** con `P`.
- **Canales de TV en vivo** con categorías y buscador.
- **Radios** de Perú desde `app/data/radios.json`.
- **Auto-avance** al siguiente capítulo con cuenta atrás.
- **100 % portable**: cabe en un pendrive, no toca el registro ni instala servicios.

## Requisitos

| Componente | Versión | Nota |
|---|---|---|
| Windows | 10 / 11 (64 bits) | |
| Navegador Chromium | Brave, Edge o Chrome | se detecta automáticamente |
| Conexión a Internet | — | para catálogo y reproducción |
| Node.js | **no hace falta** | va en `runtime/node.exe` (v24.18.0) |
| FFmpeg | **no hace falta** | va en `runtime/ffmpeg.exe` (8.1.2) |

## Instalación y uso

1. Descarga o clona el repositorio:
   ```bash
   git clone https://github.com/xJorss/xuper-windows.git
   ```
   > El repositorio usa **Git LFS** para los binarios de `runtime/`. Si clonaste sin LFS,
   > ejecuta `git lfs pull`.
2. Haz doble clic en **`XuperTV.vbs`** (o en `INICIAR-XUPERTV.bat` si prefieres ver la consola).
3. Espera unos segundos: la ventana se abre sola cuando el servidor responde.
4. Para cerrar, cierra la ventana. El servidor se detiene automáticamente.

La primera vez puede tardar unos segundos más porque se crea la sesión anónima y se
precalientan las seis secciones del catálogo.

### Opciones de arranque

| Archivo | Qué hace |
|---|---|
| `XuperTV.vbs` | Arranque silencioso, sin ventana de consola. **Recomendado.** |
| `INICIAR-XUPERTV.bat` | Arranque con consola visible, útil para depurar. |

Para tenerlo a mano, crea un acceso directo a `XuperTV.vbs` en el escritorio y asígnale
`icon.ico` como icono.

## Atajos de teclado

| Tecla | Acción |
|---|---|
| `F` | Pantalla completa |
| `P` | Ventana flotante (Picture-in-Picture) |
| `Espacio` / `K` | Reproducir / pausar |
| `←` / `→` | Retroceder / avanzar 10 s |
| `↑` / `↓` | Volumen |
| `Esc` | Salir de pantalla completa o cerrar el reproductor |
| `M` | Silenciar |

## Estructura del proyecto

```
xuper-windows/
├── XuperTV.vbs              # lanzador silencioso (recomendado)
├── INICIAR-XUPERTV.bat      # lanzador con consola
├── icon.ico                 # icono de la ventana
├── LEEME-WINDOWS.txt        # guía rápida para el usuario final
├── app/                     # interfaz web (se sirve en 127.0.0.1:8910)
│   ├── index.html
│   ├── css/netflix.css
│   ├── js/netflix.js        # lógica de la UI y el reproductor
│   ├── js/hls.min.js        # reproductor HLS
│   ├── js/webOSTV.js        # shim de compatibilidad
│   ├── data/radios.json     # emisoras de radio
│   ├── images/              # iconos y logos
│   └── config/api.js        # configuración del cliente
├── server/                  # backend Node.js
│   ├── server.js            # HTTP en 8910 + API + estáticos
│   ├── magis.js             # cliente del portal (sesión, catálogo, resolución)
│   ├── proxy.js             # proxy de medios y subtítulos
│   ├── ffmpeg-relay.js      # relay FFmpeg en 8787 (TS/HEVC → fMP4)
│   └── ts-indexer.js        # indexador de segmentos MPEG-TS
├── runtime/                 # binarios embebidos (Git LFS)
│   ├── node.exe             # Node.js v24.18.0
│   └── ffmpeg.exe           # FFmpeg 8.1.2
└── docs/screenshots/        # capturas para este README
```

## Cómo funciona

```
┌──────────────────┐        HTTP         ┌──────────────────────┐
│  Navegador       │ ──────────────────► │  server.js  :8910    │
│  (modo --app)    │ ◄────────────────── │  UI + API JSON       │
└──────────────────┘                     └───────────┬──────────┘
         │                                          │
         │ video                                    │ magis.js
         ▼                                          ▼
┌──────────────────┐                     ┌──────────────────────┐
│ ffmpeg-relay     │ ◄── stream crudo ── │  Portal XuperTV      │
│ :8787 (fMP4)     │                     │  (HTTPS, sesión anon)│
└──────────────────┘                     └──────────────────────┘
```

1. `server.js` arranca el proxy y escucha en `127.0.0.1:8910`.
2. `magis.js` obtiene una sesión anónima (`v3/snToken` → `v8/active`), la guarda en
   `server/session.json` y la reutiliza mientras sea válida (6 h).
3. La UI pide `/home`, `/search`, `/detail`, `/liveChannels` y pinta el catálogo.
4. Al reproducir, `/resolve` devuelve la URL del stream. Si es TS o HEVC, se registra
   en el relay y `ffmpeg-relay.js` remuxea (o transcodifica) a MP4 fragmentado.
5. El reproductor pide `/info` al relay para conocer la duración real del contenido.

### Puertos

| Puerto | Servicio | Alcance |
|---|---|---|
| `8910` | UI + API | solo `127.0.0.1` |
| `8787` | Relay FFmpeg | solo `127.0.0.1` |
| aleatorio | Proxy de medios (`proxy.js`) | solo `127.0.0.1` |

## API local

Todos los endpoints devuelven JSON y aceptan `GET`. Escuchan únicamente en loopback.

| Endpoint | Parámetros | Devuelve |
|---|---|---|
| `/ping` | — | estado, versión, puerto del proxy y del relay |
| `/keepAlive` | — | latido con timestamp |
| `/prewarm` | — | fuerza la creación/renovación de sesión |
| `/home` | `root` = `featured`\|`movies`\|`series`\|`anime`\|`kids`\|`free` | filas del catálogo |
| `/search` | `value` | resultados de búsqueda |
| `/detail` | `contentId` | ficha, temporadas y episodios |
| `/liveChannels` | `columnId`, `pageNum`, `pageSize`, `all` | canales en vivo |
| `/liveCategories` | — | categorías de TV |
| `/radios` | — | emisoras |
| `/resolve` | `contentId`, `seriesContentId`, `trackIndex`, `audioTrack` | URL reproducible |
| `/resolveLive` | `channelCode` o `streamUrl` | URL de canal en vivo |
| `/proxySubtitle` | `url` | subtítulo proxeado |
| `/fetchM3u` | `url` | lista M3U parseada |
| `/abortMedia` | — | corta la reproducción en curso |

## Configuración

- **`app/config/api.js`** — modo del cliente (`portal`), timeout (30 s) y versión de
  sesión. El resto de rutas se resuelven contra `127.0.0.1:8910`.
- **`server/magis.js`** — hosts del portal, versión de APK, cabeceras y claves de
  cifrado del cuerpo de las peticiones. Es el único archivo que hay que tocar si el
  portal cambia de dominio o de versión.
- **`server/seeds.json`** — caché local de sesiones. **No se versiona**: se genera solo
  la primera vez que arrancas la app.
- **`server/session.json`** — sesión activa. **No se versiona.**

## Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| La ventana no abre | El puerto 8910 está ocupado | Cierra otros `node.exe` o reinicia |
| Ventana en blanco | El servidor no arrancó | Ejecuta `INICIAR-XUPERTV.bat` y lee la consola |
| "Cargando…" eterno | Sin conexión o portal caído | Comprueba Internet; borra `server/session.json` |
| Video en negro con audio | HEVC no soportado | El relay debería transcodificar; verifica `runtime/ffmpeg.exe` |
| La barra de progreso miente | Duración no sondeada aún | Espera unos segundos: `/info` la corrige |
| Se corta al buscar en la barra | El relay solo sirve un stream a la vez | Espera a que termine la nueva petición |
| Error de LFS al clonar | Git LFS no instalado | `git lfs install && git lfs pull` |

Los registros del servidor salen por consola. Para verlos, arranca con
`INICIAR-XUPERTV.bat`.

## Desarrollo

```bash
# arrancar el servidor en primer plano
runtime\node.exe server\server.js

# abrir la UI en el navegador normal (sin modo --app)
# http://127.0.0.1:8910/?service=http://127.0.0.1:8910
```

No hay dependencias de npm: solo módulos nativos de Node. Para tocar la interfaz,
edita `app/js/netflix.js` y `app/css/netflix.css`; recarga la ventana con `Ctrl+R`
(o vuelve a abrirla).

Los binarios de `runtime/` se gestionan con Git LFS:

```bash
git lfs track "runtime/*.exe"   # ya está en .gitattributes
```

## Aviso

Este proyecto es un **cliente no oficial** y no está afiliado a XuperTV ni a sus
proveedores. No incluye, aloja ni distribuye contenido audiovisual: todo el catálogo
se solicita en tiempo real a un servicio de terceros, y la responsabilidad del uso
recae en quien lo ejecuta. Úsalo solo con contenido al que tengas derecho de acceso.

Las marcas, logos y nombres de terceros pertenecen a sus respectivos titulares.

## Créditos

- Interfaz y reproductor: XuperTV.
- Empaquetado portable para Windows: [@xJorss](https://github.com/xJorss).
- Motor de vídeo: [FFmpeg](https://ffmpeg.org/).
- Reproductor HLS: [hls.js](https://github.com/video-dev/hls.js).
