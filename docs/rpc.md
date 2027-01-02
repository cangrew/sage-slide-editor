# Sidecar RPC (protocol 1)

The Mac app and the Node sidecar talk JSON-RPC 2.0 over the sidecar's stdin and stdout
(PLAN 2, 6.1). This page is the contract. The source of truth is
`packages/sidecar/src/protocol.ts`, mirrored by the Codable structs in
`apps/mac/Sources/SageTalkCore/SidecarClient.swift` (`SidecarProtocol`). Every message shape
has a fixture in `tests/rpc/`, and both test suites decode the same files (PLAN 12.5).

## Wire format

- One JSON object per line, UTF-8, terminated by `\n` (a trailing `\r` is tolerated). Blank
  lines are ignored.
- stdout carries protocol messages only. stderr carries log text (`[sidecar <pid>] level: msg`)
  and never protocol messages. `SAGE_LOG=debug|info|warn|error` sets the level.
- Swift encodes with sorted keys and unescaped slashes. Key order carries no meaning.
- `jsonrpc` is always `"2.0"`. Ids are integers chosen by the requester.
- Either side may send requests. The sidecar sends `app.ask`, `app.state` and `app.goto` for the
  Claude pane (section "Claude"). The Swift client answers them
  through `setRequestHandler`, or with `-32601` when no handler is set.
- Every result is a JSON object, never `null`. Empty results are `{}`.
- Requests are handled one at a time in arrival order, so `talk.open` followed by `talk.layout`
  without waiting is safe. `app.ping` and the `claude.*` methods skip the queue.

| Message | Shape |
|---|---|
| Request | `{"jsonrpc":"2.0","id":1,"method":"talk.open","params":{...}}` (`params` optional) |
| Notification | `{"jsonrpc":"2.0","method":"talk.changed","params":{...}}` |
| Response | `{"jsonrpc":"2.0","id":1,"result":{...}}` |
| Error | `{"jsonrpc":"2.0","id":1,"error":{"code":-32001,"message":"...","data":...}}`. `id` is `null` when the request's id could not be read. |

## Lifecycle

The app starts one sidecar per open talk. A packaged app (`apps/mac/scripts/package.sh`,
docs/packaging.md) runs its own: `Contents/Resources/node/bin/node
Contents/Resources/sidecar/dist/main.mjs` with cwd `Contents/Resources/sidecar`
(`SidecarConfiguration.bundled`), needing nothing outside the app; only a `SAGE_REPO` that
names a real checkout overrides that. In development it is
`node --import tsx src/main.ts`, run with cwd `packages/sidecar`
(`SidecarConfiguration.development`). The app finds the repository through `SAGE_REPO`, else
the path `apps/mac/scripts/bundle.sh` bakes into `Contents/Resources/sage-repo-path`, else the
folders above its executable; and `node` through `SAGE_NODE`, else the baked
`sage-node-path`, else PATH (`SidecarLocator`). `SidecarSupervisor` owns the client: it
restarts a sidecar that exits unexpectedly once (re-opening the talk), reports a second crash
instead of looping, and shuts the sidecar down when the app quits. Legacy decks open without
a sidecar. The sidecar logs `ready` to stderr. It needs no
handshake, but `app.ping` reports the protocol version.

The sidecar exits 0 when any of these happens:

- it receives `app.shutdown` (it replies first)
- its stdin closes (the app quit or crashed)
- it receives SIGTERM

Before exiting it stops the watcher and waits up to 3 s for a build in progress. If the sidecar
dies, the app sees EOF on stdout and then the process exit. `SidecarClient` fails every pending
request with `SidecarError.terminated` and emits `.terminated` on its event stream. `restart()`
launches a new process and re-sends the last `talk.open`.

## Types

```ts
type TalkKind = 'beatFormat' | 'legacy';            // matches TalkFolder.Kind
interface Diagnostic { severity: 'error'|'warning'|'info'; code: string; message: string; file?: string; beat?: string }
interface Hold { index: number /* 1-based */; at: number /* s */; label: string; backup: boolean;
                 beat: string /* 'chapter.beat' */; chapter: string; auto: boolean }
interface BuildResult { ok: boolean; diagnostics: Diagnostic[]; ms: number }
```

`Hold` is a superset of Swift's `Hold` (`index, at, label, backup`). `WireHold.hold` converts.
Paths in notifications and diagnostics are relative to the talk folder and use POSIX
separators.

## Methods (app to sidecar)

| Method | Params | Result | Errors |
|---|---|---|---|
| `app.ping` | none | `{pong: true, protocol: 1, version, pid}` | |
| `app.shutdown` | none | `{}`, then the process exits 0 | |
| `talk.open` | `{path: string /* absolute */, watch?: boolean = true}` | `{kind, root, filmURL, holds?, build?}` | NotATalk, InvalidParams |
| `talk.close` | none | `{}` | |
| `talk.build` | none | `BuildResult` | NoTalkOpen, UnsupportedForKind |
| `talk.layout` | none | `{holds: Hold[], duration: number, diagnostics: Diagnostic[]}` | NoTalkOpen, UnsupportedForKind |
| `talk.watch` | `{enabled: boolean}` | `{watching: boolean}` | NoTalkOpen |

Notes:

- `talk.open` closes any talk already open in this sidecar. `root` has symlinks resolved, so
  `/var/...` becomes `/private/var/...`. `filmURL` is the `file://` URL of `build/index.html`
  for a beatFormat talk, or of `index.html` for a legacy talk. For a beatFormat talk, open runs
  a build, which also emits `talk.built` with `trigger: "open"`. It then returns that build
  under `build` and the hold list under `holds`. Legacy decks are opened read-only: they get no
  build and no layout, but they are watched.
- A compile that fails is `{ok: false, diagnostics}`, not an RPC error. An RPC error means the
  request itself could not be carried out.
- "None" params means the request omits `params` or sends `{}`. Unknown keys are rejected with
  InvalidParams.

## Notifications (sidecar to app)

| Notification | Params |
|---|---|
| `talk.changed` | `{paths: string[], source: 'app' \| 'claude' \| 'external'}` |
| `talk.built` | `{ok, diagnostics, ms, trigger: 'open' \| 'request' \| 'change' \| 'edit', holds?}` |

The folder watcher uses `fs.watch` with `recursive`, which is FSEvents on macOS. It debounces
events for 150 ms (`SAGE_WATCH_DEBOUNCE_MS`). It ignores `build/`, `.sage/`, `node_modules/`,
`.git/`, `.DS_Store`, and editor swap and backup files.

After each batch the sidecar sends:

1. One `talk.changed` for the external paths and one for the app paths. Each is sent only if
   it has paths, so a batch with both kinds produces two notifications.
2. A rebuild, then `talk.built` with `trigger: "change"`. Change-triggered builds coalesce while
   one is queued.

When the build succeeds, `talk.built.holds` carries the fresh hold list. When `talk.json` is
unparsable, the build reports `ok: false` with diagnostic code `invalid-spine`.

**App writes compared with external writes.** Before the sidecar writes a file for the app,
it calls `expectWrite(path, content)` and then writes atomically: a temp file under
`.sage/tmp/`, then a rename (`atomicAppWrite` in `watcher.ts`). The watcher labels a changed
path `app` only when its current content hashes to the announced content, within 5 s. Anything
else is `external`, including a terminal edit that lands right after an app write. Phase 3
edits use this path. Claude's edits arrive through the Agent SDK's Write and Edit tools; the
bridge announces them with author `claude` (the predicted content from `canUseTool`, then the
actual content from its `PostToolUse` hook), so they are reported as `source: "claude"`.

## Error codes

