import { send } from '../store.ts';

export function EmptyState() {
  return (
    <div className="empty-state">
      <h1>No talk open</h1>
      <p>File ▸ New Talk… (Ctrl+N) or Open Talk… (Ctrl+O)</p>
      <div className="row">
        <button type="button" onClick={() => send({ type: 'talk.newDialog' })}>New Talk…</button>
        <button type="button" className="primary" onClick={() => send({ type: 'talk.openDialog' })}>Open Talk…</button>
      </div>
    </div>
  );
}
