// The Claude pane's footer (ClaudePane.swift footer): last and session cost, context tokens,
// the model and effort the next message runs with, and the context chip it carries.
import { EFFORTS, MODELS, effortLabel, isModel, modelDetail, modelLabel, type Effort } from '@sage/app-core/claude-protocol';
import { tokens, usd } from '@sage/app-core/claude-format';
import { send } from '../store.ts';
import type { ClaudeState } from '../../../shared/state/claude.ts';
import { Icon } from './Icon.tsx';
import { EFFORT_HELP, contextChipHelp, modelHelp } from './pane-text.ts';
import { ContextChip } from './Transcript.tsx';

const MODEL_INFO = MODELS.map((m) => ({ id: m, label: modelLabel(m), detail: modelDetail(m) }));
const isEffort = (s: string): s is Effort => (EFFORTS as readonly string[]).includes(s);

export function ClaudeFooter({ c }: { c: ClaudeState }) {
  return (
    <div className="claude-footer" data-testid="claude.footer">
      {c.context !== undefined && (
        <div className="context-row">
          <ContextChip context={c.context} title={contextChipHelp(c.context, c.contextPinned === true)}
            onRemove={() => send({ type: 'claude.removeContext' })} />
        </div>
      )}
      <div className="costs">
        {c.lastCost !== undefined && <span>Last {usd(c.lastCost)}</span>}
        <span>Session {usd(c.sessionCost)}</span>
        {c.contextTokens !== undefined && <span>Context {tokens(c.contextTokens)}</span>}
      </div>
      <div className="pickers">
        <label title={modelHelp(MODEL_INFO, c.model, c.chosenModel)}>
          <Icon name="cpu" size={12} />
          <select aria-label="Model" data-testid="claude.model" value={c.chosenModel}
            onChange={(e) => { if (isModel(e.target.value)) send({ type: 'claude.model', model: e.target.value }); }}>
            {MODEL_INFO.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <label title={EFFORT_HELP}>
          <Icon name="gauge" size={12} />
          <span>Effort</span>
          <select aria-label="Effort" data-testid="claude.effort" value={c.effort}
            onChange={(e) => { const v = e.target.value; if (isEffort(v)) send({ type: 'claude.effort', effort: v }); }}>
            {EFFORTS.map((x) => <option key={x} value={x}>{effortLabel(x)}</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}