| Code | Name | Meaning |
|---|---|---|
| -32700 | ParseError | The line is not JSON (`id: null`) |
| -32600 | InvalidRequest | Not a JSON-RPC 2.0 message |
| -32601 | MethodNotFound | Unknown method |
| -32602 | InvalidParams | Params failed validation. `data.problems` lists each problem |
| -32603 | InternalError | Unexpected exception. `message` carries the exception text |
| -32000 | NotATalk | The path is missing, or is not a talk folder, or `talk.json` is not sage-talk/1 |
| -32001 | NoTalkOpen | The method needs an open talk |
| -32002 | UnsupportedForKind | For example, `talk.layout` on a legacy deck. `data.kind` gives the kind |
| -32003 | ShuttingDown | Sent after `app.shutdown` |
| -32004 | Timeout | Local only. A peer's own request timed out. It never appears on the wire |

## Fixtures

`tests/rpc/<method>.<kind>[.<variant>].json` holds one message per file. `<kind>` is one of
`request`, `response`, `notification` or `error`. Error fixtures are named
`error.<slug>.json`.

- `packages/sidecar/test/protocol.test.ts` classifies each fixture's envelope and validates its
  payload with the runtime checkers in `protocol.ts`. It also asserts that every method,
  notification and wire error code has a fixture.
- `apps/mac/Tests/SageTalkCoreTests/RPCFixtureTests.swift` decodes each fixture into
  `RPCMessage` and re-encodes it, asserting that the JSON is semantically equal. It then
  round-trips the payload through the typed `SidecarProtocol` struct for its method. This
  catches fields that are renamed, added or missing on either side.

To change the protocol, edit `protocol.ts`, the Swift structs, this page and the fixtures
together.

## Editing (Phase 3)

Every human edit is written to disk at once through `@sage/core`'s source-edit functions
(PLAN 2, autosave rule). The app keeps the undo stack; the sidecar only applies edits and
inverses. Source lives in `packages/sidecar/src/edit.ts`; Swift types in
`apps/mac/Sources/SageTalkCore/EditProtocol.swift`.

| Method | Params | Result | Errors |
|---|---|---|---|
| `talk.edit` | `{op, args}` (below) | `EditResult` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |
| `talk.revert` | `Inverse` | `EditResult` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditConflict |

```ts
interface WirePatch { file: string; range: [start, end]; newText: string }  // UTF-16 offsets
interface Inverse { patches: WirePatch[]; digests: { [file: string]: string /* sha256 hex */ } }
interface EditResult {
  inverse: Inverse;          // apply with talk.revert to undo (its result's inverse redoes)
  changed: string[];         // talk-relative paths written, sorted
  ok: boolean;               // the rebuild after the write
  diagnostics: Diagnostic[];
  holds?: Hold[];            // after a successful rebuild
  stretch?: { stretched: number; skipped: { file, line, col, call, reason }[] };  // stretchBeat
  assigned?: string;         // element op on an address: the id the edit gave the element
}
```

