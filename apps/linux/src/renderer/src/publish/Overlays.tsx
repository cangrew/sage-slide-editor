// Publish, export, site staging, settings and onboarding (Phase 7).
// The sheets this feature shows over the talk window: Publish, Export and the onboarding sheet.
import { useAppState } from '../store.ts';
import { ExportSheet } from './ExportSheet.tsx';
import { OnboardingSheet } from './OnboardingSheet.tsx';
import { PublishSheet } from './PublishSheet.tsx';

export function PublishOverlays() {
  const s = useAppState();
  const p = s.publish;
  return (
    <>
      {p.showingPublish && <PublishSheet sheet={p.sheet} talkName={s.document.talk?.displayName ?? ''} />}
      {p.showingExport && <ExportSheet exp={p.export} exporting={p.exporting} />}
      {p.showingOnboarding && p.onboarding && <OnboardingSheet view={p.onboarding} />}
    </>
  );
}
