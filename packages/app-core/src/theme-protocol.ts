// Themes and fonts in the sidecar protocol (packages/sidecar/src/protocol.ts, docs/rpc.md "Themes
// and fonts"; port of ThemeProtocol.swift). A theme is a sage-theme/1 theme.json (@sage/core's
// ThemeSchema, protocol.ts ThemeDoc); a .talktheme is a folder with theme.json, a generated
// theme.css and fonts/*.woff2. Fixtures: tests/rpc/themes/, decoded by theme-protocol.test.ts.

import { z } from 'zod';
import type * as W from '../../sidecar/src/protocol.ts';
import { editResultSchema } from './edit-protocol.ts';

export const THEME_FORMAT = 'sage-theme/1' as const;
export const THEME_FILE_EXTENSION = 'talktheme';

export const ThemeMethod = {
  validate: 'theme.validate',
  save: 'theme.save',
  apply: 'theme.apply',
  extract: 'theme.extract',
  searchFonts: 'fonts.search',
  addFont: 'fonts.add',
  listFonts: 'fonts.list',
  all: ['theme.validate', 'theme.save', 'theme.apply', 'theme.extract', 'fonts.search', 'fonts.add', 'fonts.list'],
} as const;

export const ThemeErrorCode = {
  /** The theme does not validate; data.problems. */
  themeInvalid: -32030,
  /** A font could not be found, embedded or downloaded; data.code. */
  fontFailed: -32031,
  all: [-32030, -32031],
} as const;

// Types: all from the wire.
export type Theme = W.ThemeDoc;
export type Palette = Theme['light'];
export type DarkPalette = Theme['dark'];
export type FontRole = Theme['fonts']['display'];
export type Fonts = Theme['fonts'];
export type TypeScale = NonNullable<Theme['type']>;
export type FontSource = FontRole['source'];
export type ValidateParams = { path: string } | { theme: Theme };
export type ValidateResult = W.ThemeValidateResult;
export type SaveParams = { path: string; theme: Theme };
export type SaveResult = W.ThemeSaveResult;
export type ApplyParams = W.ThemeApplyParams;
export type ApplyResult = W.ThemeApplyResult;
export type ExtractParams = W.ThemeExtractParams;
export type ExtractResult = W.ThemeExtractResult;
export type FontInfo = W.FontInfoWire;
export type CatalogSource = W.FontsSearchResult['catalog'];
export type FontsSearchParams = W.FontsSearchParams;
export type FontsSearchResult = W.FontsSearchResult;
export type FontsAddParams = W.FontsAddParams;
export type FontsAddResult = W.FontsAddResult;
export type EmbeddedFont = W.EmbeddedFont;
export type FontsListResult = W.FontsListResult;

/** talk.css's values. */
export const STANDARD_TYPE_SCALE: TypeScale = {
  xl: 124, l: 92, m: 62, s: 40, sub: 34, cap: 26, eyebrow: 28, headingWeight: 700, headingTracking: 1,
};

/** A catalog family with Swift's defaults for the members a caller leaves out. */
export function fontInfo(f: Pick<FontInfo, 'id' | 'family' | 'category' | 'weights'> & Partial<FontInfo>): FontInfo {
  return { styles: ['normal'], subsets: ['latin'], defSubset: 'latin', variable: false, license: 'OFL-1.1', ...f };
}

export const fontHasItalic = (f: FontInfo): boolean => f.styles.includes('italic');

// Schemas

const str = z.string();
const opt = <T extends z.ZodType>(t: T) => t.exactOptional();
const strings = z.array(str);
const ints = z.array(z.number().int());

const lightPaletteSchema = z.object({
  bg: str, ink: str, ink2: str, ink3: str, line: str, panel: str,
  accent1: str, accent2: str, accent3: str,
  tokens: opt(z.record(str, str)),
}) satisfies z.ZodType<Palette>;

const darkPaletteSchema = z.object({
  bg: str, ink: str, ink2: str, ink3: str, line: str, panel: str,
  accent1: opt(str), accent2: opt(str), accent3: opt(str),
  tokens: opt(z.record(str, str)),
}) satisfies z.ZodType<DarkPalette>;

export const fontRoleSchema = z.object({
  family: str,
  fallback: str,
  source: z.enum(['google', 'system', 'engine']),
  id: opt(str),
  weights: opt(ints),
  styles: opt(z.array(z.enum(['normal', 'italic']))),
  subset: opt(str),
}) satisfies z.ZodType<FontRole>;

export const typeScaleSchema = z.object({
  xl: z.number(), l: z.number(), m: z.number(), s: z.number(),
  sub: z.number(), cap: z.number(), eyebrow: z.number(),
  headingWeight: z.number().int(), headingTracking: z.number(),
}) satisfies z.ZodType<TypeScale>;

export const themeSchema = z.object({
  format: z.literal(THEME_FORMAT),
  id: str,
  name: str,
  description: opt(str),
  author: opt(str),
  light: lightPaletteSchema,
  dark: darkPaletteSchema,
  fonts: z.object({ display: fontRoleSchema, body: fontRoleSchema, mono: fontRoleSchema }),
  type: opt(typeScaleSchema),
  css: opt(str),
}) satisfies z.ZodType<Theme>;

