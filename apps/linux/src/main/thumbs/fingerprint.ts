// A fingerprint of what is visible after a seek (ThumbnailStore.fingerprintJS): every element
// with a non-zero effective opacity, its attributes, text, and the computed properties
// animations drive, plus the page's style sheets. Two 32-bit FNV-1a hashes with different seeds.
// A function body for FilmHost.call; `at` is the hold time to seek to first.
// Linux addition: style and class attributes are normalized (declarations and tokens sorted,
// empty ones dropped). Which seeks came before leaves an empty style="" or a different declaration
// order behind; neither changes the frame, and counting them made unchanged holds re-render.
export const FINGERPRINT_JS = `
if (window.T) T.seek(at);
let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
const mix = (s) => {
  s = String(s);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  h1 = Math.imul(h1 ^ 0xff, 16777619) >>> 0;
};
const norm = (name, v) => name === 'style' ? v.split(';').map((d) => d.trim()).filter(Boolean).sort().join(';')
  : name === 'class' ? v.split(/\\s+/).filter(Boolean).sort().join(' ') : v;
const walk = (el, op) => {
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden') return;
  const o = op * parseFloat(cs.opacity || '1');
  if (o < 0.002) return;
  const attrs = [...el.attributes].map((a) => [a.name, norm(a.name, a.value)]).filter(([n, v]) => v !== '' || (n !== 'style' && n !== 'class'))
    .map(([n, v]) => n + '=' + v).join(' ');
  mix(el.tagName + ' ' + attrs + ' | ' + cs.opacity + ' ' + cs.transform + ' ' + cs.filter + ' ' + cs.clipPath + ' '
      + cs.strokeDashoffset + ' ' + cs.color + ' ' + cs.backgroundColor + ' ' + cs.offsetDistance);
  for (const n of el.childNodes) {
    if (n.nodeType === 3) mix('#' + n.data);
    else if (n.nodeType === 1) walk(n, o);
  }
};
const stage = document.querySelector('.stage') || document.body;
walk(stage, 1);
for (const s of document.querySelectorAll('style')) mix(s.textContent);
mix(innerWidth + 'x' + innerHeight);
return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');`;
