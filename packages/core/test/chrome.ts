// Headless Chrome helpers for the browser-equivalence tests (PLAN 12.3 flags).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LINUX_CHROMES = ['/opt/google/chrome/chrome', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

/** Playwright's full Chromium in its default Linux cache (newest revision), when downloaded. */
function playwrightChromium(): string | null {
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'ms-playwright');
  let dirs: string[];
  try { dirs = fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)); } catch { return null; }
  dirs.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs) {
    const exe = path.join(cache, d, 'chrome-linux64', 'chrome');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

/** CHROME_BIN, else Google Chrome on macOS, else a system or Playwright Chromium on Linux. */
function findChrome(): string {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  if (process.platform === 'darwin') return MAC_CHROME;
  return LINUX_CHROMES.find((p) => fs.existsSync(p)) ?? playwrightChromium() ?? MAC_CHROME;
}

export const CHROME = findChrome();
export const hasChrome = fs.existsSync(CHROME);

async function chrome(args: string[]) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'talkc-chrome-'));
  try {
    return await run(CHROME, ['--headless=new', '--disable-gpu', `--user-data-dir=${profile}`, '--virtual-time-budget=3000', ...args], { maxBuffer: 64 << 20, timeout: 90_000 });
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}

/** `?cplist&layout&capture` — the runtime's hold list and Talk.layout JSON. */
export async function browserLayout(indexHtml: string): Promise<{ cplist: string; layout: { beats: { id: string; start: number; lastEnd: number; hold: number; at: number }[]; duration: number; diagnostics: { beat: string; code: string; sel?: string }[] } }> {
  const { stdout } = await chrome(['--dump-dom', pathToFileURL(indexHtml).href + '?cplist&layout&capture']);
  const pre = (id: string) => {
    const m = new RegExp(`<pre id="${id}">([\\s\\S]*?)</pre>`).exec(stdout);
    if (!m) throw new Error(`no <pre id="${id}"> in dump`);
    return m[1]!.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  };
  return { cplist: pre('cplist'), layout: JSON.parse(pre('layout')) };
}

/** The DOM of a page after its scripts ran, as serialized by `--dump-dom`. */
export async function dumpDom(indexHtml: string): Promise<string> {
  return (await chrome(['--dump-dom', pathToFileURL(indexHtml).href])).stdout;
}

/** One 1920x1080 frame at time t. */
export async function shoot(indexHtml: string, t: number, out: string): Promise<Buffer> {
  await chrome([`--screenshot=${out}`, '--window-size=1920,1080', '--hide-scrollbars', pathToFileURL(indexHtml).href + `?t=${t}&capture`]);
  return fs.readFileSync(out);
}
