// The Claude pane and the Materials tab (Phase 6).
// Wires the feature into the app: command handlers, talk hooks, the sidecar's requests.
import { shell } from 'electron';
import type { App } from '../app.ts';
import { ClaudeController } from './claude-controller.ts';

const controllers = new WeakMap<App, ClaudeController>();

/** The app's Claude controller (the self-test drives it directly). */
export function claudeOf(app: App): ClaudeController | undefined {
  return controllers.get(app);
}

export function installClaude(app: App): void {
  const claude = new ClaudeController({
    store: app.store,
    settings: app.settings,
    client: async () => (await app.sidecar.ensure()).client,
    seek: (t) => app.canvas.seek(t),
    roots: app.opts.appRoots,
    revert: (inverse) => app.editing.edits.performRevert(inverse),
    shell: { reveal: (p) => shell.showItemInFolder(p), open: (p) => shell.openPath(p) },
    spine: () => app.editing.currentSpine,
  });
  controllers.set(app, claude);
  app.talk.addHooks(claude);
  app.sidecar.setRequestHandler(claude.requestHandler);
  const chat = claude.chat;
  app.commands
    .on('claude.send', (m) => claude.send(m.text))
    .on('claude.draft', (m) => chat.setDraft(m.text))
    .on('claude.interrupt', () => chat.stop())
    .on('claude.reset', () => chat.newConversation())
    .on('claude.answer', (m) => claude.answer(m.id, m.decision))
    .on('claude.follow', (m) => chat.setFollowsClaude(m.on))
    .on('claude.model', (m) => claude.setModel(m.model))
    .on('claude.effort', (m) => claude.setEffort(m.effort))
    .on('claude.attach', (m) => { for (const p of m.paths) chat.attach(p); })
    .on('claude.detach', (m) => chat.detach(m.path))
    .on('claude.turnAccept', (m) => claude.acceptTurn(m.turn))
    .on('claude.turnRevert', (m) => claude.revertTurn(m.turn, m.file))
    .on('claude.removeContext', () => chat.removeContext())
    .on('claude.askAbout', (m) => claude.askAbout(m))
    .on('claude.toggleTool', (m) => chat.toggleExpanded(m.id))
    .on('materials.preview', (m) => claude.showPreview(m.path))
    .on('materials.closePreview', () => claude.closePreview())
    .on('materials.reveal', (m) => claude.reveal(m.path))
    .on('materials.open', (m) => claude.open(m.path));
}
