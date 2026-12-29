// The theme library, theme editor and font picker (Phase 7).
// This feature's commands (validated by the main process before they run).
import { z } from 'zod';
import { cmd, id } from './common.ts';
import { FONT_CATEGORY_LIST } from '../state/themes.ts';

const role = z.enum(['display', 'body', 'mono']);
const colorRole = z.enum(['bg', 'ink', 'ink2', 'ink3', 'line', 'panel', 'accent1', 'accent2', 'accent3']);
const side = z.enum(['light', 'dark']);
const size = z.number().finite();
const name = z.string().max(200);

export const themesCommands = [
  // The window and the library.
  cmd('themes.show'),
  cmd('themes.reload'),
  cmd('themes.select', { id: id.nullable() }),
  cmd('themes.import'),
  cmd('theme.apply', { id }),
  cmd('theme.extract', { name }),
  cmd('theme.edit', { id }),
  cmd('theme.duplicate', { id }),
  cmd('theme.export', { id }),
  cmd('theme.reveal', { id }),
  cmd('theme.delete', { id }),
  cmd('theme.validate', { id }),
  // The theme editor sheet.
  cmd('theme.editor.set', { name: name.optional(), description: z.string().max(2000).optional() }),
  cmd('theme.editor.color', { role: colorRole, side, css: z.string().min(1).max(100) }),
  cmd('theme.editor.preset', { role, index: z.number().int().min(0).max(9) }),
  cmd('theme.editor.type', {
    scale: z.object({
      xl: size, l: size, m: size, s: size, sub: size, cap: size, eyebrow: size,
      headingWeight: z.number().int(), headingTracking: size,
    }).partial(),
  }),
  cmd('theme.editor.resetType'),
  cmd('theme.editor.save'),
  cmd('theme.editor.close'),
  // The font picker (a theme editor role, or the format bar's Font button).
  cmd('fonts.picker.open', { owner: z.enum(['display', 'body', 'mono', 'element']) }),
  cmd('fonts.picker.query', { query: z.string().max(200) }),
  cmd('fonts.picker.category', { category: z.enum(FONT_CATEGORY_LIST).nullable() }),
  cmd('fonts.picker.pick', { id }),
  cmd('fonts.picker.close'),
  cmd('fonts.list'),
] as const;
