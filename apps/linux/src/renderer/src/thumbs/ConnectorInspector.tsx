// The Shape inspector's Connector section (C5.6): each end's element and anchor (From, To) with
// Detach, an arrowhead on or off at each end, the Route and Gap, and Reroute. Each change is one
// diagram command and one undo. A plain path gets Attach instead (C5.7).
import { useReducer } from 'react';
import type { CanvasObject } from '@sage/app-core/inspector-canvas';
import { canHead } from '../../../shared/commands/diagram.ts';
import { send } from '../store.ts';
import { Hint, NumberField, Row, Section } from './inspector-controls.tsx';
import {
  anchorChange, anchorChoices, canDetach, CONNECTOR_ENDS, detachChange, gapChange, REROUTE, routeChange, routeChoices,
  type ConnectorChange, type ConnectorEnd, type ConnectorView,
} from './connector-model.ts';

const LABEL: Record<ConnectorEnd, string> = { from: 'From', to: 'To' };

export function ConnectorInspector({ o, c }: { o: CanvasObject; c: ConnectorView }) {
  const change = (ch: ConnectorChange) => send({ type: 'diagram.connector', id: o.id, ...ch });
  // Bumped when a typed gap is refused, so the field remounts showing the connector's value.
  const [rev, reset] = useReducer((n: number) => n + 1, 0);
  const noHead = !canHead(o.id), headTip = noHead ? 'Give the connector an id first' : undefined;
  return (
    <Section title="Connector">
      {CONNECTOR_ENDS.map((end) => {
        const target = c[end], anchor = end === 'from' ? c.fromAnchor : c.toAnchor;
        return (
          <Row key={end} label={LABEL[end]}>
            <span className="insp-unit" title={target ?? 'free'}>{target ? `#${target}` : 'free'}</span>
            <select aria-label={`${LABEL[end]} anchor`} value={anchor} disabled={!target}
              onChange={(e) => { if (e.target.value !== anchor) change(anchorChange(end, e.target.value)); }}>
              {anchorChoices(anchor).map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
            <button type="button" disabled={!canDetach(c, end)} title="A connector keeps one attached end" onClick={() => change(detachChange(end))}>Detach</button>
            <button type="button" disabled={noHead} title={headTip ?? `Arrowhead at the ${end} end`} onClick={() => send({ type: 'diagram.head', id: o.id, end, on: true })}>Add head</button>
            <button type="button" disabled={noHead} title={headTip} onClick={() => send({ type: 'diagram.head', id: o.id, end, on: false })}>Remove head</button>
          </Row>
        );
      })}
      <Row label="Route">
        <select aria-label="Route" value={c.route} onChange={(e) => { if (e.target.value !== c.route) change(routeChange(e.target.value)); }}>
          {routeChoices(c.route).map((r) => <option key={r} value={r}>{r[0]!.toUpperCase() + r.slice(1)}</option>)}
        </select>
      </Row>
      <Row label="Gap">
        <NumberField key={rev} label="units" value={c.gap} id="gap" onCommit={(gap) => {
          const ch = gap === c.gap ? undefined : gapChange(gap);
          if (ch) change(ch); else reset();
        }} />
      </Row>
      <Row label="">
        <button type="button" onClick={() => change(REROUTE)}>Reroute</button>
      </Row>
      <Hint>Reroute redraws the line from its ends, for one moved by hand or by Claude.</Hint>
    </Section>
  );
}

/** A plain path's Connector section: Attach makes it a connector from the objects under its ends, where it is drawn. */
export function AttachLine({ o }: { o: CanvasObject }) {
  return (
    <Section title="Connector">
      <Row label="">
        <button type="button" onClick={() => send({ type: 'diagram.attach', id: o.id })}>Attach ends</button>
      </Row>
      <Hint>Attach ties each end to the object it is drawn over, so the line follows when they move.</Hint>
    </Section>
  );
}
