// element-tools.ts: the app tools that read and change scene elements (F5a). They run the same
// core functions as the GUI in process: talk_element wraps talk.element's elementInfo and adds the
// talkCues rows that animate the element. editReport is the shared report of an element or spine edit.
import { loadTalk, recordTalk, talkCues, type TalkCue } from '@sage/core';
import { z } from 'zod';
import { elementInfo } from '../build/elements.ts';
import type { EditResult, ElementBuild } from '../protocol.ts';
import { fmtDiag, r3, text, type TalkTool, type ToolContext } from './tools.ts';

const MAX_DIAGNOSTICS = 10;

/** What an edit did: changed files, the id it assigned, the beat's new hold, and diagnostics worth reading. */
export function editReport(head: string, r: EditResult, beat?: string): string {
  const lines = [head, `Changed: ${r.changed.join(', ') || 'nothing'}.`];
  if (r.assigned) lines.push(`Assigned id: #${r.assigned}.`);
  const h = beat ? r.holds?.find((x) => x.beat === beat) : undefined;
  if (h) lines.push(`It is hold ${h.index} at t = ${r3(h.at)} s${h.auto ? ' (an auto hold: its motion end plus holdPad until you set one)' : ''}.`);
  if (!r.ok) lines.push('The rebuild failed.');
  const ds = r.diagnostics.filter((d) => d.severity !== 'info' && (!beat || !d.beat || d.beat === beat || d.severity === 'error'));
  if (ds.length) lines.push(`Diagnostics (${ds.length}):`, ...ds.slice(0, MAX_DIAGNOSTICS).map(fmtDiag));
  return lines.join('\n');
}

const span = (c: TalkCue) => (c.start === null ? 'never ran' : `${r3(c.start)}..${r3(c.end ?? c.start)} s`);

/** One motion row: beat, origin and method with its selector, extent, where it is written, and whether it can be edited. */
function cueLine(c: TalkCue): string {
  const what = `${c.origin === 'build' ? `build ${c.build}` : 'js'} ${c.method}${c.sel ? ` ${c.sel}` : ''}`;
  const where = c.file && c.range ? `${c.file}@${c.range[0]}-${c.range[1]}` : 'talk.json builds';
  const edit = c.lock ? `locked: ${c.lock}` : `editable: ${c.editable.join(', ') || 'none'}`;
  return [c.beat, what, span(c), where, edit].join('\t');
}

const buildLine = (b: ElementBuild) => `${b.beat}\tstep ${b.index}\t${JSON.stringify(b.step)}`;

function describeElement(root: string, id: string): string {
  const talk = loadTalk(root);
  const info = elementInfo(talk, id);
  const rows = talkCues(talk, recordTalk(talk), { target: `#${id}` });
  const made = info.made ? `made by ${info.made === 'claude' ? 'Claude' : 'the app'}` : 'made by the author';
  return [
    `#${id} in ${info.scene} (root #${info.root}), ${made}.`,
    `Ids inside: ${info.ids.join(', ')}.`,
    info.html,
    info.builds.length ? `Builds (${info.builds.length}) naming it or an element inside:` : 'Builds: none.',
    ...info.builds.map(buildLine),
    rows.length ? `Motion rows (${rows.length}). Columns: beat, origin and method, beat time, source, editability.` : 'Motion rows: none.',
    ...rows.map(cueLine),
  ].join('\n');
}

export function elementTools(ctx: ToolContext): TalkTool[] {
  return [
    {
      name: 'talk_element',
      description: 'One element of the talk\'s scene files by id: its scene, its outerHTML as written, the ids inside it, who made it (data-made), the talk.json build steps that name it, and the JS and build motion rows that animate it (with their beat times and which fields can be edited).',
      shape: { id: z.string().describe('The element id, without #') },
      handler: async (args) => {
        try {
          return text(describeElement(ctx.talkRoot, String(args.id ?? '').trim()));
        } catch (e) {
          return text((e as Error).message, true);
        }
      },
    },
  ];
}
