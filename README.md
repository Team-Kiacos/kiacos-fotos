# Kiacos.fotos

Suite de imagen que se ejecuta entera en el navegador: ninguna foto sale del dispositivo. Son tres herramientas en una sola página, disponibles en cinco idiomas (es, en, fr, de, eu). Es una web estática, sin build, sin framework y sin dependencias en producción.

1. **Anti-duplicado.** Borra los metadatos EXIF y aplica una variación de píxel imperceptible, para que una foto reutilizada no active la detección de duplicados de los marketplaces.
2. **Editor.** Recortar (con recuadro arrastrable), rotar, espejar, redimensionar, brillo, contraste y saturación, filtros preestablecidos, texto sobre la imagen (se mueve, se selecciona y se borra) y deshacer y rehacer.
3. **Conversor.** JPG, PNG y WebP entre sí, y **ICO multirresolución** (16, 32, 48, 64 y 256 px en un único fichero) para favicons e iconos de Windows.

Las tres herramientas aceptan la imagen igual: arrastrándola, pulsando la zona de carga o pegándola con Ctrl+V (una captura de pantalla no hace falta guardarla antes).

Producción: <https://fotos.kiacos.com>

## Probarlo en local

Los módulos ES y `fetch()` necesitan un servidor HTTP de verdad: abrir `index.html` con `file://` no funciona.

```bash
npx serve .
# o bien
python3 -m http.server 8080
```

Después se abre `http://localhost:3000/es` (o el puerto que corresponda). No hay paso de build, ni `package.json`, ni transpilación.

## Pruebas

```bash
node tests/content.mjs   # estático: enlaces, JSON-LD, hreflang, sitemap, paridad entre idiomas
node tests/run.mjs       # navegador: las tres herramientas, el teclado y la accesibilidad
node tests/solapes.mjs   # maqueta: solapes, bloques pegados y desbordes en 4 anchos y 5 idiomas
```

`content.mjs` no necesita nada. `run.mjs` necesita Playwright (`npm i -D playwright && npx playwright install chromium`) y levanta su propio servidor imitando las URL sin barra final de producción. Ni las pruebas ni `node_modules/` se despliegan (`.assetsignore` los excluye). Lo que vigila cada uno está en [`tests/README.md`](tests/README.md).

La integración continua (`.github/workflows/deploy.yml`) ejecuta `content.mjs` en cada push y en cada pull request. No despliega nada.

## Estructura

```
.
├── index.html                    # redirige al idioma del navegador (por defecto /es)
├── {es,en,fr,de,eu}/index.html   # contenido, SEO y interfaz de cada idioma
├── {es,en,fr,de,eu}/<legales>/   # privacidad y términos, con su nombre en cada idioma
├── 404.html, robots.txt, sitemap.xml, manifest.webmanifest
├── favicon.svg, favicon.ico, apple-touch-icon.png
├── og-image-{es,en,fr,de,eu}.png # tarjeta social de 1200×630 por idioma
├── fonts/                        # Archivo variable (400 a 800), autoalojada, con su licencia OFL
├── public/                       # iconos PWA que usa el manifiesto
├── css/
│   ├── critical.css   # tokens, @font-face, cortina de carga, estructura y huecos de anuncio (bloqueante)
│   ├── base.css       # tipografía, tarjetas, zona de arrastre, comprobaciones y preguntas frecuentes
│   └── components.css # botones, deslizadores, miniaturas, avisos, editor y ventanas modales
├── js/
│   ├── main.js          # arranque, pestañas, selector de idioma, cortina de carga
│   ├── ads-loader.js    # carga diferida de AdSense (inerte mientras no haya ID de editor)
│   ├── vendor/          # JSZip, solo para las descargas en ZIP
│   └── modules/
│       ├── canvas-utils.js  # utilidades compartidas (carga, lienzo, nombres, cola)
│       ├── antidup.js       # cadena anti-duplicado
│       ├── editor.js        # editor con pila de comandos
│       ├── converter.js     # conversor con ZIP por lotes
│       └── ico.js           # codificador ICO
├── tests/                    # pruebas estáticas y de navegador (no se despliegan)
├── _source/                  # logotipos originales, fuera del despliegue
└── wrangler.jsonc, _headers, .assetsignore, .github/workflows/deploy.yml
```

## Decisiones técnicas

### Editor sin agotar la memoria

Deshacer y rehacer no guardan imágenes: guardan **comandos** (rotar, espejar, recortar, filtro, color, redimensionar, texto) como pequeños objetos JSON. El lienzo se vuelve a pintar desde el único `ImageBitmap` base más la cadena de operaciones activas, así que la memoria no crece con la profundidad del historial. La pila tiene un tope (`MAX_OPS = 30`); al pasarlo, las operaciones más antiguas se hornean en la base y se conserva el fichero original para poder reiniciar.

La reproducción es asíncrona: cede el turno con `requestAnimationFrame` cada cinco operaciones y muestra una barra de progreso en vez de bloquear el hilo principal. Los deslizadores también se sincronizan con `requestAnimationFrame`, y si llega una petición de pintado mientras se está renderizando, queda pendiente y se repite al terminar.

Los textos son un caso aparte: el comando solo guarda su `id` y el objeto se pinta siempre al final, encima de todo, para que rotar o recortar después no lo tuerza. Aun así entran en la pila, de modo que Ctrl+Z quita el último texto como cualquier otra operación.

### Vista previa a escala

