# Kiacos.fotos

Suite de imagen que se ejecuta entera en el navegador. Tres herramientas en una:

Las tres aceptan la imagen igual: arrastrándola, pulsando la zona de carga o **pegándola con Ctrl+V** —una captura de pantalla ya no hay que guardarla a disco primero.

1. **Anti-duplicado** — borra EXIF y aplica variación de píxel imperceptible para que una foto reutilizada no active la detección de duplicados de Vinted, Wallapop o eBay.
2. **Editor** — recortar (con recuadro arrastrable), rotar, espejar, redimensionar, sliders de brillo/contraste/saturación, presets de filtro, texto encima (se mueve, se escala y se borra), deshacer/rehacer (pila de comandos, anti-OOM). La vista previa se renderiza a la escala en que se ve; la exportación, siempre a tamaño real.
3. **Conversor** — JPG ⇄ PNG ⇄ WebP + **ICO multi-resolución** (16/32/48/64/256 px en un fichero) para favicons e iconos de Windows.

5 idiomas (ES / EN / FR / DE / EU), 100 % del procesamiento en el cliente. Subproducto de [Kiacos](https://kiacos.com).

## Tema «Darkroom»

Piel propia del producto, **oscuro único** — un editor de fotos con fondo claro falsea el color percibido de la imagen. Todo color, radio, sombra y duración sale de un token `--fk-*` en `css/critical.css`; no hay hexes sueltos en los componentes.

| | |
|---|---|
| Fondos | `--fk-void #141414` (lienzo) → `--fk-bg #1A1A1A` (página) → `--fk-surface #242424` (tarjeta) → `--fk-surface-2 #2E2E2E` (campo) |
| Líneas | `--fk-hairline #3A3735` a 1px · `--fk-hairline-2 #4A4644` en hover |
| Texto | `--fk-text #F3F2F2` · `--fk-muted #9B9797` (todo lo que haya que leer, incluido el texto pequeño) · `--fk-muted-2 #7D7979` **solo** para lo deshabilitado y lo decorativo: no llega a 4,5:1 sobre `--fk-surface` |
| Acento | **`--fk-accent #FF7A45`**, naranja de la casa. Encima siempre va tinta `--fk-on-accent #1A1A1A`, nunca blanco |
| Radios | chip 10 · control 14 · card 18 · panel 28 · cápsula 999 |
| Tipografía | **Archivo** (variable 400–800, autoalojada en `fonts/`), una sola familia |
| Movimiento | curva única `cubic-bezier(.2,1,.3,1)` con 180 / 320 / 800 ms + `prefers-reduced-motion` |

**Reglas que no se negocian:**

- **No usar `#EC3013`** (es el rojo de Kiacos.nexo) ni **`#7C3AED`** (el violeta de Kiacos.central). Cada producto tiene su piel; solo comparten el sello «by kiacos».
- Sobre oscuro **no se usan sombras para separar**: salto de tono + borde de 1px. La única sombra permitida es `--fk-float`, para lo que flota de verdad (menú, modal, toast).
- El badge de contorno **100 % LOCAL** va en la cabecera y **siempre visible**: la privacidad es el argumento del producto.
- El chip **← BY KIACOS** enlaza a `kiacos.com`. Es obligatorio en las tres pieles de producto: es lo que une los tres sitios.
- La foto es lo único luminoso de la pantalla. Nada de marcos gruesos ni overlays de color sobre la imagen; el lienzo es `--fk-void` y la transparencia se dibuja con tablero de 8px `#1F1F1F`/`#262626`.

Los logos raster de la piel anterior (violeta) **no se referencian**: la cabecera es tipográfica (`fotos.kiacos.com` a 700/12px). Se conservan en `_source/`, que no se despliega, por si algún día se rehacen en naranja. En `public/` solo quedan los iconos PWA que sí usa el manifiesto.

## Desarrollo local

Los módulos ES y `fetch()` necesitan un servidor HTTP real — **abrir `index.html` por `file://` falla**.

```bash
npx serve .            # recomendado
python -m http.server 8080
```

Luego `http://localhost:3000/es` (o tu puerto).

Sin paso de build. Sin `package.json`. Sin transpilación.

## Pruebas

```bash
node tests/content.mjs   # estático: enlaces, JSON-LD, hreflang, sitemap, paridad i18n
node tests/run.mjs       # navegador: las tres herramientas y el teclado
```

`content.mjs` no necesita nada; `run.mjs` necesita Playwright (`npm i -D playwright`)
y levanta su propio servidor imitando las URL sin barra final de producción. Ni las
pruebas ni `node_modules/` se despliegan (`.assetsignore` los excluye). Detalle de lo que vigila cada uno en [`tests/README.md`](tests/README.md).

## Estructura

```
.
├── index.html                    # fallback i18n (redirige a /es)
├── {es,en,fr,de,eu}/index.html   # SEO + contenido + UI por idioma
├── {es,en,fr,de,eu}/{privacidad,terminos}/  # legales por idioma
├── 404.html, robots.txt, sitemap.xml, manifest.webmanifest
├── favicon.svg, favicon.ico, apple-touch-icon.png
├── og-image-{es,en,fr,de,eu}.png   # tarjetas 1200×630 por idioma
├── fonts/
│   ├── archivo-latin.woff2         # variable 400–800, autoalojada
│   ├── archivo-latin-ext.woff2
│   └── OFL.txt                     # licencia SIL OFL 1.1 de Archivo
├── public/
│   └── icon-{192,512}.png, icon-maskable-512.png   # los que usa el manifiesto
├── css/
│   ├── critical.css   # @font-face + tokens + cortina + shell + tabs + reserva de anuncios (bloqueante)
│   ├── base.css       # tipografía + tarjeta + dropzone + comprobaciones + FAQ (precargado)
│   └── components.css # botones, sliders, tiles, toasts, editor, modales (precargado)
├── js/
│   ├── main.js        # bootstrap, router de pestañas, idioma, relleno de sliders, fadeUp
│   ├── ads-loader.js  # inyección diferida de AdSense (inerte hasta poner el pub-ID)
│   └── modules/
│       ├── canvas-utils.js  # helpers compartidos
│       ├── antidup.js       # pipeline anti-duplicado (borrado EXIF + jitter de píxel)
│       ├── editor.js        # editor con pila de comandos (replay asíncrono, anti-OOM)
│       ├── converter.js     # conversor multi-formato con ZIP por lotes
│       └── ico.js           # codificador ICO (BMP <64px, PNG ≥64px, bytesInRes correcto)
├── tests/             # comprobaciones estáticas y de navegador (no se despliegan)
├── wrangler.jsonc, _headers, .assetsignore
└── .github/workflows/deploy.yml
```

## Cortina de carga

`html.kf-loading body { visibility: hidden }` evita ver la página a medio vestir mientras se aplican `base.css` y `components.css`. La levanta `main.js` en cuanto esas hojas están listas — **no** en el evento `load`, que además esperaría a imágenes y anuncios. Se sondea por `requestAnimationFrame` en vez de escuchar `load`: el módulo es diferido, así que si una hoja falla su evento de error ya ha pasado cuando el módulo corre. Tope de 1,2 s.

Como la levanta el JS, hay dos redes de seguridad, y las dos importan: un bloque `<noscript>` que la neutraliza entera (sin JavaScript la página se lee y hasta se cambia de idioma, porque el selector son enlaces reales) y un `setTimeout` de 2,5 s en línea en la cabecera por si `/js/main.js` no llega a ejecutarse. Sin ellas, un fallo de red en un fichero deja la pantalla en negro.

## i18n por subdirectorios físicos

Cada idioma es un **HTML estático físico** (`/es/`, `/en/`…). Todo el SEO (títulos, descripciones, JSON-LD de FAQ, hreflang) está renderizado estáticamente — sin fetch de JS, sin hidratación. El crawler ve el HTML completo en el idioma del usuario.

Las cadenas de UI (toasts, etiquetas de botón) también van en línea en cada HTML; el JS las lee de los atributos `<body data-toast-*="...">`. **No hay `/locales/` ni `i18n.js`.** Un cambio de copy se replica a mano en los 5.

El selector de idioma de la cabecera conserva la pestaña actual vía hash: `/es#converter` → EN → `/en#converter`. Los ítems son enlaces reales, así que el cambio de idioma también funciona sin JavaScript.

`wrangler.jsonc` sirve con `html_handling: drop-trailing-slash`, así que la forma canónica de cada URL va **sin barra final** (`/es`, `/es/terminos`). Los enlaces internos la respetan para no encadenar un 301 en cada clic.

## Editor anti-OOM

Deshacer/rehacer guarda **metadatos JSON de comando** (rotate/flip/crop/filter/color/resize/text). El canvas se re-renderiza desde el único `ImageBitmap` base más la cadena de operaciones activas. La RAM se queda en ~50-100 MB sea cual sea la profundidad de la pila. El replay cede a `requestAnimationFrame` cada 5 operaciones y muestra una barra de proceso (nunca un spinner girando) para no congelar el hilo principal.

Bajo el lienzo se anuncia el tamaño **real** del resultado (`2400 × 1600 px`), que con la vista previa a escala ya no coincide con lo que mide el `<canvas>`.

La vista previa se renderiza **a la escala en que se ve**, no a tamaño completo: una foto de móvil son 12 Mpx y el lienzo en pantalla no llega a 800 CSS px, así que replicar la cadena entera en cada tirón del slider costaba ~760 ms por fotograma (1,9 s con ocho operaciones). A escala de pantalla son 82 y 147 ms. La escala se calcula sobre las dimensiones **finales**, de modo que un redimensionado explícito se sigue viendo nítido, y la exportación replica siempre a `scale = 1`.

Los textos son un caso aparte: el comando solo guarda su `id` y el objeto se pinta **al final**, encima de todo, para que rotar o recortar después no lo tuerza. Aun así entra en la pila, así que Ctrl+Z quita el último texto añadido igual que cualquier otra operación. Se selecciona con un clic (marco punteado, solo en pantalla) y se borra con Supr; borrarlo también retira su comando, para que rehacer no resucite un texto que ya no existe.

## Anuncios (AdSense + CMP de Google)

`js/ads-loader.js` tiene `PUBLISHER_ID = 'ca-pub-PENDING'` — en ese estado el script **no hace nada**. Los huecos del HTML se quedan como marcadores con `min-height` reservado (sin salto de layout al activarlos).

Para encenderlos cuando AdSense apruebe el dominio:

1. **Solicitar** AdSense para `fotos.kiacos.com` y esperar la aprobación.
2. **Sustituir** `PUBLISHER_ID` en `js/ads-loader.js` por el `ca-pub-XXXXXXXXXX` real.
3. **Activar** Privacidad y mensajes en [adsense.google.com](https://adsense.google.com/) → mensaje RGPD → «Gestionar sitios» → publicar para `fotos.kiacos.com`. Google inyecta su CMP certificado IAB TCF v2.2. **No montar un banner de cookies propio** — AdSense suspende cuentas por CMP no certificados en la UE.
4. **Poner los IDs de hueco** en cada `<aside class="ads-slot" data-slot="..." data-ad-slot="...">` desde el panel de AdSense.

## Despliegue en Cloudflare

Desde noviembre de 2026 la web es un **Worker de Cloudflare con assets estáticos** (`kiacos-fotos`,
sin código de Worker) enlazado a `fotos.kiacos.com`, en la misma cuenta y zona que kiacos.com. No
hay build: se publica la raíz del repo tal cual.

| Fichero | Qué hace |
|---|---|
| `wrangler.jsonc` | Nombre, dominio y `drop-trailing-slash` (`/es` sirve `es/index.html`) |
| `_headers` | CSP (abre AdSense), cabeceras de seguridad y `Cache-Control` por tipo de fichero |
| `.assetsignore` | Lo que no se publica: `.git`, `tests/`, `_source/`, README, configuración |

```bash
npx wrangler login     # una vez
npx wrangler deploy    # publica en fotos.kiacos.com
```

En `/` sale `index.html`, que manda al visitante a su idioma (`/es`, `/en`, `/fr`, `/de`, `/eu`).
Antes Firebase Hosting (sitio `kiacos-fotos` de `kiacos-a4285`) lo hacía en el servidor con su
`i18n`; ahora es esa página la que reparte, como ya hacía de respaldo.

El workflow de `.github/workflows/deploy.yml` solo corre las comprobaciones de contenido: ya no
despliega.

## SEO

- HTML estático por idioma (sin hidratación): el crawler ve el contenido de inmediato. Y también quien tenga JavaScript desactivado: la cortina de carga se neutraliza con `<noscript>` y el selector de idioma son enlaces reales.
- `<title>`, `<meta description>`, tarjetas OG/Twitter, JSON-LD `WebApplication` + `FAQPage` — todo por locale.
- `hreflang` enlaza los 5 idiomas + `x-default → /es`.
- `sitemap.xml` + `robots.txt` en la raíz.
- `Cache-Control: immutable` en estáticos, `max-age=300 must-revalidate` en HTML/JSON vía `_headers`.
- Cabeceras de seguridad: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, CSP.

## Accesibilidad

Auditado con axe-core sobre las quince páginas, los diálogos abiertos y el menú desplegado: **sin incidencias**. Lo que lo sostiene, y que `tests/run.mjs` vigila:

- Pestañas con el patrón APG (flechas, Inicio/Fin, tabindex móvil) y paneles enlazados en ambos sentidos con su pestaña.
- Todo control tiene nombre accesible: los diez interruptores del anti-duplicado, los sliders y los `<select>` apuntan a su etiqueta con `aria-labelledby` (el texto vive en un `<span>` hermano, no en un `<label for>`).
- Un `<main>` por página y un `<h2>` —invisible— por herramienta, para poder saltar entre ellas.
- Los diálogos atrapan el foco, se cierran con Escape y lo devuelven al botón que los abrió. El de recorte es la excepción a propósito: no es `aria-modal` porque deja el lienzo accesible.
- Contraste AA en todo el texto que haya que leer. `--fk-muted-2` queda solo para lo deshabilitado y lo decorativo, que la norma exime.

## Privacidad

Todo el procesamiento de canvas es local. Sin backend. Sin analítica. Sin telemetría. Sin `localStorage`. El EXIF se elimina al recodificar por canvas. **Cero peticiones a terceros** mientras AdSense siga apagado; la página carga únicamente:

- CSS/JS/HTML propios.
- Archivo en woff2 desde `fonts/`, **autoalojada** — antes venía de `fonts.googleapis.com`, que son dos handshakes extra y un tercero en una página cuyo argumento es que no habla con nadie. La CSP ya no permite `fonts.googleapis.com` ni `fonts.gstatic.com`.
- JSZip 3.10 desde `js/vendor/`, cargado **solo** al pulsar una descarga ZIP.
- (Futuro) el script de AdSense + el CMP de Google, **solo tras configurarlo a mano**.

## Licencia

Producto interno de Kiacos. Todos los derechos reservados.
