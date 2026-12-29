// Which paths the renderer may ask to preview, reveal or open (only what the Materials tab
// lists), and what kind of preview a file gets. Pure, so it is unit-tested.
import { extname } from 'node:path';
import type { MaterialEntryView, MaterialItemView } from '../../shared/state/claude.ts';

/** Every path the tab shows: the entries themselves and every listed item. */
export function listedPaths(entries: readonly MaterialEntryView[]): ReadonlySet<string> {
  const out = new Set<string>();
  const walk = (items: readonly MaterialItemView[]) => {
    for (const i of items) {
      out.add(i.absolutePath);
      if (i.children) walk(i.children);
    }
  };
  for (const e of entries) {
    if (e.exists) out.add(e.absolutePath);
    walk(e.items);
  }
  return out;
}

export type PreviewKind = 'image' | 'pdf' | 'text';

const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif', '.ico']);
const TEXT = new Set([
  '.txt', '.md', '.markdown', '.tex', '.bib', '.bbl', '.sty', '.cls', '.csv', '.tsv', '.json', '.jsonl', '.ndjson',
  '.yaml', '.yml', '.toml', '.xml', '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.java',
  '.kt', '.swift', '.c', '.h', '.cpp', '.hpp', '.rs', '.go', '.rb', '.sh', '.diff', '.patch', '.log', '.ini', '.cfg', '.r', '.sql',
]);

/** The preview a file gets by its extension; undefined means "look at the bytes". */
export function previewKind(name: string): PreviewKind | undefined {
  const ext = extname(name).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (IMAGES.has(ext)) return 'image';
  if (TEXT.has(ext) || ext === '') return 'text';
  return undefined;
}

/** UTF-8 sequences are at most this long: a sample cut mid-character is still text. */
const MAX_UTF8_TAIL = 3;

/** True when a sample of a file reads as text (no NUL bytes, valid UTF-8). */
export function looksLikeText(sample: Uint8Array): boolean {
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample.subarray(0, Math.max(0, sample.length - MAX_UTF8_TAIL)));
    return true;
  } catch {
    return false;
  }
}
