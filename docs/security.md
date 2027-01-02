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
