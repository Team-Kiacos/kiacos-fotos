/* ============================================================
   ads-loader.js: inyección diferida de Google AdSense.
   El consentimiento (CMP) lo gestiona Google Privacy & Messaging,
   configurado en la consola de AdSense, NO este script.
   ============================================================ */

// Sustituir PENDING por el ID de editor real cuando AdSense apruebe el dominio.
const PUBLISHER_ID = 'ca-pub-PENDING';

export function initAds() {
  if (PUBLISHER_ID === 'ca-pub-PENDING') return;       // modo provisional: sin ID real no se carga nada
  if (typeof window === 'undefined') return;
  const host = window.location.hostname;
  // endsWith('kiacos.com') a secas también daría por bueno "otrokiacos.com".
  if (host !== 'kiacos.com' && !host.endsWith('.kiacos.com') && host !== 'localhost') return;

  const s = document.createElement('script');
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${PUBLISHER_ID}`;
  s.async = true;
  s.crossOrigin = 'anonymous';
  s.setAttribute('data-ad-client', PUBLISHER_ID);
  document.head.appendChild(s);

  document.querySelectorAll('.ads-slot[data-slot]').forEach(slot => {
    // Sin el ID real del hueco se pediría un anuncio con "0000000000": una
    // petición inválida por carga. Mejor dejar el marcador hasta configurarlo.
    if (!slot.dataset.adSlot) return;
    const placeholder = slot.querySelector('.ads-placeholder');
    if (placeholder) placeholder.remove();
    const ins = document.createElement('ins');
    ins.className = 'adsbygoogle';
    ins.style.display = 'block';
    ins.setAttribute('data-ad-client', PUBLISHER_ID);
    ins.setAttribute('data-ad-slot', slot.dataset.adSlot);
    ins.setAttribute('data-ad-format', slot.dataset.adFormat || 'auto');
    ins.setAttribute('data-full-width-responsive', 'true');
    slot.appendChild(ins);
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch {}
  });
}
