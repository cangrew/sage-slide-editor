// One site repository in the Publish sheet's "Stage on website" (PublishSheet.swift siteBox and
// staged): Stage, the files with their status, the notes, the coloured diff, then the commit
// message and "Commit in that repo", and after it the commit and the push hint.
import type { SiteView, StageResult } from '../../../shared/state/publish.ts';
import { send } from '../store.ts';
import { diffLines } from './diff-lines.ts';
import { Note } from './Sheet.tsx';
import { useDraft } from './use-draft.ts';

export function SiteBox({ site }: { site: SiteView }) {
  const running = site.phase.kind === 'running' && !site.commit && !site.result;
  return (
    <fieldset className="site-box" data-id={`publish.site.${site.site}`}>
      <legend>{site.title}</legend>
      <div className="row">
        {site.repo
          ? <span className="mono caption muted path" title={site.repo}>{site.repo}</span>
          : <span className="caption muted">No repository set. Choose it in Settings (Ctrl+,).</span>}
        <span className="spacer" />
        <button type="button" disabled={!site.canStage} onClick={() => send({ type: 'publish.stage', site: site.site })} data-id={`publish.stage.${site.site}`}>
          {running ? <span className="spinner" aria-label="Staging" /> : site.result ? 'Stage Again' : 'Stage'}
        </button>
      </div>
      {site.phase.kind === 'failed' && <Note tone="error" icon="✕">{site.phase.message}</Note>}
      {site.result && <Staged site={site} result={site.result} />}
    </fieldset>
  );
}

function Staged({ site, result }: { site: SiteView; result: StageResult }) {
  const changed = result.files.filter((f) => f.status !== 'unchanged');
  return (
    <>
      <div className="staged-files">
        {result.files.map((f) => (
          <div className="row" key={f.path}>
            <span className={`badge badge-${f.status}`}>{f.status}</span>
            <span className="mono caption">{f.path}</span>
          </div>
        ))}
        {result.notes.map((n, i) => <Note key={i} tone="muted" icon="ⓘ">{n}</Note>)}
      </div>
      {result.diff === ''
        ? <div className="caption muted">Nothing to change: the site already has this version.</div>
        : <DiffText diff={result.diff} id={`publish.diff.${site.site}`} />}
      {site.commit
        ? (
          <div className="committed">
            <Note tone="ok" icon="✓"><strong>Committed {site.commit.commit.slice(0, 7)}</strong></Note>
            <div className="caption selectable">{site.pushHint}</div>
          </div>
        )
        : changed.length > 0 && <CommitRow site={site} repo={result.repo} count={changed.length} />}
    </>
  );
}

function CommitRow({ site, repo, count }: { site: SiteView; repo: string; count: number }) {
  const message = useDraft(site.message, (v) => send({ type: 'publish.setCommitMessage', site: site.site, message: v }));
  return (
    <div className="row">
      <input className="grow caption" placeholder="Commit message" aria-label="Commit message" {...message} />
      <button type="button" disabled={!site.canCommit} onClick={() => send({ type: 'publish.commit', site: site.site })}
        title={`Runs git commit in ${repo} for the ${count} files above. It does not push.`} data-id={`publish.commit.${site.site}`}>
        Commit in that repo
      </button>
    </div>
  );
}

/** A unified diff with added and removed lines tinted. */
export function DiffText({ diff, id }: { diff: string; id?: string }) {
  return (
    <div className="diff" data-id={id}>
      {diffLines(diff).map((l, i) => <div key={i} className={`diff-${l.tone}`}>{l.text}</div>)}
    </div>
  );
}
