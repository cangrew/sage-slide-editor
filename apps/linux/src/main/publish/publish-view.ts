// Projects the app-core PublishModel and OnboardingModel into the plain data of
// AppState['publish'] (what the sheets render). Pure: unit-tested in test/publish-view.test.ts.
import { exportFraction, exportLabel, formatDuration, megabytes, pushHint, type ExportState, type Phase, type PublishModel } from '@sage/app-core/publish-model';
import { SITES, siteTitle } from '@sage/app-core/publish-protocol';
import { LOGIN_CAVEAT, type OnboardingModel } from '@sage/app-core/onboarding';
import type { ExportView, OnboardingView, PhaseView, PublishSheetView, SiteView } from '../../shared/state/publish.ts';

export const phaseView = (p: Phase): PhaseView => (p.kind === 'failed' ? { kind: 'failed', message: p.message } : { kind: p.kind });

export function sheetView(m: PublishModel): PublishSheetView {
  const s = m.state;
  const sites = SITES.map((site): SiteView => {
    const st = m.stage(site);
    return {
      site, title: siteTitle(site), repo: m.settings.repo(site) ?? null, phase: phaseView(st.phase),
      result: st.result ?? null, commit: st.commit ?? null, message: st.message,
      canStage: m.canStage(site), canCommit: m.canCommit(site),
      pushHint: st.commit && st.result ? pushHint(st.result.repo) : null,
    };
  });
  return {
    slug: s.slug, slugProblem: m.slugProblem ?? null, outputPath: m.outputPath, talkTitle: s.talkTitle, paperEntry: s.paperEntry,
    phase: phaseView(s.phase), canPublish: m.canPublish, result: s.result ?? null,
    resultLine: s.result ? `${megabytes(s.result.bytes)} · ${s.result.holds} holds · ${formatDuration(s.result.duration)}` : null,
    savedCopy: s.savedCopy ?? null, sites,
    qrPaper: s.qrPaper, qrSlides: s.qrSlides, qrPackage: s.qrPackage, qrPhase: phaseView(s.qrPhase), qrFiles: s.qrFiles,
    canMakeQRCodes: m.canMakeQRCodes,
  };
}

/** What Show in File Manager and Open act on (ExportSheet's `shown`). */
export function exportShown(e: ExportState): string | null {
  const r = e.result;
  if (!r) return null;
  return e.saved ?? r.files[0] ?? r.dir;
}

export function exportView(e: ExportState | undefined): ExportView | null {
  if (!e) return null;
  return {
    kind: e.kind, done: e.done, total: e.total, fraction: exportFraction(e), label: exportLabel(e),
    phase: phaseView(e.phase), result: e.result ?? null, saved: e.saved ?? null, shown: exportShown(e),
  };
}

export function onboardingView(m: OnboardingModel): OnboardingView {
  const s = m.state;
  return {
    steps: s.steps.map((x) => ({ ...x })), checking: s.checking, installing: s.installing,
    installFraction: s.installFraction ?? null, installMessage: s.installMessage ?? null,
    canInstallBrowser: m.canInstallBrowser, loginCaveat: LOGIN_CAVEAT,
  };
}

/** The folder name a Save dialog suggests for an export (TalkWindowModel.startExport). */
export function exportSuggestedName(kind: 'pdf' | 'png', talkName: string): string {
  return kind === 'pdf' ? `${talkName}.pdf` : `${talkName} PNGs`;
}
