// File > Publish… (PublishSheet.swift): the public single file, its warnings, the QR codes, and
// the "Stage on website" step for each configured site repository. Staging only writes into the
// working tree and shows the diff; "Commit in that repo" is the only thing that commits, and
// nothing pushes.
import type { Diagnostic } from '../../../shared/state.ts';
import type { PublishResult, PublishSheetView } from '../../../shared/state/publish.ts';
import { send } from '../store.ts';
import { plural } from './diff-lines.ts';
import { Note, Sheet } from './Sheet.tsx';
import { SiteBox } from './SiteBox.tsx';
import { useDraft } from './use-draft.ts';

export function PublishSheet({ sheet, talkName }: { sheet: PublishSheetView; talkName: string }) {
  const done = () => send({ type: 'publish.hide' });
  return (
    <Sheet label="Publish" width={660} height={760} onCancel={done} id="publish">
      <div className="sheet-body">
        <header className="sheet-header">
          <h2>Publish</h2>
          <p className="muted">{sheet.talkTitle === '' ? talkName : sheet.talkTitle}</p>
        </header>
        <PublishSection sheet={sheet} />
        {sheet.result && (
          <>
            <ResultSection result={sheet.result} line={sheet.resultLine ?? ''} savedCopy={sheet.savedCopy} />
            <hr />
            <StageSection sheet={sheet} />
          </>
        )}
        <hr />
        <QRSection sheet={sheet} />
      </div>
      <footer className="sheet-footer">
        <span className="caption muted">↑ SAGE Talk never pushes. After committing, push each repository yourself.</span>
        <button type="button" onClick={done} data-id="publish.done">Done</button>
      </footer>
    </Sheet>
  );
}

function PublishSection({ sheet }: { sheet: PublishSheetView }) {
  const slug = useDraft(sheet.slug, (v) => send({ type: 'publish.setSlug', slug: v }));
  const running = sheet.phase.kind === 'running';
  const publish = () => { if (sheet.canPublish) send({ type: 'publish.run' }); };
  return (
    <section className="sheet-section">
      <div className="field-row">
        <label htmlFor="publish-slug" className="field-label">File name</label>
        <input id="publish-slug" className="mono slug" placeholder="slug" {...slug} data-id="publish.slug"
          onKeyDown={(e) => { if (e.key === 'Enter') publish(); }} />
        <span className="mono muted">.html</span>
        <span className="spacer" />
        <button type="button" className="primary" disabled={!sheet.canPublish} onClick={publish} data-id="publish.publish">
          {running ? <span className="spinner" aria-label="Publishing" /> : sheet.result ? 'Publish Again' : 'Publish'}
        </button>
      </div>
      {sheet.slugProblem && <div className="caption error-text">{sheet.slugProblem}</div>}
      <p className="caption muted">
        Writes {sheet.outputPath} in the talk folder: private chapters and backups are cut, the end card is added, speaker notes are removed, and every asset is inlined.
      </p>
      {sheet.phase.kind === 'failed' && <Note tone="error" icon="✕">{sheet.phase.message}</Note>}
    </section>
  );
}

function ResultSection({ result, line, savedCopy }: { result: PublishResult; line: string; savedCopy: string | null }) {
  return (
    <section className="sheet-section">
      <div className="row">
        <span className="ok-text" aria-hidden="true">✓</span>
        <strong>Published</strong>
        <span className="muted">{line}</span>
      </div>
      <div className="row">
        <span className="mono caption path" title={result.path}>{result.path}</span>
        <span className="spacer" />
        <button type="button" onClick={() => send({ type: 'publish.saveCopy' })} data-id="publish.saveCopy">Save a Copy…</button>
        <button type="button" onClick={() => send({ type: 'publish.reveal' })} data-id="publish.reveal">Show in File Manager</button>
        <button type="button" onClick={() => send({ type: 'publish.openInBrowser' })} data-id="publish.open">Open in Browser</button>
      </div>
      {savedCopy && <Note tone="muted" icon="↓" id="publish.saved"><span className="path" title={savedCopy}>Saved to {savedCopy}</span></Note>}
      <Warnings list={result.warnings} />
    </section>
  );
}

function Warnings({ list }: { list: readonly Diagnostic[] }) {
  if (list.length === 0) return <Note tone="muted" icon="✓">No private labels or speaker notes found in the public file.</Note>;
  return (
    <div className="warnings" data-id="publish.warnings">
      <Note tone="warn" icon="⚠"><strong>{plural(list.length, 'warning')}: check before you put this on the web</strong></Note>
      {list.map((d, i) => (
        <div className="warning" key={i}>
          <div>{d.message}</div>
          <div className="mono caption muted">{[d.code, d.file].filter((x) => !!x).join(' · ')}</div>
        </div>
      ))}
    </div>
  );
}

function StageSection({ sheet }: { sheet: PublishSheetView }) {
  const paper = useDraft(sheet.paperEntry, (v) => send({ type: 'publish.setPaperEntry', value: v }));
  return (
    <section className="sheet-section">
      <h3>Stage on website</h3>
      <p className="caption muted">
        Copies the file to public/talks/{sheet.slug}.html in each site's repository, lists the talk in src/content/talks.yaml, and links the slides from the paper in publications.yaml. Nothing is committed until you click Commit.
      </p>
      <div className="field-row">
        <label htmlFor="publish-paper" className="field-label">Paper</label>
        <input id="publish-paper" className="grow" placeholder="publications.yaml id or exact title (optional)" {...paper} data-id="publish.paper" />
      </div>
      {sheet.sites.map((s) => <SiteBox key={s.site} site={s} />)}
    </section>
  );
}

function QRSection({ sheet }: { sheet: PublishSheetView }) {
  return (
    <details className="sheet-section qr">
      <summary>QR codes for the title and end card</summary>
      <QRField title="Paper" field="paper" value={sheet.qrPaper} prompt="https://…/paper.pdf" />
      <QRField title="Slides" field="slides" value={sheet.qrSlides} prompt={`https://…/talks/${sheet.slug}.html`} />
      <QRField title="Package" field="package" value={sheet.qrPackage} prompt="https://… (replication package)" />
      <div className="row">
        <span className="caption muted">Writes assets/qr-paper.svg, qr-slides.svg and qr-package.svg into the talk, for each URL given.</span>
        <span className="spacer" />
        <button type="button" disabled={!sheet.canMakeQRCodes} onClick={() => send({ type: 'publish.makeQR' })} data-id="publish.qr">Make QR Codes</button>
      </div>
      {sheet.qrPhase.kind === 'done' && <Note tone="muted" icon="▦">Wrote {sheet.qrFiles.join(', ')}</Note>}
      {sheet.qrPhase.kind === 'failed' && <Note tone="error" icon="✕">{sheet.qrPhase.message}</Note>}
    </details>
  );
}

function QRField({ title, field, value, prompt }: { title: string; field: 'paper' | 'slides' | 'package'; value: string; prompt: string }) {
  const draft = useDraft(value, (v) => send({ type: 'publish.setQR', field, value: v }));
  const id = `publish-qr-${field}`;
  return (
    <div className="field-row">
      <label htmlFor={id} className="field-label">{title}</label>
      <input id={id} className="grow" placeholder={prompt} {...draft} />
    </div>
  );
}
