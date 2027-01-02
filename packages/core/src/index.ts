// @sage/core — the sage-talk/1 format: schema, loader, layout, recorder, validator,
// compiler, and the source-edit API. See PLAN.md sections 3 and 4.
export { FORMAT_VERSION, SpineSchema, BeatSchema, ChapterSchema, PublicSchema, DEFAULT_HOLD_PAD, DEFAULT_TAIL, parseSpine } from './schema.ts';
export type { TalkSpine, ChapterSpec, BeatSpec, BeatInput, PublicSpec } from './schema.ts';
export {
  BUILD_EFFECTS, STEP_KEYS, checkBuildStep, lowerStep, resolveAnchors,
  type BuildEffect, type BuildStepCheck, type LoweredStep, type StepStart,
} from './builds.ts';
export { nextChapterStart, findSteps, insertLifetimeOps, removeStepsOps, copyStepsOps, retargetStepsOps, ENTRANCE_PRESET, EXIT_PRESET, LIFETIME_DUR, type BuildsEdit, type FoundStep } from './compose.ts';
export { diag, formatDiagnostic, hasErrors, lineCol, type Diagnostic, type Severity } from './diagnostics.ts';
export { loadTalk, loadTalkFrom, diskHost, memoryHost, motionPath, talkFiles, SPINE_FILE } from './load.ts';
export type { LoadedTalk, SourceFile, FileHost, ChapterSources } from './load.ts';
export { layout, layoutChapters, beatHold, formatCplist, r6 } from './layout.ts';
export type { Layout, BeatLayout, ChapterLayout, Checkpoint, LastEnds, LayoutOptions } from './layout.ts';
export { recordTalk, lastEnds, elementKey } from './record.ts';
export type { LibUsage, Recording, BeatRecording, MotionCall, CallLoc, CallKind, RecordedElement } from './record.ts';
export { validateTalk, sortDiagnostics, type ValidateOptions } from './validate.ts';
export { compileTalk, renderIndex, checkScript, ENGINE_FILES, DEFAULT_ENGINE_DIR, defaultEngineDir, type CompileOptions, type CompileResult } from './compile.ts';
export { publishTalk, renderPublic, publicSpine, publicCut, privateNeedles, PUBLIC_CSS, type PublishOptions, type PublishResult, type PublishCut } from './publish.ts';
export { ghostVisible, validateRendered, firstTouch, GHOST_OPACITY, type FrameProbe, type VisibleElement, type RenderValidateOptions } from './talk-render.ts';
export * from './edit.ts';
export { walk, numLit, fmtNum, beatParam, callSites, TIME_ARGS, type MotionSite, type SiteKind } from './motionast.ts';
export { staticCues, talkCues, CUE_OPTIONS, EFFECT_FAMILIES, CALLS_PER_INVOCATION, type CueKey, type CueLock, type StaticCue, type CueOptValue, type CueOptionSpec, type TalkCue, type TalkCuesOptions } from './cues.ts';
export { literalSource, isSafeKey, methodAllowed, assertLiteralCall, type LiteralCallOptions } from './cuewrite.ts';
export { deleteCue, insertCue, locateCue, setCue, type CueSet, type LocatedCue, type NewCue } from './cueedit.ts';
export { rebasePatches } from './rebase.ts';
export { sceneElements, type SceneElement } from './html.ts';
export { imageSize, sniff, type ImageKind, type ImageSize } from './image-size.ts';
export {
  template, arrowParts, readArrow, PRIMITIVE_KINDS, MADE_BY, ARROW_HEADS,
  type PrimitiveKind, type MadeBy, type PrimitiveBox, type TemplateOptions,
  type ArrowHead, type ArrowPoint, type ArrowSpec, type ArrowTemplateOptions, type ArrowParts,
} from './primitives.ts';
export { defaultBox, defaultArrow, fitImage, pasteIdMap, newElementId, STAGE, IMAGE_FIT, PASTE_OFFSET, pasteOffset } from './placement.ts';
export { checkFragment, isSafeUrl, styleDanger, type SafeHtmlMode, type SafeHtmlResult } from './safe-html.ts';
export { parseJsonAst, JsonSyntaxError, type JsonNode } from './jsonast.ts';
export { main as talkc } from './cli.ts';
export * from './theme.ts';
export { evaluate, substitute, isCssColour, PresetError, type Scope, type ScopeValue } from './presets/expr.ts';
export * from './presets/index.ts';
