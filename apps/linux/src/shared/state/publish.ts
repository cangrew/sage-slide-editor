// Publish, export, site staging, settings and onboarding (Phase 7).
// This feature's slice of AppState (AppState['publish']): the Publish sheet, the export sheet,
// the onboarding sheet and the Settings window, as plain data (TalkWindowModel+Publish.swift,
// PublishModel.swift, Onboarding.swift). The main process derives it from the app-core models.
import type { CommitResult, ExportKind, ExportResult, PublishResult, Site, StageResult } from '@sage/app-core/publish-protocol';

export type { CommitResult, ExportKind, ExportResult, PublishResult, Site, StageResult };

/** A step's progress (PublishModel.Phase). */
export type PhaseView = { kind: 'idle' } | { kind: 'running' } | { kind: 'done' } | { kind: 'failed'; message: string };

/** "Stage on website" for one site repository. */
export interface SiteView {
  site: Site;
  /** "Personal site" or "Lab site". */
  title: string;
  /** The repository from Settings, null when it is not set. */
  repo: string | null;
  phase: PhaseView;
  result: StageResult | null;
  commit: CommitResult | null;
  /** The commit message field. */
  message: string;
  canStage: boolean;
  canCommit: boolean;
  /** After a commit: how to push by hand (the app never pushes). */
  pushHint: string | null;
}

/** The Publish sheet (PublishSheet.swift). */
export interface PublishSheetView {
  slug: string;
  /** Problem with the slug, null when it is fine. */
  slugProblem: string | null;
  /** build/public/<slug>.html */
  outputPath: string;
  talkTitle: string;
  paperEntry: string;
  phase: PhaseView;
  canPublish: boolean;
  result: PublishResult | null;
  /** "1.23 MB · 12 holds · 4:05" for the result. */
  resultLine: string | null;
  /** Where Save a Copy (or Export Web Page) put the page. */
  savedCopy: string | null;
  sites: readonly SiteView[];
  qrPaper: string;
  qrSlides: string;
  qrPackage: string;
  qrPhase: PhaseView;
  qrFiles: readonly string[];
  canMakeQRCodes: boolean;
}

/** The export sheet (ExportSheet in PublishSheet.swift). */
export interface ExportView {
  kind: ExportKind;
  done: number;
  total: number;
  fraction: number;
  label: string;
  phase: PhaseView;
  result: ExportResult | null;
  saved: string | null;
  /** What Show in File Manager and Open act on: the saved copy, else the PDF, else the folder. */
  shown: string | null;
}

export type OnboardingStepKind = 'runtime' | 'sidecar' | 'claude' | 'browser';
export type OnboardingStatus = 'pending' | 'running' | 'ok' | 'warning' | 'failed';

export interface OnboardingStepView {
  kind: OnboardingStepKind;
  status: OnboardingStatus;
  title: string;
  detail: string;
}

/** The first-run sheet (OnboardingSheet.swift). */
export interface OnboardingView {
  steps: readonly OnboardingStepView[];
  checking: boolean;
  installing: boolean;
  installFraction: number | null;
  installMessage: string | null;
  canInstallBrowser: boolean;
  loginCaveat: string;
}

export interface SiteRepos {
  personal: string;
  lab: string;
}

export interface PublishState {
  /** A beat-format talk is open through the sidecar (File > Publish, File > Export). */
  canPublish: boolean;
  exporting: boolean;
  showingPublish: boolean;
  showingExport: boolean;
  showingOnboarding: boolean;
  sheet: PublishSheetView;
  export: ExportView | null;
  onboarding: OnboardingView | null;
  /** Settings: the two website repositories ('' when not set). */
  repos: SiteRepos;
}

const IDLE: PhaseView = { kind: 'idle' };

export const emptyPublishSheet: PublishSheetView = {
  slug: '', slugProblem: 'Enter a name for the file.', outputPath: 'build/public/….html', talkTitle: '', paperEntry: '',
  phase: IDLE, canPublish: false, result: null, resultLine: null, savedCopy: null, sites: [],
  qrPaper: '', qrSlides: '', qrPackage: '', qrPhase: IDLE, qrFiles: [], canMakeQRCodes: false,
};

export const initialPublish: PublishState = {
  canPublish: false, exporting: false, showingPublish: false, showingExport: false, showingOnboarding: false,
  sheet: emptyPublishSheet, export: null, onboarding: null, repos: { personal: '', lab: '' },
};
