// The Materials sidebar's model (port of MaterialsTests.swift): talk.json's materials resolved
// and listed, and the paths a file dragged into the chat is attached under.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClaudeChat } from '../src/claude-chat.ts';
import type { SendParams } from '../src/claude-protocol.ts';
import { attachmentPath, declaredMaterials, listFolder, loadMaterials, materialId, outlineChildren } from '../src/materials.ts';
import { tempDir, write } from './support/temp.ts';

const TALK_JSON = '{"format":"sage-talk/1","title":"T","materials":{"paper":"../paper","pdf":"../paper/main.pdf","package":"../pkg","missing":"../nope","bad":7},"chapters":[]}';

/** base/talk (talk.json), base/paper (sources, figures, junk), base/pkg (deep), base/paper/main.pdf. */
function tree() {
  const base = tempDir('sage-materials-');
  write(join(base, 'talk/talk.json'), TALK_JSON);
  write(join(base, 'talk/scenes/c.html'), 'x');
  for (const f of ['paper/main.tex', 'paper/main.pdf', 'paper/sections/intro.tex', 'paper/sections/results.tex', 'paper/figures/b.png',
    'paper/figures/a.png', 'paper/.DS_Store', 'paper/node_modules/x/index.js', 'paper/build/out.pdf', 'paper/Appendix.tex',
    'pkg/data/raw/2024/runs.csv', 'pkg/README.md']) write(join(base, f), 'x');
  return { base, talk: join(base, 'talk') };
}

describe('Materials', () => {
  it('lists the declared materials', () => {
    const { base, talk } = tree();
    const e = loadMaterials(talk, { depth: 2, perFolder: 50 });
    expect(e.map((x) => x.key)).toStrictEqual(['missing', 'package', 'paper', 'pdf']);
    const byKey = Object.fromEntries(e.map((x) => [x.key, x]));
    expect(byKey.missing?.exists).toBe(false);
    expect(byKey.pdf).toMatchObject({ exists: true, isDirectory: false, items: [], path: '../paper/main.pdf' });
    expect(byKey.pdf?.absolutePath).toBe(join(base, 'paper/main.pdf'));
    // Folders first, then names in file manager order; hidden, node_modules and build skipped.
    const paper = byKey.paper!;
    expect(paper.items.map((i) => i.name)).toStrictEqual(['figures', 'sections', 'Appendix.tex', 'main.pdf', 'main.tex']);
    expect(paper.items[0]?.children?.map((i) => i.name)).toStrictEqual(['a.png', 'b.png']);
    expect(outlineChildren(paper.items[2]!)).toBeUndefined();
    expect(outlineChildren(paper.items[0]!)?.length).toBe(2);
    expect(materialId(paper.items[0]!)).toBe(join(base, 'paper/figures'));
    // Depth 2: pkg/data is listed, pkg/data/raw is a leaf folder with a count of what is under it.
    const data = byKey.package!.items[0]!;
    expect(data.name).toBe('data');
    const raw = data.children![0]!;
    expect(raw).toMatchObject({ name: 'raw', isDirectory: true, children: [], omitted: 1 });
    expect(outlineChildren(raw)).toBeUndefined();
    // A per-folder cap counts what it leaves out.
    const capped = loadMaterials(talk, { depth: 1, perFolder: 2 }).find((x) => x.key === 'paper');
    expect(capped?.items.map((i) => i.name)).toStrictEqual(['figures', 'sections']);
    expect(capped?.omitted).toBe(3);
  });

  it('uses the default limits', () => {
    const { talk } = tree();
    const paper = loadMaterials(talk).find((x) => x.key === 'paper')!;
    expect(paper.items.find((i) => i.name === 'sections')?.children?.map((i) => i.name)).toStrictEqual(['intro.tex', 'results.tex']);
  });

  it('has no materials when talk.json declares none, is missing, or is unreadable', () => {
    const { base, talk } = tree();
    write(join(talk, 'talk.json'), '{"format":"sage-talk/1","title":"T","chapters":[]}');
    expect(loadMaterials(talk)).toStrictEqual([]);
    expect(loadMaterials(join(base, 'absent'))).toStrictEqual([]);
    write(join(talk, 'talk.json'), '{nope');
    expect(declaredMaterials(talk)).toStrictEqual([]);
    write(join(talk, 'talk.json'), '[1]');
    expect(declaredMaterials(talk)).toStrictEqual([]);
    write(join(talk, 'talk.json'), '{"materials":["a"]}');
    expect(declaredMaterials(talk)).toStrictEqual([]);
  });

  it('lists nothing for a folder that cannot be read', () => {
    expect(listFolder(join(tempDir(), 'absent'), 2)).toStrictEqual({ items: [], omitted: 0 });
  });

  it('names attachments relative to the talk when that reads better', () => {
    const talk = '/home/k/papers/issta/talk';
    const path = (p: string) => attachmentPath(p, talk);
    expect(path('/home/k/papers/issta/paper/main.tex')).toBe('../paper/main.tex');
    expect(path('/home/k/papers/issta/talk/scenes/c.html')).toBe('scenes/c.html');
    expect(path('/home/k/papers/other/pkg/data.csv')).toBe('../../other/pkg/data.csv');
    expect(path('/mnt/data/runs.csv')).toBe('/mnt/data/runs.csv');
    expect(path('/home/x/Downloads/a.pdf')).toBe('/home/x/Downloads/a.pdf');
    expect(path('/home/k/papers/issta/talk')).toBe('.');
    expect(path('/home/k/papers/issta/talk/../talk/./a.txt')).toBe('a.txt');
  });
});

describe('dropping a file on the chat pane', () => {
  /** Attaches it; the next message carries it, once. */
  it('attaches to the next message', async () => {
    const chat = new ClaudeChat();
    chat.setAttachmentBase('/home/k/papers/issta/talk');
    const sent: SendParams[] = [];
    chat.commands = { send: async (p) => { sent.push(p); }, interrupt: async () => {}, reset: async () => {} };
    chat.attach('/home/k/papers/issta/paper/tables/results.tex');
    chat.attach('/home/k/papers/issta/paper/tables/results.tex');
    chat.attach('/home/k/papers/issta/paper/main.pdf');
    expect(chat.state.attachments).toStrictEqual(['../paper/tables/results.tex', '../paper/main.pdf']);
    chat.detach('../paper/main.pdf');
    chat.setDraft('Use the numbers in this table.');
    await chat.send();
    chat.setDraft('And now?');
    await chat.send();
    // The first message is the fixture tests/rpc/claude/claude.send.request.attachments.json.
    expect(sent[0]).toStrictEqual({
      text: 'Use the numbers in this table.', attachments: ['../paper/tables/results.tex'], effort: 'high', model: 'claude-opus-5-5',
    });
    expect(sent.at(-1)?.attachments).toBeUndefined();
    expect(chat.state.attachments).toStrictEqual([]);
    const first = chat.state.entries[0];
    expect(first).toMatchObject({ kind: 'user', text: 'Use the numbers in this table.\n\nAttached: ../paper/tables/results.tex' });
  });

  it('names an attachment absolutely when no talk is set', () => {
    const chat = new ClaudeChat();
    chat.attach('/a/b/../c.txt');
    expect(chat.state.attachments).toStrictEqual(['/a/c.txt']);
  });
});
