/* ============================================================
   ads-loader.js — Lazy Google AdSense injection.
   CMP is handled by Google Privacy & Messaging (configured
   in AdSense console), NOT by this script.
   ============================================================ */

// Replace PENDING with your real publisher ID once AdSense approves the domain.
const PUBLISHER_ID = 'ca-pub-PENDING';

export function initAds() {
  if (PUBLISHER_ID === 'ca-pub-PENDING') return;       // placeholder mode: keep slots visible as styled boxes
  if (typeof window === 'undefined') return;
  const host = window.location.hostname;
  if (!host.endsWith('kiacos.com') && host !== 'localhost') return;

  const s = document.createElement('script');
  s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${PUBLISHER_ID}`;
  s.async = true;
  s.crossOrigin = 'anonymous';
  s.setAttribute('data-ad-client', PUBLISHER_ID);
  document.head.appendChild(s);

  document.querySelectorAll('.ads-slot[data-slot]').forEach(slot => {
    const placeholder = slot.querySelector('.ads-placeholder');
    if (placeholder) placeholder.remove();
    const ins = document.createElement('ins');
    ins.className = 'adsbygoogle';
    ins.style.display = 'block';
    ins.setAttribute('data-ad-client', PUBLISHER_ID);
    ins.setAttribute('data-ad-slot', slot.dataset.adSlot || '0000000000');
    ins.setAttribute('data-ad-format', slot.dataset.adFormat || 'auto');
    ins.setAttribute('data-full-width-responsive', 'true');
    slot.appendChild(ins);
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch {}
  });
}