| `op` | `args` |
|---|---|
| `setText` | `{id, html, scene?}`: inner HTML of `#id` |
| `setStyle` | `{id, style: {left?, top?, width?, height?, fontSize?, color?, textAlign?, fontWeight?, fontStyle?, fontFamily?, textDecoration?, position?, background?, borderColor?, borderWidth?, borderStyle?, borderRadius?, opacity?, zIndex?, rotate?}, scene?}`: numbers are px (`fontWeight`, `opacity`, `zIndex`: unitless; `rotate`: deg), strings one CSS value each (no `;`, braces or line breaks outside quotes; else EditFailed `bad-style`), `null` removes. The text keys, `background` and `borderColor` take strings only (`fontWeight` also a number). No value may hold a character reference (`&#59`, `&amp;`) or load a resource or run script (`url(`, `image-set(`, `expression(`, `javascript:`, `@import`); else EditFailed `bad-style` (the resource and script forms are also a params error). `borderStyle` is `solid`, `dashed`, `dotted` or `none`; `opacity` is 0 to 1 and `zIndex` an integer from 0 to 2147483647, each a number, a decimal string or `var(--token)`; else EditFailed `bad-style` (and a params error). `rotate` is degrees from -360 to 360, a number (written as `45deg`) or a plain `deg` string such as `-30deg`; else EditFailed `bad-style` (and a params error). `position` is `relative`, `absolute` or `static`: the canvas sets `relative` when it moves an object that sat in the page flow |
| `setAttr` | `{id, name, value: string \| true \| null, scene?}` (`true` = bare attribute, `null` removes). EditFailed `unsafe-attr` for on*, srcdoc, script URLs and unsafe style or paint CSS |
| `deleteElement` | `{id, scene?}`: removes `#id` with its children (and its line when it stands alone); the scene root is EditFailed `scene-root` |
| `reorderElement` | `{id, to: 'front' \| 'back' \| 'forward' \| 'backward' \| {index}, scene?}`: restacks `#id` among its element siblings (DOM order); `{index}` is the 0-based sibling position to take, out of range is EditFailed `bad-index`; already there is an empty edit |
| `setArrow` | `{id, from: {x, y}, to: {x, y}, head?, width?, scene?}`: moves the endpoints (finite stage px) of the `x-arrow` `#id` and regenerates its box, viewBox and inside; `head` (`end`, `both` or `none`) and `width` (1 to 24) change only when given. Every other attribute is kept. EditFailed `not-arrow`, `arrow-edited` (hand-edited insides), `bad-arrow` (equal endpoints) |
| `setSvgAttrs` | `{id, attrs: {[name]: number \| string \| null}, scene?}`: allowlisted attributes of one SVG part (geometry, `d`, `points`, `transform`, paint, dash, cap, join, opacity, font, text anchor, connector `data-*`, `data-made`), each value checked against its grammar (else EditFailed `bad-attr` or `bad-value`; a non-SVG element is `not-svg`). `attrs` must not be empty. More than 32 attributes is `too-many-attrs`; a target that is or sits inside a hostile tag (as for deleteSvgParts) is `bad-tag`. A `var()` token for `fill` or `stroke` goes to inline style; any other value is written as the attribute and drops the inline declaration that would beat it. `null` removes both. One edit, so one undo |
| `insertSvgElement` | `{parent, tag, attrs?, text?, index?, scene?}`: one `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `path`, `g`, `text` or `tspan` inside the `svg` or `g` `parent` (an id or an address; a `tspan` goes in a `text`) at `index` among its element children (default last). `attrs` are the allowlisted SVG attributes (numbers, strings) plus `id` and `class`; any other tag is EditFailed `bad-tag`, and an `id` already used in any scene of the talk is `duplicate-id`. `text` is for `text` and `tspan` only. More than 32 attributes is `too-many-attrs`, and a parent that is or sits inside a hostile tag (HOSTILE_TAGS in edit-svg.ts) is `bad-tag` |
| `deleteSvgParts` | `{keys, scene?}`: removes 1 to 200 SVG parts or `x-wires` layers (ids or addresses) in one edit, every key resolved against the same source; a key inside another key is dropped, and a part's line goes too when nothing else is on it. All keys must be in one scene (else EditFailed `cross-scene`); an HTML element or a plain `svg` is `not-svg` (use deleteElement), and the scene root is `scene-root`. A key naming a hostile tag (script, foreignObject, iframe, a, use, image, animate, set, style, feImage, textPath, mpath, animateMotion, animateTransform, discard) is `bad-tag` |
| `insertBeat` | `{chapter, index, beat: {id, label, notes?, hold?}}`; also adds an empty `Talk.beat` stub |
| `deleteBeat` | `{ref}` (`'chapter.beat'`); also removes its registration |
| `duplicateBeat` | `{ref, newId, label?}` |
| `moveBeat` | `{ref, chapter, index}` (index after removal); across chapters the registration moves and is renamed |
| `setHold` | `{ref, hold: number \| null}` (`null`: auto hold) |
| `setNotes` | `{ref, notes: string \| null}` |
| `setBuilds` | `{ref, builds: step[] \| null}`: replaces the beat's `builds` array in talk.json (formatting kept); `null` removes the member. Each step is an object with a string `sel`, a number `t` (0 or more; may be left out when `start` is `with` or `after`) and exactly one of `effect` or `preset`, passing core `checkBuildStep` with no errors; every number in the step must be finite; other keys are kept. A bad step refuses the edit (InvalidParams), never the file. Undo title `Timing` |
| `setPreset` | `{id, preset: object \| null}`: adds or replaces the talk-local preset `id` (a lowercase slug) in talk.json's `presets` section (formatting kept); `null` removes it, and removing the last one removes `presets`. The document must be a valid `sage-preset/1` preset whose `id` matches; core refuses anything else (`bad-preset`, `bad-preset-id`, `bad-presets`). Undo title `Animation Preset` |
| `stretchBeat` | `{ref, factor}` |
| `setBeat` | `{ref, props: {label?, backup?, dark?}}` (flags: `null` removes) |
| `setChapter` | `{chapter, props: {label?, dark?, private?, backup?}}` |
| `pasteElement` | `{id, root, html, dx, dy, made?}`: one element (`html`, at most 256 KB as UTF-8; larger is InvalidParams) as the last child of the `.scene` element `#root`, in the chapter scene file holding it (a root in the layers file is EditFailed `layers-root`), moved by `dx`, `dy` px. Its id becomes `id`, each descendant id `d` becomes `id-d`; any of these already in a scene of the talk is EditFailed `duplicate-id`. `data-made` on it records `made` (`app`, the default, or `claude`). The html passes the safe-html allowlist (no `iframe`, `srcdoc`, event handlers or `javascript:` URLs), else EditFailed `unsafe-html`. Undo title `Paste` |
| `setCue` | `{ref, key: {method, sel: string \| null, nth, text}, set: {t?, dur?, method?, opts?}}`: rewrites one literal cue in beat `ref` (core setCue); `opts` values are number, string, boolean or `null` (removes the key) under identifier keys; a changed call `text` fails with `cue-stale` |
| `deleteCue` | `{ref, key: {method, sel: string \| null, nth, text}}`: removes one cue in beat `ref` (core deleteCue): its statement, or an expression body that is exactly the call; a cue in a loop, conditional, helper, absolute or unparsed row fails with `cue-locked`, one inside a larger expression or sharing its line with other code with `cue-not-statement`, a changed call `text` with `cue-stale` |
| `insertCue` | `{ref, cue: {method, sel: string \| null, t, dur?, opts?}}`: appends `B.<method>(...)` as the last statement of beat `ref`'s registration, creating the registration in spine order when the beat has none (core insertCue); `method` is a CUE_OPTIONS method (else InvalidParams) taking only `sel`, `t`, `dur` and `opts` (else `cue-bad-method`); `opts` values are number, string or boolean under identifier keys, and each is written only as an escaped literal; every method insertCue can write takes a string `sel`, so a `null` sel fails with `cue-unsafe-value`, as does a `type` cue without `dur`; an option the method lacks fails with `cue-bad-key`, a value of the wrong type with `cue-unsafe-value`; `cue-no-slot` when a Talk.beat call the editor cannot read may register the beat, when the new registration would not run, or when the beat ends in a return that shares its line; `cue-not-found` when the registration has no beat function with a B parameter |
| `insertElement` | `{kind, root, id, box: {x, y, w, h}, text?, src?, alt?, made?}`: a new `x-<kind>` element (`text`, `box`, `ellipse` or `image`; an image needs `src`) as the last child of the `.scene` element `#root`, at the box in px (finite numbers). Kind `arrow` takes `arrow: {from: {x, y}, to: {x, y}, head?, width?}` (as `setArrow`; head default `end`, width default 2) instead of `box`, and writes one `<svg class="x-arrow">`; params with both or neither are InvalidParams. `made` is `app` (default) or `claude`, written as `data-made`. EditFailed `no-element` when no scene has `#root`, `layers-root` when `#root` is in the layers file, `duplicate-id` when any scene already has `#id`, `no-root` when `#root` is not a `.scene` element, `unsafe-attr` when an image `src` is not a file in the talk (any URL scheme, such as `javascript:` or `data:`, a network path such as `//host/x` or `\\host/x`, since a backslash reads as a slash, an absolute path such as `/x`, or a `..` segment), `bad-element` when the template refuses the args (for example an image without `src`, or an arrow whose endpoints are equal) |
| `groupElements` | `{ids, id, box: {left, top, width, height}, children: {[id]: {left, top}}, made?: 'app' \| 'claude', scene?}`: wraps the sibling elements `ids` in `<div id class="x-group" data-made style>` at `box` (parent coordinates, px), each member moved inside in document order at its `children` place. No `children` key may be `__proto__`, `constructor` or `prototype`. The wrapper takes the last member's place; `made` defaults to `app`; `scene` defaults to the one holding `ids[0]`. EditFailed `bad-ids`, `bad-id`, `bad-box`, `bad-made`, `bad-children`, `duplicate-member`, `no-members`, `no-element`, `duplicate-element`, `id-taken`, `not-siblings`, `nested-member`, `in-svg`, `bad-parent` |
| `ungroupElement` | `{id, children: {[id]: {left, top}}, scene?}`: removes the wrapper div `id`'s tags, keeping its children in its place, each rebased to its `children` place (the wrapper's parent coordinates, px); `children` names exactly the wrapper's child elements. No `children` key may be `__proto__`, `constructor` or `prototype`. `scene` defaults to the one holding `id`. EditFailed `no-element`, `duplicate-element`, `bad-parent`, `group-rotated`, `group-styled`, `no-members`, `child-no-id`, `group-text`, `bad-children` |
| `batch` | `{title, ops: {op, args}[]}`: 1 to 200 leaf ops as one edit (below) |

- Element ops find the one scene file (layers, chapter scenes, public scene) whose source has
  `#id`. `scene` names it explicitly. An id that only exists in generated DOM is EditFailed
  with `data.code: 'no-element'`.
- `id` may instead be an **element address**, for an element without an id (the canvas's
  drill-down into a card's title): the nearest ancestor with an id, then one `>`-separated
  step per level, each the tag, the first class when it is a plain name, and `:n` for the n-th
  (0-based) sibling with that tag and class: `g1>div.t`, `c4>p.sub:1`, `g1>div.mini>div.ico`.
  The edit gives the element a readable id unique across the talk's scenes (`g1-t`, then
  `g1-t-2`, ...) inserted right after its tag name, applies the op to it, and returns the id
  as `assigned` (`deleteElement` returns none: the element is gone); one patch, so one undo removes both. An address the source does not have
  (the film generated the element, or the source changed) is EditFailed `stale-path`; one
  whose element has an id is `stale-path` too (use the id). The runtime-text guard applies.
- The edit is computed against the files as they are on disk. Every touched file is announced
  to the watcher and staged under `.sage/tmp/` before any is renamed into place, so the
  watcher reports the paths with `source: 'app'`, and a failure while staging writes nothing.
- The sidecar then rebuilds and sends `talk.built` with `trigger: 'edit'` before replying. The
  watcher's later batch for the same paths is still reported as `talk.changed` (`app`), but
  triggers no second build.
- An edit that changes nothing returns an empty inverse and `changed: []`, and does not build.
- `talk.revert` refuses an inverse when any file in `digests` no longer hashes to its digest
  (EditConflict, `data.files` lists them), and writes nothing. So an undo never overwrites an
  external or Claude edit made since. The app clears its undo stack on any `external` change
  anyway; the digest check covers the race between the two.
- A failed rebuild is `ok: false` with diagnostics; the files are still written (and the
  inverse still applies).

