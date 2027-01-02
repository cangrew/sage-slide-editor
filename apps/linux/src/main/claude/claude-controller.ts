// The Claude pane's side of the app (TalkWindowModel+Claude.swift) and the Materials tab's
// model: claude.* notifications into the chat, the sidecar's app.ask / app.state / app.goto
// requests, reviewing and reverting Claude's last turn, the canvas following the beat Claude last edited unless pinned, talk.json's
// materials (re-listed on open, rebuild and outside change) and the material preview.
import { realpathSync } from 'node:fs';
import { ClaudeChat, type ChatCommands } from '@sage/app-core/claude-chat';
import {
  claudeInterrupt, claudeReset, claudeSend, createAppRequestHandler, isModel,
  type AskDecision, type Effort,
} from '@sage/app-core/claude-protocol';
import { inverseForFiles, type EditResult, type Inverse } from '@sage/app-core/edit-protocol';
import { EditSession } from '@sage/app-core/edit-session';
import { loadMaterials } from '@sage/app-core/materials';
import { jsonEqual, type JSONValue } from '@sage/app-core/json';
import type { KeyValueStore } from '@sage/app-core/platform';
import type { RequestHandler, SidecarClient } from '@sage/app-core/sidecar-client';
import type { TalkFolder } from '@sage/app-core/talk-folder';
import type { AppState } from '../../shared/state.ts';
import type { MaterialEntryView, MaterialPreview } from '../../shared/state/claude.ts';
import type { Store } from '../state/store.ts';
import type { FilmRoots } from '../films/film-roots.ts';
import type { OpenedFilm, TalkHooks } from '../talk/talk-controller.ts';
import { canvasStateResult, chatView, holdOfBeat } from './chat-view.ts';
import { listedPaths } from './materials-access.ts';
import { buildPreview } from './preview.ts';

/** The desktop actions of the Materials tab (Electron's shell, injected for tests). */
export interface MaterialsShell {
  reveal(path: string): void;
  /** Resolves to an error message, empty on success (shell.openPath). */
  open(path: string): Promise<string>;
}

export interface ClaudeControllerOptions {
  store: Store<AppState>;
  settings: KeyValueStore;
  /** The sidecar's client, starting the sidecar if needed. */
  client: () => Promise<SidecarClient>;
  seek: (t: number) => void;
  roots: FilmRoots;
  shell: MaterialsShell;
  /** Applies a turn's inverse as one undoable step (EditSession.performRevert). Without it, reverting is refused. */
  revert?: (inverse: Inverse) => Promise<EditResult>;
  /** Outlines on the canvas the elements of the turn under review ([] clears them). */
  mark?: (ids: readonly string[]) => void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const realOrSelf = (p: string) => { try { return realpathSync(p); } catch { return p; } };

export class ClaudeController implements TalkHooks {
  readonly chat: ClaudeChat;
  /** The commands that reach the sidecar (the self-test swaps them out while it replays). */
  readonly liveCommands: ChatCommands;
  readonly requestHandler: RequestHandler;
  private materials: readonly MaterialEntryView[] = [];
  private preview: MaterialPreview | null = null;
  private talkRoot: string | undefined;
  /** Folders registered for previews (real path to root id), released when the talk closes. */
  private readonly previewRoots = new Map<string, string>();
  /** The element ids last passed to `mark`. */
  private marked: readonly string[] = [];

  constructor(private readonly opts: ClaudeControllerOptions) {
    this.chat = new ClaudeChat(opts.settings);
    this.liveCommands = {
      send: async (params) => { await claudeSend(await opts.client(), params); },
      interrupt: async () => { await claudeInterrupt(await opts.client()); },
      reset: async () => { await claudeReset(await opts.client()); },
    };
    this.chat.commands = this.liveCommands;
    this.chat.onEditedBeat = (beat) => this.follow(beat);
    this.chat.subscribe(() => this.sync());
    this.requestHandler = createAppRequestHandler({
      ask: (p) => this.chat.ask(p),
      state: () => canvasStateResult(opts.store.state, this.chat.state.followsClaude),
      goto: async (p) => {
        const follows = this.chat.state.followsClaude;
        if (follows) opts.seek(p.t);
        return { t: follows ? p.t : opts.store.state.playback.t };
      },
    });
    this.sync();
  }

  // --- talk hooks --------------------------------------------------------------------

  opened(talk: TalkFolder, film: OpenedFilm): void {
    this.chat.dropTurn();
    if (talk.kind !== 'beatFormat') { this.talkRoot = undefined; this.setMaterials([]); return; }
    this.talkRoot = film.root;
    this.chat.setAttachmentBase(film.root);
    this.reloadMaterials();
  }

  closed(): void {
    this.chat.dropTurn();
    this.talkRoot = undefined;
    this.preview = null;
    for (const id of this.previewRoots.values()) this.opts.roots.remove(id);
    this.previewRoots.clear();
    this.setMaterials([]);
  }

  rebuilt(): void { this.reloadMaterials(); }
  changedExternally(): void { this.reloadMaterials(); }

  notification(method: string, params: unknown): void {
    if (method.startsWith('claude.')) this.chat.apply(method, params as JSONValue | undefined);
  }

