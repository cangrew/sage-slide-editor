// The build toolbar over the canvas: one button per Insert kind, and a slot where later tools add
// theirs (ConnectorTool, like Insert > Connector). Each button arms its tool (layout.tool), like
// its Insert menu item, and shows pressed while armed (staying enabled so pressing it again always
// disarms); the main process checks again before it runs.
import type { ReactNode } from 'react';
import { toolCommand, type ArmableTool } from '../../../shared/commands/layout.ts';
import { canInsert, type AppState } from '../../../shared/state.ts';
import { send, useAppState } from '../store.ts';

export interface BuildTool {
  id: ArmableTool;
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

export const CONNECTOR_TOOL: BuildTool = { id: 'connect', label: 'Connector', title: 'Draw a connector between two elements', ready: true };

/** The test id the self-test clicks a tool by. */
export const buildToolTestId = (id: string): string => `build.tool.${id}`;

/** One tool's button: pressed while armed, and then enabled so pressing it again disarms. */
function toolButton(s: AppState, t: BuildTool) {
  const armed = s.editing.tool;
  return (
    <button key={t.id} type="button" title={t.title} data-testid={buildToolTestId(t.id)}
      aria-pressed={armed === t.id} disabled={armed !== t.id && (!canInsert(s) || !t.ready)}
      onClick={() => send(toolCommand(armed, t.id))}>{t.label}</button>
  );
}

/** The connector tool for the toolbar's slot: a drag between elements draws a connector. */
export function ConnectorTool() {
  return toolButton(useAppState(), CONNECTOR_TOOL);
}

export function BuildToolbar({ extraTools }: { extraTools?: ReactNode }) {
  const s = useAppState();
  return (
    <div className="build-toolbar" role="toolbar" aria-label="Insert" data-testid="build.toolbar"
      onMouseDown={(e) => e.preventDefault()}>
      {BUILD_TOOLS.map((t) => toolButton(s, t))}
      {extraTools}
    </div>
  );
}
