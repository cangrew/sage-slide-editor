// The Settings window (SettingsView.swift, Edit > Settings…): where the two website
// repositories are. Empty until the user chooses them, so nothing is staged by default.
import type { Site } from '../../../shared/state/publish.ts';
import { send, useAppState } from '../store.ts';
import { useDraft } from './use-draft.ts';
import './publish.css';

export function SettingsWindow() {
  const repos = useAppState().publish.repos;
  return (
    <div className="settings-window">
      <section className="settings-group">
        <h3>Website repositories</h3>
        <RepoRow title="Personal site" site="personal" value={repos.personal} />
        <RepoRow title="Lab site" site="lab" value={repos.lab} />
      </section>
      <p className="caption muted">
        Each is the top folder of a site's git working tree (it has public/talks/ and src/content/). File ▸ Publish… stages talks there and commits only when you click Commit. SAGE Talk never pushes.
      </p>
    </div>
  );
}

function RepoRow({ title, site, value }: { title: string; site: Site; value: string }) {
  const draft = useDraft(value, (path) => send({ type: 'settings.setRepo', site, path }));
  const id = `settings-${site}`;
  return (
    <div className="field-row">
      <label htmlFor={id} className="field-label wide">{title}</label>
      <input id={id} className="mono grow" placeholder="Not set" {...draft} data-id={`settings.${site}`} />
      <button type="button" onClick={() => send({ type: 'settings.chooseRepo', site })}>Choose…</button>
      {value !== '' && (
        <button type="button" className="icon-button" title="Clear" aria-label={`Clear the ${title.toLowerCase()}`}
          onClick={() => send({ type: 'settings.setRepo', site, path: '' })}>×</button>
      )}
    </div>
  );
}