  // --- chat ----------------------------------------------------------------------------

  async send(text: string): Promise<void> {
    this.chat.setDraft(text);
    await this.chat.send();
  }

  answer(id: number, decision: AskDecision): void { this.chat.answer(id, decision); }

  setModel(model: string): void {
    if (!isModel(model)) throw new Error(`Unknown Claude model ${model}.`);
    this.chat.setChosenModel(model);
  }

  setEffort(effort: Effort): void { this.chat.setEffort(effort); }

  // --- the last turn --------------------------------------------------------------------

  acceptTurn(turn: number): void { this.chat.accept(turn); }

  /**
   * Reverts `file` of the turn under review, or every file not reverted yet. Files the sidecar
   * refuses (changed after the turn) are marked as conflicts and the others still revert.
   */
  async revertTurn(turn: number, file?: string): Promise<void> {
    const t = this.chat.reviewTurn;
    if (t?.turn.turn !== turn) throw new Error(`Turn ${turn} is not waiting for review.`);
    const revert = this.opts.revert;
    if (revert === undefined) throw new Error('Reverting is not available here.');
    if (file !== undefined && !t.turn.files.includes(file)) throw new Error(`${file} is not one of turn ${turn}'s files.`);
    if (file !== undefined && t.reverted.includes(file)) throw new Error(`${file} is already reverted.`);
    const files = file !== undefined ? [file] : t.turn.files.filter((f) => !t.reverted.includes(f));
    const missing = files.filter((f) => t.turn.inverse.digests[f] === undefined);
    if (missing.length > 0) throw new Error(`Turn ${turn} has no inverse for ${missing.join(', ')}.`);
    await this.revertFiles(turn, t.turn.inverse, files, revert);
  }

  private async revertFiles(
    turn: number, inverse: Inverse, files: readonly string[], revert: (inverse: Inverse) => Promise<EditResult>,
  ): Promise<void> {
    if (files.length === 0) return;
    try {
      await revert(inverseForFiles(inverse, files));
      this.chat.markReverted(turn, files);
    } catch (e) {
      if (!EditSession.isConflict(e)) throw e;
      const named = (EditSession.conflictFiles(e) ?? []).filter((f) => files.includes(f));
      const refused = named.length > 0 ? named : files;
      this.chat.markConflict(turn, refused);
      await this.revertFiles(turn, inverse, files.filter((f) => !refused.includes(f)), revert);
    }
  }

  /** Moves the canvas to the hold of a beat Claude edited (the rebuild then reloads it there). */
  private follow(beat: string): void {
    if (!this.chat.state.followsClaude) return;
    const h = holdOfBeat(this.opts.store.state.document.holds, beat);
    if (!h) return;
    this.opts.store.patch('playback', { selectedHold: h.index });
    this.opts.seek(h.at);
  }

  // --- materials -----------------------------------------------------------------------

  reloadMaterials(): void {
    if (!this.talkRoot) { this.setMaterials([]); return; }
    this.setMaterials(loadMaterials(this.talkRoot));
  }

  /** Shows `entries` in the tab (the self-test lists temp materials this way). */
  setMaterials(entries: readonly MaterialEntryView[]): void {
    if (jsonEqual(entries, this.materials)) return;
    this.materials = entries;
    this.sync();
  }

  get listedMaterials(): readonly MaterialEntryView[] { return this.materials; }

  private listed(path: string): string {
    if (!listedPaths(this.materials).has(path)) throw new Error(`${path} is not one of the talk's materials.`);
    return path;
  }

  showPreview(path: string): void {
    const file = this.listed(path);
    try {
      this.preview = buildPreview(file, this.opts.roots, (dir) => this.register(dir));
    } catch (e) {
      this.opts.store.set('error', `Could not preview ${file}: ${message(e)}`);
      return;
    }
    this.sync();
  }

  closePreview(): void {
    if (!this.preview) return;
    this.preview = null;
    this.sync();
  }

  reveal(path: string): void { this.opts.shell.reveal(this.listed(path)); }

  async open(path: string): Promise<void> {
    const failure = await this.opts.shell.open(this.listed(path));
    if (failure) this.opts.store.set('error', `Could not open ${path}: ${failure}`);
  }

  private register(dir: string): string {
    const real = realOrSelf(dir);
    const known = this.previewRoots.get(real);
    if (known && this.opts.roots.get(known)) return known;
    const id = this.opts.roots.add(real);
    // A folder another film already serves (the talk itself) stays theirs to release.
    if (realOrSelf(this.talkRoot ?? '') !== real) this.previewRoots.set(real, id);
    return id;
  }

  // --- state ---------------------------------------------------------------------------

  private sync(): void {
    this.opts.store.set('claude', { ...chatView(this.chat.state), materials: this.materials, preview: this.preview });
    this.syncMarks();
  }

  /** The turn under review marks its elements; accepting, reverting or dropping it clears them. */
  private syncMarks(): void {
    const ids = [...new Set(this.chat.reviewTurn?.turn.elements.map((e) => e.id) ?? [])];
    if (jsonEqual(ids, this.marked)) return;
    this.marked = ids;
    this.opts.mark?.(ids);
  }
}
