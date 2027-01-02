// The canvas film, its transport, and editing.
import { z } from 'zod';
import { editOpSchema } from '@sage/app-core/edit-protocol';
import { MAX_CANVAS_ITEMS } from '@sage/app-core/inspector-canvas';
import { cmd, id, time } from './common.ts';

export const formatSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['bold', 'italic', 'underline']) }),
  z.object({ kind: z.literal('color'), value: z.string().regex(/^#[0-9a-fA-F]{3,8}$/) }),
  z.object({ kind: z.literal('align'), value: z.enum(['left', 'center', 'right', 'justify']) }),
  z.object({ kind: z.literal('fontSize'), value: z.number().finite().min(1).max(1000) }),
  z.object({ kind: z.literal('fontFamily'), value: z.string().min(1).max(300) }),
]);

/** The keys the window forwards to the canvas outside text fields; Escape has no other owner. */
export const CANVAS_KEYS = ['ArrowRight', 'ArrowLeft', 'Enter', 'Delete', 'Backspace', 'Escape'] as const;
export type CanvasKey = (typeof CANVAS_KEYS)[number];
export const isCanvasKey = (key: string): key is CanvasKey => (CANVAS_KEYS as readonly string[]).includes(key);

export const canvasCommands = [
  // The canvas <webview> reports its web contents once attached (main loads and drives it).
  cmd('canvas.attach', { webContentsId: z.number().int().positive() }),
  cmd('film.next'),
  cmd('film.prev'),
  cmd('film.through'),
  cmd('film.seek', { t: time }),
  cmd('film.scrub', { t: time }),
  cmd('hold.select', { index: z.number().int().positive() }),
  // A key pressed outside any text field: the overlay gets it first, else the film.
  cmd('canvas.key', { name: z.enum(CANVAS_KEYS), shift: z.boolean().optional() }),
  cmd('canvas.format', { format: formatSchema }),
  cmd('canvas.selectObject', { id: id.nullable() }),
  // Selects a set of objects (the first is the primary); empty selects nothing.
  cmd('canvas.selectMany', { ids: z.array(id).max(MAX_CANVAS_ITEMS) }),
  cmd('edit.apply', { op: editOpSchema }),
  // Edit > Select All with no text focused: every object the canvas shows.
  cmd('edit.selectAll'),
  cmd('edit.undo'),
  cmd('edit.redo'),
  // A text field in the window has (or lost) the focus: Ctrl+Z belongs to it.
  cmd('ui.textFocus', { focused: z.boolean() }),
] as const;
