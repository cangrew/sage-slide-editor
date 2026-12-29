// Loads the woff2 faces of the themes on screen (AppThemes.registerFonts in Swift registers them
// with Core Text): each sage-film:// file once, through the FontFace API, so the cards' "Aa"
// and the editor's preview draw in the theme's own fonts.
import { useEffect } from 'react';
import type { FontFaceView } from '../../../shared/state/themes.ts';

const loaded = new Set<string>();

function load(face: FontFaceView): void {
  if (loaded.has(face.url) || !face.url.startsWith('sage-film://')) return;
  loaded.add(face.url);
  const f = new FontFace(face.family, `url("${face.url}") format("woff2")`, { weight: face.weight, style: face.style, display: 'block' });
  f.load().then((ok) => { document.fonts.add(ok); }, () => { loaded.delete(face.url); });
}

export function useThemeFonts(faces: readonly FontFaceView[]): void {
  const key = faces.map((f) => f.url).join('\n');
  // Keyed by the URLs: a new array with the same faces loads nothing again.
  useEffect(() => { for (const f of faces) load(f); }, [key]);
}