| Code | Name | Meaning |
|---|---|---|
| -32010 | EditFailed | The core refused the edit. `data.code` is the core's code (`no-element`, `duplicate-element`, `stale-path`, `bad-address`, `no-end-tag`, `no-root`, `duplicate-id`, `layers-root`, `unsafe-html`, `no-beat`, `no-chapter`, `duplicate-beat`, `bad-index`, `bad-prop`, `no-scene`, `invalid-spine`, `bad-style`, `bad-attr`, `bad-value`, `bad-tag`, `too-many-attrs`, `not-svg`, `overlap`, ...) |
| -32011 | EditConflict | `talk.revert`: a file changed since the inverse was issued. `data.files` |

### Batch

`batch` applies its `ops` in order, each against the talk as the earlier steps left it (in
memory: nothing is written until every step succeeds), across scene files, `talk.json` and
motion files. It returns one inverse over every touched file, so one undo takes the whole batch
back; `title` is the undo menu's name for it and must not be empty or whitespace only
(InvalidParams at `params.args.title`; the app's schema and the Swift decoder refuse it too, and
all three count blank by JS `String.prototype.trim`). The params checker reports a bad step at
`params.args.ops[i]`. A step that fails is EditFailed with its message prefixed `step i` (from
1) and the step's own `data.code`; these are refused with codes:

- `batch-nested`: a step is itself a batch (also InvalidParams at the checker)
- `batch-op`: a `stretchBeat` step
- `batch-address`: a step whose element `id` is an element address (give it an id first);
  steps without an element id, or whose id is not an address, pass
- `batch-size`: fewer than 1 or more than 200 steps (also InvalidParams at the checker; the app's
  schema and the Swift decoder refuse it too)

The runtime-text guard records the talk once per batch, and again only after a step changed a
motion file.

Fixtures: `talk.edit.request.<op>[-variant].json` (one per op; `insertElement-claude` carries `made: 'claude'`, `insertElement-arrow` a two-headed arrow), `talk.edit.response[.variant].json`,
`talk.revert.{request,response}.json`, `talk.built.notification.edit.json`,
`error.edit-failed.json`, `error.edit-conflict.json`.

### Canvas messages (WKScriptMessage, not RPC)

