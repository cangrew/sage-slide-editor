// The build toolbar over the canvas: one button per Insert kind, and a slot where later tools
// (the connector, the placing tools) add theirs. Each button sends the same command as its
// Insert menu item; the main process checks again before it runs.
import type { ReactNode } from 'react';
import type { Command } from '../../../shared/commands.ts';
import { canInsert } from '../../../shared/state.ts';
import { send, useAppState } from '../store.ts';

export interface BuildTool {
  id: string;
  label: string;
  title: string;
  command: Command;
  /** False while the command's handler does nothing yet (the button stays disabled). */
  ready: boolean;
}

export const BUILD_TOOLS: readonly BuildTool[] = [
  { id: 'text', label: 'Text', title: 'Insert a text box', command: { type: 'build.insert', kind: 'text' }, ready: true },
  { id: 'box', label: 'Box', title: 'Insert a box', command: { type: 'build.insert', kind: 'box' }, ready: true },
  { id: 'ellipse', label: 'Ellipse', title: 'Insert an ellipse', command: { type: 'build.insert', kind: 'ellipse' }, ready: true },
  { id: 'arrow', label: 'Arrow', title: 'Insert an arrow', command: { type: 'build.insert', kind: 'arrow' }, ready: true },
  // Disabled until the image insert step lands, like Insert > Image.
  { id: 'image', label: 'Image', title: 'Insert an image', command: { type: 'build.insertImage' }, ready: false },
];

/** The test id the self-test clicks a tool by. */
export const buildToolTestId = (id: string): string => `build.tool.${id}`;

export function BuildToolbar({ extraTools }: { extraTools?: ReactNode }) {
  const enabled = canInsert(useAppState());
  return (
    <div className="build-toolbar" role="toolbar" aria-label="Insert" data-testid="build.toolbar"
      onMouseDown={(e) => e.preventDefault()}>
      {BUILD_TOOLS.map((t) => (
        <button key={t.id} type="button" title={t.title} data-testid={buildToolTestId(t.id)}
          disabled={!enabled || !t.ready} onClick={() => send(t.command)}>{t.label}</button>
      ))}
      {extraTools}
    </div>
  );
}
