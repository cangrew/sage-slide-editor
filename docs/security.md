# Security review: the build surface

Threat model and checklist for every path where untrusted input reaches a write, a read or a
render. Untrusted input here is: talk files Claude wrote, the canvas page that runs talk JS,
imported presets, and files the person dropped or chose. Each line names its threat, its
mitigation in the code, and the test that pins it. `security.test.ts` is
`packages/sidecar/test/security.test.ts`, which drives the real sidecar over JSON-RPC on a temp
copy of `fixtures/issta26`. Later reviews add their own sections (B11.1, C4.12, D9.1, F8.1);
A11.2 signs off the release.

Signed off against the code for A11.1 (#233).

## assets.add

Source: `packages/sidecar/src/build/assets.ts`, `buildParamCheckers['assets.add']` in
`protocol.ts`; A5.4, A5.6.

| Threat | Mitigation | Test |
|---|---|---|
| A request makes the sidecar read an arbitrary file | Params are exactly `{name, data}`; the bytes come from the app, never a path | security.test.ts "reads no path from the request" |
| The name walks out of assets/ | `name` may not hold `/`, `\` or NUL; it only feeds the slug | "refuses a name that is a path" (`../`, `..\`, NUL) |
| The name injects markup or odd file names | `assetSlug`: lowercase `[a-z0-9-]`, at most 40 chars, plus sha8 | "slugs the name into assets/" |
| An SVG carries script | `checkFragment(svg, 'svg-file')` allowlist before any write (unsafe-svg) | "refuses a scripted SVG" |
| A huge payload exhausts memory or disk | base64 checked to at most 20 MB decoded before decoding | "refuses data over 20 MB" |
| A symlinked assets/ or asset file redirects the write outside the talk | `guardReal` lstat and realpath checks (unsafe-asset-dir); nothing is written | "refuses to write through a symlinked assets/", "a symlinked asset file" |
| Large inlined assets make the public page heavy | publish warns: publish-asset-large over 5 MB, publish-size-large over 25 MB total | "publish warns when it inlines an asset over 5 MB"; publish-size-large is pinned at core level only (core publish.test.ts) |

## pasteElement and duplicate

Source: `pasteElement` in `packages/core/src/edit-html.ts`, `checkFragment` in `safe-html.ts`;
A2.7a, A2.7b. Not on the wire yet: A2.8c wires pasteElement and later compose adds duplicate,
each adding its RPC case to security.test.ts.

| Threat | Mitigation | Test |
|---|---|---|
| Pasted HTML carries script, iframes, handlers or script URLs | parse5 allowlist of tags, attributes and URL forms (unsafe-html) | core edit-html.test.ts "refuses an unsafe fragment, naming the offender"; safe-html.test.ts |
| Several roots or loose text slip past the single-element rule | exactly one top-level element | core edit-html.test.ts "refuses more than one root, no root, loose text, a taken id and a bad root" |
| An inserted image points outside the talk (the wired neighbour) | `insertElement` src must be a talk file (unsafe-attr) | security.test.ts "insertElement refuses an image src outside the talk" |

## setAttr

Source: `setAttr` and `setText` in `packages/core/src/edit-html.ts`; A2.12.

| Threat | Mitigation | Test |
|---|---|---|
| An event handler attribute runs code | names matching `on*` in any case are refused (unsafe-attr) | security.test.ts "setAttr refuses onclick", "refuses ONLOAD" |
| srcdoc embeds a document | `srcdoc` is refused | "refuses srcdoc" |
| A script URL in src, href, xlink:href, poster, action, formaction or data (`<object>`) | `javascript:`, `vbscript:`, `data:text/html` refused after trimming, any case | "refuses href", "refuses src", "refuses data", "refuses DATA" |
| style, fill, stroke, mask or clip-path runs CSS script or loads a url(), image-set() or an escaped `\75rl(` | `styleDanger` (CSS escapes, comments, image-set(), expression(), @import) and `unsafeCssUrl` from safe-html.ts on these five names only, as pasteElement applies them | "refuses style", "refuses fill", "refuses mask"; core edit-html.test.ts and safe-html.test.ts "refuses CSS escapes and image-set() in paint attributes" |
| A remote load through any other attribute: https src, href, srcset, background, poster, filter, marker-start/mid/end, cursor url(), `<set to>` | **Open gap, not mitigated.** setAttr is a denylist: URL attributes are checked for script schemes only, and url() only in the five CSS names above; the talk fetches the URL when rendered | security.test.ts "accepts a remote load through src, filter, marker-end (open gap)", which pins the acceptance; to be filed as its own fix PR before the release sprint (isSafeUrl on URL attributes and srcset, unsafeCssUrl on any value holding `url(`) |
| talk.edit setText writes script (`<img onerror>`, `<script>`) as inner HTML, the path the canvas page's text message commits to | **Open gap, not mitigated.** `setText` writes `html` raw, with no allowlist | security.test.ts "setText accepts <img onerror> and <script> (open gap)", which pins the acceptance; to be filed as its own fix PR before the release sprint |

Note on the setText gap: the fix runs an inline allowlist (checkFragment 'element', or a
text-level subset such as b, i, u, span style and span.w) on setText `html` at the RPC entry
point, and turns the acceptance case into a plain negative case.

## Preset import

Source: `packages/sidecar/src/presets/library.ts` and `rpc.ts`, `packages/core/src/presets/`;
B1.1 to B1.3, B4.4a, B4.4b, B4.6.

| Threat | Mitigation | Test |
|---|---|---|
| A huge preset text exhausts memory | `presets.import` text capped at 64 KB (InvalidParams); library files too | security.test.ts "refuses text over 64 KB" |
| Deep nesting overflows the stack | `tooDeep` refuses nesting past 16 after JSON.parse and before the schema parse, on presets.import and library files; presets.save and presets.expand `doc` params rely on the fixed-depth strict zod schema instead | "refuses nesting past the depth cap" |
| An expression runs code | `expr.ts` is a tokenizer and Pratt parser: no eval, no Function, arithmetic only | "expands no calls for alert(1)"; core presets-expr.test.ts "rejects injection strings" |
| An identifier reaches prototypes or globals | only declared params and enum fields resolve; `__proto__`, `constructor`, `prototype` refused | "expands no calls for constructor", "process.env", "distance.__proto__" |
| A CSS value ends its declaration or loads a URL | `cssProblem`: no url(), expression(), javascript:, @import, quotes, `;`, `<`, `>` | security.test.ts "refuses the keyframe value url(...)", "0px; color: red"; core presets-schema.test.ts |

Note: import stores a preset whose expressions do not evaluate; it is never run as code, and
`presets.expand` returns `calls: null` with the reason.

## Presets

Source: `packages/core/src/presets/` (format, evaluator, expander), `packages/sidecar/src/presets/`
(library folder, presets.* RPC), `checkClaudePreset` and the talk_preset_* tools in
`packages/sidecar/src/claude/tools.ts`, the Linux `library-controller.ts` (import, export,
delete) and `parseCanvasMessage` in `packages/app-core/src/inspector-canvas.ts`; B11.1 (#279).
`core presets-security` and `sidecar presets-security` are the two `test/presets-security.test.ts`.

Trust boundaries: a preset document is untrusted wherever it comes from (an imported file, a
library file, talk.json, a draft over RPC, Claude). It becomes CSS only through the expander; it
reaches disk only through `PresetLibrary` (library folder) or `setPreset` (talk.json); the main
process owns every other path. The canvas page shares its window with talk JS, so its preview
messages are untrusted too.

Caps: 64 KB of preset text (RPC and library files), nesting 16 deep, 8 calls, 32 keyframes, 16
params, 16 enum values of 16 fields, 256 characters per expression or CSS value (nesting 32
deep), 64 per `sub`, 80 per name, 500 per description, 60 s per time. Ids are lowercase slugs in the format; the 128 character id cap applies
only on presets.* RPC and to library files, so a talk.json or Claude preset id is bounded only
by the 64 KB text cap (recorded, not fixed).

| Threat | Mitigation | Test |
|---|---|---|
| A document makes parsePreset or the evaluator throw, or pollutes a prototype | strict zod schema; reserved keys reported; the evaluator throws only PresetError | core presets-security "never throws on any JSON value", "throw only PresetError" (fast-check) |
| Expander output carries unsafe CSS | every substituted value passes `cssProblem`; colour params pass `isCssColour`, else the default plays | core "fuzzed keyframes ... to safe CSS only" (fast-check), "a colour param override cannot inject CSS" |
| A value ends its rule, fetches, or escapes its target | `cssProblem` and the `SUB_SELECTOR` class-suffix rule at parse time | core "keyframe and ease injection attempts are refused" |
| One imported preset hangs the sidecar (ReDoS) | **Fixed by this review.** `SUB_SELECTOR` backtracked exponentially on runs of spaces (64 characters took 0.5 s, longer never ended) and `cssProblem` was quadratic in a long word; both now match in linear time | core "never a throw or a hang" |
| Over-deep or over-long input | the caps above; deep JSON fails the schema at its first level | core "refuses over-deep and over-long expressions", "never a throw or a hang" |
| A symlinked library folder or file redirects a read or write | the folder is lstat-checked and refused; files open with O_NOFOLLOW and are skipped; a replace renames over the link, never writing its target | sidecar presets-security "a symlinked library folder", "a symlinked file is skipped" |
| A planted `../` id walks out of the folder | ids must match `PRESET_ID`; library files whose id does not match their name are skipped | sidecar "a planted ../ id" |
| A 10 MB import exhausts memory | the main process stats the file and reads at most 64 KB (`readPresetFile`); the wire check refuses oversized text after the RPC frame is parsed; the library refuses it by byte length before JSON.parse. The RPC reader has no frame cap (recorded, not fixed: its only caller is the app) | sidecar "refuses a 10 MB import before parsing it"; apps/linux presets-library-controller.test.ts "refuses an over-size import file before any RPC" |
| Two sidecars save at once | temp file, fsync, then rename or link (link fails on a taken id) | sidecar "concurrent saves from separate processes" |
| import or export opens a path given over RPC | presets.* params are closed shapes; text in, text out | sidecar "every presets method refuses a path" |
| Claude writes the personal library | its tools get `Pick<PresetLibrary, 'list' \| 'get'>`; talk_preset_save writes only talk.json through setPreset; a file tool write there asks the user | sidecar "no Claude tool reaches the library write path" |
| Claude saves a preset as the app's | `checkClaudePreset` stamps `made: 'claude'` whatever Claude sends | sidecar "checkClaudePreset always stamps made claude" |
| preset.delete trashes a file outside the library | only library scope; realpath inside `dirs.presetLibrary`, a regular `<id>.sagepreset` | apps/linux presets-library-controller.test.ts "trashes only a regular <id>.sagepreset inside the library" |
| talk JS forges a preview message | `parseCanvasMessage` takes only `state` in a closed enum; anything else is dropped | app-core inspector.test.ts "parses preview messages and drops malformed ones" |

Recorded, not fixed: an RPC caller can still send `made: 'claude'` in presets.save and
presets.import (see Compose made). Stripping it at the RPC entry would also strip it from the
app's own flows (saving a Claude-made talk preset to the library, export then import), so the fix
needs a provenance design, not a one-line check. CSS comments (`/*`) pass `cssProblem`; they are
harmless because lowered keyframes reach the page through Element.animate, never CSS text.

## Batch cost

Source: `foldEdits` in `packages/sidecar/src/edit.ts`, `MAX_BATCH_OPS` in `protocol.ts`; A1.1.

| Threat | Mitigation | Test |
|---|---|---|
| A batch with unbounded steps ties up the sidecar | 1 to 200 steps (InvalidParams on the wire, batch-size inside) | security.test.ts "refuses more than 200 steps" |
| Every step re-records the talk (quadratic cost) | the runtime-text recording runs once per batch, again only after a motion file changes | pinned in-process only: sidecar edit.test.ts "records the talk once for 50 setText steps, and still refuses runtime text"; security.test.ts "applies 200 steps as one edit that one revert undoes" pins the single inverse |

## Compose made

Source: `talk.compose` in `packages/sidecar/src/main.ts`, `COMPOSE_COMMON` in `protocol.ts`; A7.5.

| Threat | Mitigation | Test |
|---|---|---|
| An RPC caller claims, through talk.compose, that an element was made by Claude | talk.compose `made` over RPC may only be `'app'`; only in-process callers pass `'claude'` | security.test.ts "refuses made 'claude' from an RPC caller" (with the made 'app' control); compose.test.ts |
| An RPC caller claims it through talk.edit instead | **Open gap, not mitigated.** talk.edit `insertElement` accepts `made: 'claude'` (`EDIT_ARGS` uses `MADE_BY`; the `insertElement-claude` fixture ships it), and `setAttr` accepts `data-made` with any value; both write `data-made="claude"` | none yet; to be filed as its own fix PR before the release sprint |
| An RPC caller claims it for a preset | **Open gap, not mitigated.** presets.import `text` and presets.save `doc` accept `made: 'claude'` (PresetSchema), the library stores it as given and presets.list reports it; the B9.2 stamp is not in place | none yet; to be filed as its own fix PR before the release sprint (strip or refuse `made` from RPC callers) |

Note on the gap: the op shape itself must keep `'claude'`, because Claude's in-process tools
(F5.9) force made 'claude' on insertElement. The fix is a check on the RPC entry point only, for
insertElement `made` and for setAttr `data-made`, with the fixture, docs/rpc.md and the app-core
schema updated, plus a security.test.ts case for each.

## Canvas page messages

Placeholder: the messages the canvas page (which runs talk JS) sends to the app are reviewed in
A11.1b.
