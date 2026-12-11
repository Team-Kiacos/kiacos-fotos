# Pruebas

Dos guiones sin infraestructura: se ejecutan con Node y **no forman parte del
sitio** (`.assetsignore` los excluye del despliegue).

```bash
node tests/content.mjs   # estático: enlaces, JSON-LD, hreflang, sitemap, paridad i18n
node tests/run.mjs       # navegador: las tres herramientas y el teclado
node tests/solapes.mjs   # maqueta: solapes, bloques pegados y desbordes en 4 anchos y 5 idiomas
```

`content.mjs` no necesita nada. `run.mjs` necesita Playwright:

```bash
npm i -D playwright && npx playwright install chromium
```

Es la única dependencia del repo y solo la usan las pruebas: el sitio sigue sin
paso de build y sin `package.json` propio.

## Qué vigila cada uno

**`content.mjs`**: lo que se rompe al mantener cinco idiomas a mano:

- Ningún `href`/`src` interno apunta a un fichero inexistente, y ninguno lleva
  barra final (Cloudflare la redirige).
- Los dos bloques JSON-LD de cada idioma son válidos y el `FAQPage` dice
  exactamente lo mismo que la FAQ visible.
- Los cinco HTML tienen el mismo juego de `data-toast-*` y los mismos `id`, así
  que ningún idioma se queda sin una cadena o sin un control.
- Cada página declara canonical, cinco `hreflang` y `x-default`, y su canonical
  aparece entre sus propios alternates.
- El sitemap lista las 15 URL públicas, todas resuelven y ninguna canónica se
  queda fuera.
- Cada idioma tiene su propia tarjeta OG y el fichero existe.

**`run.mjs`**: lo que solo se ve con un navegador de verdad. Levanta su propio
servidor estático imitando las URL sin barra final de producción y
fabrica las imágenes de prueba en la propia página (no hay binarios en el repo):

- Los cinco idiomas arrancan, levantan la cortina y no piden nada a terceros.
- Anti-duplicado: un PNG sin "cambio de formato" sigue saliendo PNG. Y lo que
  vende el producto: una foto que entra con un segmento EXIF sale sin él, con
  más de la mitad de los píxeles cambiados pero menos de 12/255 de diferencia
  media, y un recorte dentro de lo que promete la FAQ. La comparación compensa
  el recorte antes de mirar los píxeles: sin eso mide el desplazamiento, no el
  color, y da por bueno un producto que no cambia ningún color.
- Conversor: salida ICO, y dos ficheros que darían el mismo nombre no se pisan
  dentro del ZIP.
- Editor: rotar, deshacer, exportar a JPG con fondo blanco (no negro), y añadir,
  deseleccionar y borrar un texto.
- Recorte visual: las asas se arrastran con el panel abierto, las ocho se pueden
  pinchar, el recuadro sobrevive a un cambio de escala del lienzo y "Aplicar"
  recorta.
- Pegar una imagen con Ctrl+V la carga en la herramienta activa y pegar texto no
  hace nada.
- Los cinco filtros en un navegador **sin `ctx.filter`** (Safari < 16.4) dan el
  mismo color que el camino nativo, y el anti-duplicado sigue funcionando ahí.
- Degradación: sin JavaScript y con `/js/main.js` caído la página se lee igual;
  una imagen ilegible se marca con error; sin JSZip se avisa.
- Teclado: flechas entre pestañas, tabindex móvil, menú de idioma con Escape y
  diálogos que atrapan el foco y lo devuelven.

- Métricas de carga en móvil con 4G lento y CPU ×4: sin desplazamiento de diseño
  (CLS 0), primer pintado por debajo de 2,5 s y menos de 400 KB.

Cualquier fallo devuelve código de salida 1.

**`solapes.mjs`**: recorre la página a 390, 768, 1280 y 1920 px en los cinco idiomas, en
cada estado que cambia la maqueta (vacía, cola llena, procesado, conversor a ICO, editor
con imagen y preguntas abiertas), y falla si dos cajas se pisan, si dos bloques del flujo
quedan a menos de 8 px o si algo se sale por la derecha. Los toasts flotan a propósito y
no cuentan. Necesita Playwright, como `run.mjs`.