La vista previa se renderiza **a la escala en que se ve**, no a tamaño completo. Una foto de móvil tiene unos 12 megapíxeles y el lienzo en pantalla no pasa de unos cientos de píxeles CSS, así que repetir toda la cadena a tamaño real en cada movimiento de un deslizador sería lento. La escala se calcula sobre las dimensiones finales (un redimensionado explícito se sigue viendo nítido) y la exportación siempre se hace a escala 1. Bajo el lienzo se anuncia el tamaño real del resultado.

### Límites para no reventar el navegador

Las imágenes se cargan como `ImageBitmap` cuando el navegador lo permite. Por encima de 24 megapíxeles se reducen para que su lado más largo mida 4000 px (pensado sobre todo para Safari en iOS) y se avisa. Los lotes grandes (más de 40 imágenes) pasan solos a descargas una a una en lugar de acumular blobs en memoria.

### Cortina de carga

`html.kf-loading body { visibility: hidden }` evita ver la página a medio vestir mientras se aplican `base.css` y `components.css`, que se precargan. `main.js` la levanta en cuanto esas hojas están listas, sondeando por fotograma en lugar de esperar al evento `load` (que también esperaría a imágenes y anuncios), con un tope de 1,2 s. Hay dos redes de seguridad: un bloque `<noscript>` que la neutraliza y un temporizador de 2,5 s en línea por si `main.js` no llega a ejecutarse. Sin ellas, un fallo de red dejaría la pantalla en negro.

### i18n por carpetas

Cada idioma es un HTML estático físico (`/es`, `/en`, `/fr`, `/de`, `/eu`) con su SEO completo renderizado: títulos, descripciones, JSON-LD con la FAQ y `hreflang`. No hay carga de traducciones ni hidratación, y el rastreador ve el contenido en el idioma del usuario. Las cadenas de interfaz (avisos, etiquetas) también van en línea y el JS las lee de atributos `data-*` del `<body>`. Cambiar un texto significa replicarlo en los cinco HTML, y `tests/content.mjs` comprueba que no se descuelgue ninguno (mismas cadenas, mismos identificadores, FAQ visible igual a la del JSON-LD).

El selector de idioma son enlaces reales, así que funciona sin JavaScript, y conserva la pestaña activa mediante el hash (`/es#converter` pasa a `/en#converter`). La forma canónica de cada URL no lleva barra final (`html_handling: drop-trailing-slash`).

### Cola de imágenes

Al cargar fotos en el anti-duplicado o en el conversor, la zona de arrastre se encoge a una franja y la cola aparece justo debajo, con las miniaturas nuevas entrando con un fundido corto. Si la cola queda fuera de la vista, la página baja hasta ella. Con movimiento reducido no hay animación ni desplazamiento suave.

### Privacidad sin terceros

No hay backend, analítica, telemetría ni `localStorage`. El EXIF desaparece porque la imagen se recodifica a través de un lienzo. La página solo carga ficheros propios: HTML, CSS, JS, la tipografía Archivo en `fonts/` (autoalojada, la política CSP no permite Google Fonts) y JSZip desde `js/vendor/`, y este último solo al pulsar una descarga en ZIP. Mientras no haya ID de AdSense configurado, no se hace ninguna petición a terceros, y las pruebas lo comprueban.

### Anuncios

`js/ads-loader.js` es inerte mientras `PUBLISHER_ID` valga `ca-pub-PENDING`. Los huecos del HTML (`.ads-slot`) no se pintan mientras no tengan el atributo `data-ad-slot`, así que no ocupan espacio ni dejan marcos vacíos. Cuando AdSense apruebe el dominio basta con poner el ID de editor real y los IDs de hueco; el consentimiento lo gestiona Google Privacy & Messaging, no hay banner de cookies propio.

### Tema "Darkroom"

La interfaz es oscura a propósito: un fondo claro falsea el color percibido de una foto. Todo color, radio, sombra y duración sale de un token `--fk-*` en `css/critical.css`. Naranja de acento (`#FF7A45`) con texto de tinta encima, una sola familia tipográfica (Archivo), una única curva de movimiento y una única sombra, reservada a lo que flota (menú, ventana modal, aviso). Sobre fondo oscuro no se usan sombras para separar, sino salto de tono y un borde de 1 px. Se respeta `prefers-reduced-motion`.

Las preguntas frecuentes son una tira de negativo fotográfico: perforaciones a los lados y, en el borde, la marca de la película ("KIACOS 400 1A", con el número de fotograma contado por CSS).

### Accesibilidad

Pestañas con el patrón APG (flechas, Inicio y Fin, `tabindex` móvil), todos los controles con nombre accesible, un `<main>` por página, diálogos que atrapan el foco, se cierran con Escape y lo devuelven al botón que los abrió, y contraste AA en todo el texto que hay que leer. `tests/run.mjs` vigila todo esto, incluido el contraste calculado sobre el DOM.

## Despliegue en Cloudflare Workers

La web se sirve como **assets estáticos de un Worker de Cloudflare**, sin código de Worker, enlazada al dominio `fotos.kiacos.com`. No hay build: se publica la raíz del repositorio tal cual.

| Fichero | Qué hace |
|---|---|
| `wrangler.jsonc` | Nombre, dominio personalizado, `drop-trailing-slash` y página 404 |
| `_headers` | CSP, cabeceras de seguridad y `Cache-Control` por tipo de fichero (inmutable en estáticos, revalidación en HTML, JS y CSS) |
| `.assetsignore` | Lo que no se publica: `.git`, `tests/`, `_source/`, el README y la configuración |

```bash
npx wrangler login     # una vez
npx wrangler deploy
```

## Licencia

Código publicado para consulta. Todos los derechos reservados, Iker Fortes Reinaga.
