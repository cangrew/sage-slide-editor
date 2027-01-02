# Security review: the build surface

Threat model and checklist for every path where untrusted input reaches a write, a read or a
render. Untrusted input here is: talk files Claude wrote, the canvas page that runs talk JS,
imported presets, and files the person dropped or chose. Each line names its threat, its
mitigation in the code, and the test that pins it. `security.test.ts` is
`packages/sidecar/test/security.test.ts`, which drives the real sidecar over JSON-RPC on a temp
copy of `fixtures/issta26`. Later reviews add their own sections (B11.1, C4.12, D9.1, F8.1);
A11.2 signs off the release.

Signed off against the code for A11.1 (#233); the Diagram section for C4.12 (#366).

## Release sign-off index

A11.2 (#412) signed off every section below on 2027-01-02. The base revision is `71881c97`
(the merge of every area's review branch); the A11.2 commits on top of it add the nodes
selection gate and the vertex index check, so the revision signed off is the A11.2 branch head
that merges them, with every test file in its row passing. A test path here is repo-relative;
`build-security.test.ts` "indexes every area's section" checks that each link names a section
heading and that every section is linked, and "every test file the sign-off index lists exists"
checks each file exists and that a row lists every test file its sections cite.

| Area | Sections | Tests |
|---|---|---|
| A11.1 | [assets.add](#assetsadd), [pasteElement and duplicate](#pasteelement-and-duplicate), [setAttr](#setattr), [Preset import](#preset-import), [Batch cost](#batch-cost), [Compose made](#compose-made) | `packages/sidecar/test/security.test.ts`, `packages/core/test/edit-html.test.ts`, `packages/core/test/safe-html.test.ts`, `packages/core/test/publish.test.ts`, `packages/core/test/presets-expr.test.ts`, `packages/core/test/presets-schema.test.ts`, `packages/sidecar/test/edit.test.ts`, `packages/sidecar/test/compose.test.ts` |
| A11.1b | [Canvas page messages](#canvas-page-messages) | `apps/linux/test/build-security.test.ts`, `apps/linux/test/build-context-menu.test.ts` |
| B11.1 | [Presets](#presets) | `packages/core/test/presets-security.test.ts`, `packages/sidecar/test/presets-security.test.ts`, `apps/linux/test/presets-library-controller.test.ts`, `packages/app-core/test/inspector.test.ts` |
| C4.12 | [Diagram](#diagram) | `packages/core/test/edit-svg-security.test.ts`, `packages/app-core/test/inspector-security.test.ts`, `packages/sidecar/test/edit.test.ts` |
| D9.1 | [Layout](#layout) | `packages/app-core/test/layout-security.test.ts`, `apps/linux/test/layout-security.test.ts`, `apps/linux/test/layout-group.test.ts` |
| E (E3.6, E4.1b to E4.2b) | [Cue ops](#cue-ops) | `packages/core/test/cuewrite.test.ts`, `packages/core/test/cueedit.test.ts`, `packages/sidecar/test/protocol.test.ts`, `packages/sidecar/test/edit.test.ts`, `packages/app-core/test/edit-protocol.test.ts` |
| F8.1 | [Claude tools, context, turns and rebase](#claude-tools-context-turns-and-rebase) | `packages/sidecar/test/claude-security.test.ts`, `packages/sidecar/test/claude-bridge.test.ts`, `packages/sidecar/test/claude-turn.test.ts`, `packages/sidecar/test/edit.test.ts` |
| A11.2 | [Canvas nodes and convert messages](#canvas-nodes-and-convert-messages) | `apps/linux/test/build-security.test.ts` |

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

## Cue ops

Source: `literalSource` and `assertLiteralCall` in `packages/core/src/cuewrite.ts` (E3.6),
`setCue`, `deleteCue` and `insertCue` in `packages/core/src/cueedit.ts`, and their `EDIT_ARGS`
rows in `packages/sidecar/src/protocol.ts`; E4.1b, E4.2a, E4.2b.

Why it matters: beats/*.js is talk JS. The canvas page runs it, and the published film inlines it
in a `<script>` block, so a cue op that wrote anything but a literal would run code in both, and
a string that ended the string, a line or the `</script>` block would do the same.

| Threat | Mitigation | Test |
|---|---|---|
| A cue value is written as code (an identifier, a call, a template) | `literalSource` is the only writer: a finite number, a boolean, or a string through JSON.stringify; anything else is `cue-unsafe-value`; `assertLiteralCall` re-parses the patched call and refuses any written argument that is not a literal or an object of literals | core cuewrite.test.ts "literalSource", "assertLiteralCall"; cueedit.test.ts "refuses non-literal values and unknown fields" |
| A string value ends the string, the line or the inlined `<script>` block (a quote, `</script>`, U+2028, U+2029) | `literalSource` escapes `<` as `\u003c` and U+2028 and U+2029 as escapes, after JSON.stringify escapes quotes | cueedit.test.ts "writes a selector containing quotes and a script end as a safe string literal"; sidecar edit.test.ts "insertCue (hostile strings)" and "insertCue creates a registration for a beat with none", which revert byte for byte |
| An option key reaches the prototype or names code | `EDIT_ARGS` accepts only identifier keys and refuses `__proto__`, `constructor` and `prototype` for setCue `set.opts` and insertCue `cue.opts`; core `isSafeKey` also requires a key of the method's CUE_OPTIONS defaults (`cue-bad-key`) | protocol.test.ts "check setCue keys and set values", "check insertCue methods and option values"; app-core edit-protocol.test.ts |
| A value of an unexpected type on the wire (object, array, non-finite number) | `EDIT_ARGS`: setCue `set.opts` values are number, string, boolean or null (null removes the key); insertCue `cue.opts` values are number, string or boolean; `t` and `dur` finite numbers | protocol.test.ts "check setCue keys and set values", "check insertCue methods and option values" |
| An op writes a method that is not an authoring call (a `B.lib` helper, a prototype name) | insertCue's `cue.method` must be a CUE_OPTIONS method in `EDIT_ARGS` and in core `methodAllowed`; setCue's `method` may only swap within EFFECT_FAMILIES; deleteCue writes nothing, it only removes a located statement (`cue-locked`, `cue-not-statement`) | protocol.test.ts "check insertCue methods and option values"; cueedit.test.ts "refuses a method outside CUE_OPTIONS, an unknown option key and a non-literal value"; sidecar edit.test.ts "reports core errors as EditFailed with the core code" |
| A stale key rewrites or removes the wrong call | setCue and deleteCue take a CueKey whose `text` must match the call (`cue-stale`) | cueedit.test.ts "refuses a stale text guard with cue-stale and an unknown key with cue-not-found" |

## Diagram

Source: `setSvgAttrs`, `insertSvgElement` and `deleteSvgParts` in `packages/core/src/edit-svg.ts`;
`parseCanvasMessage` in `packages/app-core/src/inspector-canvas.ts`; C2.1, C2.3, C4.1, C4.10.
Tests: core `edit-svg-security.test.ts` and app-core `inspector-security.test.ts`; each core case
checks its EditError code, and sidecar `edit.test.ts` "reports core errors" checks a refused op
leaves the scene file's bytes unchanged. The text and connect caps are
reviewed with their parsers (C3.2, C5.8), the nodes and convert caps in A11.2.

| Threat | Mitigation | Test |
|---|---|---|
| A diagram op writes or targets script, foreignObject, iframe, a, use, image, animate, set, style, feImage, textPath, mpath, animateMotion, animateTransform or discard | insertSvgElement writes only shapes, g, text and tspan (bad-tag); all three ops refuse a part or parent with one of these tags, and setSvgAttrs and insertSvgElement also one inside such a tag, up to the outermost svg so a nested svg hides nothing (bad-tag) | "the tag <script>", "an existing <script> target", "a <use> parent", "a <style> part", "a target inside an <a>, past a nested svg too" |
| An event handler or link attribute runs code or loads content | setSvgAttrs and insertSvgElement write allowlisted names only; `on*` in any case, href, xlink:href and style are bad-attr | "onclick", "ONLOAD in upper case", "href", "xlink:href" |
| A value loads a URL or runs script | `url(` and `javascript:` refused in any case after dropping whitespace (bad-value), then each value meets its grammar | "fill url(", "stroke spaced url (", "data-head split JaVa Script:" |
| An id or class breaks out of its attribute | insertSvgElement checks id and class against plain word patterns (bad-value) | "an id or class that carries markup" |
| A huge op costs parse and write work | values and text at most 4096 characters (bad-value); at most 32 attributes per op (too-many-attrs), counted before any check; deleteSvgParts takes 1 to 200 keys | "d over 4096 characters", "33 attributes", "33 attributes, one a handler (counted first)", "over 200 keys" |
| The canvas page (talk JS) sends an oversized or malformed svg message | zod bounds: an id of 1 to 1024 characters, 1 to 32 attributes counted before parsing, names up to 64 and values up to 4096 characters, finite numbers, strings or null; an own `__proto__` drops the message | inspector-security.test.ts "drops 33 attributes", "drops a prototype-named string beside a real one" |
| The canvas page sends an oversized or malformed select svg info block | the same attribute bounds, a kind up to 32 and paint up to 256 characters, exact field types; the block is dropped and the selection kept | "drops an svg block with a million attributes", "a connector object" |

Note: the app-core bounds only keep the page from handing the app unbounded work. setSvgAttrs in
core stays the gate for every name and value, so a bounded message with `onclick` still fails there.

## Canvas page messages

Source: `EditingController.canvasMessage` in `apps/linux/src/main/canvas/editing-controller.ts`,
`parseCanvasMessage` in `packages/app-core/src/inspector-canvas.ts`, `menuShown` in
`apps/linux/src/main/build/context-menu.ts`, `checkDrop` in `apps/linux/src/main/build/images.ts`;
A8.2, A8.8, A8.9, A8.10. The canvas page runs talk JS, so any message it posts may be forged.
`build-security.test.ts` is `apps/linux/test/build-security.test.ts`, which posts each message
through `canvasMessage` with the build feature installed over a fake bridge and sidecar; its
control case shows the same messages for the selected id do reach talk.compose, talk.edit,
assets.add and the menu.

| Threat | Mitigation | Test |
|---|---|---|
| A forged delete removes an element the person did not select | main acts only when the id equals its own selection | build-security.test.ts "ignores a forged delete message for an unselected id" |
| A forged arrow message rewrites another element through setArrow | the same selected id check before `editArrow` | "ignores a forged arrow message for an unselected id" |
| A forged menu runs commands on another element | `menuShown`: the id (or none) must equal the selection, and each click checks again | "ignores a forged menu message", "menu without an id"; build-context-menu.test.ts "a menu item does nothing once the selection has moved" |
| A huge drop exhausts memory or reaches assets.add | the parser caps base64 at 20 MB; `checkDrop` re-checks the decoded size | "ignores an oversize drop (past the wire cap)", "(one byte past the cap main re-checks)" |
| A dropped file of another type (HTML, script) is stored as an asset | `checkDrop`: the name must end in png, jpg, jpeg, gif, webp or svg; the parser wants an `image/*` type and a name with no `/`, `\` or NUL; assets.add checks again (above) | "ignores a .html drop name", "with an image type", "a non-image drop type", "a drop name that is a path" |
| A NaN or infinite drop point reaches the placement math | the parser takes only finite x and y; `checkDrop` clamps the point to the stage | "ignores a NaN drop point", "an infinite drop point" |

Note: talk JS can still post a select for an element and then a delete, menu or arrow for it.
That is the same trust as the move and text messages the page already posts: each is one undo
step on an element the talk itself holds.

## Canvas nodes and convert messages

Source: the `nodes` and `convert` cases of `parseCanvasMessage` (`nodesSchema`,
`convertMessageSchema`) and `EditingController.handle`, `convertArrow` in
`apps/linux/src/main/diagram/install.ts` and `CanvasBridge.convertPlan`; C2.15, C5.17a, C5.17b,
reviewed for A11.2 (#412). These landed after S5, so the canvas page review above does not cover
them. The cases are in `build-security.test.ts`, with the diagram feature installed as well; its
control case shows a nodes message for the selected part reaches the node inspector and a convert
of the selected arrow reaches talk.compose.

| Threat | Mitigation | Test |
|---|---|---|
| A huge nodes message costs work, or the node inspector shows a vertex the path does not have | count and the selected index at most `NODES_MAX` (100000) integers, and the selected index below count | build-security.test.ts "ignores a nodes message with too many points", "a selected vertex index past the cap", "a selected vertex index past the count" |
| A NaN or infinite vertex reaches the Points row (display only: it has no X or Y inputs and writes nothing) | the parser takes only finite x and y | "a NaN point", "an infinite point" |
| A forged nodes message points the node inspector at another part | main takes an active nodes message only when its id equals the selection (fixed here) | "an unselected id" |
| A forged convert rewires an arrow the person did not select | main passes convert on only for the selected id, and `convertArrow` checks again that it is a selected free arrow | "ignores a convert message for an unselected id" |
| A convert names a target that is not on the page, an address, or an oversized or unknown end | the parser bounds ids at 1024 characters and ends to tail or head; the plan is read from the page, whose `getElementById` finds no element for an unknown target, so `CanvasBridge.convertPlan` refuses it (the tests run the real bridge and page script), and `composeParamsSchema` checks the plan before talk.compose | "an unknown target", "a target that is an address", "an oversize target", "an unknown end" |

## Claude tools, context, turns and rebase

Source: `packages/sidecar/src/claude/` (`edit-tools.ts`, `compose-tools.ts`, `tools.ts`,
`policy.ts`, `paths.ts`, `context.ts`, `turn.ts`, `bridge.ts`) and core `rebase.ts`; F2.2, F4.7,
F5.9 to F5.13, F7.1 to F7.3. Tests are in `packages/sidecar/test/claude-security.test.ts`
("cs" below); each case is refused and leaves every talk file unchanged. Signed off for F8.1 (#402).

| Threat | Mitigation | Test |
|---|---|---|
| Claude writes through an op or intent the GUI does not expose to it (setPreset, beat ops, raw files) | `CLAUDE_EDIT_OPS` and `CLAUDE_COMPOSE_INTENTS` are allowlists, checked per batch step before talk.edit; setPreset is not listed (no talk_preset_save on this base, so Claude cannot write presets at all) | cs "talk_edit and talk_compose are deny by default" |
| Claude's elements pass as the person's | `claudeMade` forces `made: 'claude'` on insertElement, pasteElement and groupElements and `data-made="claude"` on insertSvgElement; setAttr and setSvgAttrs may not write `data-made` | cs "forces made claude on insertElement, ..." |
| A tool's path argument reads or writes outside the talk and materials through `..` or a symlink (a dangling one included) | `decide` checks `realWithin` and `realish`: paths resolved through every link before the talk and readRoots test; outside, the person is asked | cs "no tool path leaves the talk or its materials"; fixed here (the check was lexical, so a link inside the talk was read and written freely) |
| A Glob pattern lists files elsewhere (`/etc/**`, `../outside/*`, `*/../..`) | `toolPath` checks a Glob from its pattern's base (the segments before the first wildcard); a `..` after a wildcard searches from the file system root, so it asks | same case; fixed here (only the `path` argument was checked) |
| Claude grants itself Bash or plants code through a control file in the talk (`.sage/permissions.json`, `.sage/session.json`, `.git/hooks/*`, `.claude/settings.json`) | writes under `.sage`, `.git` or `.claude` always ask, and no saved rule allows them; `PermissionStore.read` drops a Bash or write rule with no prefix, which "Allow for this talk" never saves | cs "control files inside the talk ... are never written without the person"; fixed here (they were auto-allowed as writes in the talk) |
| An image copy pulls a file from elsewhere | talk_compose `from` is realpathed into the talk or a materials folder, `src` into assets/ | same case |
| talk_theme_apply reads a theme package from any absolute path | a path must resolve inside the talk or materials; library themes go by id or name | same case; fixed here |
| A copied image carries script | the copy goes through assets.add (A5.4): size cap, image type, SVG allowlist (script, on*, foreignObject refused) | cs "an image copied in from materials passes the assets.add checks" |
| setAttr, setSvgAttrs, insertSvgElement or pasteElement writes a handler, a script URL, srcdoc or foreignObject | core setAttr denylist, `svgProblem` in edit-tools.ts, core's parse5 allowlist for pasteElement (A2.7) | cs "setAttr, setSvgAttrs and pasteElement refuse on*, javascript: and srcdoc" |
| deleteSvgParts reaches across scenes | the sidecar refuses keys in more than one scene (cross-scene) | same case |
| Talk text closes or forges the [Context] block | `contextPreamble` drops format characters, turns controls into spaces, escapes `\`, `[` and `]`, caps each field and the block | cs "contextPreamble cannot be closed or forged by talk text"; claude-bridge.test.ts "contextPreamble" |
| A huge file or turn exhausts memory in claude.turn or the write log | FILE_CAP and TURN_CAP (excluded tooLarge, no inverse); LOG_STEPS, LOG_BYTES and LOG_TOTAL trim the log | cs "claude.turn and the write log respect their byte caps" (FILE_CAP, TURN_CAP, LOG_BYTES, LOG_TOTAL); claude-turn.test.ts "keeps at most LOG_STEPS steps per file, dropping the oldest" |
| A batch ties up the sidecar | talk_edit batches hold at most 50 ops and 20 recording ops, checked before any write; the wire cap of 200 stays (Batch cost above) | cs "talk_edit batch caps hold before any write" |
| A bare allowedTools entry bypasses the person's review | the bridge sets no allowedTools, so every call reaches `canUseTool`; Bash asks the app | cs "canUseTool is never shadowed" |
| A Bash write is reverted blindly | writes that never pass canUseTool are excluded as external and get no inverse | cs "Bash writes are excluded from the turn inverse" |
| A revert rebased over a later edit clobbers it | `rebasePatches` returns null on any overlap, and talk.revert then refuses (EditConflict) | cs "rebase refuses a later edit that overlaps the inverse" pins the null; the talk.revert refusal is pinned by edit.test.ts "talk.revert rebases across logged Claude edits" |

Finding for A11.1: the lexical `within` in `paths.ts` is still used by saved permission rules
(`matches`); a rule is a folder the person approved, so a link inside it can reach outside. Left
as is here (it needs the person's grant first) and filed against A11.1. Also filed against A11.1:
a Glob or Grep that walks the talk recursively may follow a directory link inside it to files
elsewhere, if Claude Code's search follows links; only a link named in the path or the pattern
base is resolved here. Grep's `glob` is not checked, as it filters files under the search path
and does not move it.

## Layout

Source: `parseCanvasMessage` in `packages/app-core/src/inspector-canvas.ts`, `handle` in
`apps/linux/src/main/canvas/editing-controller.ts`, `parseLayersSnapshot` in
`apps/linux/src/main/layout/layers-controller.ts`, `GroupController` in `group-controller.ts`;
D2.1, D5.4b, D6.3b, D4.7, D8.5, D8.10, reviewed for D9.1 (#397). The page runs talk JS, so every
layout message and probe answer is checked in main before any edit is sent. Tests: app-core
`layout-security.test.ts` (parser) and Linux `layout-security.test.ts` (controllers).

| Surface | Caps and checks | Test |
|---|---|---|
| selection | at most 500 (`MAX_CANVAS_ITEMS`) distinct non-empty ids without `>` (no addresses) | "hostile selection messages" |
| moveMany, resizeMany, rotateMany | 1 to 200 (`MAX_BATCH_OPS`) items with distinct ids, never addresses (a batch cannot carry them); left, top, width and height finite numbers; position relative, absolute or static; in main, moveMany and rotateMany ids all selected (rotateMany only for a set), resizeMany at least one selected id, else the page reloads | "hostile %s batches"; Linux "performs nothing for %s", "a one-item rotateMany" |
| rotate, rotateMany rotate | a finite number from -360 to 360, or null; a lone rotate applies only to the one selected, rotatable object (no set), else the page reloads | "hostile rotate messages"; Linux "a rotate of a set member", "of an unselected object", the foreign-id and not-rotatable baseline |
| place | tool text, box, ellipse or image with a box of finite numbers and non-negative size, or arrow with finite x1, y1, x2, y2; a non-empty root; applied only when that tool is armed in main | "hostile place and tool messages"; Linux "drops a place with an unknown kind" |
| tool | one of the place kinds, or null | same |
| layers snapshot | at most 2000 rows (`MAX_LAYER_ROWS`), names and snippets at most 120 code points, raw ids at most 256 chars, tag and kind at most 40, made app, claude or null, finite times and z, bits one per probed time; else the whole snapshot is dropped. A row whose id or root is not an element id is left out | "hostile layers snapshots" |
| planGroup, planUngroup | ids exactly the selection (no duplicates), children exactly those ids, finite box and offsets, non-negative size; any other answer is dropped with nothing sent | "a hostile planGroup result"; layout-group.test.ts |

Note: a resizeMany may name ids beyond the selection, as a selected x-group's resize carries its
unselected children, and a set member's rotatability is checked only on the page (the selection
probe's items carry none). The page can already post a single move or resize for any element id,
with the same trust as text edits: each is one undoable edit through the sidecar's own checks.