export const validateParamsSchema = z.object({ path: opt(str), theme: opt(themeSchema) }) satisfies z.ZodType<W.ThemeValidateParams>;
export const validateResultSchema = z.object({
  ok: z.boolean(), problems: strings, theme: opt(themeSchema), missingFonts: strings,
}) satisfies z.ZodType<ValidateResult>;
export const saveParamsSchema = z.object({ path: str, theme: themeSchema }) satisfies z.ZodType<W.ThemeSaveParams>;
export const saveResultSchema = z.object({ path: str, theme: themeSchema, fonts: strings }) satisfies z.ZodType<SaveResult>;
export const applyParamsSchema = z.object({ path: str }) satisfies z.ZodType<ApplyParams>;
export const applyResultSchema = z.object({
  theme: themeSchema, fonts: strings, edit: editResultSchema,
}) satisfies z.ZodType<ApplyResult>;
export const extractParamsSchema = z.object({
  path: opt(str), id: opt(str), name: opt(str), description: opt(str),
}) satisfies z.ZodType<ExtractParams>;
export const extractResultSchema = z.object({
  theme: themeSchema, path: opt(str), fonts: strings,
}) satisfies z.ZodType<ExtractResult>;
export const fontInfoSchema = z.object({
  id: str, family: str, category: str, weights: ints, styles: strings, subsets: strings,
  defSubset: str, variable: z.boolean(), license: str,
}) satisfies z.ZodType<FontInfo>;
export const fontsSearchParamsSchema = z.object({
  query: str, category: opt(str), limit: opt(z.number().int()),
}) satisfies z.ZodType<FontsSearchParams>;
export const fontsSearchResultSchema = z.object({
  fonts: z.array(fontInfoSchema), catalog: z.enum(['cache', 'network', 'stale']),
}) satisfies z.ZodType<FontsSearchResult>;
export const fontsAddParamsSchema = z.object({
  id: str, weights: opt(ints), styles: opt(z.array(z.enum(['normal', 'italic']))), subset: opt(str),
}) satisfies z.ZodType<FontsAddParams>;
export const fontsAddResultSchema = z.object({
  family: str, fontFamily: str, files: strings, edit: editResultSchema,
}) satisfies z.ZodType<FontsAddResult>;
export const embeddedFontSchema = z.object({
  family: str, id: str, subset: str, weights: ints, styles: strings, files: strings,
}) satisfies z.ZodType<EmbeddedFont>;
export const fontsListResultSchema = z.object({ fonts: z.array(embeddedFontSchema) }) satisfies z.ZodType<FontsListResult>;


// Service (Swift: ThemeService, implemented by SidecarClient)

/** Themes and fonts through the sidecar; the client, or a fake in tests. */
export interface ThemeService {
  validateTheme(p: ValidateParams): Promise<ValidateResult>;
  saveTheme(p: SaveParams): Promise<SaveResult>;
  applyTheme(p: ApplyParams): Promise<ApplyResult>;
  extractTheme(p: ExtractParams): Promise<ExtractResult>;
  searchFonts(p: FontsSearchParams): Promise<FontsSearchResult>;
  addFont(p: FontsAddParams): Promise<FontsAddResult>;
  listFonts(): Promise<FontsListResult>;
}

/** What `themeService` needs of a SidecarClient. */
export interface ThemeClient {
  call<R>(method: string, schema: z.ZodType<R>, params?: unknown, options?: { timeoutMs?: number }): Promise<R>;
}

const SAVE_TIMEOUT_MS = 180_000; // downloads missing fonts, so it may take a while on a slow network
const SEARCH_TIMEOUT_MS = 60_000;
const ADD_FONT_TIMEOUT_MS = 120_000;

/** The ThemeService a SidecarClient provides. */
export function themeService(client: ThemeClient): ThemeService {
  return {
    validateTheme: (p) => client.call(ThemeMethod.validate, validateResultSchema, p),
    saveTheme: (p) => client.call(ThemeMethod.save, saveResultSchema, p, { timeoutMs: SAVE_TIMEOUT_MS }),
    applyTheme: (p) => client.call(ThemeMethod.apply, applyResultSchema, p, { timeoutMs: SAVE_TIMEOUT_MS }),
    extractTheme: (p) => client.call(ThemeMethod.extract, extractResultSchema, p, { timeoutMs: SAVE_TIMEOUT_MS }),
    searchFonts: (p) => client.call(ThemeMethod.searchFonts, fontsSearchResultSchema, p, { timeoutMs: SEARCH_TIMEOUT_MS }),
    addFont: (p) => client.call(ThemeMethod.addFont, fontsAddResultSchema, p, { timeoutMs: ADD_FONT_TIMEOUT_MS }),
    listFonts: () => client.call(ThemeMethod.listFonts, fontsListResultSchema),
  };
}
