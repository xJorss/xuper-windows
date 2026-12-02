# XuperTV para Windows

Cliente de escritorio **portable** para el catálogo XuperTV, empaquetado para Windows 10/11.
No requiere instalar nada: Node.js y FFmpeg van embebidos en la carpeta.

---

## Índice

- [Qué es](#qué-es)
- [Características](#características)
- [Requisitos](#requisitos)
- [Instalación y uso](#instalación-y-uso)
- [Atajos de teclado](#atajos-de-teclado)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Cómo funciona](#cómo-funciona)
- [Configuración](#configuración)
- [Desarrollo](#desarrollo)
- [Aviso](#aviso)

---

## Qué es

XuperTV para Windows es un envoltorio de escritorio sobre el catálogo web de XuperTV.
Al abrir la aplicación se levanta un servidor HTTP local que sirve la interfaz y hace de
puente con el portal: crea la sesión anónima, pide el catálogo y enruta los streams por un
relay FFmpeg local cuando el origen entrega MPEG-TS o HEVC.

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
├── app/                     # interfaz web
│   ├── index.html
│   ├── css/netflix.css
│   ├── js/netflix.js        # lógica de la UI y el reproductor
│   ├── js/hls.min.js        # reproductor HLS
│   ├── js/webOSTV.js        # shim de compatibilidad
│   ├── data/radios.json     # emisoras de radio
│   ├── images/              # iconos y logos
│   └── config/api.js        # configuración del cliente
├── server/                  # backend Node.js
│   ├── server.js            # servidor HTTP local
│   ├── magis.js             # cliente del portal (sesión, catálogo, resolución)
│   ├── proxy.js             # proxy de medios y subtítulos
│   ├── ffmpeg-relay.js      # relay FFmpeg (TS/HEVC → fMP4)
│   └── ts-indexer.js        # indexador de segmentos MPEG-TS
├── tools/
│   └── smoke-test.js        # prueba de humo del servidor
└── runtime/                 # binarios embebidos (Git LFS)
    ├── node.exe             # Node.js v24.18.0
    └── ffmpeg.exe           # FFmpeg 8.1.2
```

## Cómo funciona

```
┌──────────────────┐                     ┌──────────────────────┐
│  Navegador       │ ◄──── interfaz ──── │  server.js           │
│  (modo --app)    │                     │  servidor local      │
└──────────────────┘                     └───────────┬──────────┘
         │                                          │
         │ video                                    │ sesión y catálogo
         ▼                                          ▼
┌──────────────────┐                     ┌──────────────────────┐
│ ffmpeg-relay     │ ◄── stream crudo ── │  Portal XuperTV      │
│ fMP4             │                     │  (sesión anónima)    │
└──────────────────┘                     └──────────────────────┘
```

El servidor escucha únicamente en `127.0.0.1`, así que nada queda expuesto a la red
local. El relay FFmpeg solo entra en juego cuando el origen entrega MPEG-TS o HEVC;
el resto de contenido se reproduce directamente.

## Configuración

- **`app/config/api.js`** — modo del cliente, timeout (30 s) y versión de sesión.
- **`server/magis.js`** — hosts del portal, versión de APK, cabeceras y claves de
  cifrado del cuerpo de las peticiones. Es el único archivo que hay que tocar si el
  portal cambia de dominio o de versión.
- **`server/seeds.json`** — caché local de sesiones. **No se versiona**: se genera solo
  la primera vez que arrancas la app.
- **`server/session.json`** — sesión activa. **No se versiona.**

## Desarrollo

```bash
# arrancar el servidor en primer plano
runtime\node.exe server\server.js

# prueba de humo (levanta el servidor, comprueba 16 puntos y lo apaga)
runtime\node.exe tools\smoke-test.js
```

No hay dependencias de npm: solo módulos nativos de Node. Para tocar la interfaz,
edita `app/js/netflix.js` y `app/css/design.css`; recarga la ventana con `Ctrl+R`
(o vuelve a abrirla).

`app/css/netflix.css` es la estructura heredada: el JavaScript depende de sus
clases `nf-*` y no conviene renombrarlas. El aspecto lo manda `app/css/design.css`,
que se carga después y define los tokens (color, espacio, tipografía, radios),
la escala compacta para ventanas de 720p y el sistema de foco.

## Ventana de escritorio

`XuperTV.vbs` abre la app con `--app` de Chromium: ventana propia, sin pestañas,
sin barra de direcciones y con un perfil aislado en
`%LOCALAPPDATA%\XuperTV\BrowserProfile`, así que no comparte sesión con la
navegación normal ni hereda las pestañas que quedaron abiertas. Si ya hay una
ventana abierta, la trae al frente en vez de duplicarla, y apaga el servidor
cuando se cierra la ventana.

El HTML, el CSS y el JS se sirven con `Cache-Control: no-cache` y las URLs de los
assets llevan un sello (`?v=...`) que cambia en cada arranque del servidor: una
actualización se ve al recargar, sin esperar a que caduque la caché del navegador.

El servidor escucha solo en `127.0.0.1`, restringe CORS a su propio origen y bloquea
destinos de red privada en los proxies de subtítulos y listas M3U. Los endpoints que
cambian estado (`/prewarm`, `/abortMedia`) exigen un token efímero que se genera en
cada arranque y se incrusta en `index.html`.

Los registros se escriben en `%LOCALAPPDATA%\XuperTV\app.log` (rotación a 2 MB), además
de la consola.

> `server/magis.js` se distribuye minificado y sin código fuente: si el portal cambia de
> dominio o de versión, es el único archivo que hay que tocar a mano.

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
