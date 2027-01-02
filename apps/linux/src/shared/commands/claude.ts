// The Claude pane and the Materials tab (Phase 6).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { cmd, path } from './common.ts';

const MAX_PROMPT = 100_000;
const MAX_ATTACH = 64;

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
  cmd('claude.toggleTool', { id: z.string().min(1).max(512) }),
  cmd('materials.preview', { path }),
  cmd('materials.closePreview'),
  cmd('materials.reveal', { path }),
  cmd('materials.open', { path }),
] as const;
