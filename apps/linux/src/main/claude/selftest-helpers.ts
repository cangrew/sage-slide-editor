// Self-test helpers for the Claude pane and the Materials tab: reading and clicking the talk
// window's own page, capturing one pane of it, and the transcript as claude.txt holds it.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChatState } from '@sage/app-core/claude-chat';
import type { App } from '../app.ts';
import type { SelfTestContext } from '../selftest/runner.ts';
import { captureRetrying } from '../platform/capture.ts';

/** Evaluates an expression in the talk window's page. */
export async function pageEval<T = unknown>(app: App, expression: string): Promise<T> {
  const wc = app.window?.webContents;
  if (!wc || wc.isDestroyed()) throw new Error('the talk window is gone');
  return (await wc.executeJavaScript(expression, true)) as T;
}

/** Clicks the tab labelled `label` of the pane `pane` (".navigator-pane", ".right-pane"). */
export async function clickTab(app: App, pane: string, label: string): Promise<boolean> {
  const sel = JSON.stringify(`${pane} .tabs button`), want = JSON.stringify(label);
  return pageEval<boolean>(app, `(() => { const b = [...document.querySelectorAll(${sel})].find((x) => x.textContent === ${want}); if (!b) return false; b.click(); return true; })()`);
}

/** Writes a PNG of the element `selector` of the talk window. */
export async function capturePane(app: App, ctx: SelfTestContext, selector: string, name: string): Promise<boolean> {
  const sel = JSON.stringify(selector);
  const r = await pageEval<{ x: number; y: number; width: number; height: number } | null>(app,
    `(() => { const e = document.querySelector(${sel}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  if (!r || r.width < 1 || r.height < 1) return false;
  const img = await captureRetrying(() => app.window!.webContents.capturePage({
    x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height),
  }));
  if (img.isEmpty()) return false;
  ctx.write(name, img.toPNG());
  return true;
}

/** The transcript as the chat holds it (claude.txt, as the Mac self-test writes it). */
export function transcriptText(c: ChatState): string {
  const lines = c.entries.map((e) => {
    switch (e.kind) {
      case 'user': return `USER: ${e.text}`;
      case 'assistant': return `CLAUDE: ${e.text}`;
      case 'tool': return `TOOL ${e.row.name} [${e.row.status}] ${e.row.summary}${e.row.beat !== undefined ? ` beat=${e.row.beat}` : ''}`;
      case 'notice': return `NOTICE: ${e.text}`;
    }
  });
  return `${lines.join('\n')}\nfooter: last ${c.lastCost ?? 0} session ${c.sessionCost} context ${c.contextTokens ?? 0}\n`;
}

/**
 * A write by Claude to `rel` in the open talk `root`: the bytes go to disk, and the editing
 * hooks hear it as Claude's change (the sidecar labels the bridge's writes so), listing `rel`
 * as rebasable when `rebasable` is set. Resolves once the undo history has been pruned for it.
 */
export async function claudeWrite(app: App, root: string, rel: string, content: Buffer, rebasable = false): Promise<void> {
  writeFileSync(join(root, rel), content);
  await app.editing.changedExternally(rebasable ? { paths: [rel], source: 'claude', rebasable: [rel] } : { paths: [rel], source: 'claude' });
}