The app injects `packages/engine/src/canvas.js` into the canvas film of every editable
(beat-format) talk, never into a build, a presentation or a published file. There is no edit
mode: while the film is paused the canvas is directly editable, and while it plays the overlay
hides and the engine gets every click and key (canvas.js wraps `T.play`/`T.pause`; a seek
pauses, so scrubbing brings the overlay back at the new time, keeping the selection when the
element still shows). It posts `{kind: 'canvas', ...}` to the `sage` message handler; the app
turns each edit into a `talk.edit`. Numbers are stage px (1920x1080), whole px; `left`/`top`
are the element's CSS left/top; `rect` is `{x, y, w, h}` in the page's client px (the web
view's points), where the app floats its format bar. Every `id` is an element id or, for an
element without an id that the user drilled into (a card's title), its element address
(`g1>div.t`, see talk.edit above); the app passes it to `talk.edit` unchanged.

| `type` | Fields | App does |
|---|---|---|
| `select` | `{id: null}` or `{id, tag, left, top, width, height, fontSize, movable, editable, html, src, alt, rect, text: {bold, italic, underline, color, align, family}}` | shows it in the inspector and the format bar |
| `move` | `{id, left, top, position?}` (drag end, or arrow nudges after 300 ms of quiet; `position: 'relative'` when the object sat in the page flow) | `setStyle {left, top, position?}` |
| `resize` | `{id, left, top, width, height, position?}` | `setStyle {left, top, width, height, position?}` |
| `text` | `{id, html, rebind?}` (in-place edit committed and changed; inline `<b>/<i>/<u>` and `<span style="color:…">` from the format bar included; text a word-by-word reveal animates comes back as one `<span class="w">` per word, and `rebind: true` says the edit replaced parts the film animates) | `setText`; with `rebind` the film reloads after the rebuild |
| `style` | `{id, style}` (a format command for the whole element: `fontWeight`, `fontStyle`, `textDecoration`, `color`, `textAlign`, `fontSize`, `fontFamily`; already applied in the page) | `setStyle` |
| `editing` | `{id}` (the caret went into #id's text) or `{id: null}` (left it) | routes ⌘Z to the text's own undo |
| `format` | `{id, bold, italic, underline, color, range}` (the text selection's formatting while editing) | the format bar's state |
| `rect` | `{id, rect}` (the selection's box on screen changed) | moves the format bar |
| `svg` | `{id, attrs, reload?}` (a drawing part's drag or nudges settled; `attrs` are in user units, `{x, y, ...}` or `{transform}`; `reload: true` when the part or a descendant has an inline `stroke-dasharray`, B.draw's state) | `setSvgAttrs`; with `reload` the film reloads after the rebuild |
| `rebind` | `{}` (an edit that replaced animated parts was cancelled or typed back) | reloads the film |
| `refused` | `{id, reason: 'block-children'}` | says to click again to select the text inside |

The app drives it with `SageCanvas.enable()`, `disable()`, `select(id, {silent})` (restores
the selection after a reload), `key(name, {shift})` (keys the app's menus catch first),
`format(cmd, value)` (the format bar: inline on a selected range while editing, else the whole
element) and `takeText()` (ends text editing and returns its `text` message instead of posting
it, so the app can save it before an edit of its own), and `adopt(address, id)` (the edit
gave the addressed element the id `assigned`: the page's element takes it and the selection
follows). The app does not reload the canvas for the rebuild after an edit the canvas made
itself (`move`, `resize`, `text`, `style`: already on screen, so no flash and the selection
stays); it reads the selection back with `select(id, {silent})`. Inspector edits, undo, redo,
Claude's and external changes, and a failed edit reload it.
`packages/engine/test/canvas.test.ts` records these messages in Playwright WebKit.

## Claude (Phase 4)

The chat pane's protocol. It lives in its own section of `protocol.ts` (`ClaudeMethods`,
`ClaudeNotifications`, `AppRequests`) and of Swift (`ClaudeProtocol` in
`ClaudeProtocol.swift`); fixtures are in `tests/rpc/claude/`, checked by
`claude-protocol.test.ts` and `ClaudeProtocolTests.swift`. The bridge is
`packages/sidecar/src/claude/` (PLAN 6).

### Methods (app to sidecar)

| Method | Params | Result | Errors |
|---|---|---|---|
| `claude.send` | `{text: string, attachments?: string[], effort?: 'low'\|'medium'\|'high'\|'xhigh'\|'max', model?: string, context?: {selection: string[], beat?: string, hold?: number, label?: string, topic?: string}}` | `{turn}` | NoTalkOpen, UnsupportedForKind (legacy), InvalidParams |
| `claude.interrupt` | none | `{interrupted: boolean}` | |
| `claude.reset` | none | `{}` | NoTalkOpen |

- `claude.send` replies at once; the answer streams as notifications and ends with one
  `claude.result`. A send while a request is running is queued by the SDK and answered after it.
  Attachments are absolute or talk-relative paths, listed under the message text.
- `effort` is the Agent SDK's `effort` option (the pane's footer control). It applies to this
  and later requests: a new process starts with it; an idle live one switches with
  `Query.applyFlagSettings({effortLevel})` (no restart, so the conversation and cache stay); a
  change sent while a request runs waits for the next idle send.
- `model` is a Claude model id (`claude-fable-5-1`, `claude-opus-5-5`, `claude-sonnet-5-5`,
  `claude-haiku-5-5`; any `claude-…` id passes validation). It applies the same way: a new process
  starts with it, an idle live one switches with `Query.setModel` (else it restarts and resumes
  the conversation), and a change sent mid-request waits. The default is `claude-opus-5-5`.
- `context` is the pane's context chip: the selected element ids (possibly none), the hold's
  beat, 1-based number and label, and the `topic` Ask Claude was opened on. At most 64 ids, each
  without whitespace or `>`. Absent: the message carries no context. Fixture: `claude.send.request.context.json`.
- The `claude.*` methods skip the request queue (like `app.ping`), so Stop works while a build
  runs. The bridge is created on the first `claude.*` call and closed by `talk.open`,
  `talk.close` and shutdown.
- `claude.reset` ends the conversation and deletes `.sage/session.json`.

### Notifications (sidecar to app)

| Notification | Params |
|---|---|
| `claude.status` | `{state: 'idle'\|'starting'\|'running'\|'error', sessionId?, model?, message?, skillLoaded?}` |
| `claude.delta` | `{text}`: Markdown to append to the current assistant message |
| `claude.tool` | `{id, name, summary, status: 'running'\|'done'\|'error'\|'denied', detail?, path?, beat?}` |
| `claude.result` | `{cost, totalCost, usage: {inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens, contextTokens}, sessionId, durationMs, turns, error?: {kind: 'budget'\|'max_turns'\|'execution'\|'interrupted'\|'process', message}}` |
| `claude.turn` | `{turn, files, beats, elements: [{id, beat?, made?}], excluded?: [{file, reason: 'mixed'\|'created'\|'tooLarge'\|'binary'\|'external'\|'deleted'}], inverse: {patches, digests}}` |

- `claude.turn` reports what one turn wrote in the talk: the talk-relative `files` the
  `inverse` restores (apply it with `talk.revert`), the `beats` (`chapter.beat`) and `elements`
  it changed (`made` is the element's `data-made`), and the files left out of the inverse with
  a reason. Not sent yet: the sidecar starts emitting it with turn recording, and the chat
  ignores it until the review card handles it.
- `claude.tool` is sent when a call starts (`running`) and again when it ends, with the same
  `id`. `name` drops the app server prefix (`talk_frame`). `path` is talk-relative, for file
  tools inside the talk. `beat` is the beat a Write or Edit touched, the beat `talk_insert_beat`
  added or `talk_set_notes` changed (or the beat `talk_goto` and `talk_frame` moved to): the canvas
  follows edits unless the user pinned the canvas.
- `talk_insert_beat`, `talk_set_notes` and `talk_preset_save` write through `talk.edit` labelled
  as Claude's, so their `talk.changed` has `source: 'claude'`. A `talk_preset_save` row names no
  beat.
- `cost` is this request's spend; `totalCost` is the conversation's spend since the sidecar
  started. `contextTokens` is the context size of the request's last model call.
- `error.kind: 'budget'` is the SDK's `error_max_budget_usd`: the request hit `maxBudgetUsd`
  (default 2 USD, `SAGE_CLAUDE_BUDGET_USD`). `process` means the SDK process failed before it
  produced a result.

### Requests (sidecar to app)

| Request | Params | Result |
|---|---|---|
| `app.ask` | `{tool, title, summary, path?, reason, scope}` | `{decision: 'allow'\|'allowTalk'\|'deny'}` |
| `app.state` | none | `{t, playing, hold?, beat?, label?, selection: string[], selected?: SelectedObject[], selectedHold?, pinned}` |
| `app.goto` | `{t, beat?}` | `{t}` |

- `app.ask` is the approval card behind `canUseTool`. `scope` describes what `allowTalk` saves
  in `.sage/permissions.json` (for example `Bash commands starting with "npx talkc"`). It waits
  up to 30 minutes; an interrupt or a timeout counts as deny.
- `SelectedObject` is `{id, tag, scene, root, box: {x, y, w, h}, text?, made?, builds?: [{beat, index}]}`.
  Producers send one per id in `selection`, in the same order (the validators do not check this).
  `text` is at most 200 chars. `made` is the raw `data-made` string (usually `app` or `claude`),
  omitted, never null, when absent. `selectedHold` is the 1-based hold the inspector shows, whenever
  it shows one (it may differ from `hold`). Both are optional, so older apps that omit them still decode.
- `app.state` answers `talk_state`; `app.goto` moves the canvas for `talk_goto` and `talk_frame`.
  Both time out after 15 s.

### Permission policy (`claude/policy.ts`)

| Call | Outcome |
|---|---|
| Read, Glob, Grep, LS inside the talk or a materials folder | allowed |
| Write, Edit, MultiEdit, NotebookEdit inside the talk | allowed, announced to the watcher as `claude` |
| `mcp__talk__*`, Skill, ToolSearch, TodoWrite | allowed |
| AskUserQuestion | denied (Claude asks in its reply) |
| anything else: Bash, writes or reads elsewhere, web, subagents | `app.ask`, unless a saved rule matches |

Saved rules: Bash by its first two words (commands with shell metacharacters always ask), file
tools by folder, WebFetch by host, other tools by name.

## Publish and export (Phase 5)

PLAN 5.6 and the skill's `references/publishing.md`. Its own section of `protocol.ts`
(`PublishMethods`, `PublishNotifications`, `PublishErrorCode`) and of Swift
(`PublishProtocol.swift`); fixtures in `tests/rpc/publish/`, checked by
`publish-protocol.test.ts` and `PublishProtocolTests.swift`. Source: `packages/sidecar/src/publish/`.
All four methods run in the request queue, one at a time with builds and edits.

| Method | Params | Result | Errors |
|---|---|---|---|
| `talk.publish` | `{slug?}` | `{path, bytes, holds, duration, warnings: Diagnostic[]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, PublishFailed |
| `talk.export` | `{kind: 'png'\|'pdf', holds?: 'all'\|number[], around?: number}` | `{kind, dir, files, frames, width, height, ms, errors}` | NoTalkOpen, UnsupportedForKind, InvalidParams, PublishFailed |
| `site.stage` | `{site: 'personal'\|'lab', repo, slug, paperEntry?}` | `{site, repo, url, files: {path, status}[], diff, notes}` | NoTalkOpen, InvalidParams, NotPublished, SiteFailed |
| `site.commit` | `{repo, paths, message}` | `{commit, summary}` | InvalidParams, SiteFailed |
| `talk.qr` | `{paper?, slides?, package?}` (http(s) URLs, at least one) | `{files}` | NoTalkOpen, UnsupportedForKind, InvalidParams |

| Notification | Params |
|---|---|
| `talk.exportProgress` | `{kind, done, total}`, after each frame of a `talk.export` |

- `talk.publish` is `talkc publish`: `<talk>/build/public/<slug>.html`, slug default the talk
  folder's name, slugified. `holds` and `duration` are the public film's (private chapters out,
  end card in). `warnings` are the core's non-fatal diagnostics, among them
  `publish-private-text` (a private chapter or beat label, or the opening of a speaker note, in
  a file the public build ships) and `publish-private-leak` (the same, found only in the
  finished page; text the engine itself carries is not counted), and `publish-asset-large` /
  `publish-size-large` (one inlined asset over 5 MB, or inlined assets over 25 MB in total,
  counted as base64 per reference, each naming the files). A failed cut is PublishFailed
  with `data.diagnostics`.
- `talk.export` rebuilds first (PublishFailed if the build fails), then renders
  `build/index.html` (backups included) in headless Chromium through `@sage/render`. `holds` are
  1-based hold numbers; `around` adds frames that many seconds before and after each hold.
  PNG: `build/export/png/hold-NN[-before|-after].png` plus `manifest.json`; the folder is emptied
  first. PDF: `build/export/<talk>.pdf`, one 1920x1080-point page per frame, assembled with
  pdf-lib. A hold number outside the film is InvalidParams.
- `site.stage` works in the repository at `repo`, which must be a working tree's top folder (no
  default: the app passes the path from its settings). It copies `build/public/<slug>.html` to
  `public/talks/<slug>.html`, adds the talk to `src/content/talks.yaml` (or gives its entry a
  `slides` link), and with `paperEntry` (an `id`, else an exact title) adds the `slides` link
  to that paper in `src/content/publications.yaml`. YAML edits are splices at the nodes' source
  ranges (`yaml`'s Document API), so comments, quoting and blank lines elsewhere are kept byte
  for byte. A YAML file whose header says it is generated (the lab site's) is not edited;
  `notes` says so, as it does for a paper that is not found. Nothing is staged or committed.
  `files` lists every file looked at with its status against HEAD; `diff` is the YAML diff,
  preceded by one line for the HTML file. Running it again changes nothing.
- `site.commit` commits exactly `paths` (other staged changes stay staged), with `message`. The
  app sends it only when the user clicks Commit. Nothing in the sidecar pushes.
- `talk.qr` writes `assets/qr-<name>.svg` for each URL given (the `qrcode` package, pure JS:
  SVG, margin 0, error correction M, as the skill's recipe), as app writes, so the watcher
  reports them with `source: 'app'` and the talk rebuilds.
- Dependencies: `yaml` (its Document API gives source ranges and keeps comments), `pdf-lib`
  (pure-JS PDF assembly; Chromium's `page.pdf()` would print the page's layout rather than the
  rendered frame), `qrcode`.

| Code | Name | Meaning |
|---|---|---|
| -32020 | PublishFailed | The public cut or the build failed. `data.diagnostics` |
| -32021 | NotPublished | `site.stage`: `build/public/<slug>.html` does not exist. `data.path` |
| -32022 | SiteFailed | Not a repository's top folder, a version-control command failed, a YAML file does not parse, nothing to commit |

## Motion (Direct Building E2)

The single feed of JS and build motion rows for the Animation pane, Timing locks and Claude. Its
own section of `protocol.ts` (`MotionMethods`, `Cue`, `CuesResult`); fixtures in
`tests/rpc/motion/`, checked by `motion-protocol.test.ts`. There is no Swift
client, and `RPCFixtureTests.swift` lists `tests/rpc` without descending into it.

| Method | Params | Result | Errors |
|---|---|---|---|
| `talk.cues` | `{ref?, target?}` | `{cues: Cue[], digests: {[path]: sha256}}` | NoTalkOpen, UnsupportedForKind, InvalidParams |

- A `Cue` is core's `TalkCue`: `{beat, origin: 'js'|'build', build?, method, sel, key?, file?,
  range?, count, calls, start, end, targets, loc?, beatLoc?, lock, editable, opts, t, dur,
  opacity}`. JS rows carry `key`, `file` and `range` (the call site); build rows carry `build`,
  the step's index. `start` and `end` are beat-relative, null when the row never ran. `lock` is
  null or one of loop, conditional, helper, absolute, computed, unparsed.
- `ref` keeps one beat's rows, `target` the rows that animate that element key.
- `digests` holds the sha256 of the talk's motion files by talk-relative path, and must cover
  every file a row's `range` points into, so a later edit can tell the rows are stale. Nothing
  is written.

## Themes and fonts

A theme (`sage-theme/1`) is the look of a whole talk: light and dark palettes, the display, body
and mono fonts, and an optional type scale. It is shared as a `.talktheme` folder (UTType
`io.sagelab.talktheme`): `theme.json`, a generated `theme.css`, and `fonts/*.woff2`. The schema
is `ThemeSchema` in `packages/core/src/theme.ts`; the skill's `references/themes.md` explains
it for Claude. Its own section of `protocol.ts` (`ThemeMethods`, `ThemeErrorCode`) and of Swift
(`ThemeProtocol.swift`); fixtures in `tests/rpc/themes/`, checked by `themes-protocol.test.ts`
and `ThemeProtocolTests.swift`. Source: `packages/sidecar/src/themes/`.

| Method | Params | Result | Errors |
|---|---|---|---|
| `theme.validate` | `{path}` (a `.talktheme`) or `{theme}` (a theme.json object) | `{ok, problems: string[], theme?, missingFonts: string[]}` | InvalidParams |
| `theme.save` | `{path, theme}` | `{path, theme, fonts: string[]}` | InvalidParams, ThemeInvalid, FontFailed |
| `theme.apply` | `{path}` | `{theme, fonts: string[], edit: EditResult}` | NoTalkOpen, UnsupportedForKind, InvalidParams, ThemeInvalid, FontFailed |
| `theme.extract` | `{path?, id?, name?, description?}` | `{theme, path?, fonts: string[]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, ThemeInvalid |
| `fonts.search` | `{query, category?, limit?}` | `{fonts: FontInfo[], catalog: 'cache'\|'network'\|'stale'}` | InvalidParams, FontFailed |
| `fonts.add` | `{id, weights?, styles?, subset?}` | `{family, fontFamily, files: string[], edit: EditResult}` | NoTalkOpen, UnsupportedForKind, InvalidParams, FontFailed |
| `fonts.list` | none | `{fonts: {family, id, subset, weights, styles, files}[]}` | NoTalkOpen, UnsupportedForKind |

```ts
interface FontInfo { id: string /* Fontsource id */; family: string; category: string; weights: number[];
                     styles: string[]; subsets: string[]; defSubset: string; variable: boolean; license: string }
```

- **Where the theme goes.** `theme.apply` copies the theme's font files to the talk's
  `assets/fonts/` and rewrites two marked blocks at the top of the talk's theme file (`theme` in
  talk.json, default `theme.css`): `/* sage-fonts:begin */ … /* sage-fonts:end */` with one
  `@font-face` per file, then `/* sage-theme:begin {"id","name"} */ … /* sage-theme:end */` with
  `:root` and `.dk` custom properties (`--bg`, `--ink`, `--ink-2`, `--ink-3`, `--line`, `--panel`,
  `--a1..3`, `--display`, `--text`, `--mono`, the type scale `--t-xl … --t-eyebrow`,
  `--heading-weight`, `--ls-xl … --ls-s`), the dark passage's `#black` backdrop, and the theme's
  extra `css`. talk.css's type classes read those variables with today's sizes as fallbacks.
  The theme file is inlined after talk.css, so the blocks override the engine's defaults, and
  the talk's own rules below them still win. A talk without the blocks renders exactly as
  before; the SAGE built-in restates talk.css and renders byte-identical frames. Publishing
  inlines the fonts like any `assets/` file.
- **Undo.** `theme.apply` and `fonts.add` write like `talk.edit`: every file is announced to the
  watcher (`source: 'app'`) and written atomically, the talk rebuilds (`talk.built` with
  `trigger: 'edit'`), and `edit.inverse` goes to `talk.revert`. The inverse restores the theme
  file only; copied fonts stay in `assets/fonts/`, unreferenced. `edit.changed` lists the
  fonts written and the theme file. Applying a theme drops the previous theme's `@font-face`
  rules and keeps fonts added on their own with `fonts.add`. Applying the same theme twice
  changes nothing (empty inverse).
- **Fonts.** Google fonts come from the Fontsource API (no key): the catalog
  `https://api.fontsource.org/v1/fonts`, files
  `https://cdn.jsdelivr.net/fontsource/fonts/<id>@latest/<subset>-<weight>-<style>.woff2`,
  saved as `<id>-<subset>-<weight>-<style>.woff2`. Only fonts the catalog reports as `OFL-1.1`
  or `Apache-2.0` are offered. The catalog is cached for a week and files for good in
  `~/Library/Caches/io.sagelab.talk/fonts` (`SAGE_FONT_CACHE`); offline, a stale catalog is
  used. `theme.apply` takes fonts from the package and downloads only missing ones.
  `fonts.add` defaults to weights 400 and 700 (where the family has them), `normal`, `latin`;
  `fontFamily` is the CSS value to use, e.g. `Lora, Georgia, "Times New Roman", serif`.
- **Packages.** `theme.save` writes `theme.json`, the generated `theme.css` (fonts from `fonts/`)
  and `fonts/`, keeping files already there, downloading missing ones and deleting stale ones.
  `theme.extract` reads the open talk's look (talk.css's tokens overridden by the theme file's
  `:root` and `.dk` rules, hand-written or generated); with `path` it saves it, fonts copied
  from `assets/fonts/`. `theme.validate` with a path also lists missing font files.
- The library is the app's: built-ins in the skill (`assets/themes/`, read-only), the user's in
  `~/Library/Application Support/SAGE Talk/Themes` (`SAGE_THEME_LIBRARY` for the sidecar, which
  saves there for Claude's `talk_theme_create`). `theme.validate`, `theme.save` and
  `fonts.search` need no open talk and skip the request queue; the others are queued with edits.
- Claude's tools (`talk_theme_list`, `talk_theme_create`, `talk_theme_apply`,
  `talk_fonts_search`, `talk_fonts_add`) call the same code with author `claude`, so their
  changes are reported as `source: 'claude'`.
- `talkc theme <talk> <theme.talktheme>` applies a package from the command line (no downloads).

| Code | Name | Meaning |
|---|---|---|
| -32030 | ThemeInvalid | The theme does not validate. `data.problems`: `field.path: message` |
| -32031 | FontFailed | A font is not in the catalog (or not embeddable), lacks the weight/style/subset, could not be downloaded, or is not woff2. `data.code`: `unknown-font`, `variant`, `network`, `not-woff2` |

## Build

Direct building: reading one element of the open talk, adding image bytes to its
`assets/`, and turning an intent into exact EditParams (`talk.compose`). Its own section of `protocol.ts` (`BuildMethods`,
`buildParamCheckers`, `buildResultCheckers`), not in `METHOD_NAMES`; fixtures in
`tests/rpc/build/`, checked by `build-protocol.test.ts`. Failures are EditFailed (-32010) with
`data.code`: `no-element`, `unsupported-image`, `unsafe-svg`, `unsafe-asset-dir`, and for
`talk.compose` `invalid-spine`, `bad-spine`, `no-chapter`, `no-beat`, `no-scene`, `no-root`,
`bad-intent`, `bad-id` (also an id over 128 chars), `bad-element`, `unsafe-attr`, `unsafe-html`, `duplicate-id`,
`compose-address-multi`, `no-target`, and for a delete the codes `talk.edit` gives for `deleteElement` (`no-element`,
`duplicate-element`, `stale-path`, `bad-address`, `scene-root`).

| Method | Params | Result | Errors |
|---|---|---|---|
| `talk.element` | `{id}` (no `#`) | `{scene, root, html, ids: string[], made: 'app'\|'claude'\|null, builds: {beat, index, step}[]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |
| `assets.add` | `{name, data}` (data is base64, at most 20 MB decoded) | `{path, width, height, existed}` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |
| `talk.compose` (insert) | `{intent: 'insert', kind, beat, root?, box?, from?, to?, head?, at?, text?, src?, alt?, natural?: {w, h}, made?: 'app'}` | `{op: {op: 'batch', args: {title, ops}}, ids: [id]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |
| `talk.compose` (id) | `{intent: 'id', root, kind (an insert kind or `group`), made?: 'app'}` | `{ids: [id]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |
| `talk.compose` (delete) | `{intent: 'delete', ids: (id \| address)[], made?: 'app'}` | `{op: {op: 'batch', args: {title, ops}} \| {op: 'deleteElement', args: {id: address}}, jsRefs: {beat, file, range, method, sel}[], stepRefs?: {beat, index, sel}[]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |
| `talk.compose` (duplicate) | `{intent: 'duplicate', ids?: id[], html?, root?, dx?, dy?, steps?: boolean, made?: 'app'}` (`ids`, or `html` with `root`) | `{op: {op: 'batch', args: {title, ops}}, ids: id[]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |
| `talk.compose` (connect) | `{intent: 'connect', beat, root, from?, to?, anchors: {from?, to?}, d, heads: ('from' \| 'to')[], route?, made?: 'app'}` (`from` or `to`) | `{op: {op: 'batch', args: {title, ops}}, ids: [path, ...heads]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |
| `talk.compose` (arrowToConnector) | `{intent: 'arrowToConnector', id, from?, to?, anchors: {from?, to?}, d, heads: ('from' \| 'to')[], route?, made?: 'app'}` (`from` or `to`) | `{op: {op: 'batch', args: {title, ops}}, ids: [id, ...heads]}` | NoTalkOpen, UnsupportedForKind, InvalidParams, EditFailed |

- **talk.element.** `scene` is the talk-relative scene file and `root` its root element's id;
  `html` is the element's outerHTML as written; `ids` are the ids, as written and in source order, of
  every element that starts inside `html` (so they may fall outside the `{id}` param pattern);
  `made` is its `data-made` value (null for hand-written markup); `builds` are the talk.json
  steps (`beat` as `chapter.beat`, `index` in that beat's `builds`) whose `sel` names one of
  `ids` with a `#id` token (CSS escapes decoded; quoted strings and `[...]` attribute
  selectors are skipped).
- **assets.add.** The app reads the file the person chose and sends its bytes; the params have
  no path, so the sidecar never reads a path taken from RPC. `name` is used for the slug only
  and may not contain `/` or `\`. The file becomes `assets/<slug>-<sha8>.<ext>` with its
  natural size in CSS pixels; the same bytes again return `existed: true` and write nothing.
- **talk.compose.** Reads the talk on disk and writes nothing; the host applies `op` with
  `talk.edit`, one undo step, before it composes again: each `setBuilds` carries the beat's
  whole `builds` as composed, so a stale op would drop steps added since. An insert gives `batch[insertElement, setBuilds...]`: the element
  (id `<root>-x-<kind>-<4hex>`, unused in every scene, `made: 'app'`) goes into `root` (default:
  the only `.scene` root of the beat's chapter scene; a chapter with no scene is refused with
  `no-scene`), with a `fade` entrance at `beat` and a `fade-out` at the first beat of the next
  chapter in the same cut. The box is `box`, else an image's `natural` size fitted into 960x540,
  else the kind's default size; a default box or arrow is centred on `at` (default: the stage
  centre). Only an arrow takes `from`, `to` (both or neither) and `head`; only an image `src`
  (required) and `alt`; only a text `text`. The id intent returns a
  fresh id only. A delete of ids gives one `batch[deleteElement..., setBuilds...]`: each element
  (an id inside another one's subtree goes with it) and the steps that target it or a descendant.
  One address (an id-less element, which a batch cannot hold) gives a plain `deleteElement` on the
  address, and `stepRefs` lists the build steps it leaves: those targeting an id inside it, and in
  its scene's beats those naming a class of it or of a descendant; they stay. Repeated keys count
  once; an address with any other key is refused with `compose-address-multi`. `jsRefs` are the motion
  file sites (`range` in `file`) whose recorded calls animate a deleted element; they stay too.
  A duplicate gives `batch[pasteElement..., setBuilds...]`, titled `Duplicate` for
  `ids` and `Paste` for `html`: one `pasteElement` per element of `ids` (into its own `.scene`
  root unless `root` is given; `no-element` when no chapter scene has it) or for the one `html`
  fragment (into `root`), each moved by `dx`, `dy` (default 24) under a fresh id named for the
  source's `x-<kind>` class (`box` for other markup), so an arrow's copy stays an arrow. `ids` in
  the result are the new ids in order, and the result checker holds them to the batch's
  `insertElement` and `pasteElement` ids. Unless `steps` is false, every talk.json step naming a
  source id or a descendant is copied right after itself with the new ids, but only for an old id
  found in the scene the copy is pasted into, since another chapter's beats cannot show the copy.
  The fragments are checked as `pasteElement` checks them (`unsafe-html` first), every new id,
  descendants included, must be a wire id (`bad-id`), no new id may already be in a
  scene (`duplicate-id`), and an element named twice (itself or inside another) is `bad-intent`.
  A connect gives `batch[insertSvgElement..., setBuilds...]`, titled `Insert Connector`: the
  `<root>-x-wires` svg layer first when the scene has none, then the path (id
  `<root>-x-wire-<4hex>`, `d` in stage px, `data-from`, `data-to`, their anchors and `data-route`,
  default `straight`) and one head path per end in `heads` (`<path>-head-<end>`), entering at
  `beat` and leaving like an insert. `ids` are the path and its heads, never the layer, and the
  result checker holds them to the batch's `insertSvgElement` ids. A connect with no attached end,
  a self loop, bad heads or anchors, or an end on the root, the layer or a wire is `bad-intent`;
  a missing end is `no-target`. The Linux app applies the batch and selects the path. An arrowToConnector turns the free arrow `id` (an `x-arrow` that
  core `readArrow` still reads; anything else, a hand-edited arrow included, is `bad-intent`) into
  `batch[deleteElement, insertSvgElement..., setBuilds...]`, titled `Convert to Connector`: the arrow
  goes, then the layer when absent, a path under the same `id` with the arrow's last `color` as `stroke` (a color that is not hex or a
  bare `var()` token is `bad-intent`) and its width, and its heads. It checks like a connect. Each step whose `sel` is exactly `#id` becomes
  `#id, #id-head-...` so a head never shows outside its path; cues naming `id` still target it. Over RPC `made` can only be `'app'`; Claude's tools
  call the same compose in process with `'claude'`.

## Presets

A preset (`sage-preset/1`) is a named, parameterised animation the Timing picker offers. The
schema is `PresetSchema` in `packages/core/src/presets/schema.ts`. Presets come from three
scopes: `builtin` (shipped in `@sage/core`), `talk` (the open talk's `presets` member of
talk.json) and `library` (`<id>.sagepreset` files in the personal preset folder, next to the
theme library; `SAGE_PRESET_LIBRARY` for the sidecar). Its own section of `protocol.ts`
(`PresetMethods`, `PresetErrorCode`); fixtures in `tests/rpc/presets/` (a subfolder: the Mac app
has no preset UI), checked by `presets-protocol.test.ts` and app-core's `preset-protocol.ts`.
Source: `packages/sidecar/src/presets/`.

| Method | Params | Result | Errors |
|---|---|---|---|
| `presets.list` | none | `{presets: PresetSummary[], problems: string[], notes: string[]}` | |
| `presets.get` | `{id, scope}` | `{id, scope, doc, path?}` | InvalidParams, PresetInvalid |
| `presets.expand` | `{id, scope}` or `{doc}`, plus `{params?, dur?}` | `{calls: LoweredCall[] \| null, problems: string[]}` | InvalidParams, PresetInvalid |
| `presets.save` | `{doc, replace: boolean}` | `{id, scope: 'library', doc, path}` | InvalidParams, PresetInvalid |
| `presets.import` | `{text}` (at most 64 KB) | `{id, scope: 'library', doc, path}` | InvalidParams, PresetInvalid |
| `presets.export` | `{id, scope}` | `{text, filename}` | InvalidParams, PresetInvalid |

```ts
interface PresetSummary { id: string; scope: 'builtin' | 'talk' | 'library'; name: string;
  category: 'entrance' | 'emphasis' | 'exit' | 'path'; dur: number; description?: string;
  made?: 'app' | 'claude'; path?: string /* library only: the absolute .sagepreset file */ }
```

- **No talk needed.** With no talk open (or a legacy deck) the `talk` scope is empty, so
  `presets.list` gives the built-in and library presets and `presets.get` of a talk id is
  PresetInvalid. `presets.list` orders built-in, then talk, then library presets; `problems`
  lists talk presets that do not parse (`presets.<id>.field: message`) and `notes` the talk
  presets that shadow a built-in and the library files skipped, and why (a symlink, over 64 KB,
  invalid, a mismatched id). An id over 128 characters is left out the same way, so every listed
  id passes the `presets.get` params check. A talk.json that
  cannot be read (mid-save, say) leaves the `talk` scope empty, with a `talk.json: reason`
  problem, so the built-in and library presets still list.
- **Expand.** `presets.expand` lowers a preset into the calls the runtime and the preview play,
  with `params` overrides and `dur`. A bad override falls back to its default with a problem
  (`params.distance: 5000 is clamped to 2000`); a call that fails to evaluate gives
  `calls: null` with the reason in `problems`. It skips the request queue (the preview expands on
  every debounced change), so a talk id may be one edit stale; `presets.list` and `presets.get`
  are queued with edits.
- **Writes.** `presets.save`, `presets.import` and `presets.export` are queued and write only
  `<id>.sagepreset` files in the library folder (created when missing, atomically). `save` with
  `replace: false` refuses an id already in the library or built in. `import` takes the file's
  text, never a path: the main process reads the file the user picked. A taken id becomes
  `id-2`, `id-3` and so on. `export` gives the canonical text and a `filename` for the main
  process to write where the user chose. An id over 128 characters is refused, and so is an
  import whose renamed id would be.

| Code | Name | Meaning |
|---|---|---|
| -32040 | PresetInvalid | No preset has that id in that scope, the `doc` or `text` is not valid sage-preset/1, or the library refused the write (a taken id with `replace: false`, a refused folder or a failed file write), or an export would pass 64 KB. `data.problems`: `field: message` |

## Setup (Phase 6)

The onboarding sheet's checks and the render browser download (docs/packaging.md). Source:
the Setup section of `protocol.ts`, `src/setup.ts` and `src/runtime.ts`; Swift types in
`SetupProtocol.swift`; fixtures in `tests/rpc/setup/`, checked by `setup.test.ts` and
`SetupProtocolTests.swift`. The `setup.*` methods skip the request queue and need no open talk.

| Method | Params | Result |
|---|---|---|
| `setup.check` | `{auth?: boolean}` | `SetupCheckResult` |
| `setup.installBrowser` | none | `{ok, message?, browser: BrowserStatus}` |

```ts
interface BrowserStatus { state: 'chrome' | 'installed' | 'missing'; path?: string; canInstall: boolean }
interface AuthStatus { state: 'login' | 'apiKey' | 'external' | 'none' | 'unknown';
                       account?, organization?, plan?, source?, provider?, message?: string }
interface SetupCheckResult {
  mode: 'bundled' | 'development'; version: string /* git describe, or 'development' */;
  node: string; nodePath: string;       // the node running the sidecar
  problems: string[];                   // missing engine / plugin / skill / talkc files
  claudeBinary?: string;                // the Agent SDK's native claude, when installed
  talkc: string;                        // bin/talkc in the app (first on Claude's PATH)
  browser: BrowserStatus; auth?: AuthStatus;
}
```

| Notification | Params |
|---|---|
| `setup.progress` | `{task: 'browser', fraction: 0...1, message}` |

- `auth: true` asks the Claude CLI for `accountInfo()` through the Agent SDK: `query()` is
  started in streaming-input mode with an input stream that never yields, so the CLI only does
  its local initialize handshake and no prompt or model call is ever sent. It takes a few
  seconds (the CLI starts). `unknown` means the CLI could not be asked (it is reported, not
  treated as logged out).
- The browser is an installed Google Chrome when there is one, else Playwright's
  chromium-headless-shell in `~/Library/Application Support/io.sagelab.talk/ms-playwright`.
  In development the report is Playwright's own Chromium (what the tests use) and
  `setup.installBrowser` refuses (`canInstall: false`).
- `setup.installBrowser` runs `playwright install chromium --only-shell` with the bundled
  node. A second call while one runs returns the same result.
