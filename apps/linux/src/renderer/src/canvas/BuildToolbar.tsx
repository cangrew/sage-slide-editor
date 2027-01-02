// The build toolbar over the canvas: one button per Insert kind, and a slot where later tools
// (the connector) add theirs. Each button arms its draw-to-place tool (layout.tool), like its
// Insert menu item, and shows pressed while armed (staying enabled so pressing it again always
// disarms); the main process checks again before it runs.
import type { ReactNode } from 'react';
import type { CanvasToolKind } from '@sage/app-core/inspector-canvas';
import { toolCommand } from '../../../shared/commands/layout.ts';
import { canInsert } from '../../../shared/state.ts';
import { send, useAppState } from '../store.ts';

export interface BuildTool {
  id: CanvasToolKind;
  label: string;
  title: string;
  /** False while placing this kind does nothing yet (the button stays disabled). */
  ready: boolean;
}

export const BUILD_TOOLS: readonly BuildTool[] = [
  { id: 'text', label: 'Text', title: 'Draw a text box', ready: true },
  { id: 'box', label: 'Box', title: 'Draw a box', ready: true },
  { id: 'ellipse', label: 'Ellipse', title: 'Draw an ellipse', ready: true },
  { id: 'arrow', label: 'Arrow', title: 'Draw an arrow from its tail to its head', ready: true },
  // Disabled until placing an image can pick its file, like Insert > Image.
  { id: 'image', label: 'Image', title: 'Draw an image', ready: false },
];

/** The test id the self-test clicks a tool by. */
export const buildToolTestId = (id: string): string => `build.tool.${id}`;

export function BuildToolbar({ extraTools }: { extraTools?: ReactNode }) {
  const s = useAppState();
  const enabled = canInsert(s);
  const armed = s.editing.tool;
  return (
    <div className="build-toolbar" role="toolbar" aria-label="Insert" data-testid="build.toolbar"
      onMouseDown={(e) => e.preventDefault()}>
      {BUILD_TOOLS.map((t) => (
        <button key={t.id} type="button" title={t.title} data-testid={buildToolTestId(t.id)}
          aria-pressed={armed === t.id} disabled={armed !== t.id && (!enabled || !t.ready)}
          onClick={() => send(toolCommand(armed, t.id))}>{t.label}</button>
      ))}
      {extraTools}
    </div>
  );
}
