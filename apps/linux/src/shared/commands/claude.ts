// The Claude pane and the Materials tab (Phase 6).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { CONTEXT_ID_RE } from '@sage/app-core/claude-protocol';
import { cmd, id, path } from './common.ts';

const MAX_PROMPT = 100_000;
const MAX_ATTACH = 64;
const name = id;
/** An element id as the context keeps it (no whitespace or '>'), without a selector's '#'. */
const elementId = id.regex(CONTEXT_ID_RE).refine((s) => !s.startsWith('#'), 'Pass the element id without its #.');

/** The topics Ask Claude opens on (each has its own default draft). */
export const ASK_TOPICS = ['element', 'beat', 'cue', 'turn', 'preset', 'motion'] as const;

/** A locked JS motion cue Ask Claude is about: its beat, helper method, target and source line. */
const askCue = z.object({
  beat: name.optional(), method: name, sel: name, reason: z.string().min(1).max(1000).optional(),
  file: path.optional(), line: z.number().int().positive().optional(),
}).strict().refine((c) => c.line === undefined || c.file !== undefined, 'A cue line needs its file.');

/** claude.askAbout's parameters (the single Ask Claude entry point). */
export const askAboutShape = {
  id: elementId.optional(),
  beat: name.optional(),
  topic: z.enum(ASK_TOPICS).optional(),
  cue: askCue.optional(),
  category: z.string().min(1).max(100).optional(),
  draft: z.string().max(MAX_PROMPT).optional(),
};
export type AskAbout = z.infer<z.ZodObject<typeof askAboutShape>>;

export const claudeCommands = [
  cmd('claude.send', { text: z.string().max(MAX_PROMPT) }),
  cmd('claude.draft', { text: z.string().max(MAX_PROMPT) }),
  cmd('claude.interrupt'),
  cmd('claude.reset'),
  cmd('claude.answer', { id: z.number().int().nonnegative(), decision: z.enum(['allow', 'allowTalk', 'deny']) }),
  cmd('claude.follow', { on: z.boolean() }),
  cmd('claude.model', { model: z.string().min(1).max(100) }),
  cmd('claude.effort', { effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']) }),
  cmd('claude.attach', { paths: z.array(path).min(1).max(MAX_ATTACH) }),
  cmd('claude.detach', { path: z.string().min(1).max(4096) }),
  cmd('claude.turnAccept', { turn: z.number().int().nonnegative() }),
  cmd('claude.turnRevert', { turn: z.number().int().nonnegative(), file: path.optional() }),
  cmd('claude.removeContext'),
  cmd('claude.askAbout', askAboutShape),
  cmd('claude.toggleTool', { id: z.string().min(1).max(512) }),
  cmd('materials.preview', { path }),
  cmd('materials.closePreview'),
  cmd('materials.reveal', { path }),
  cmd('materials.open', { path }),
] as const;
