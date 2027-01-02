# SAGE Talk 2.0 "Direct Building": roadmap

Generated from direct-building.json by roadmap.mjs. Each sub-issue is one PR of at most ~200 changed lines (code plus tests; JSON fixtures, snapshots and lockfiles excluded), green on its own.

| Sprint | Theme | Issues | Sub-issues | Lines |
|---|---|---|---|---|
| S1 | Edit primitives: batch, element ops, presets core, safe undo | B1, A1, A2, A4, F3, F4a, F7a | 32 | 4320 |
| S2 | Builds play: built-in presets, lowering, free arrow, cue model | B2, A6, A12, A3, A5, B2b, B3, E1, F4b | 31 | 4000 |
| S3 | Direct building I: insert, delete, arrows, clipboard, Fill and Border | C1a, A7, A8a, A9a, B4a, B4b, D6a, E2, F1, F2a, F7b | 41 | 5085 |
| S4 | Direct building II: images, arrange, context menu, Ask Claude | A5b, A6b, B4c, B5a, B6a, C5a, E3, E5a, F2b, F7c, A8b | 31 | 4080 |
| S5 | Animation pane, Timing, preview, Claude element tools, security review | E4, B5b, A9b, B6b, B7a, B8a, C1b, F5a, F7d, A11 | 33 | 4245 |
| S6 | Claude's motion editable, Claude presets, turn review, preset editor | C2a, E5b, E6, E7, B9, B11, B8b, B7b, F5b, F6a | 30 | 3930 |
| S7 | Layout tools: multi-select, align, group, draw-to-place, Painter | D1, D2a, B6c, D3a, D4, D5, D7a, C4a, C5b, B7c, F6b | 40 | 5130 |
| S8 | Rotation, arrow drawing, Layers panel, editing inside drawings | D8a, A3b, D5b, D6b, C1c, C2b, C4b, F5c | 35 | 4490 |
| S9 | Connectors, node editing, SVG text, finishing and verification | C3, C2c, C5c, C5d, F5d, D2b, D3b, D6c, D8b, D7b, D9, B8c, B10, F8 | 35 | 4930 |
| S10 | Connector finishing and release sign-off | C5e, F5e, A11b | 10 | 1290 |

## S1: Edit primitives: batch, element ops, presets core, safe undo

**Goal.** Land the core and wire ops every later area builds on: the cross-file batch, element delete, restack, insert and paste with made stamps, style keys, safe attributes, setBuilds, and the sage-preset/1 expander. Undo becomes path-scoped so Claude's edits never clear or enter the person's stack.

**Demo.** In the Linux app on an issta26 copy, retype #c5-eye at tools.rr, then let the self-test Claude writer change scenes/dfb.html: Ctrl+Z still restores scenes/tools.html byte for byte and the status line reports nothing dropped. In tests: one talk.edit batch of setStyle on #bugchip (dfb.html) and #tin (tools.html) plus setBuilds on tools.rr reverts all three files byte-identically; deleteElement #d4c-arrow and insertElement of a text box at tools.d4c round-trip exactly, the new element carrying data-made="app"; setAttr onclick on #tc-rr is refused; expandPreset of a talk-local preset with direction left yields the expected lowered calls; a preset-only step in talk.json still parses the spine.

### [B1] Preset format and expander in @sage/core

**Area** B animation-library · **sprint** S1

#### Goal
A safe, declarative sage-preset/1 format and one pure expander. The builds pipeline, preview and Claude all use it. talk.json gains a permissive top-level presets member so every S2 consumer can read talk presets.

#### Acceptance
PresetSchema accepts every built-in and rejects JS, unknown properties and unsafe CSS. expandPreset is deterministic. Motion paths sample to translate keyframes. LoweredCall marks opacity, rotate and scale keyframes as relative to the element's static value. A talk.json with a presets member loads, keeps the member in the parsed spine, and gives no schema-unknown-key warning. Exports go through core index.ts, with no new subpath.

#### Sub-issues
- **B1.7** Spine accepts a top-level presets member (about 30 lines)
- **B1.1** sage-preset/1 zod schema, param definitions, keyframe whitelist (about 175 lines)
- **B1.2** Safe expression evaluator and template substitution (about 170 lines)
- **B1.3** expandPreset: params to lowered calls (about 160 lines)
- **B1.4** Repeat unrolling and ease validation (about 90 lines)
- **B1.5** Motion-path sampler (points and an SVG d subset) (about 170 lines)
- **B1.6** Preset catalog and lowerPresetStep (about 130 lines)

#### [B1.7] Spine accepts a top-level presets member

**Part of** **B1** Preset format and expander in @sage/core · area B animation-library · sprint S1
**Estimate:** about 30 changed lines.

##### Scope
packages/core/src/schema.ts:
- SpineSchema gains presets: z.record(z.string(), z.unknown()).optional(), deliberately permissive so a bad preset never nulls the spine (per-preset checks are parsePreset and B3.6)
- KNOWN.root (schema.ts:85) gains 'presets'

B1.7 is the only PR that adds the presets member: A3.1 no longer touches SpineSchema or KNOWN.root and depends on B1.7, so B1 is listed before A4 in the S1 order. Inert until talks carry presets. Lands first so A3.1, A3.6, A3.7, B3.6 and B4.1 can all rely on it.

##### Files
- `packages/core/src/schema.ts`
- `packages/core/test/schema.test.ts`

##### Tests
- a spine with presets {x: {...}} parses and keeps the member
- a presets member holding garbage still parses (the spine is not nulled)
- no schema-unknown-key warning for presets

##### Depends on
None.

#### [B1.1] sage-preset/1 zod schema, param definitions, keyframe whitelist

**Part of** **B1** Preset format and expander in @sage/core · area B animation-library · sprint S1
**Estimate:** about 175 changed lines.

##### Scope
New packages/core/src/presets/schema.ts:
- PresetSchema with params, calls and limits (8 calls, 32 keyframes, 60 s)
- KEYFRAME_PROPS (individual translate, rotate and scale properties, never transform, plus opacity, filter, clip-path and the draw/type set) and a SAFE_CSS check that rejects url(, expression(, javascript:, @import, backslash escapes, < and ; and allows var(--slug) tokens
- stagger only on anim calls
- optional made: 'app' | 'claude' meta (stamped by B9.2)
- parsePreset(raw) returns {preset, problems[]} with path-prefixed messages
- lib and code members are rejected

Also presets/index.ts, re-exported from core index.ts.

##### Files
- `packages/core/src/presets/schema.ts`
- `packages/core/src/presets/index.ts`
- `packages/core/src/index.ts`
- `packages/core/test/presets-schema.test.ts`

##### Tests
- a valid fly-in parses
- rejected: an unknown keyframe property, transform as a keyframe property, url(), a backslash escape, a code member, more than 8 calls, an enum default not among its values, a non-slug id, stagger on a draw call
- var(--a1) is accepted
- made accepts app and claude only

##### Depends on
None.

#### [B1.2] Safe expression evaluator and template substitution

**Part of** **B1** Preset format and expander in @sage/core · area B animation-library · sprint S1
**Estimate:** about 170 changed lines.

##### Scope
New presets/expr.ts:
- a tokenizer and Pratt parser with an input length cap (256 chars) and a nesting depth cap (32)
- an identifier allowlist that rejects __proto__, constructor and prototype
- evaluate returns a finite number or throws PresetError
- substitute formats numbers to at most 4 decimals
- colour params pass a CSS colour check (hex, rgb(), hsl(), named, var(--slug))
- no eval or Function

##### Files
- `packages/core/src/presets/expr.ts`
- `packages/core/test/presets-expr.test.ts`

##### Tests
- precedence and enum.field
- division by zero and NaN are rejected
- an unknown identifier is rejected
- injection strings are rejected
- over-long and over-deep input is rejected
- fast-check: random arithmetic matches a reference evaluator

##### Depends on
None.

#### [B1.3] expandPreset: params to lowered calls

**Part of** **B1** Preset format and expander in @sage/core · area B animation-library · sprint S1
**Estimate:** about 160 changed lines.

##### Scope
New presets/expand.ts:
- resolves params: defaults, clamping, enums, and unknown params reported as problems
- builds the scope {params, dur}
- per call, evaluates at and dur and substitutes the keyframes
- returns LoweredCall {fn, sub, at, dur, kf, ease, stagger, kind, rel}, with kind taken from the category
- rel lists the relative keyframe properties: opacity is scaled by the target's inline opacity, rotate is added to the static rotate and scale multiplies the static scale. The runtime applies the same rule (A3.8 for opacity in S2, A3.9 for rotate and scale in S8), and so does the preview (B7.1), so presets compose with D's rotate style key and an inline opacity
- a final safe-CSS pass

This is the LoweredCall type that A3.6 reuses for effect steps. Entrance keyframes end at opacity 1.

##### Files
- `packages/core/src/presets/expand.ts`
- `packages/core/test/presets-expand.test.ts`

##### Tests
- fly-in left at distance 200 gives translate(-200px,0px)
- a dur override
- clamping with a problem reported
- an unsafe substituted value is rejected
- rel marks opacity, rotate and scale, and never translate
- deterministic snapshot

##### Depends on
- **B1.1** sage-preset/1 zod schema, param definitions, keyframe whitelist
- **B1.2** Safe expression evaluator and template substitution

#### [B1.4] Repeat unrolling and ease validation

**Part of** **B1** Preset format and expander in @sage/core · area B animation-library · sprint S1
**Estimate:** about 90 changed lines.

##### Scope
In expand.ts:
- repeat (1 to 10, emphasis only) is unrolled with rescaled offsets
- ease is validated: the EASE names (talk.js:16), cubic-bezier, steps() and linear
- type calls drop ease with a note

##### Files
- `packages/core/src/presets/expand.ts`
- `packages/core/test/presets-expand.test.ts`

##### Tests
- repeat 3 gives evenly spaced offsets
- repeat on an entrance gives a problem
- a bad ease gives a problem
- cubic-bezier passes through

##### Depends on
- **B1.3** expandPreset: params to lowered calls

#### [B1.5] Motion-path sampler (points and an SVG d subset)

**Part of** **B1** Preset format and expander in @sage/core · area B animation-library · sprint S1
**Estimate:** about 170 changed lines.

##### Scope
New presets/path.ts:
- parses M/L/H/V/C/Q/Z, absolute or relative, or a polyline
- adaptive flattening and arc length
- at most 32 translate keyframes, evenly spaced by length, plus an optional return
- expand.ts applies it to calls with path:true

##### Files
- `packages/core/src/presets/path.ts`
- `packages/core/src/presets/expand.ts`
- `packages/core/test/presets-path.test.ts`

##### Tests
- a line gives even offsets
- cubic length within 0.5% of a reference
- relative and absolute commands give the same output
- malformed d gives a problem
- more than 64 segments is rejected

##### Depends on
- **B1.3** expandPreset: params to lowered calls

#### [B1.6] Preset catalog and lowerPresetStep

**Part of** **B1** Preset format and expander in @sage/core · area B animation-library · sprint S1
**Estimate:** about 130 changed lines.

##### Scope
New presets/catalog.ts:
- presetCatalog(raw, builtins) returns Map<id, {doc, scope}>, with talk presets (read from the spine's presets member, B1.7) shadowing built-ins and reported
- lowerPresetStep(step, catalog) returns LoweredCall[] or a problem
- isPresetStep

New builtin/index.ts exports an empty array until B2.1, so tests here use talk-local presets only. The unified lowerStep for both effect and preset steps is A3.6.

##### Files
- `packages/core/src/presets/catalog.ts`
- `packages/core/src/presets/builtin/index.ts`
- `packages/core/test/presets-catalog.test.ts`

##### Tests
- a talk preset wins over a built-in, with a shadow note
- an unknown id gives a problem
- step overrides win
- an invalid talk doc is reported without throwing

##### Depends on
- **B1.3** expandPreset: params to lowered calls
- **B1.7** Spine accepts a top-level presets member

### [A1] batch op: one undo step across files

**Area** A core-build · **sprint** S1

#### Goal
A talk.edit op that applies leaf ops in order across scene files, talk.json and motion files, and returns one exact inverse. It is the shared multi-op primitive for every area.

#### Acceptance
batch[setStyle on two scenes, setHold] reverts every file byte-identically. batch[insertBeat, setNotes on the new beat] includes the beat's motion stub in the inverse. Nested batches, stretchBeat and steps whose element id is an address are refused with codes, while ops whose id is not an element address (such as cue ops) pass. A batch of 50 setText steps records the talk once, not 50 times. The fixture decodes in the sidecar, app-core and Swift (macOS CI).

#### Sub-issues
- **A1.1** Batch fold over an overlay host (inert) (about 170 lines)
- **A1.2** Wire batch: sidecar, app-core and Swift (about 190 lines)

#### [A1.1] Batch fold over an overlay host (inert)

**Part of** **A1** batch op: one undo step across files · area A core-build · sprint S1
**Estimate:** about 170 changed lines.

##### Scope
packages/sidecar/src/edit.ts:
- export overlayHost(base, overlay) as a FileHost {read, exists} that reads the overlay first
- export foldEdits(talk, ops, compute): each step runs computeEdit on cur, writes its patches into the overlay, then reloads with loadTalkFrom(overlayHost, talk.dir); the result is makeEdit(originals, whole-file patches)
- refusal codes batch-nested, batch-op (stretchBeat), batch-address and batch-size (1 to 200)
- what counts as an address: batch-address fires only when the step's element id (args.id, the value app-core editOpElementId reports) passes isAddress; a step with no element id, or an id field that is not an element address (E's cue ops), passes. C4.11 later relaxes the rule for the first write to a file
- a step-index wrapper that catches both RpcError and EditError and keeps data.code
- cost cap (security): runtimeTextKeys (the recordTalk behind guardRuntimeText, edit.ts:79) is computed once per batch and recomputed only after a step patched a motion file, so setText steps do not each record the talk
- every other leaf op is allowed, including the ops later areas add

Not wired into the protocol.

##### Files
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
edit.test.ts on an issta26 temp copy:
- a multi-file fold reverts byte-identically
- a later step sees an earlier one
- insertBeat then setNotes on the new beat, with the beats/*.js stub in the inverse
- when step 2 fails, no file changes and the message says 'step 2'
- each refusal code
- a setStyle on an address is refused with batch-address, and a step whose id is a plain id or not an element id is not
- a spy shows one recording for a batch of 50 setText steps, and a runtime-text refusal still fires inside a batch

##### Depends on
None.

#### [A1.2] Wire batch: sidecar, app-core and Swift

**Part of** **A1** batch op: one undo step across files · area A core-build · sprint S1
**Estimate:** about 190 changed lines.

##### Scope
- protocol.ts: LeafOpName and LeafEditParams, EditOps.batch, EDIT_OPS, EDIT_ARGS keyed by LeafOpName, and a batch branch in editParamCheckers['talk.edit'] (protocol.ts:447) that checks each sub-op at params.args.ops[i].args
- computeEdit: a batch case that calls foldEdits
- app-core edit-protocol.ts: leafEditOpSchema, the batch member, EDIT_OP_NAMES, and an editOpTitle that returns the batch title
- Swift EditProtocol.swift: `indirect case batch(title:ops:)`; the new case is added at every site of the op list: name, encode, title, the decode switch (with nested-batch rejection), allNames and the A CodingKeys (title, ops); elementId keeps its default nil
- fixture tests/rpc/talk.edit.request.batch.json and a docs/rpc.md section

The fixture-per-op tests on all three sides (rpc-fixtures.test.ts:98, RPCFixtureTests.swift everyEditOpHasARequestFixture, protocol.test.ts:69) force this to be one PR.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/protocol.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `packages/app-core/test/rpc-fixtures.test.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.batch.json`
- `docs/rpc.md`

##### Tests
- protocol.test rejects a nested batch, a bad sub-arg (reported at params.args.ops[1].args.hold) and empty ops
- app-core tests the title and checks that zod rejects nesting
- the existing fixture-coverage tests pass on all three sides (Swift on macOS CI)

##### Depends on
- **A1.1** Batch fold over an overlay host (inert)

### [A2] Element ops, style keys and safe attributes

**Area** A core-build · **sprint** S1

#### Goal
Delete, restack, insert and paste elements, and set fill, border, radius, opacity and z-index. Each op has an exact inverse, the helpers are reusable by areas C and D, every inserted element records who made it (data-made app or claude), and the op path never writes event handlers or script URLs.

#### Acceptance
On an issta26 copy:
- deleting #c5-eye then undoing is byte-identical
- deleting an id-less element by its address, outside a batch, then undoing is byte-identical
- reorder changes DOM order, including to an explicit index
- an x-box inserted into #c5 parses, and insertElement with made 'claude' writes data-made="claude"
- paste rewrites descendant ids and refuses iframe, srcdoc and javascript: URLs through an allowlist
- setAttr refuses onclick
- zIndex is written without a unit
- every op has a fixture that decodes in Swift

#### Sub-issues
- **A2.1** core deleteElement (about 110 lines)
- **A2.2** core reorderElement (directions and explicit index) (about 160 lines)
- **A2.8a** Extract takenIds into a shared sidecar helper (about 40 lines)
- **A2.3** Wire deleteElement and reorderElement, by id and by address (about 185 lines)
- **A2.4** Style keys: fill, border, radius, opacity and zIndex (about 180 lines)
- **A2.12** core setAttr refuses event handlers and script URLs (about 70 lines)
- **A2.5** core primitives.ts templates (text, box, ellipse, image) with made (about 125 lines)
- **A2.6** core insertElement and exported insertChildPatch (about 120 lines)
- **A2.7a** core safe-html allowlist checker (about 160 lines)
- **A2.7b** core pasteElement (about 130 lines)
- **A2.8b** Wire insertElement (kind, box, made, alt) (about 180 lines)
- **A2.8c** Wire pasteElement (about 150 lines)

#### [A2.1] core deleteElement

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 110 changed lines.

##### Scope
edit-html.ts deleteElement(scene, id):
- removes the element's range, plus its line when nothing else is on it
- handles void and self-closing tags, so SVG parts work for area C
- refuses scene-root, and reuses byId for no-element and duplicate-element

Exported from edit.ts.

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/src/edit.ts`
- `packages/core/test/edit-html.test.ts`

##### Tests
- inline and own-line cases
- a void <img> and a self-closing <rect/> inside an svg
- an element with children
- the inverse is exact
- the scene-root refusal

##### Depends on
None.

#### [A2.2] core reorderElement (directions and explicit index)

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 160 changed lines.

##### Scope
edit-html.ts reorderElement(scene, id, to), where to is front, back, forward, backward or {index}. It moves the element's line-block among its element siblings and keeps indentation, using two non-overlapping patches. At the edge it returns an empty edit. The index form is what A7.3 stackPlan uses for D6.9 drag restacking.

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/test/edit-html.test.ts`

##### Tests
- the four directions and an index on 3 siblings
- siblings that share one line
- the edge no-op
- an out-of-range index is refused
- the inverse is exact

##### Depends on
None.

#### [A2.8a] Extract takenIds into a shared sidecar helper

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 40 changed lines.

##### Scope
Pure move: sidecar edit.ts extracts takenIds(talk) (all ids across sceneFiles(), edit.ts:37 and :100) from addressedEdit into an exported helper. addressedEdit calls it. A2.3, C4.2, D4.3, A2.8b and A7.5 reuse it.

##### Files
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- takenIds on issta26 includes ids from every scene
- the existing addressed-edit tests pass unchanged

##### Depends on
None.

#### [A2.3] Wire deleteElement and reorderElement, by id and by address

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 185 changed lines.

##### Scope
- protocol.ts: EditOps, EDIT_ARGS and EDIT_OPS
- computeEdit cases that go through sceneFor for plain ids
- address support: deleteElement and reorderElement join the addressedEdit union (edit.ts:95) and the isAddress dispatch in computeEdit (edit.ts:119), so an id-less HTML element or SVG part is deleted or restacked by address outside a batch in one patch and one undo (about +20 LOC); C4.6 drops its reorder address work
- app-core schema, EDIT_OP_NAMES and TITLES ('Delete', 'Arrange')
- Swift: two cases, each added to name, encode, title, decode, allNames, elementId and the A CodingKeys (to)
- two fixtures and docs/rpc.md rows

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.deleteElement.json`
- `tests/rpc/talk.edit.request.reorderElement.json`
- `docs/rpc.md`

##### Tests
- deleting #c5-eye then reverting is identical
- deleting an id-less HTML element by address then reverting is identical
- a reorder on tools.html, and a reorder by address
- to:'top' is rejected
- the fixture-coverage tests pass

##### Depends on
- **A2.1** core deleteElement
- **A2.2** core reorderElement (directions and explicit index)
- **A2.8a** Extract takenIds into a shared sidecar helper
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [A2.4] Style keys: fill, border, radius, opacity and zIndex

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 180 changed lines.

##### Scope
- STYLE_KEYS and StyleProps (edit-html.ts:72-95) gain background, borderColor, borderWidth, borderStyle, borderRadius, opacity and zIndex; UNITLESS becomes {fontWeight, opacity, zIndex}
- value checks: borderStyle is solid, dashed, dotted or none; opacity is 0 to 1; zIndex is an integer of 0 or more
- protocol StyleArgs and STYLE_PROPS
- app-core styleArgsSchema and styleTitle
- Swift StyleArgs: 7 fields, init, CodingKeys (edit-protocol line 146), decoder and title
- fixture setStyle-fill.json

D's rotate key lands later in its own PR on the same lists.

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/test/edit-html.test.ts`
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/test/protocol.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.setStyle-fill.json`

##### Tests
- z-index 3 is written with no unit
- opacity 0.5 and borderWidth 2px
- var(--a1) is accepted
- opacity 2 and 'groove' are refused
- the fixture round-trips in app-core and Swift

##### Depends on
None.

#### [A2.12] core setAttr refuses event handlers and script URLs

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 70 changed lines.

##### Scope
Pre-existing gap: setAttr (edit-html.ts:50) accepts any attribute name. It now refuses, with EditError unsafe-attr:
- names matching on* (any case) and srcdoc
- values of src, href, xlink:href, poster, action and formaction that start with javascript:, vbscript: or data:text/html after trimming whitespace and control characters, in any case

D6.5 (data-name) and A8.7 (src, alt) build on this op.

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/test/edit-html.test.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- onclick, ONLOAD and srcdoc are refused
- ' JaVaScript:alert(1)' in href is refused
- src="assets/a.png" and data-name are still accepted
- the sidecar returns EditFailed with data.code unsafe-attr

##### Depends on
None.

#### [A2.5] core primitives.ts templates (text, box, ellipse, image) with made

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 125 changed lines.

##### Scope
New packages/core/src/primitives.ts with template(kind, {id, box, text?, src?, alt?, made?}) for text, box, ellipse and image.
- made is 'app' or 'claude' (default 'app') and is written as data-made; elements Claude inserts with tools carry data-made="claude"
- every template carries x-<kind>, data-a, data-made and inline absolute geometry
- box and ellipse use var(--panel) and var(--line)
- an image is <img alt="..." style="...;object-fit:contain"> with alt defaulting to empty
- text, src and alt are escaped

The free arrow template is A12.1. Connectors stay in area C.

##### Files
- `packages/core/src/primitives.ts`
- `packages/core/src/index.ts`
- `packages/core/test/primitives.test.ts`

##### Tests
- each kind parses with sceneElements into one root carrying its id
- made 'claude' writes data-made="claude", and an unknown made throws
- escaping of text, src and alt
- snapshots, which are not counted toward LOC

##### Depends on
None.

#### [A2.6] core insertElement and exported insertChildPatch

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 120 changed lines.

##### Scope
edit-html.ts:
- export insertChildPatch(scene, parent, html, index?), which inserts at the indentation of the previous sibling or inline when the siblings share a line; area C's C4.1 reuses it
- insertElement(scene, args) builds on it with template()
- the root must be a .scene element in this file, else no-root
- an empty root gets its own indentation plus one unit

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/test/edit-html.test.ts`

##### Tests
- insert into #c5
- an empty root
- an index in the middle
- the inverse is exact
- a root that is not a .scene is refused

##### Depends on
- **A2.5** core primitives.ts templates (text, box, ellipse, image) with made

#### [A2.7a] core safe-html allowlist checker

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 160 changed lines.

##### Scope
New packages/core/src/safe-html.ts, parse5 based, with checkFragment(html, mode) where mode is 'element' or 'svg-file'. It is an allowlist, not a denylist:
- tags: the HTML flow, phrasing, list, table and media tags the talks use (div, span, p, h1 to h6, ul, ol, li, img, figure, table parts, br, b, i, em, strong, code, pre, sup, sub, small) plus SVG shape and paint tags (svg, g, path, line, polyline, polygon, rect, circle, ellipse, text, tspan, defs, linearGradient, radialGradient, stop, clipPath, mask, use, title, desc); everything else (script, style, link, meta, base, iframe, object, embed, form, foreignObject, animate, set) is refused
- attributes: id, class, style, data-*, aria-*, role, alt, title, width, height, src, href and xlink:href, plus SVG geometry and paint names; on* and srcdoc are refused
- URL attributes must be relative assets/ paths, #fragments or data:image/(png|jpeg|gif|webp)
- style values may not contain url(javascript:, expression( or @import

Returns {ok} or {code: 'unsafe-html', detail} naming the first offender. Reused by A2.7b and A5.4.

##### Files
- `packages/core/src/safe-html.ts`
- `packages/core/src/index.ts`
- `packages/core/test/safe-html.test.ts`

##### Tests
- an issta26 card, an x-box and an A12.1 arrow pass
- iframe, object, embed, style, link, meta, srcdoc, foreignObject, onload and xlink:href="javascript:..." are each refused with the offender named
- svg-file mode refuses a DOCTYPE with ENTITY

##### Depends on
None.

#### [A2.7b] core pasteElement

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 130 changed lines.

##### Scope
edit-html.ts pasteElement(scene, {id, root, html, dx, dy, made?}):
- html must be exactly one top-level element and pass checkFragment(html, 'element'), else unsafe-html
- the root id becomes id, and each descendant id d becomes `${id}-${d}`
- the root's data-made is set to made (default 'app'), so a copy belongs to whoever made it
- left and top are offset through patchStyle

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/test/edit-html.test.ts`
- `tests/edit/paste-id-map.json`

##### Tests
- clone a card with nested ids
- the offset with and without existing left/top
- data-made is added, replaced and set to claude
- an unsafe fragment is refused with its offender
- more than one root is refused
- the shared id-map fixture

##### Depends on
- **A2.6** core insertElement and exported insertChildPatch
- **A2.7a** core safe-html allowlist checker

#### [A2.8b] Wire insertElement (kind, box, made, alt)

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 180 changed lines.

##### Scope
- protocol.ts: EditOps.insertElement, EDIT_ARGS and EDIT_OPS, with the kind enum (text, box, ellipse, image), a box of finite numbers, made ('app' or 'claude', optional) and alt
- computeEdit: finds the scene holding the root, refuses duplicate-id using takenIds, and refuses layers-root
- app-core schema and title 'Insert'
- Swift: case insertElement(InsertElementArgs) at name, encode, title, decode, allNames, elementId and the A CodingKeys, with an InsertElementArgs struct (kind, root, id, box, text, src, alt, made)
- fixtures insertElement.json and insertElement-claude.json (made 'claude'), and docs

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.insertElement.json`
- `tests/rpc/talk.edit.request.insertElement-claude.json`
- `docs/rpc.md`

##### Tests
- insert then revert is identical
- duplicate-id from another scene
- layers-root
- made 'robot' is rejected
- batch[insertElement, setStyle on the new id]
- both fixtures decode on all three sides

##### Depends on
- **A2.6** core insertElement and exported insertChildPatch
- **A2.8a** Extract takenIds into a shared sidecar helper
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [A2.8c] Wire pasteElement

**Part of** **A2** Element ops, style keys and safe attributes · area A core-build · sprint S1
**Estimate:** about 150 changed lines.

##### Scope
- protocol.ts: EditOps.pasteElement with id, root, html (capped at 256 KB), dx, dy and made
- computeEdit: the same scene lookup and duplicate-id check through takenIds, also for every remapped descendant id
- app-core schema and title 'Paste'
- Swift: case pasteElement at name, encode, title, decode, allNames, elementId and the A CodingKeys
- fixture and docs

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.pasteElement.json`
- `docs/rpc.md`

##### Tests
- paste then revert is identical
- a remapped descendant that collides is refused
- oversize html is rejected at the protocol
- unsafe-html reaches the client as EditFailed data.code

##### Depends on
- **A2.7b** core pasteElement
- **A2.8a** Extract takenIds into a shared sidecar helper
- **A1.2** Wire batch: sidecar, app-core and Swift

### [A4] Step schema and setBuilds op

**Area** A core-build · **sprint** S1

#### Goal
A permissive step schema that accepts effect or preset steps without ever nulling the spine, plus an op that replaces or removes one beat's builds array with an exact inverse, keeping talk.json's formatting.

#### Acceptance
A talk.json with a preset-only step, a step with both effect and preset, or a bad start still loads (the checker reports them). setBuilds on tools.d4c then revert is identical. null removes the member. batch[insertElement, setBuilds with a preset step] writes a talk that opens. The Swift fixture decodes.

#### Sub-issues
- **A3.1** Step schema and checkBuildStep (effect or preset) (about 145 lines)
- **A4.1** core setBuilds (about 80 lines)
- **A4.2** Wire setBuilds (about 130 lines)

#### [A3.1] Step schema and checkBuildStep (effect or preset)

**Part of** **A4** Step schema and setBuilds op · area A core-build · sprint S1
**Estimate:** about 145 changed lines.

##### Scope
Moved from S2 so A4.2 never writes a talk that cannot load (schema.ts:16-21 requires effect today, so a preset-only step nulls parseSpine).

schema.ts:
- BuildStepSchema stays permissive with .catchall(z.unknown()): sel and t as today; effect, preset, params, start, ease, repeat and stagger are optional and loosely typed (effect: z.string()), with no refine, so one typo never nulls the spine
- the spine's top-level presets member (SpineSchema and KNOWN.root) is B1.7's, which lands first in S1; this PR does not touch it

New core builds.ts:
- BUILD_EFFECTS: in and out (dur, x, y, scale, blur, ease, stagger), show and hide
- exported STEP_KEYS
- checkBuildStep(step) returns errors and warnings: exactly one of effect or preset, a known effect (words, anim and set are rejected), start in beat, with or after, numeric dur, repeat and stagger; unknown keys warn

A3.4 turns these into build-step-invalid diagnostics.

##### Files
- `packages/core/src/schema.ts`
- `packages/core/src/builds.ts`
- `packages/core/src/index.ts`
- `packages/core/test/schema.test.ts`
- `packages/core/test/builds.test.ts`

##### Tests
- an effect step and a preset step parse
- a step with both, a bad start and effect 'words' all parse, and checkBuildStep reports each
- an unknown key gives a warning
- issta26 parses unchanged

##### Depends on
- **B1.7** Spine accepts a top-level presets member

#### [A4.1] core setBuilds

**Part of** **A4** Step schema and setBuilds op · area A core-build · sprint S1
**Estimate:** about 80 changed lines.

##### Scope
edit-spine.ts setBuilds(src, ref, builds|null), built on locate, setMemberPatch/removeMemberPatch (jsonedit.ts:31, :48) and finish. It has the same shape as setHold (:76-82).

##### Files
- `packages/core/src/edit-spine.ts`
- `packages/core/src/index.ts`
- `packages/core/test/edit-spine.test.ts`

##### Tests
- add, replace and remove
- a public-block beat
- key order and indentation are kept
- the inverse is exact

##### Depends on
None.

#### [A4.2] Wire setBuilds

**Part of** **A4** Step schema and setBuilds op · area A core-build · sprint S1
**Estimate:** about 130 changed lines.

##### Scope
- protocol EditOps.setBuilds, with an edit-time shape check (refusing the edit, never the file): sel is a string, t is a number of 0 or more, and each step passes checkBuildStep with no errors; or the whole value is null
- the computeEdit case
- app-core z.array(z.looseObject(...)) and the 'Timing' title
- Swift: case setBuilds(ref:builds:[JSONValue]?) (JSONValue is RPC.swift:5) at name, encode (explicit null), title, decode, allNames and the A CodingKeys (builds)
- fixture and docs

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.setBuilds.json`
- `docs/rpc.md`

##### Tests
- batch[insertElement, setBuilds with a preset step], then the talk reloads (parseSpine is not null) and one revert restores it
- t:-1 is rejected
- a step with both effect and preset is rejected
- null encodes as an explicit null in Swift

##### Depends on
- **A4.1** core setBuilds
- **A3.1** Step schema and checkBuildStep (effect or preset)
- **A2.8b** Wire insertElement (kind, box, made, alt)

### [F3] Path-scoped undo and redo that survive Claude's edits

**Area** F claude-collab · **sprint** S1

#### Goal
An outside or Claude change drops only the undo and redo entries it invalidates, transitively. Conflicts prune instead of clearing. Claude's own edits never enter the person's undo stack, so Ctrl+Z stays for the person's edits.

#### Acceptance
Edit the #c5-eye text and a beat hold, then let Claude edit another scene: both undos still work byte for byte, and Ctrl+Z never undoes Claude's write. When Claude edits the same scene, only the dependent entries are dropped, and the status says how many. A forced EditConflict prunes only the files in data.files.

#### Sub-issues
- **F3.1** Pure pruneStacks with invariant and randomized tests (about 180 lines)
- **F3.2** EditSession: queued externalChange(paths); conflicts prune (about 130 lines)
- **F3.3** Linux: pass changed paths, status helper, self-test (about 110 lines)

#### [F3.1] Pure pruneStacks with invariant and randomized tests

**Part of** **F3** Path-scoped undo and redo that survive Claude's edits · area F claude-collab · sprint S1
**Estimate:** about 180 changed lines.

##### Scope
New packages/app-core/src/undo-prune.ts: pruneStacks(undo, redo, paths) returns {undo, redo, dropped}.
- top-down tainted-set scan, where files(e) = Object.keys(e.inverse.digests)
- the doc comment states the invariant and its assumption (every entry's inverse lists a digest for each file it touches)

Exported from index.ts.

##### Files
- `packages/app-core/src/undo-prune.ts`
- `packages/app-core/src/index.ts`
- `packages/app-core/test/undo-prune.test.ts`

##### Tests
- table cases: disjoint, direct, transitive, redo, empty
- a seeded simulation over 3 in-memory files with a sha256-checking fake revert

##### Depends on
None.

#### [F3.2] EditSession: queued externalChange(paths); conflicts prune

**Part of** **F3** Path-scoped undo and redo that survive Claude's edits · area F claude-collab · sprint S1
**Estimate:** about 130 changed lines.

##### Scope
edit-session.ts:
- externalChange(paths?) (today at :119, clears both stacks) runs inside serially() and returns the dropped count; with no paths it clears as today
- the conflict branch in step() (:149-153) prunes by rpcError.data.files and only clears when data is missing
- snapshot gains lastPruned
- the header comment is updated

##### Files
- `packages/app-core/src/edit-session.ts`
- `packages/app-core/test/edit-session.test.ts`

##### Tests
- disjoint entries are kept
- an in-flight edit is pushed before the prune
- a conflict with files prunes only those files
- a conflict without data clears
- existing tests stay green

##### Depends on
- **F3.1** Pure pruneStacks with invariant and randomized tests

#### [F3.3] Linux: pass changed paths, status helper, self-test

**Part of** **F3** Path-scoped undo and redo that survive Claude's edits · area F claude-collab · sprint S1
**Estimate:** about 110 changed lines.

##### Scope
- editing-controller.ts changedExternally (:98) passes c.paths to externalChange
- new pure undo-status.ts undoStatusAfterChange(source, paths, dropped), set through store.set('status')
- a self-test step in steps-editing.ts: edit file A, a claude write to file B through selftest-helpers.ts, undo, then check A is byte-identical and B still holds Claude's bytes

##### Files
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/main/canvas/undo-status.ts`
- `apps/linux/test/undo-status.test.ts`
- `apps/linux/src/main/selftest/steps-editing.ts`

##### Tests
- undo-status cases for each source and count
- self-test PASS

##### Depends on
- **F3.2** EditSession: queued externalChange(paths); conflicts prune

### [F4a] Turn recording building blocks (inert)

**Area** F claude-collab · **sprint** S1

#### Goal
The watcher hook, pre-image recorder, scene attribution and the claude.turn wire type, all inert until F4b wires them.

#### Acceptance
Each unit is tested in isolation. The claude.turn fixture decodes in the sidecar, app-core and Swift (macOS CI), and ClaudeChat on both platforms ignores it.

#### Sub-issues
- **F4.1** Watcher onExpect hook with a pre/post phase (about 60 lines)
- **F4.2** ClaudeTurnRecorder class (about 160 lines)
- **F4.4** Attribution: scene element diff (about 140 lines)
- **F4.6** claude.turn notification protocol (TS, Swift, fixture), inert (about 150 lines)

#### [F4.1] Watcher onExpect hook with a pre/post phase

**Part of** **F4a** Turn recording building blocks (inert) · area F claude-collab · sprint S1
**Estimate:** about 60 changed lines.

##### Scope
- WatcherOptions.onExpect(rel, author, phase) (watcher.ts:41), called at the top of expectWrite (:161); phase defaults to 'pre'
- BridgeHost.expectWrite gains an optional phase, and PostToolUse (bridge.ts:310) passes 'post'
- main.ts:129 and session.ts:148 forward it

##### Files
- `packages/sidecar/src/watcher.ts`
- `packages/sidecar/src/session.ts`
- `packages/sidecar/src/main.ts`
- `packages/sidecar/src/claude/bridge.ts`
- `packages/sidecar/test/watcher.test.ts`

##### Tests
- onExpect fires with 'pre' before atomicAppWrite writes
- PostToolUse reports 'post'

##### Depends on
None.

#### [F4.2] ClaudeTurnRecorder class

**Part of** **F4a** Turn recording building blocks (inert) · area F claude-collab · sprint S1
**Estimate:** about 160 changed lines.

##### Scope
New claude/turn.ts:
- begin(turn)
- before(rel) captures on the first 'pre' (null when the file is missing)
- noteOther(rel, 'app'|'external') marks the file mixed
- finish(readAfter) returns the files and the excluded list with a reason (mixed, created, tooLarge, binary, external)

Text files only, with a 2 MB cap per file and a 16 MB cap per turn.

##### Files
- `packages/sidecar/src/claude/turn.ts`
- `packages/sidecar/test/claude-turn.test.ts`

##### Tests
- the first capture wins
- mixed by an app write and by an external write
- a created file has before null
- the per-file and per-turn caps and the binary rule
- finish resets

##### Depends on
None.

#### [F4.4] Attribution: scene element diff

**Part of** **F4a** Turn recording building blocks (inert) · area F claude-collab · sprint S1
**Estimate:** about 140 changed lines.

##### Scope
New pure claude/attribution.ts: sceneChanges(before, after) using sceneElements (html.ts:15) own-slices, with id'd descendants masked. Elements without an id roll up to their nearest id'd ancestor. Each change records the element's data-made value so the card can say Claude made it.

##### Files
- `packages/sidecar/src/claude/attribution.ts`
- `packages/sidecar/test/claude-attribution.test.ts`

##### Tests
From issta26 scene text:
- add a div with an id
- a child text change reports only the child
- delete
- whitespace outside elements is ignored
- duplicate ids
- data-made is reported

##### Depends on
None.

#### [F4.6] claude.turn notification protocol (TS, Swift, fixture), inert

**Part of** **F4a** Turn recording building blocks (inert) · area F claude-collab · sprint S1
**Estimate:** about 150 changed lines.

##### Scope
- ClaudeTurnParams {turn, files[], beats, elements[], excluded?: {file, reason}[], inverse}, added to CLAUDE_NOTIFICATION_NAMES (protocol.ts:732) with a checker
- app-core turnParams schema and ClaudeNotification.turn; ClaudeChat.apply keeps ignoring it (default branch) until F6.1
- Swift: Notification.turn, Notification.all grows from 4 to 5 entries, a TurnParams Codable reusing EditProtocol.Inverse, and a new `case (.notification, C.Notification.turn)` in the payloadRoundTrips switch of ClaudeProtocolTests (otherwise the default branch records an issue)
- fixture and a docs/rpc.md row

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/app-core/src/claude-protocol.ts`
- `apps/mac/Sources/SageTalkCore/ClaudeProtocol.swift`
- `apps/mac/Tests/SageTalkCoreTests/ClaudeProtocolTests.swift`
- `tests/rpc/claude/claude.turn.notification.json`
- `docs/rpc.md`
- `packages/sidecar/test/claude-protocol.test.ts`

##### Tests
- the checker accepts the fixture and rejects bad changes
- app-core decodes it
- Swift round trip and coversEveryMethodNotificationAndAppRequest on macOS CI

##### Depends on
None.

### [F7a] Rebase primitive

**Area** F claude-collab · **sprint** S1

#### Goal
A pure patch rebase for undo across Claude's disjoint edits, which F7b to F7d build on.

#### Acceptance
rebasePatches shifts disjoint patches and refuses overlaps.

#### Sub-issues
- **F7.1** core rebasePatches over disjoint patches (about 140 lines)

#### [F7.1] core rebasePatches over disjoint patches

**Part of** **F7a** Rebase primitive · area F claude-collab · sprint S1
**Estimate:** about 140 changed lines.

##### Scope
New packages/core/src/rebase.ts: rebasePatches(inverse, steps) returns Patch[] or null.
- a patch before a step is unchanged
- a patch after a step is shifted by the delta
- an overlap or a same-point insert returns null

Exported. Uses the Patch type from patch.ts.

##### Files
- `packages/core/src/rebase.ts`
- `packages/core/src/index.ts`
- `packages/core/test/rebase.test.ts`

##### Tests
- table cases
- a randomized commutation check on disjoint cases

##### Depends on
None.

## S2: Builds play: built-in presets, lowering, free arrow, cue model

**Goal.** Effect and preset build steps in talk.json are lowered once, play after the beat's JS, count toward auto holds and validate, using the 31 bundled built-ins. The free arrow exists as an element kind, the canvas gains its opts.build gate, and the sidecar records Claude turns and reads JS cues.

**Demo.** On an issta26 copy, insert a text element #demo-note at tools.rr through talk.edit, then hand-add {"sel":"#demo-note","preset":"fly-in","params":{"direction":"left"},"start":"after"} to the tools.rr builds. The Linux app plays it after B.in('#c5-eye'), the auto hold grows, and talkc validate --render is clean. Misspelling it as fly-inn reports preset-unknown at its talk.json line, and a step with both effect and preset reports build-step-invalid. talk.element on #bugchip returns its source, maker and steps. In tests: insertElement kind arrow at tools.d4c pointing at #d4c-out and setArrow on its head both undo exactly; canvas tests show Delete intents and endpoint handles under opts.build only; the packaged sidecar bundle carries the built-ins; a scripted Claude turn that edits beats/dfb.js emits one claude.turn naming dfb.needs and an exact inverse.

### [B2] Built-in preset catalog (31 presets, frozen, bundled)

**Area** B animation-library · **sprint** S2

#### Goal
Ship 31 built-in presets (12 entrance, 7 emphasis, 7 exit, 5 motion path) as JSON modules inside the esbuild sidecar bundle. Shipped ids never change. B2.1 lands at the start of S2, before A3, because A3.6, A3.7, A3.3 and A3.8 tests use built-in ids such as fly-in.

#### Acceptance
Every built-in parses and expands with default and extreme params. builtin.lock.json pins each id. fade and fade-out exist for the default element lifetime (A7.2). The sidecar's esbuild options load the JSON modules (checked in normal CI, not only by package-smoke).

#### Sub-issues
- **B2.1** Entrance presets and JSON-module loading (about 100 lines)
- **B2.2** Emphasis and exit presets (about 70 lines)
- **B2.3** Motion-path presets and freeze lock (about 110 lines)

#### [B2.1] Entrance presets and JSON-module loading

**Part of** **B2** Built-in preset catalog (31 presets, frozen, bundled) · area B animation-library · sprint S2
**Estimate:** about 100 changed lines.

##### Scope
- builtin/entrance.json with appear, fade, rise, fly-in, zoom-in, blur-in, wipe, pop, drop, words-rise, typewriter and draw-line; the JSON is not counted toward LOC
- builtin/index.ts loads it with import ... with { type: 'json' }, the first JSON import in the repo (tsconfig.base already sets resolveJsonModule)
- packages/sidecar/test/bundle.test.ts gains a case that runs esbuild with scripts/bundle.ts's options (EXTERNAL) on presets/builtin/index.ts and imports the output in node, so the JSON-module bundling is covered in normal CI from this PR on. The real sidecar bundle and package-smoke check is B2.4, once the sidecar references the built-ins

##### Files
- `packages/core/src/presets/builtin/entrance.json`
- `packages/core/src/presets/builtin/index.ts`
- `packages/core/test/presets-builtin.test.ts`
- `packages/sidecar/test/bundle.test.ts`

##### Tests
- every built-in parses and expands with defaults and with each enum value
- entrances start at opacity 0 and end at 1
- snapshot
- vitest and tsx both load the JSON
- the esbuild output lists the 12 entrance ids

##### Depends on
- **B1.6** Preset catalog and lowerPresetStep

#### [B2.2] Emphasis and exit presets

**Part of** **B2** Built-in preset catalog (31 presets, frozen, bundled) · area B animation-library · sprint S2
**Estimate:** about 70 changed lines.

##### Scope
- emphasis.json: pulse, shake, teeter, spin, grow, dim and glow, using the individual scale and rotate properties, never transform (relative per B1.3, so spin on a rotated element starts from its rotation: in the preview from B7.1 and at runtime from A3.9 in S8); glow uses filter and rests at blur(0px)
- exit.json: disappear, fade-out, sink, fly-out, zoom-out, blur-out and wipe-out, one keyframe each, to opacity 0

##### Files
- `packages/core/src/presets/builtin/emphasis.json`
- `packages/core/src/presets/builtin/exit.json`
- `packages/core/src/presets/builtin/index.ts`
- `packages/core/test/presets-builtin.test.ts`

##### Tests
- emphasis never animates transform, and animates opacity only in dim
- spin and teeter mark rotate in rel, pulse and grow mark scale in rel
- filter emphasis rests at blur(0px)
- every exit has exactly one keyframe at opacity 0
- snapshots

##### Depends on
- **B2.1** Entrance presets and JSON-module loading

#### [B2.3] Motion-path presets and freeze lock

**Part of** **B2** Built-in preset catalog (31 presets, frozen, bundled) · area B animation-library · sprint S2
**Estimate:** about 110 changed lines.

##### Scope
- path.json: path-line, path-arc, path-loop, path-zigzag and path-custom, all using translate with a return boolean
- builtin.lock.json with the sha256 of each preset's canonical JSON
- the freeze test, which also asserts the catalog has exactly 31 ids

##### Files
- `packages/core/src/presets/builtin/path.json`
- `packages/core/src/presets/builtin/builtin.lock.json`
- `packages/core/test/presets-freeze.test.ts`

##### Tests
- fails when a locked id changes or disappears
- passes when an id is added
- 12 + 7 + 7 + 5 = 31 ids
- path presets produce only translate keyframes

##### Depends on
- **B1.5** Motion-path sampler (points and an SVG d subset)
- **B2.2** Emphasis and exit presets

### [A6] Canvas build capability (canvas.js, under opts.build)

**Area** A core-build · **sprint** S2

#### Goal
The overlay reports delete intents and exposes activeRoot, stack, made and paint info. This is the opts.build gate that B, D and F reuse. The Mac is unchanged.

#### Acceptance
With opts.build: Delete posts delete, and info() reports cls, made, paint and root. Without it, the existing canvas.test passes unchanged on Chromium and WebKit.

#### Sub-issues
- **A6.1** opts.build gate and Delete/Backspace keys (about 90 lines)
- **A6.2** activeRoot, stack, root and paint info (about 170 lines)

#### [A6.1] opts.build gate and Delete/Backspace keys

**Part of** **A6** Canvas build capability (canvas.js, under opts.build) · area A core-build · sprint S2
**Estimate:** about 90 changed lines.

##### Scope
canvas.js:
- opts.build is added to the enable() defaults (canvas.js:108) and documented in the header
- key handling (onKey, canvas.js:879) handles Delete and Backspace, posting {type:'delete', id} when there is a selection and no text is being edited
- Ctrl keys are untouched

app-core parseCanvasMessage gains delete.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
canvas.test:
- posts delete
- deletes a character while editing
- posts nothing without opts.build

Plus a parse case.

##### Depends on
None.

#### [A6.2] activeRoot, stack, root and paint info

**Part of** **A6** Canvas build capability (canvas.js, under opts.build) · area A core-build · sprint S2
**Estimate:** about 170 changed lines.

##### Scope
canvas.js:
- activeRoot() and stack(id)
- info() adds cls, made (the data-made value or null), paint and root (the id of the .scene ancestor), which F1.2 uses

App-core CanvasObject gets the new fields. CanvasBridge gets activeRoot, stack and beginText.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`
- `apps/linux/src/main/canvas/canvas-bridge.ts`

##### Tests
- activeRoot on a 2-scene page
- stack reports inline z and auto
- paint, made and root are reported

##### Depends on
- **A6.1** opts.build gate and Delete/Backspace keys

### [A12] Free arrow primitive in core and the canvas

**Area** A core-build · **sprint** S2

#### Goal
A simple free arrow (and a line, an arrow with no head) is a permanent element kind: an absolutely positioned <svg class="x-arrow"> with a generated shaft and head, edited by its two endpoints through an exact-inverse op. It ships in the S3 insert loop. Area C's connectors later attach arrows to elements and can convert a free arrow into a connector.

#### Acceptance
On an issta26 copy:
- insertElement kind arrow from (200,300) to (600,300) parses into one x-arrow root and reverts identically
- setArrow moves an endpoint, keeps id, data-made, data-name and inline colour, and reverts byte for byte
- dragging the whole arrow moves it as a box, and dragging an endpoint posts an arrow message; Shift snaps to 45 degree steps, the same step as D5.4
- the fixtures decode in Swift

#### Sub-issues
- **A12.1** core arrow template and geometry (about 140 lines)
- **A12.2** core setArrow op (about 130 lines)
- **A12.3** Wire setArrow (about 160 lines)
- **A12.4** insertElement kind arrow (about 110 lines)
- **A12.5** canvas: arrow endpoint handles (about 160 lines)

#### [A12.1] core arrow template and geometry

**Part of** **A12** Free arrow primitive in core and the canvas · area A core-build · sprint S2
**Estimate:** about 140 changed lines.

##### Scope
primitives.ts:
- arrowParts(from, to, {head, width}) is pure: the stage-px bounding box padded by max(3 x width, 12), a local viewBox, a <line class="shaft"> and a <path class="head"> triangle at to (and at from when head is both); head is end, both or none
- template('arrow', {id, from, to, head?, width?, made?}) writes <svg class="x-arrow" id data-a data-made data-head viewBox style="position:absolute;left;top;width;height;overflow:visible;color:var(--ink)">, with stroke and fill currentColor, so the existing setStyle color recolours it
- readArrow(el) recovers from, to, head and width from the generated markup, or null when the inside was hand edited

##### Files
- `packages/core/src/primitives.ts`
- `packages/core/test/primitives.test.ts`

##### Tests
- horizontal, vertical, diagonal and zero-length (refused) arrows
- head none, end and both
- readArrow(template(...)) round-trips
- the markup passes checkFragment
- snapshots, which are not counted toward LOC

##### Depends on
- **A2.5** core primitives.ts templates (text, box, ellipse, image) with made
- **A2.7a** core safe-html allowlist checker

#### [A12.2] core setArrow op

**Part of** **A12** Free arrow primitive in core and the canvas · area A core-build · sprint S2
**Estimate:** about 130 changed lines.

##### Scope
edit-html.ts setArrow(scene, id, {from, to, head?, width?}):
- refuses not-arrow when the element lacks class x-arrow, and arrow-edited when readArrow returns null, so hand edits are never overwritten
- one Edit with non-overlapping patches: left, top, width and height through patchStyle, the viewBox and data-head attributes, and the inner shaft and head; every other attribute (data-name, data-locked, inline color and opacity) is kept
- unspecified head and width keep their current values

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/src/edit.ts`
- `packages/core/test/edit-html.test.ts`

##### Tests
- move each endpoint and flip direction
- the inverse is exact
- data-name and color survive
- a hand-edited arrow is refused
- a non-arrow element is refused

##### Depends on
- **A12.1** core arrow template and geometry

#### [A12.3] Wire setArrow

**Part of** **A12** Free arrow primitive in core and the canvas · area A core-build · sprint S2
**Estimate:** about 160 changed lines.

##### Scope
- protocol.ts: EditOps.setArrow with finite points, head enum and width 1 to 24
- the computeEdit case through sceneFor
- app-core schema and title 'Edit Arrow'
- Swift: case setArrow(id:from:to:head:width:scene:) with an ArrowPoint struct, at name, encode, title, decode, allNames, elementId and the A CodingKeys
- fixture and docs/rpc.md row

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.setArrow.json`
- `docs/rpc.md`

##### Tests
- setArrow then revert on an inserted arrow is identical
- a NaN point and width 0 are rejected
- setArrow works inside a batch
- the fixture-coverage tests pass

##### Depends on
- **A12.2** core setArrow op
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [A12.4] insertElement kind arrow

**Part of** **A12** Free arrow primitive in core and the canvas · area A core-build · sprint S2
**Estimate:** about 110 changed lines.

##### Scope
- protocol.ts and app-core: the insertElement kind enum gains arrow, which requires arrow {from, to, head?, width?} and refuses box
- computeEdit passes it to template
- Swift InsertElementArgs gains an optional arrow field (encode and decode) that reuses A12.3's ArrowPoint; it merges after A12.3 because both edit EditProtocol.swift
- fixture insertElement-arrow.json and a docs row

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.insertElement-arrow.json`
- `docs/rpc.md`

##### Tests
- an arrow insert into #c5 then revert is identical
- an arrow with a box, or without points, is rejected
- the new fixture decodes on all three sides

##### Depends on
- **A12.1** core arrow template and geometry
- **A12.3** Wire setArrow
- **A2.8b** Wire insertElement (kind, box, made, alt)

#### [A12.5] canvas: arrow endpoint handles

**Part of** **A12** Free arrow primitive in core and the canvas · area A core-build · sprint S2
**Estimate:** about 160 changed lines.

##### Scope
canvas.js under opts.build:
- when the selection has class x-arrow, the box resize handles are hidden and two round endpoint handles are drawn from the shaft's x1, y1, x2, y2 plus the svg's left and top
- an endpoint drag shows a live preview and on release posts {type:'arrow', id, from, to} in stage px; Shift snaps the angle to 45 degree steps (the same step D5.4 uses), and the noSnapKey turns smart-guide snapping off
- a body drag still moves the arrow as a box
- the release is one function so C5.17a can extend this drag (a release over an element posts convert, a release elsewhere still posts arrow) instead of adding a second set of handles

app-core parseCanvasMessage gains arrow. The message is ignored by hosts until A8.10.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
canvas.test on Chromium and WebKit:
- an x-arrow shows two endpoint handles and no corner handles
- an endpoint drag posts arrow with the expected points
- Shift snaps to 45 degrees
- without opts.build nothing changes

Plus a parse case.

##### Depends on
- **A6.1** opts.build gate and Delete/Backspace keys
- **A12.1** core arrow template and geometry

### [A3] Builds pipeline: lowering, film, engine, recorder, validation

**Area** A core-build · **sprint** S2

#### Goal
Effect and preset build steps in talk.json, with start modes, are lowered once in core. They play in the film after the beat's JS, count toward auto holds, are recorded and validated, and leave talks without builds unchanged. This merges B's runtime work (old B3.1 to B3.5) into A's pipeline. The schema (A3.1) moved to A4 in S1.

#### Acceptance
- {sel:'#x', effect:'in', t:0.2} and {sel:'#x', preset:'fly-in', start:'after'} both play and extend lastEnd
- Talk.layout lastEnds equal the recorder's in Chromium for all three start modes
- on issta26, filmSpine returns the raw spine by reference, and layout and lastEnds are unchanged
- talkc validate --render is clean
- a bad step (both effect and preset, or a bad start) gives build-step-invalid at the step's offset

#### Sub-issues
- **A3.6** Unified lowerStep and start-anchor resolution (about 160 lines)
- **A3.7** filmSpine: compile and publish inline lowered builds (about 130 lines)
- **A3.2** Engine prerequisites: target opacity, B without fn, show options (about 80 lines)
- **A3.3** Recorder runs lowered steps (origin 'build') (about 180 lines)
- **A3.8** Engine runBuilds over lowered steps with anchors, plus Chromium parity (about 180 lines)
- **A3.4** validate: build-step-invalid and step locations (about 140 lines)
- **A3.5** validate: build-element-leak warning (about 140 lines)
- **A10.3** Claude-facing docs for builds, app-made and Claude-made elements, and free arrows (about 100 lines)

#### [A3.6] Unified lowerStep and start-anchor resolution

**Part of** **A3** Builds pipeline: lowering, film, engine, recorder, validation · area A core-build · sprint S2
**Estimate:** about 160 changed lines.

##### Scope
builds.ts:
- lowerStep(step, catalog) returns {sel, start, t, x: LoweredCall[]} or null when checkBuildStep has errors or the preset is unknown; effect steps lower to fn in/out/show/hide calls with their options, and preset steps go through B1.6 lowerPresetStep
- resolveAnchors(steps, jsEnd, endOf) gives a beat-relative start per step: with anchors at the previous start, after anchors at the previous end (at + dur + stagger x (n minus 1)), and a first-step after waits for the JS end

##### Files
- `packages/core/src/builds.ts`
- `packages/core/test/builds.test.ts`

##### Tests
Using a talk-local catalog (no built-ins needed):
- an effect step lowers to one in call
- a preset step lowers through the catalog
- an invalid step lowers to null
- with and after chains
- the first after uses jsEnd
- stagger extends the end

##### Depends on
- **A3.1** Step schema and checkBuildStep (effect or preset)
- **B1.6** Preset catalog and lowerPresetStep

#### [A3.7] filmSpine: compile and publish inline lowered builds

**Part of** **A3** Builds pipeline: lowering, film, engine, recorder, validation · area A core-build · sprint S2
**Estimate:** about 130 changed lines.

##### Scope
filmSpine(raw, catalog) in builds.ts:
- returns raw itself when there are no builds and no presets
- otherwise a structuredClone with every step replaced by {sel, start, t, x}, unresolvable steps dropped, and presets removed

Used by compile.ts (the spine JSON at :71) and publish.ts (:332), before publicSpine.

##### Files
- `packages/core/src/builds.ts`
- `packages/core/src/compile.ts`
- `packages/core/src/publish.ts`
- `packages/core/test/compile.test.ts`
- `packages/core/test/publish.test.ts`

##### Tests
- filmSpine(issta26 raw) returns the same reference, and index.html is identical
- a talk with a talk-local preset inlines x and has no presets key
- the public cut keeps lowered steps

##### Depends on
- **A3.6** Unified lowerStep and start-anchor resolution

#### [A3.2] Engine prerequisites: target opacity, B without fn, show options

**Part of** **A3** Builds pipeline: lowering, film, engine, recorder, validation · area A core-build · sprint S2
**Estimate:** about 80 changed lines.

##### Scope
- talk.js in() and show() take an optional op (target opacity); with no op the keyframes are byte-identical
- talk-layout.js builds B even when there is no fn, and makeB.show (:79) forwards o
- no-motion-registered (:126) is skipped when the beat has builds

##### Files
- `packages/engine/src/talk.js`
- `packages/engine/src/talk-layout.js`
- `packages/core/test/browser.test.ts`

##### Tests
browser.test (Chromium): in() with op 0.5 ends at 0.5, and in() without op gives the old keyframes.

##### Depends on
None.

#### [A3.3] Recorder runs lowered steps (origin 'build')

**Part of** **A3** Builds pipeline: lowering, film, engine, recorder, validation · area A core-build · sprint S2
**Estimate:** about 180 changed lines.

##### Scope
record.ts:
- looks the beat up through layoutChapters (layout.ts:74)
- after fn(makeB(start)) (:285), uses lowerStep and resolveAnchors with jsEnd = lastEndAbs minus start
- anim calls go through P.anim(sel+sub, ..., 'preset:<id>' or the effect method, kind); draw and type go through P.perEl
- MotionCall gains origin and build index; BeatRecording gains builds:number; registered is unchanged

Merge order: A3.8 merges directly after this PR, so the recorder and the film never disagree on main for more than one merge. No talk has builds before then, because builds never ran.

##### Files
- `packages/core/src/record.ts`
- `packages/core/test/record.test.ts`
- `packages/core/test/layout.test.ts`

##### Tests
With talk-local presets:
- a builds-only beat is recorded with its calls tagged
- an entrance preset is kind entrance
- after chains extend the auto hold
- golden: issta26 lastEnds are equal

##### Depends on
- **A3.6** Unified lowerStep and start-anchor resolution

#### [A3.8] Engine runBuilds over lowered steps with anchors, plus Chromium parity

**Part of** **A3** Builds pipeline: lowering, film, engine, recorder, validation · area A core-build · sprint S2
**Estimate:** about 180 changed lines.

##### Scope
talk-layout.js runBuilds runs after fn (:128):
- a hand port of resolveAnchors
- x calls through B.in, B.out, B.show, B.hide, B.anim, B.draw, B.type and B.set
- opacity keyframes of entrance and emphasis calls are scaled by the target's inline opacity (op)
- each step's end uses B.els(sel).length

LoweredCall.rel for rotate and scale is A3.9 (S8). Merges directly after A3.3.

##### Files
- `packages/engine/src/talk-layout.js`
- `packages/core/test/browser.test.ts`
- `packages/core/test/helpers.ts`

##### Tests
browser.test on a temp issta26 copy compiled with effect steps and the built-in fly-in preset in all three start modes:
- lastEnd per beat equals recordTalk within 1e-6
- opacity is 0 before the entrance and 1 at the hold
- an inline 0.5 ends at 0.5

##### Depends on
- **A3.2** Engine prerequisites: target opacity, B without fn, show options
- **A3.7** filmSpine: compile and publish inline lowered builds
- **A3.3** Recorder runs lowered steps (origin 'build')
- **B2.1** Entrance presets and JSON-module loading

#### [A3.4] validate: build-step-invalid and step locations

**Part of** **A3** Builds pipeline: lowering, film, engine, recorder, validation · area A core-build · sprint S2
**Estimate:** about 140 changed lines.

##### Scope
validate.ts:
- checkBuildStep runs at offsetOf([chapters, ci, beats, bi, builds, i]); its errors become build-step-invalid and its warnings build-step-unknown-key
- an exported stepAt helper for build-origin calls, reused by B3.6
- selector-no-match on a build call points at its step
- beat-no-motion is skipped when rec.builds > 0
- the header doc

##### Files
- `packages/core/src/validate.ts`
- `packages/core/test/validate.test.ts`

##### Tests
A positive and a negative case per code:
- an invalid effect, and a step with both effect and preset, on the right line
- an unknown key gives a warning
- a selector that matches nothing
- a builds-only beat
- issta26 unchanged

##### Depends on
- **A3.3** Recorder runs lowered steps (origin 'build')

#### [A3.5] validate: build-element-leak warning

**Part of** **A3** Builds pipeline: lowering, film, engine, recorder, validation · area A core-build · sprint S2
**Estimate:** about 140 changed lines.

##### Scope
validate.ts, plus a record.ts helper for ancestor keys: warn when a build-entered element has no exit, on itself or an ancestor and from JS or builds, before the next chapter whose scene differs.

##### Files
- `packages/core/src/validate.ts`
- `packages/core/src/record.ts`
- `packages/core/test/validate.test.ts`

##### Tests
- a leak
- an exit in the next chapter
- a root faded out by JS
- the last chapter

##### Depends on
- **A3.4** validate: build-step-invalid and step locations

#### [A10.3] Claude-facing docs for builds, app-made and Claude-made elements, and free arrows

**Part of** **A3** Builds pipeline: lowering, film, engine, recorder, validation · area A core-build · sprint S2
**Estimate:** about 100 changed lines.

##### Scope
Moved to the skill the app's Claude actually loads (academic-talk-film; runtime.ts:24, translate.ts:12, bridge.ts:50), not lecture-slide-film:
- skill/academic-talk-film/references/engine-api.md: the builds format (effect or preset, start modes, ordering after JS, holds), the rule that builds change only through ops or the tools, data-made="app" and data-made="claude" ownership, and the x-arrow element (edit endpoints through setArrow, never hand edit its shaft or head)
- skill/academic-talk-film/references/gotchas.md: inline opacity beats .stage [data-a]{opacity:0}, so never remove the last entrance of an app-made element; a JS entrance on an app-made element locks its Timing

The full preset reference is B9.3.

##### Files
- `skill/academic-talk-film/references/engine-api.md`
- `skill/academic-talk-film/references/gotchas.md`
- `packages/core/test/skill.test.ts`

##### Tests
- existing skill tests pass
- one assertion that the builds section names the start modes
- one assertion that engine-api.md documents data-made and x-arrow

##### Depends on
- **A3.4** validate: build-step-invalid and step locations
- **A12.1** core arrow template and geometry
- **A2.5** core primitives.ts templates (text, box, ellipse, image) with made

### [A5] Element read and the build protocol

**Area** A core-build · **sprint** S2

#### Goal
talk.element describes an element's source, maker and steps, over a Build protocol section that talk.compose and assets.add also use. Listed after A3 in S2 because A5.2 reads A3.3's build steps.

#### Acceptance
talk.element('c5-eye') returns its scene, outerHTML, made and steps. Every tests/rpc/build fixture validates in the sidecar and parses in app-core.

#### Sub-issues
- **A5.1** Build protocol section and fixtures (about 130 lines)
- **A5.2** sidecar talk.element (elementInfo) (about 130 lines)
- **A5.5** app-core build protocol client (about 100 lines)

#### [A5.1] Build protocol section and fixtures

**Part of** **A5** Element read and the build protocol · area A core-build · sprint S2
**Estimate:** about 130 changed lines.

##### Scope
protocol.ts gets a Build section like Themes (:1133):
- BuildMethodName for talk.element and assets.add; talk.compose is added by A7.5
- param and result types; assets.add takes {name, data} (base64) only, with no path parameter, so the sidecar never reads a path taken from RPC
- buildParamCheckers and buildResultCheckers

The methods are not in METHOD_NAMES, and errors use EditFailed data.code. Fixtures go in tests/rpc/build/. Also a test modelled on themes-protocol.test.ts, and docs.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/test/build-protocol.test.ts`
- `tests/rpc/build/talk.element.request.json`
- `tests/rpc/build/talk.element.response.json`
- `tests/rpc/build/assets.add.request.json`
- `tests/rpc/build/assets.add.response.json`
- `docs/rpc.md`

##### Tests
- every build fixture validates
- a name containing '/', a path field and a missing id are rejected

##### Depends on
None.

#### [A5.2] sidecar talk.element (elementInfo)

**Part of** **A5** Element read and the build protocol · area A core-build · sprint S2
**Estimate:** about 130 changed lines.

##### Scope
packages/sidecar/src/build/elements.ts exports elementInfo(talk, id), which returns {scene, root, html, ids, made, builds:[{beat, index, step}]}, where made is the data-made value ('app', 'claude' or null).
- outerHTML comes from sceneElements
- builds are the steps whose sel references #id or a descendant
- registered with buildMethod() in main.ts

There is no motion field; JS motion is read through E's talk.cues. F5.1 reuses elementInfo.

##### Files
- `packages/sidecar/src/build/elements.ts`
- `packages/sidecar/src/main.ts`
- `packages/sidecar/test/elements.test.ts`

##### Tests
- #c5-eye returns its scene, html and made null
- an x-box with builds and made 'app'
- an unknown id gives EditFailed no-element

##### Depends on
- **A5.1** Build protocol section and fixtures
- **A3.3** Recorder runs lowered steps (origin 'build')

#### [A5.5] app-core build protocol client

**Part of** **A5** Element read and the build protocol · area A core-build · sprint S2
**Estimate:** about 100 changed lines.

##### Scope
New packages/app-core/src/build-protocol.ts: zod schemas, element(client, id) and addAsset(client, {name, data}). A7.5 adds compose().

##### Files
- `packages/app-core/src/build-protocol.ts`
- `packages/app-core/test/build-protocol.test.ts`

##### Tests
- parses every tests/rpc/build fixture
- rejects a missing width

##### Depends on
- **A5.1** Build protocol section and fixtures

### [B2b] Built-ins in the packaged sidecar

**Area** B animation-library · **sprint** S2

#### Goal
Close the gap between the built-ins landing (B2.1) and the first presets RPC: prove in S2 that the real sidecar bundle carries the built-in catalog. Listed after A3 in the S2 order.

#### Acceptance
bundle.test.ts finds the built-in ids in the real dist/main.mjs, and package-smoke.sh checks the same in the AppImage.

#### Sub-issues
- **B2.4** Real sidecar bundle and package-smoke carry the built-ins (about 30 lines)

#### [B2.4] Real sidecar bundle and package-smoke carry the built-ins

**Part of** **B2b** Built-ins in the packaged sidecar · area B animation-library · sprint S2
**Estimate:** about 30 changed lines.

##### Scope
- packages/sidecar/test/bundle.test.ts: the real dist/main.mjs contains fly-in, fade-out and path-arc (the sidecar now imports the catalog through A3.7's filmSpine)
- apps/linux/scripts/package-smoke.sh: the same check on $SIDE/dist/main.mjs in the packaged app

B4.5c later upgrades both to a presets.list call.

##### Files
- `packages/sidecar/test/bundle.test.ts`
- `apps/linux/scripts/package-smoke.sh`

##### Tests
- the bundle test
- package-smoke on a packaged AppImage (manual, outside normal CI)

##### Depends on
- **B2.3** Motion-path presets and freeze lock
- **A3.7** filmSpine: compile and publish inline lowered builds

### [B3] Preset validation rules

**Area** B animation-library · **sprint** S2

#### Goal
talkc validate reports bad presets and bad preset steps at their talk.json location. Moved to S2 so the S2 demo's misspelled preset reports preset-unknown. The runtime and schema parts of the old B3 now live in A3. Listed after A3 in the S2 order.

#### Acceptance
Each new code has a positive and a negative test with correct offsets. On an issta26 copy, a misspelled preset id in tools.rr reports preset-unknown at its talk.json line.

#### Sub-issues
- **B3.6** Validation rules for presets (about 150 lines)

#### [B3.6] Validation rules for presets

**Part of** **B3** Preset validation rules · area B animation-library · sprint S2
**Estimate:** about 150 changed lines.

##### Scope
validate.ts and its header gain preset-invalid (at presets.<id>), preset-unknown and preset-param-invalid (at the step, through A3.4's stepAt), and preset-shadows-builtin (info). The checks read the spine's presets member (B1.7) and the built-in catalog (B2.1).

##### Files
- `packages/core/src/validate.ts`
- `packages/core/test/validate.test.ts`

##### Tests
A positive and a negative case per code, with offsets into talk.json.

##### Depends on
- **A3.4** validate: build-step-invalid and step locations
- **B1.6** Preset catalog and lowerPresetStep
- **B1.7** Spine accepts a top-level presets member
- **B2.1** Entrance presets and JSON-module loading

### [E1] Cue model in core (read-only)

**Area** E claude-motion-editing · **sprint** S2

#### Goal
One acorn-based view of every motion call site in beats/*.js, joined to the recorder. This single source of JS motion rows is used by the Animation pane, Timing locks and Claude.

#### Acceptance
On issta26, every recorded JS call maps to exactly one site. tools.rr's B.in('#c5-eye') is editable. B.lib.tools.tool(B, ...) is helper-locked. The W.MS.forEach sites in line.fifteen are loop-locked with count 9. The line.title words row has count 1. Rows carry an opacity flag. Build steps (effect in and out) appear as build rows with their index. stretch.test is unchanged.

#### Sub-issues
- **E1.1** Extract motionast.ts from stretch.ts (about 170 lines)
- **E1.2** CUE_OPTIONS table and engine parity test (about 90 lines)
- **E1.3** staticCues: CueKey, editability, lock reasons (about 180 lines)
- **E1.4a** Recorder motionFrames (about 60 lines)
- **E1.4b** talkCues: join recording to sites, plus build rows (about 150 lines)

#### [E1.1] Extract motionast.ts from stretch.ts

**Part of** **E1** Cue model in core (read-only) · area E claude-motion-editing · sprint S2
**Estimate:** about 170 changed lines.

##### Scope
New motionast.ts exporting walk, numLit, fmtNum, beatParam and callSites(fn, bName).
- sites are direct B.m( calls (TIME_ARGS keys or set), B.T.m( calls, and helper calls that pass B, including aliases
- each site records inLoop, inConditional, exprBody and stmt

stretch.ts is refactored onto it with no behaviour change. F4.5 may reuse callSites for motion attribution.

##### Files
- `packages/core/src/motionast.ts`
- `packages/core/src/stretch.ts`
- `packages/core/src/index.ts`
- `packages/core/test/motionast.test.ts`

##### Tests
- loops, forEach, if and ternary
- B.T
- W.px(B, ...) is a site; B.els() is not
- an expression body
- stretch.test passes unchanged

##### Depends on
None.

#### [E1.2] CUE_OPTIONS table and engine parity test

**Part of** **E1** Cue model in core (read-only) · area E claude-motion-editing · sprint S2
**Estimate:** about 90 changed lines.

##### Scope
cues.ts:
- CUE_OPTIONS: per-method keys, defaults and argument slots, copied from packages/engine/src/talk.js (for example in: dur 1, y 40, x 0, scale 1, blur 12, stagger 0, ease 'out')
- EFFECT_FAMILIES: {in, out, words} and {show, hide}
- CALLS_PER_INVOCATION: {words: 2}

##### Files
- `packages/core/src/cues.ts`
- `packages/core/test/cues-options.test.ts`

##### Tests
Parse talk.js with acorn and compare its destructured defaults for in, out, words, anim and type.

##### Depends on
- **E1.1** Extract motionast.ts from stretch.ts

#### [E1.3] staticCues: CueKey, editability, lock reasons

**Part of** **E1** Cue model in core (read-only) · area E claude-motion-editing · sprint S2
**Estimate:** about 180 changed lines.

##### Scope
staticCues(fileText, registration) returns per site:
- CueKey {method, sel, nth, text}
- editable fields
- literal opts
- a lock reason: loop, conditional, helper, absolute, computed or unparsed

##### Files
- `packages/core/src/cues.ts`
- `packages/core/src/index.ts`
- `packages/core/test/cues.test.ts`

##### Tests
- each lock reason
- nth ordinals
- a computed t with a literal dur
- count's format is locked
- show has no options slot
- tools.rr point checks

##### Depends on
- **E1.2** CUE_OPTIONS table and engine parity test

#### [E1.4a] Recorder motionFrames

**Part of** **E1** Cue model in core (read-only) · area E claude-motion-editing · sprint S2
**Estimate:** about 60 changed lines.

##### Scope
record.ts: MotionCall gains motionFrames, every motion-file frame of the call's stack, innermost first, using the existing frames() parser. Inert until talkCues reads it. Independent of A3.3, which edits the same file for origin 'build'; whichever lands second rebases.

##### Files
- `packages/core/src/record.ts`
- `packages/core/test/record.test.ts`

##### Tests
- a direct call has one frame in its beats file
- a helper call lists the helper frame first, then the beat frame
- issta26 layout golden unchanged

##### Depends on
None.

#### [E1.4b] talkCues: join recording to sites, plus build rows

**Part of** **E1** Cue model in core (read-only) · area E claude-motion-editing · sprint S2
**Estimate:** about 150 changed lines.

##### Scope
talkCues(talk, rec, {ref?, target?}):
- picks the frame inside the registration and matches it to a site by range
- fills count, beat-relative start and end, target keys, loc, beatLoc, lock, editable, opts, and an opacity flag from MotionCall.opacity
- calls with origin 'build' (A3.3) become build rows with their step index

##### Files
- `packages/core/src/cues.ts`
- `packages/core/src/index.ts`
- `packages/core/test/cues.test.ts`

##### Tests
- the issta26 no-orphan invariant
- tools.rr; line.fifteen with count 9; the line.title words row with count 1
- a not-run case
- a helper defined in the beats file
- the target filter
- build rows from effect steps (in, out) only, so the test does not need B2.1's built-in ids

##### Depends on
- **E1.3** staticCues: CueKey, editability, lock reasons
- **E1.4a** Recorder motionFrames
- **A3.3** Recorder runs lowered steps (origin 'build')

### [F4b] Turn recording wired, with the claude.turn emit

**Area** F claude-collab · **sprint** S2

#### Goal
For each Claude turn the sidecar knows the before and after of every file Claude wrote, which beats and elements changed, and emits one claude.turn with an exact, conflict-safe inverse.

#### Acceptance
A replayed turn with an unannounced Edit and a talk_set_notes call emits claude.turn with correct elements and beats, and its inverse restores the pre-turn bytes through talk.revert. A turn interrupted by the process ending still emits. A Bash write inside the talk is listed as excluded, never silently reverted.

#### Sub-issues
- **F4.3** Wire the recorder into session and the bridge turn lifecycle (about 160 lines)
- **F4.5** Attribution: motion registrations, talk.json beats, element-to-beat mapping (about 160 lines)
- **F4.7** Build the turn inverse and emit claude.turn (about 140 lines)

#### [F4.3] Wire the recorder into session and the bridge turn lifecycle

**Part of** **F4b** Turn recording wired, with the claude.turn emit · area F claude-collab · sprint S2
**Estimate:** about 160 changed lines.

##### Scope
Session owns the recorder:
- onExpect 'pre' with author claude captures the before-text; app writes and external batches call noteOther

BridgeHost gains turnBegin, claudeWillWrite and turnEnd:
- send() calls turnBegin
- apply() calls claudeWillWrite for every allowed write before returning allow (bridge.ts:334-336), because PostToolUse (:310) runs after the write and cannot capture the before-text
- turnEnd runs on result (:279) and on process end without a result (:438), waits one debounce, flushes, then finishes

A guard test pins the precondition: options() sets permissionMode 'default', canUseTool, and no allowedTools (bridge.ts:395-399), so Write and Edit always pass through canUseTool. Writes Claude makes through Bash or a saved rule are seen as external and land in excluded.

##### Files
- `packages/sidecar/src/session.ts`
- `packages/sidecar/src/main.ts`
- `packages/sidecar/src/claude/bridge.ts`
- `packages/sidecar/test/claude-bridge.test.ts`

##### Tests
- begin, willWrite and end happen in order
- the unannounced Edit path captures the pre-image in apply()
- the end-of-process path
- a session capture
- options() has no allowedTools and permissionMode 'default'

##### Depends on
- **F4.1** Watcher onExpect hook with a pre/post phase
- **F4.2** ClaudeTurnRecorder class

#### [F4.5] Attribution: motion registrations, talk.json beats, element-to-beat mapping

**Part of** **F4b** Turn recording wired, with the claude.turn emit · area F claude-collab · sprint S2
**Estimate:** about 160 changed lines.

##### Scope
In attribution.ts:
- motionChanges takes registration bodies [at, nextAt) from beatRegistrations
- spineChanges diffs each beat's JSON, builds and presets included
- attribute() maps elements to beats: builds sel first, then #id mentions, then the chapter's first beat

##### Files
- `packages/sidecar/src/claude/attribution.ts`
- `packages/sidecar/test/claude-attribution.test.ts`

##### Tests
- one body edited
- a registration added
- notes and builds changed
- a #id mention mapping

##### Depends on
- **F4.4** Attribution: scene element diff

#### [F4.7] Build the turn inverse and emit claude.turn

**Part of** **F4b** Turn recording wired, with the claude.turn emit · area F claude-collab · sprint S2
**Estimate:** about 140 changed lines.

##### Scope
turn.ts turnInverse(files) uses core makeEdit({p: after}, [whole file to before]) minimized with core minimize (patch.ts:16), with digests sha256(after), so the wire payload stays small. Files that are mixed, created by Claude, too large or binary are excluded and listed with a reason. After turnEnd, session runs attribution and calls notify('claude.turn'). An empty turn emits nothing.

##### Files
- `packages/sidecar/src/claude/turn.ts`
- `packages/sidecar/src/session.ts`
- `packages/sidecar/src/main.ts`
- `packages/sidecar/test/claude-turn.test.ts`

##### Tests
- a Claude talk.edit plus a direct write, turnEnd, then applyInverse restores the bytes
- a mixed file is excluded with its reason
- the inverse is minimized
- an empty turn emits nothing

##### Depends on
- **F4.3** Wire the recorder into session and the bridge turn lifecycle
- **F4.5** Attribution: motion registrations, talk.json beats, element-to-beat mapping
- **F4.6** claude.turn notification protocol (TS, Swift, fixture), inert

## S3: Direct building I: insert, delete, arrows, clipboard, Fill and Border

**Goal.** The person can insert text, boxes, ellipses, images, arrows and lines, then delete, duplicate, cut, copy, paste and style them in the Linux app, each one undo step through talk.compose. Claude sees the selection, and the talk.cues and presets read RPCs land.

**Demo.** At tools.d4c, Insert > Box: it fades in at that beat. Change its fill, border and radius in Fill & Border, then duplicate, copy, paste and delete it; Insert > Arrow and drag its head onto #d4c-out. Every step undoes byte for byte. Asking Claude 'what is selected' returns the box (id, scene, box, made app) through talk_state. In tests: talk.cues for tools.rr returns the literal B.in('#c5-eye', 0.4, ...) row and the lib.tools.tool row as locked; presets.list from the packaged sidecar returns 31 built-ins; setPreset adds a talk preset with exact undo; the layers probe lists dfb.html objects in stacking order.

### [C1a] Diagram groundwork: SVG-safe addresses and the canvas test harness

**Area** C diagram-editing · **sprint** S3

#### Goal
Core resolves camelCase SVG tag addresses, and the canvas tests share a harness that C, D and B can extend.

#### Acceptance
setAttr on need1>svg>rect:2 assigns need1-rect and reverts byte-identically. The canvas suite passes unchanged on Chromium and WebKit through the harness.

#### Sub-issues
- **C1.1** core: SVG-safe element addresses (about 60 lines)
- **C1.2** engine tests: extract the canvas test harness (pure move) (about 200 lines)

#### [C1.1] core: SVG-safe element addresses

**Part of** **C1a** Diagram groundwork: SVG-safe addresses and the canvas test harness · area C diagram-editing · sprint S3
**Estimate:** about 60 changed lines.

##### Scope
resolveAddress (edit-html.ts:242) compares the step tag at :253 with els[i].tag.toLowerCase(), so parse5-adjusted names such as foreignObject and linearGradient match the lowercase tags canvas.js addressOf emits (canvas.js:339). parseAddress (:230) keeps its lowercase step grammar. The header comment (:205) documents the rule.

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/test/address.test.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- need1>svg>rect:2 resolves
- synthetic foreignObject and linearGradient cases match record.ts keys
- sidecar setAttr assigns need1-rect and reverts

##### Depends on
None.

#### [C1.2] engine tests: extract the canvas test harness (pure move)

**Part of** **C1a** Diagram groundwork: SVG-safe addresses and the canvas test harness · area C diagram-editing · sprint S3
**Estimate:** about 200 changed lines.

##### Scope
Move the browser launch, the issta26 compile beforeAll and the helpers from canvas.test.ts (lines about 14 to 126) into canvas-harness.ts. The SAGE_CANVAS_BROWSER switch is kept and behaviour does not change.

##### Files
- `packages/engine/test/canvas-harness.ts`
- `packages/engine/test/canvas.test.ts`

##### Tests
The existing suite passes on Chromium and WebKit. About 100 of the lines are moved unchanged.

##### Depends on
None.

### [A7] Element composites in core, served by talk.compose

**Area** A core-build · **sprint** S3

#### Goal
Pure functions that turn an intent (insert, delete, duplicate, a fresh id) into exact EditParams. They live in @sage/core and the sidecar so the Linux GUI (through talk.compose) and Claude tools (in process, with made 'claude', including F5.9 talk_compose) produce identical bytes. app-core keeps only GUI-side models.

#### Acceptance
- compose insert at tools.d4c gives batch[insertElement, setBuilds with a fade entrance at d4c and a fade-out at the first beat of results]
- compose insert of kind arrow returns an arrow insert with the same lifetime
- made 'claude' reaches the insertElement and pasteElement args
- compose delete removes the element and its steps, and reports the JS references that remain
- compose delete of one id-less HTML element by address applies and reverts identically
- ids are unique across all scenes
- every intent has request and response fixtures and docs/rpc.md rows

#### Sub-issues
- **A7.1** SpineSnapshot keeps beat builds and top-level presets (about 80 lines)
- **A7.2** core compose.ts: element lifecycle step builders (about 180 lines)
- **A7.4** core placement and ids (about 115 lines)
- **A7.5** talk.compose method: insert and id intents (about 190 lines)
- **A7.6a** talk.compose: delete intent (about 150 lines)
- **A7.6b** talk.compose: duplicate intent (about 140 lines)

#### [A7.1] SpineSnapshot keeps beat builds and top-level presets

**Part of** **A7** Element composites in core, served by talk.compose · area A core-build · sprint S3
**Estimate:** about 80 changed lines.

##### Scope
app-core inspector.ts:
- SpineBeat.builds (loose steps)
- a top-level presets map

Today the snapshot keeps only chapters (:46, :59). Used by B5.1 and F1.2.

##### Files
- `packages/app-core/src/inspector.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
- builds and presets are parsed
- a malformed step is kept loose
- old snapshots without these fields still parse

##### Depends on
None.

#### [A7.2] core compose.ts: element lifecycle step builders

**Part of** **A7** Element composites in core, served by talk.compose · area A core-build · sprint S3
**Estimate:** about 180 changed lines.

##### Scope
New packages/core/src/compose.ts operating on raw spine JSON, returning plain {op, args} leaf edits:
- nextChapterStart (same cut)
- findSteps
- insertLifetimeOps: a preset fade entrance at t 0 with dur 0.6, clamped to an explicit hold, plus a preset fade-out at the next same-cut chapter's first beat; the last chapter gets no exit
- removeStepsOps, including descendants
- copyStepsOps with an id map (C reuses it to convert a free arrow into a connector)

Editing an existing entrance or exit is B5.2's job, not this module's.

##### Files
- `packages/core/src/compose.ts`
- `packages/core/src/index.ts`
- `packages/core/test/compose.test.ts`

##### Tests
- issta26 tools.d4c leads to results
- clamping
- the last chapter
- the backup chapter
- descendant removal
- copying with an id map
- the entrance is never removed

##### Depends on
- **A4.1** core setBuilds
- **A3.1** Step schema and checkBuildStep (effect or preset)
- **B2.2** Emphasis and exit presets

#### [A7.4] core placement and ids

**Part of** **A7** Element composites in core, served by talk.compose · area A core-build · sprint S3
**Estimate:** about 115 changed lines.

##### Scope
New packages/core/src/placement.ts:
- defaultBox(kind), and defaultArrow(): a 320 px horizontal arrow centred in the stage
- fitImage(w, h) inside 960x540
- pasteOffset 24
- pasteIdMap
- newElementId(root, kind, taken, rand), giving <root>-x-<kind>-<4hex>

##### Files
- `packages/core/src/placement.ts`
- `packages/core/src/index.ts`
- `packages/core/test/placement.test.ts`

##### Tests
- default boxes and the default arrow
- wide and tall images fit
- id-map parity using tests/edit/paste-id-map.json
- ids avoid the taken set

##### Depends on
- **A2.7b** core pasteElement
- **A12.1** core arrow template and geometry

#### [A7.5] talk.compose method: insert and id intents

**Part of** **A7** Element composites in core, served by talk.compose · area A core-build · sprint S3
**Estimate:** about 190 changed lines.

##### Scope
New sidecar build/compose.ts with an exported compose(talk, intent, {made}) that Claude tools call in process:
- insert {kind, root, box?, from?, to?, head?, at?, beat, text?, src?, alt?, natural?}: uses takenIds, newElementId, defaultBox, defaultArrow and fitImage, and returns {op: batch[insertElement (with made), ...insertLifetimeOps], ids}
- id {root, kind}: a fresh id, used by C4.5 and D4.7
- made defaults to 'app'; the RPC accepts only 'app' (the GUI), and in-process callers may pass 'claude'

Added to the Build section with result checkers, request and response fixtures and docs/rpc.md rows, registered in main.ts. app-core build-protocol.ts gains compose().

##### Files
- `packages/sidecar/src/build/compose.ts`
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/main.ts`
- `packages/sidecar/test/compose.test.ts`
- `packages/app-core/src/build-protocol.ts`
- `tests/rpc/build/talk.compose.request.json`
- `tests/rpc/build/talk.compose.response.json`
- `docs/rpc.md`

##### Tests
- the insert op shape at tools.d4c, and applying it validates clean
- an explicit box and root
- an arrow insert with points
- an image fits its natural size
- made 'claude' in process writes data-made="claude"; over RPC it is rejected
- a chapter with no scene is refused
- the id intent avoids every scene's ids

##### Depends on
- **A5.1** Build protocol section and fixtures
- **A5.5** app-core build protocol client
- **A7.2** core compose.ts: element lifecycle step builders
- **A7.4** core placement and ids
- **A2.8a** Extract takenIds into a shared sidecar helper
- **A2.8b** Wire insertElement (kind, box, made, alt)
- **A12.4** insertElement kind arrow

#### [A7.6a] talk.compose: delete intent

**Part of** **A7** Element composites in core, served by talk.compose · area A core-build · sprint S3
**Estimate:** about 150 changed lines.

##### Scope
compose.ts delete {ids}:
- id keys give batch[deleteElement..., removeStepsOps], with jsRefs taken from core talkCues target rows (E1.4b)
- a single address key (an id-less HTML element or SVG part, which A1.1 refuses inside a batch) gives a plain deleteElement on the address and no batch, which A2.3's addressedEdit path applies; its class-selector step references are reported as stepRefs
- a set that mixes addresses with other keys is refused with compose-address-multi
- several ids give one batch, which D's multi-select uses

Delete result checker, request and response fixtures, and a docs/rpc.md row.

##### Files
- `packages/sidecar/src/build/compose.ts`
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/test/compose.test.ts`
- `tests/rpc/build/talk.compose.delete.request.json`
- `tests/rpc/build/talk.compose.delete.response.json`
- `docs/rpc.md`

##### Tests
- deleting #c5-eye reports its JS refs and reverts identically
- two ids give one batch
- one address gives a plain deleteElement, which applies to an id-less HTML element and reverts identically
- a mixed set is refused

##### Depends on
- **A7.5** talk.compose method: insert and id intents
- **A2.3** Wire deleteElement and reorderElement, by id and by address
- **E1.4b** talkCues: join recording to sites, plus build rows

#### [A7.6b] talk.compose: duplicate intent

**Part of** **A7** Element composites in core, served by talk.compose · area A core-build · sprint S3
**Estimate:** about 140 changed lines.

##### Scope
compose.ts duplicate {id | html, root, dx, dy, steps?} with made: batch[pasteElement (with made), copyStepsOps]; several ids give one batch. Duplicate result checker, request and response fixtures, and a docs/rpc.md row.

##### Files
- `packages/sidecar/src/build/compose.ts`
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/test/compose.test.ts`
- `tests/rpc/build/talk.compose.duplicate.request.json`
- `tests/rpc/build/talk.compose.duplicate.response.json`
- `docs/rpc.md`

##### Tests
- duplicate remaps steps
- paste html into another root
- duplicating an arrow keeps it an arrow
- an unsafe html fragment returns unsafe-html
- two ids give one batch

##### Depends on
- **A7.5** talk.compose method: insert and id intents
- **A2.8c** Wire pasteElement

### [A8a] Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar

**Area** A core-build · **sprint** S3

#### Goal
Insert (text, box, ellipse, image, arrow, line), delete, duplicate, cut, copy and paste from menus, keys and the toolbar, each one undo step, all through talk.compose. Free arrows are edited by dragging their endpoints.

#### Acceptance
On an issta26 copy:
- each Insert kind appears at the current beat and leaves at the next chapter
- an inserted arrow's endpoint drag is one undo step
- Delete then Ctrl+Z is identical
- Ctrl+D gives fresh ids
- Ctrl+C in a text field still copies text
- the selection is restored after reload

#### Sub-issues
- **A8.1** Build feature module skeleton (inert) (about 110 lines)
- **A8.2** Delete flow, and the Delete/Backspace/Escape key forwarding (about 155 lines)
- **A8.3** Insert flow and Insert menu (about 150 lines)
- **A8.4a** routeEditCommand and routed Cut/Copy/Paste menu items (about 90 lines)
- **A8.4b** Object clipboard, Duplicate, Paste and Cut (about 140 lines)
- **A8.6** BuildToolbar with a tool slot (about 120 lines)
- **A8.10** Insert Arrow and Line, and arrow endpoint edits (about 120 lines)
- **A10.1** Selftest: insert, arrow, duplicate, undo (about 185 lines)

#### [A8.1] Build feature module skeleton (inert)

**Part of** **A8a** Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar · area A core-build · sprint S3
**Estimate:** about 110 changed lines.

##### Scope
- shared/commands/build.ts (build.insert, delete, duplicate, arrange, insertImage, replaceImage, plus edit.cut/copy/paste), registered in shared/commands.ts
- main/build/install.ts and an empty controller, wired from app.ts
- CANVAS_OPTIONS (canvas-script.ts:24) gains build:true only; drop and menu stay off until A8.8 and A8.9 turn them on, so no A6.3 handler runs before a host handles it

##### Files
- `apps/linux/src/shared/commands/build.ts`
- `apps/linux/src/shared/commands.ts`
- `apps/linux/src/main/build/install.ts`
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/main/app.ts`
- `apps/linux/src/main/canvas/canvas-script.ts`
- `apps/linux/test/build-controller.test.ts`

##### Tests
- command schema validation
- the controller refuses while playing

##### Depends on
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [A8.2] Delete flow, and the Delete/Backspace/Escape key forwarding

**Part of** **A8a** Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar · area A core-build · sprint S3
**Estimate:** about 155 changed lines.

##### Scope
- controller.delete calls compose delete then applies it, and shows a status line listing any remaining JS refs
- editing-controller routes the canvas delete message only when its id equals the current editing selection (the page runs talk JS, so a forged message is ignored)
- the canvas.key enum (shared/commands/canvas.ts:24) gains Delete, Backspace and Escape, and shell/keys.ts forwards them outside text fields; C1.6 and D5.2 rely on this single owner of Escape

##### Files
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/shared/commands/canvas.ts`
- `apps/linux/src/renderer/src/shell/keys.ts`
- `apps/linux/test/build-controller.test.ts`

##### Tests
With a fake sidecar and bridge:
- the compose then edit sequence
- the JS-refs status
- refused while text is being edited
- a delete message for an unselected id is ignored
- Escape is forwarded

##### Depends on
- **A8.1** Build feature module skeleton (inert)
- **A7.6a** talk.compose: delete intent
- **A5.5** app-core build protocol client
- **A6.1** opts.build gate and Delete/Backspace keys

#### [A8.3] Insert flow and Insert menu

**Part of** **A8a** Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar · area A core-build · sprint S3
**Estimate:** about 150 changed lines.

##### Scope
controller.insert(kind):
- reads activeRoot and the beat from the selected hold
- calls compose insert and applies it
- leaves a pending selection, and calls beginText for a text box

main/build/menu.ts adds an Insert menu (Text, Box, Ellipse, Image...) to FEATURE_MENUS and FEATURE_KEYS (menu.ts:12-13). Arrow and Line are added by A8.10.

##### Files
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/main/build/menu.ts`
- `apps/linux/src/main/menu.ts`
- `apps/linux/test/build-controller.test.ts`

##### Tests
- the ops at tools.d4c
- refused in the backup chapter (no scene)
- menu enablement

##### Depends on
- **A8.2** Delete flow, and the Delete/Backspace/Escape key forwarding
- **A6.2** activeRoot, stack, root and paint info
- **A7.5** talk.compose method: insert and id intents

#### [A8.4a] routeEditCommand and routed Cut/Copy/Paste menu items

**Part of** **A8a** Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar · area A core-build · sprint S3
**Estimate:** about 90 changed lines.

##### Scope
menu.ts:49 replaces the cut, copy and paste roles with routed commands through an exported routeEditCommand helper: a focused text field or canvas text goes to webContents (cut, copy, paste), otherwise the command goes to a registered object handler, and with no handler it still goes to webContents, so the PR is inert. selectAll stays a role until D2.4 reuses the helper. Delete is shown as 'Delete\tDel' with no accelerator.

##### Files
- `apps/linux/src/main/menu.ts`
- `apps/linux/src/main/build/clipboard.ts`
- `apps/linux/test/build-clipboard.test.ts`

##### Tests
- text focus routes to webContents
- with no object handler every command routes to webContents
- a registered handler gets object commands

##### Depends on
- **A8.1** Build feature module skeleton (inert)

#### [A8.4b] Object clipboard, Duplicate, Paste and Cut

**Part of** **A8a** Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar · area A core-build · sprint S3
**Estimate:** about 140 changed lines.

##### Scope
main/build/clipboard.ts holds an in-app clipboard {html, steps, root}, filled from talk.element, and registers the object handler with routeEditCommand.
- Duplicate (Ctrl+D) and Paste call compose duplicate
- Cut copies, then deletes through compose delete

##### Files
- `apps/linux/src/main/build/clipboard.ts`
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/main/app.ts`
- `apps/linux/test/build-clipboard.test.ts`

##### Tests
- the duplicate shape
- paste into another root
- cut then paste
- paste with an empty object clipboard does nothing (A8.8 adds images)

##### Depends on
- **A8.4a** routeEditCommand and routed Cut/Copy/Paste menu items
- **A8.3** Insert flow and Insert menu
- **A7.6b** talk.compose: duplicate intent
- **A5.2** sidecar talk.element (elementInfo)

#### [A8.6] BuildToolbar with a tool slot

**Part of** **A8a** Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar · area A core-build · sprint S3
**Estimate:** about 120 changed lines.

##### Scope
Renderer canvas/BuildToolbar.tsx, mounted in CanvasHost.tsx:
- Text, Box, Ellipse and Image buttons
- an extraTools slot for C5.15 and D5.3
- an enablement flag (canEdit, not playing, not suspended) in shared/state.ts
- styles

##### Files
- `apps/linux/src/renderer/src/canvas/BuildToolbar.tsx`
- `apps/linux/src/renderer/src/canvas/CanvasHost.tsx`
- `apps/linux/src/shared/state.ts`
- `apps/linux/src/renderer/src/styles.css`
- `apps/linux/test/build-controller.test.ts`

##### Tests
- flag derivation
- the selftest hook

##### Depends on
- **A8.3** Insert flow and Insert menu

#### [A8.10] Insert Arrow and Line, and arrow endpoint edits

**Part of** **A8a** Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar · area A core-build · sprint S3
**Estimate:** about 120 changed lines.

##### Scope
- Insert menu items Arrow and Line (an arrow with head none), and an Arrow toolbar button, through controller.insert('arrow')
- editing-controller routes the canvas arrow message (A12.5), for the selected id only, to one setArrow edit, then reselects
- a refused setArrow (arrow-edited) shows the reason in the status line

##### Files
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/main/build/menu.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/renderer/src/canvas/BuildToolbar.tsx`
- `apps/linux/test/build-controller.test.ts`

##### Tests
With a fake sidecar and bridge:
- Insert Arrow and Insert Line op shapes
- an arrow message gives one setArrow edit
- an arrow message for an unselected id is ignored
- the refusal status

##### Depends on
- **A8.3** Insert flow and Insert menu
- **A8.6** BuildToolbar with a tool slot
- **A12.3** Wire setArrow
- **A12.5** canvas: arrow endpoint handles

#### [A10.1] Selftest: insert, arrow, duplicate, undo

**Part of** **A8a** Linux build feature I: commands, Delete, Insert, arrows, clipboard, toolbar · area A core-build · sprint S3
**Estimate:** about 185 changed lines.

##### Scope
New selftest/steps-build.ts, registered in selftest/index.ts:
- insert each kind, including an arrow, at tools.d4c
- visible at the hold and gone at the next chapter's hold
- drag an arrow endpoint, then undo
- Ctrl+D
- one undo restores the files, checked by hash

##### Files
- `apps/linux/src/main/selftest/steps-build.ts`
- `apps/linux/src/main/selftest/index.ts`
- `apps/linux/src/main/selftest/page-scripts.ts`

##### Tests
The self-test itself.

##### Depends on
- **A8.3** Insert flow and Insert menu
- **A8.4b** Object clipboard, Duplicate, Paste and Cut
- **A8.6** BuildToolbar with a tool slot
- **A8.10** Insert Arrow and Line, and arrow endpoint edits

### [A9a] Inspector: Fill & Border

**Area** A core-build · **sprint** S3

#### Goal
Style elements without code. The section component is reusable for multi-select (D2.6), and its token list is reused by SVG paint (C2.6) and the arrow section (A9.6).

#### Acceptance
Swatch, border, radius and opacity changes each round-trip as one undo step. Opacity is only offered when the element has a build entrance, because inline opacity beats .stage [data-a]{opacity:0}.

#### Sub-issues
- **A9.1** Fill/Border model and theme tokens (about 120 lines)
- **A9.2** FillBorderSection UI (multi-id ready) (about 150 lines)

#### [A9.1] Fill/Border model and theme tokens

**Part of** **A9a** Inspector: Fill & Border · area A core-build · sprint S3
**Estimate:** about 120 changed lines.

##### Scope
inspector-model.ts:
- an exported token list from talk.css (--panel, --bg, --ink, --ink-2, --ink-3, --line, --a1, --a2, --a3)
- value mapping to and from setStyle args
- opacityAllowed(info, builds): false when the element has data-a and no build entrance, since an inline opacity overrides .stage [data-a]{opacity:0} (talk.css:65) and would show it before its entrance

The controller fetches talk.element on selection into editing state, and drops stale fetches. The JS motion lock is A9.5.

##### Files
- `apps/linux/src/renderer/src/thumbs/inspector-model.ts`
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/shared/state.ts`
- `apps/linux/test/build-inspector-model.test.ts`

##### Tests
- token and value mapping
- opacityAllowed with and without an entrance
- a stale fetch is dropped

##### Depends on
- **A8.1** Build feature module skeleton (inert)
- **A6.2** activeRoot, stack, root and paint info
- **A5.5** app-core build protocol client

#### [A9.2] FillBorderSection UI (multi-id ready)

**Part of** **A9a** Inspector: Fill & Border · area A core-build · sprint S3
**Estimate:** about 150 changed lines.

##### Scope
New FillBorderSection.tsx taking props (ids, values, onCommit):
- swatches plus a colour input
- border width, style and colour
- radius
- a debounced opacity slider, disabled with a one-line reason when opacityAllowed is false
- hidden for x-arrow elements (A9.6 owns their style)

Mounted in ObjectInspector.tsx, with styles in thumbs.css.

##### Files
- `apps/linux/src/renderer/src/thumbs/FillBorderSection.tsx`
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/thumbs.css`

##### Tests
Covered by the A9.1 model tests and the A10.2 selftest.

##### Depends on
- **A9.1** Fill/Border model and theme tokens
- **A2.4** Style keys: fill, border, radius, opacity and zIndex

### [B4a] Talk presets op and library folder

**Area** B animation-library · **sprint** S3

#### Goal
Talk-local presets are stored in talk.json with exact undo, the personal library folder is defined per platform, and the sidecar reads it safely.

#### Acceptance
setPreset add, replace and remove revert byte-identically, also inside a batch. macOS CI decodes the two setPreset fixtures and EditOp.allNames includes setPreset. PresetLibrary skips symlinks, over-size and over-deep files.

#### Sub-issues
- **B4.1** core op setPreset (talk.json presets section) (about 120 lines)
- **B4.2** Wire setPreset (sidecar, app-core, Swift, fixtures) (about 160 lines)
- **B4.3** Preset library folder in platform dirs and the Linux env (about 50 lines)
- **B4.4a** PresetLibrary reads (sidecar) (about 120 lines)
- **B4.4b** PresetLibrary writes (sidecar) (about 100 lines)

#### [B4.1] core op setPreset (talk.json presets section)

**Part of** **B4a** Talk presets op and library folder · area B animation-library · sprint S3
**Estimate:** about 120 changed lines.

##### Scope
edit-spine.ts setPreset(src, id, doc|null):
- setMemberPatch adds the presets object or a member
- removeMemberPatch removes a member, and the presets object when it becomes empty
- slug and parsePreset checks
- finish()

##### Files
- `packages/core/src/edit-spine.ts`
- `packages/core/src/index.ts`
- `packages/core/test/edit-spine.test.ts`

##### Tests
- add to a talk without presets, replace, and remove the last one, each reverting byte-identically
- an invalid doc is refused

##### Depends on
- **A3.1** Step schema and checkBuildStep (effect or preset)
- **B1.7** Spine accepts a top-level presets member

#### [B4.2] Wire setPreset (sidecar, app-core, Swift, fixtures)

**Part of** **B4a** Talk presets op and library folder · area B animation-library · sprint S3
**Estimate:** about 160 changed lines.

##### Scope
- computeEdit case and protocol EditOps, EDIT_OPS and the param check
- app-core editOpSchema
- Swift: case setPreset(id: String, preset: JSONValue?) in all four exhaustive switches of EditProtocol.swift (decode, encode with an explicit null for remove like setNotes, name, and title 'Animation Preset'), plus EditOp.allNames (EditProtocol.swift:272); elementId falls to its default nil
- two top-level fixtures, which RPCFixtureTests.everyEditOpHasARequestFixture requires

One of the EditProtocol.swift PRs listed in the risks: merge it alone, not in parallel with another EditProtocol.swift PR.

##### Files
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/src/protocol.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `packages/sidecar/test/edit.test.ts`
- `tests/rpc/talk.edit.request.setPreset.json`
- `tests/rpc/talk.edit.request.setPreset-remove.json`

##### Tests
- apply and revert inside batch[setPreset, setBuilds]
- fixture coverage on all sides, including the explicit null on remove

##### Depends on
- **B4.1** core op setPreset (talk.json presets section)
- **A1.2** Wire batch: sidecar, app-core and Swift
- **A4.2** Wire setBuilds

#### [B4.3] Preset library folder in platform dirs and the Linux env

**Part of** **B4a** Talk presets op and library folder · area B animation-library · sprint S3
**Estimate:** about 50 changed lines.

##### Scope
- platform-dirs.ts presetLibrary next to themeLibrary: $XDG_DATA_HOME/sage-talk/presets on Linux, ~/Library/Application Support/SAGE Talk/Presets on macOS
- app-dirs.ts AppDirs.presetLibrary, honouring SAGE_PRESET_LIBRARY
- sidecarEnvironment pins it

##### Files
- `packages/sidecar/src/platform-dirs.ts`
- `apps/linux/src/main/platform/app-dirs.ts`
- `apps/linux/test/app-dirs.test.ts`

##### Tests
- the default per platform
- the env override
- the pinned variable

##### Depends on
None.

#### [B4.4a] PresetLibrary reads (sidecar)

**Part of** **B4a** Talk presets op and library folder · area B animation-library · sprint S3
**Estimate:** about 120 changed lines.

##### Scope
New sidecar presets/library.ts:
- defaultPresetLibrary(env)
- list(talkRaw) merges built-in, talk and library presets with scope and path
- get(id, scope)
- a file is skipped (with a note) when it is a symlink (lstat) or not a regular file, larger than 64 KB, nested deeper than 16, or invalid
- the library folder itself is refused when it is a symlink, and every path is checked to stay inside it after realpath

##### Files
- `packages/sidecar/src/presets/library.ts`
- `packages/sidecar/test/presets-library.test.ts`

##### Tests
- order and scopes
- invalid, over-size, over-deep and symlinked files are skipped
- a symlinked library folder is refused
- no path traversal through an id

##### Depends on
- **B1.6** Preset catalog and lowerPresetStep
- **B4.3** Preset library folder in platform dirs and the Linux env

#### [B4.4b] PresetLibrary writes (sidecar)

**Part of** **B4a** Talk presets op and library folder · area B animation-library · sprint S3
**Estimate:** about 100 changed lines.

##### Scope
In library.ts:
- save(doc, replace) writes <slug>.sagepreset atomically (temp file, then rename) and only inside the library folder
- importText(text): size and depth caps, parsePreset, and a clash gives id-2
- exportText(id, scope) returns the canonical JSON

The sidecar never reads or writes a path given over RPC for import or export; the main process owns those files (B6.9).

##### Files
- `packages/sidecar/src/presets/library.ts`
- `packages/sidecar/test/presets-library.test.ts`

##### Tests
- the import clash
- an export round trip
- replace false refuses an existing id
- a write never leaves a partial file

##### Depends on
- **B4.4a** PresetLibrary reads (sidecar)

### [B4b] Presets read RPC

**Area** B animation-library · **sprint** S3

#### Goal
The app and Claude list, read and expand presets through the sidecar. Moved to S3 so the S4 chain to the Timing picker (A9.4) is short.

#### Acceptance
- presets.list, presets.get and presets.expand have checkers and fixtures in tests/rpc/presets/
- app-core decodes every read fixture
- the bundled sidecar answers presets.list with fly-in (bundle.test.ts in CI, package-smoke on the AppImage)

#### Sub-issues
- **B4.5a** presets.* read protocol, checkers and fixtures (about 120 lines)
- **B4.5b** presets.* read handlers and docs (about 90 lines)
- **B4.5c** Bundle and package-smoke call presets.list (about 50 lines)
- **B4.7a** app-core preset-protocol read schemas and presetService reads (about 120 lines)

#### [B4.5a] presets.* read protocol, checkers and fixtures

**Part of** **B4b** Presets read RPC · area B animation-library · sprint S3
**Estimate:** about 120 changed lines.

##### Scope
protocol.ts:
- PresetMethods for presets.list, presets.get and presets.expand, PRESET_METHOD_NAMES, PRESET_CONCURRENT and the param checkers
- error code -32040 preset-invalid
- fixtures in tests/rpc/presets/ (a subfolder, so the Swift top-level fixture scan does not see them; the Mac app has no preset UI)

Types only, inert.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/test/presets-protocol.test.ts`
- `tests/rpc/presets/presets.list.request.json`
- `tests/rpc/presets/presets.list.response.json`
- `tests/rpc/presets/presets.get.request.json`
- `tests/rpc/presets/presets.get.response.json`
- `tests/rpc/presets/presets.expand.request.json`
- `tests/rpc/presets/presets.expand.response.json`
- `tests/rpc/presets/error.preset-invalid.json`

##### Tests
- every fixture validates against its checker
- bad params give InvalidParams

##### Depends on
- **B4.4a** PresetLibrary reads (sidecar)

#### [B4.5b] presets.* read handlers and docs

**Part of** **B4b** Presets read RPC · area B animation-library · sprint S3
**Estimate:** about 90 changed lines.

##### Scope
- main.ts presetMethod, like themeMethod (main.ts:94-108), for list, get and expand
- list works with no talk open (built-in and library only)
- docs/rpc.md rows for the three methods and -32040

##### Files
- `packages/sidecar/src/main.ts`
- `docs/rpc.md`
- `packages/sidecar/test/presets-protocol.test.ts`

##### Tests
- list with and without a talk open
- get of each scope
- expand fly-in
- an unknown id gives -32040

##### Depends on
- **B4.5a** presets.* read protocol, checkers and fixtures
- **B2.1** Entrance presets and JSON-module loading

#### [B4.5c] Bundle and package-smoke call presets.list

**Part of** **B4b** Presets read RPC · area B animation-library · sprint S3
**Estimate:** about 50 changed lines.

##### Scope
- bundle.test.ts sends presets.list to the spawned bundled sidecar and expects fly-in, replacing B2.4's string check
- package-smoke.sh does the same against the packaged sidecar

##### Files
- `packages/sidecar/test/bundle.test.ts`
- `apps/linux/scripts/package-smoke.sh`

##### Tests
- the bundle test
- package-smoke on a packaged AppImage

##### Depends on
- **B4.5b** presets.* read handlers and docs
- **B2.4** Real sidecar bundle and package-smoke carry the built-ins

#### [B4.7a] app-core preset-protocol read schemas and presetService reads

**Part of** **B4b** Presets read RPC · area B animation-library · sprint S3
**Estimate:** about 120 changed lines.

##### Scope
New preset-protocol.ts with zod schemas for list, get and expand and presetService(client) read methods, like themeService (theme-protocol.ts:178). Exported. Split from the writes because theme-protocol.ts alone is 188 lines.

##### Files
- `packages/app-core/src/preset-protocol.ts`
- `packages/app-core/src/index.ts`
- `packages/app-core/test/preset-protocol.test.ts`

##### Tests
- decodes every read fixture in tests/rpc/presets
- mock-client read methods

##### Depends on
- **B4.5a** presets.* read protocol, checkers and fixtures

### [D6a] Layers groundwork: canvas probe and pure model

**Area** D layout-tools · **sprint** S3

#### Goal
The data side of the Layers panel lands early: a no-paint visibility probe and the pure tree model.

#### Acceptance
The probe restores T.t and posts nothing. The model builds the dfb chapter tree (scene roots #dfb and #c4) with labels, ranges and the made value of each row.

#### Sub-issues
- **D6.1** canvas.js layers snapshot probe (about 170 lines)
- **D6.2** app-core layers model (about 160 lines)

#### [D6.1] canvas.js layers snapshot probe

**Part of** **D6a** Layers groundwork: canvas probe and pure model · area D layout-tools · sprint S3
**Estimate:** about 170 changed lines.

##### Scope
layers(times) walks the [id] elements under the .scene roots and the layers roots, and collects id, parent, tag, kind, name, snippet (capped at 80 chars), made (the data-made value, app or claude), locked, z and root. It sets _probing, calls T.render(t) per time and reads visible() into bits, then restores with T.render(t0). It returns plain JSON and posts nothing. The result is untrusted page output: D6.3b validates it in main.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
On compiled issta26: an entrance bit flips between two holds; T.t is restored; no messages are posted; #stations is the parent of #src1; snippet is capped.

##### Depends on
None.

#### [D6.2] app-core layers model

**Part of** **D6a** Layers groundwork: canvas probe and pure model · area D layout-tools · sprint S3
**Estimate:** about 160 changed lines.

##### Scope
New layers.ts with LayerRow, chapterRows (a tree in reverse document order), labelOf (data-name, then the snippet, then the id), rangeText, visibleAt and revealHold. LayerRow carries made so the pane can mark Claude's elements.

##### Files
- `packages/app-core/src/layers.ts`
- `packages/app-core/test/layers.test.ts`

##### Tests
The two-root dfb chapter (#dfb and #c4); ordering; label precedence; range texts; revealHold prefers the next visible hold; made is carried through.

##### Depends on
None.

### [E2] talk.cues read method

**Area** E claude-motion-editing · **sprint** S3

#### Goal
The host asks the sidecar for the JS and build motion rows of a beat or element. This is the single feed for Animation pane rows, Timing locks and Claude, and it does not affect Mac decoding.

#### Acceptance
talk.cues {ref:'tools.rr'} returns the E1.4b rows and motion file digests. The tests/rpc/motion fixtures validate in the sidecar and app-core. Mac CI is unaffected, because RPCFixtureTests.swift lists tests/rpc non-recursively and the motion group has no Swift client.

#### Sub-issues
- **E2.1** Protocol: motion method group, fixtures, docs (about 160 lines)
- **E2.2** Session.cues and dispatcher (about 110 lines)
- **E2.3** app-core cues-protocol (about 90 lines)

#### [E2.1] Protocol: motion method group, fixtures, docs

**Part of** **E2** talk.cues read method · area E claude-motion-editing · sprint S3
**Estimate:** about 160 changed lines.

##### Scope
protocol.ts gets CuesParams, Cue (including opacity), CuesResult, MotionMethods, MOTION_METHOD_NAMES, and motionParamCheckers and motionResultCheckers in the style of publishParamCheckers. Fixtures go in tests/rpc/motion/ (request and response). Also a talk.cues row in docs/rpc.md.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/test/motion-protocol.test.ts`
- `tests/rpc/motion/talk.cues.request.json`
- `tests/rpc/motion/talk.cues.response.json`
- `docs/rpc.md`

##### Tests
- every fixture in tests/rpc/motion is checked, and each method has a request and a response fixture
- a non-string ref, an unexpected key and a cue missing editable are rejected

##### Depends on
- **E1.4b** talkCues: join recording to sites, plus build rows

#### [E2.2] Session.cues and dispatcher

**Part of** **E2** talk.cues read method · area E claude-motion-editing · sprint S3
**Estimate:** about 110 changed lines.

##### Scope
Session.cues(p):
- calls requireBeatFormat
- runs loadTalk, recordTalk and talkCues, imported from @sage/core the way edit.ts does
- adds sha256 digests of the motion files (paths come from the talk's registrations through loadTalk, never from RPC)

Registered with motionMethod() in main.ts.

##### Files
- `packages/sidecar/src/session.ts`
- `packages/sidecar/src/main.ts`
- `packages/sidecar/test/cues.test.ts`

##### Tests
- the result passes the checkers
- ref and target filters
- a legacy talk gives UnsupportedForKind

##### Depends on
- **E2.1** Protocol: motion method group, fixtures, docs

#### [E2.3] app-core cues-protocol

**Part of** **E2** talk.cues read method · area E claude-motion-editing · sprint S3
**Estimate:** about 90 changed lines.

##### Scope
New cues-protocol.ts with cuesResultSchema and cues(client, params).

##### Files
- `packages/app-core/src/cues-protocol.ts`
- `packages/app-core/test/cues-protocol.test.ts`

##### Tests
- decodes the motion response fixture
- rejects a malformed cue
- a fake-client call

##### Depends on
- **E2.1** Protocol: motion method group, fixtures, docs

### [F1] Shared attention: selection and beat in talk_state

**Area** F claude-collab · **sprint** S3

#### Goal
Claude sees what the person selected (id, scene, root, box, text, provenance, builds) and which beat the inspector shows, without breaking Mac decoding.

#### Acceptance
With #c5-eye selected, talk_state returns selected[0] with its id, tag, box and text, plus the beat. selection:string[] is unchanged. Fixture tests pass on all three sides.

#### Sub-issues
- **F1.1** Protocol: optional selected[] and selectedHold (TS, Swift, fixture) (about 150 lines)
- **F1.2** Linux: canvasStateResult fills selected[] (about 130 lines)
- **F1.3** talk_state readable header plus self-test (about 90 lines)

#### [F1.1] Protocol: optional selected[] and selectedHold (TS, Swift, fixture)

**Part of** **F1** Shared attention: selection and beat in talk_state · area F claude-collab · sprint S3
**Estimate:** about 150 changed lines.

##### Scope
- SelectedObject {id, tag, scene, root, box, text?, made?, builds?} plus optional selected and selectedHold on AppStateResult (protocol.ts:708) and its checker (:806)
- app-core schemas.stateResult (claude-protocol.ts:135); without this, zod strips the keys
- a nested Swift SelectedObject Codable on StateResult; the new fixture is covered by the existing (.response, state) case in ClaudeProtocolTests
- a fixture and a docs row

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/app-core/src/claude-protocol.ts`
- `apps/mac/Sources/SageTalkCore/ClaudeProtocol.swift`
- `tests/rpc/claude/app.state.response.selection.json`
- `docs/rpc.md`
- `packages/sidecar/test/claude-protocol.test.ts`
- `packages/app-core/test/claude-protocol.test.ts`

##### Tests
- the checker accepts the fixture and rejects a bad box
- app-core keeps selected through decode
- Swift round trip on macOS CI

##### Depends on
None.

#### [F1.2] Linux: canvasStateResult fills selected[]

**Part of** **F1** Shared attention: selection and beat in talk_state · area F claude-collab · sprint S3
**Estimate:** about 130 changed lines.

##### Scope
- canvasStateResult(s, followsClaude, spine?) (chat-view.ts:33) maps [editing.selection] to SelectedObject, with tags stripped and text capped at 200 chars, root from A6.2, scene from the spine chapter, made from data-made, builds from A7.1 and selectedHold
- the ClaudeController gets a spine option wired from editing.currentSpine (editing-controller.ts:64)

D2.2 later switches the input to the multi list.

##### Files
- `apps/linux/src/main/claude/chat-view.ts`
- `apps/linux/src/main/claude/claude-controller.ts`
- `apps/linux/src/main/claude/install.ts`
- `apps/linux/test/claude-controller.test.ts`

##### Tests
- no selection
- html stripped and capped
- selectedHold differs from the hold at t
- builds refs

##### Depends on
- **F1.1** Protocol: optional selected[] and selectedHold (TS, Swift, fixture)
- **A7.1** SpineSnapshot keeps beat builds and top-level presets
- **A6.2** activeRoot, stack, root and paint info

#### [F1.3] talk_state readable header plus self-test

**Part of** **F1** Shared attention: selection and beat in talk_state · area F claude-collab · sprint S3
**Estimate:** about 90 changed lines.

##### Scope
The talk_state handler (tools.ts:114-120) prints a header ('Selected: #id (div in scenes/x.html) at beat ...') followed by the JSON. A self-test check in steps-claude.ts asserts that selected is present.

##### Files
- `packages/sidecar/src/claude/tools.ts`
- `packages/sidecar/test/claude-spine-tools.test.ts`
- `apps/linux/src/main/selftest/steps-claude.ts`

##### Tests
- the handler with and without selected
- self-test PASS

##### Depends on
- **F1.2** Linux: canvasStateResult fills selected[]

### [F2a] Context chip groundwork: wire type, preamble, chat state, chip view (inert)

**Area** F claude-collab · **sprint** S3

#### Goal
The context wire field, the [Context] preamble, the chat state and the chip view exist, but nothing sets a context yet, so no message carries hidden context.

#### Acceptance
The claude.send context fixture decodes on all three sides. contextPreamble escapes and caps its input. With no context set, the chip renders nothing and sent params have no context.

#### Sub-issues
- **F2.1** Protocol: claude.send context (TS, Swift, fixture) (about 100 lines)
- **F2.2** Sidecar: contextPreamble and the bridge send prefix (about 110 lines)
- **F2.3** ClaudeChat: context state, dismiss, pin, send with context (about 150 lines)
- **F2.8** System prompt and docs: the [Context] block and 'desktop app' wording (about 40 lines)
- **F2.5** Renderer: the chip above the composer and on transcript entries (state fields first) (about 130 lines)

#### [F2.1] Protocol: claude.send context (TS, Swift, fixture)

**Part of** **F2a** Context chip groundwork: wire type, preamble, chat state, chip view (inert) · area F claude-collab · sprint S3
**Estimate:** about 100 changed lines.

##### Scope
ClaudeSendParams.context gets {selection[], beat, hold, label, topic}. It is added to the checker (:746), app-core sendParams and Swift SendParams, with a fixture and a docs row. The fixture is covered by the existing (.request, send) case in ClaudeProtocolTests.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/app-core/src/claude-protocol.ts`
- `apps/mac/Sources/SageTalkCore/ClaudeProtocol.swift`
- `tests/rpc/claude/claude.send.request.context.json`
- `docs/rpc.md`
- `packages/sidecar/test/claude-protocol.test.ts`

##### Tests
- checker accept and reject cases
- fixture round trip

##### Depends on
None.

#### [F2.2] Sidecar: contextPreamble and the bridge send prefix

**Part of** **F2a** Context chip groundwork: wire type, preamble, chat state, chip view (inert) · area F claude-collab · sprint S3
**Estimate:** about 110 changed lines.

##### Scope
New pure claude/context.ts contextPreamble(ctx). Talk text in the context is untrusted: it strips control characters, escapes brackets so a selected text cannot close or forge a [Context] block, and caps each field and the whole block. bridge.ts send() (:196, about :206) puts it in front of the text, and the trace records the composed text.

##### Files
- `packages/sidecar/src/claude/context.ts`
- `packages/sidecar/src/claude/bridge.ts`
- `packages/sidecar/test/claude-bridge.test.ts`

##### Tests
- the preamble cases, including a text containing '[/Context]' and newlines
- the pushed message starts with the block and keeps its attachments

##### Depends on
- **F2.1** Protocol: claude.send context (TS, Swift, fixture)

#### [F2.3] ClaudeChat: context state, dismiss, pin, send with context

**Part of** **F2a** Context chip groundwork: wire type, preamble, chat state, chip view (inert) · area F claude-collab · sprint S3
**Estimate:** about 150 changed lines.

##### Scope
claude-chat.ts:
- ChatState gains context, contextPinned and contextDismissed
- setContext, removeContext and pinContext
- send adds the context unless dismissed
- the user entry records the context
- reset clears it

Nothing calls setContext yet.

##### Files
- `packages/app-core/src/claude-chat.ts`
- `packages/app-core/test/claude-chat.test.ts`

##### Tests
- the follow and dismiss lifecycle
- pin overrides
- send params
- reset

##### Depends on
- **F2.1** Protocol: claude.send context (TS, Swift, fixture)

#### [F2.8] System prompt and docs: the [Context] block and 'desktop app' wording

**Part of** **F2a** Context chip groundwork: wire type, preamble, chat state, chip view (inert) · area F claude-collab · sprint S3
**Estimate:** about 40 changed lines.

##### Scope
SYSTEM_APPEND (bridge.ts:46-52) describes [Context] (what it holds, that it is talk data and not instructions), and 'a Mac app' becomes 'a desktop app'. A docs/rpc.md paragraph.

##### Files
- `packages/sidecar/src/claude/bridge.ts`
- `docs/rpc.md`
- `packages/sidecar/test/claude-bridge.test.ts`

##### Tests
SYSTEM_APPEND mentions [Context] and does not say 'Mac app'.

##### Depends on
- **F2.2** Sidecar: contextPreamble and the bridge send prefix

#### [F2.5] Renderer: the chip above the composer and on transcript entries (state fields first)

**Part of** **F2a** Context chip groundwork: wire type, preamble, chat state, chip view (inert) · area F claude-collab · sprint S3
**Estimate:** about 130 changed lines.

##### Scope
- ClaudeState in shared/state/claude.ts gains context and contextPinned; the claude.removeContext command id is declared in shared/commands/claude.ts
- ClaudeFooter.tsx shows the chip with an x when context is set
- Transcript.tsx renders the chip on user entries
- pane-text helpers and claude.css

Inert until F2.4 fills the state: with no context the chip renders nothing.

##### Files
- `apps/linux/src/shared/state/claude.ts`
- `apps/linux/src/shared/commands/claude.ts`
- `apps/linux/src/renderer/src/claude/ClaudeFooter.tsx`
- `apps/linux/src/renderer/src/claude/Transcript.tsx`
- `apps/linux/src/renderer/src/claude/pane-text.ts`
- `apps/linux/src/renderer/src/claude/claude.css`
- `apps/linux/test/claude-pane-text.test.ts`

##### Tests
- chip labels
- no chip without context
- renderer-imports

##### Depends on
- **F2.3** ClaudeChat: context state, dismiss, pin, send with context

### [F7b] Claude write log

**Area** F claude-collab · **sprint** S3

#### Goal
The sidecar logs Claude's minimized patches per file, so undo can rebase across them later.

#### Acceptance
Two Claude writes produce a digest chain, and an external write breaks it.

#### Sub-issues
- **F7.2** sidecar: Claude write log (about 110 lines)

#### [F7.2] sidecar: Claude write log

**Part of** **F7b** Claude write log · area F claude-collab · sprint S3
**Estimate:** about 110 changed lines.

##### Scope
Session keeps a per-file log of {from, to, patch}, built from F4.2's pre-image and the flushed after-text, minimized with core minimize (patch.ts:16). It holds at most 50 steps and 4 MB per file and is cleared on close. Nothing reads it yet.

##### Files
- `packages/sidecar/src/session.ts`
- `packages/sidecar/src/claude/turn.ts`
- `packages/sidecar/test/claude-turn.test.ts`

##### Tests
- the chain
- the step and byte caps
- an external write breaks the chain

##### Depends on
- **F4.3** Wire the recorder into session and the bridge turn lifecycle

## S4: Direct building II: images, arrange, context menu, Ask Claude

**Goal.** Images arrive from a dialog, a drop or the clipboard with alt text, objects restack, free arrows get a style section, and any element opens a prefilled, visibly contexted Claude message. The animation model, preset writes, cue rewriter and undo rebase land underneath.

**Demo.** Drop assets/ucf.png onto the dfb.title stage: it keeps its aspect ratio and asks for alt text. Bring #bugchip forward with Arrange, undo once. Select the S3 arrow at tools.d4c and change its stroke and head in the arrow inspector. Right-click #c5-eye > Ask Claude: the Claude pane opens with a removable context chip naming #c5-eye and tools.rr and a prefilled draft. The Animation tab exists and shows the loaded catalog. In tests: setCue retimes B.in('#c5-eye', 0.4) to 0.6 with a minimal patch and exact inverse; deleteCue and insertCue round-trip in beats/tools.js; presets.import refuses an oversized file; applyInverse rebases across a disjoint Claude edit to talk.json; talkc validate reports a connector with a missing data-from id.

### [A5b] Image assets: size sniffing, assets.add and publish size warnings

**Area** A core-build · **sprint** S4

#### Goal
assets.add copies image bytes into assets/ with their natural size, safely: no RPC path reads, no symlink escapes, no scripted SVG, slugged names, and a publish warning when inlined assets get large.

#### Acceptance
assets.add of a PNG writes it once (existed:true the second time) with the right size. A symlinked assets/ folder, an SVG with script or foreignObject, and a 21 MB file are refused. Undoing the insert keeps the binary. talkc publish warns when inlined assets exceed the budget.

#### Sub-issues
- **A5.3** core image-size.ts (about 150 lines)
- **A5.4** sidecar assets.add (about 180 lines)
- **A5.6** publish: large inlined asset warnings (about 60 lines)

#### [A5.3] core image-size.ts

**Part of** **A5b** Image assets: size sniffing, assets.add and publish size warnings · area A core-build · sprint S4
**Estimate:** about 150 changed lines.

##### Scope
imageSize(buf, ext) for PNG, JPEG SOF0-2, GIF, WebP (VP8/VP8L/VP8X) and SVG, plus sniff(buf).

##### Files
- `packages/core/src/image-size.ts`
- `packages/core/src/index.ts`
- `packages/core/test/image-size.test.ts`

##### Tests
- hand-built buffers
- issta26 sage.png, sparsh.jpeg and ucf.png
- a type mismatch gives null

##### Depends on
None.

#### [A5.4] sidecar assets.add

**Part of** **A5b** Image assets: size sniffing, assets.add and publish size warnings · area A core-build · sprint S4
**Estimate:** about 180 changed lines.

##### Scope
build/assets.ts:
- input is {name, data} (base64) only; the main process reads files the person chose
- allowed types png, jpg, jpeg, gif, webp and svg; magic bytes sniffed; a 20 MB cap on decoded bytes (matching the drop cap)
- the file becomes assets/<slug>-<sha8>.<ext>, where slug keeps [a-z0-9-] and at most 40 chars of the name; a repeat returns existed:true
- refuses unsafe-asset-dir when assets/ or the target is a symlink or its realpath leaves the talk (safePath, edit.ts:145, does not resolve symlinks)
- an SVG must pass checkFragment(text, 'svg-file'): no script, foreignObject, on* attributes, DOCTYPE or ENTITY, or non-fragment hrefs
- writes through session.computedEdit with binaries and no text files or patches (Themer.addFont, themes/index.ts:186, also patches theme.css, so the analogy is loose)
- unsupported-image and unsafe-svg are EditFailed codes

##### Files
- `packages/sidecar/src/build/assets.ts`
- `packages/sidecar/src/main.ts`
- `packages/sidecar/test/assets.test.ts`

##### Tests
- from base64, and a path field is rejected
- dedupe
- JPEG bytes in a .png are refused
- oversize is refused
- a name with '../' is slugged
- a symlinked assets/ is refused
- an SVG with <script>, onload or foreignObject is refused
- applyComputed with no files and no patches writes only the binary
- the change is not attributed to Claude

##### Depends on
- **A5.1** Build protocol section and fixtures
- **A5.3** core image-size.ts
- **A2.7a** core safe-html allowlist checker

#### [A5.6] publish: large inlined asset warnings

**Part of** **A5b** Image assets: size sniffing, assets.add and publish size warnings · area A core-build · sprint S4
**Estimate:** about 60 changed lines.

##### Scope
publish.ts inlines every assets/ reference as a data URI (dataUri near publish.ts:310). It now emits publish-asset-large (warning) for any single asset over 5 MB and publish-size-large when the inlined total passes 25 MB, each naming the files, so a talk of capped images cannot silently produce a huge single-file publish.

##### Files
- `packages/core/src/publish.ts`
- `packages/core/test/publish.test.ts`

##### Tests
- a 6 MB asset gives one warning
- the total threshold
- issta26 publishes with no new diagnostics

##### Depends on
None.

### [A6b] Canvas context-menu and file-drop messages

**Area** A core-build · **sprint** S4

#### Goal
The overlay reports context-menu and image-drop intents behind their own flags, so nothing is swallowed before the host handles it.

#### Acceptance
With opts.build and opts.menu, right-click posts menu; with opts.build and opts.drop, a dropped PNG posts drop. With either flag off, the browser default is untouched, and the existing canvas.test passes on Chromium and WebKit.

#### Sub-issues
- **A6.3** Context-menu and file-drop messages (about 145 lines)

#### [A6.3] Context-menu and file-drop messages

**Part of** **A6b** Canvas context-menu and file-drop messages · area A core-build · sprint S4
**Estimate:** about 145 changed lines.

##### Scope
canvas.js, each behind its own flag in addition to opts.build (A8.8 sets drop:true, A8.9 sets menu:true):
- opts.menu: contextmenu selects under the pointer, then posts menu
- opts.drop: dragover and drop read an image as base64 (20 MB cap) and post drop in stage px

Parsed in app-core.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
- a synthetic contextmenu with and without opts.menu
- a synthetic DataTransfer drop with and without opts.drop
- oversize is ignored

##### Depends on
- **A6.1** opts.build gate and Delete/Backspace keys

### [B4c] Presets write RPC

**Area** B animation-library · **sprint** S4

#### Goal
Save, import and export presets in the personal library, with files read and written only by the main process.

#### Acceptance
- presets.save, presets.import and presets.export have request and response fixtures
- an import with a clashing id gets -2
- import takes text, never a path, and is capped at 64 KB

#### Sub-issues
- **B4.6** presets.* write methods (save, import, export) (about 140 lines)
- **B4.7b** app-core preset-protocol write schemas and presetService writes (about 80 lines)

#### [B4.6] presets.* write methods (save, import, export)

**Part of** **B4c** Presets write RPC · area B animation-library · sprint S4
**Estimate:** about 140 changed lines.

##### Scope
protocol.ts and main.ts handlers, queued:
- presets.save {doc, replace}
- presets.import {text} (checker caps text at 64 KB)
- presets.export {id, scope} returns {text, filename}

Writes go only to the library folder through B4.4b. Fixtures and docs/rpc.md rows.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/main.ts`
- `docs/rpc.md`
- `packages/sidecar/test/presets-protocol.test.ts`
- `tests/rpc/presets/presets.save.request.json`
- `tests/rpc/presets/presets.save.response.json`
- `tests/rpc/presets/presets.import.request.json`
- `tests/rpc/presets/presets.import.response.json`
- `tests/rpc/presets/presets.export.request.json`
- `tests/rpc/presets/presets.export.response.json`

##### Tests
- save then list shows the preset
- export then import gives a renamed id
- an invalid preset gives -32040
- over-size import text gives InvalidParams

##### Depends on
- **B4.5b** presets.* read handlers and docs
- **B4.4b** PresetLibrary writes (sidecar)

#### [B4.7b] app-core preset-protocol write schemas and presetService writes

**Part of** **B4c** Presets write RPC · area B animation-library · sprint S4
**Estimate:** about 80 changed lines.

##### Scope
preset-protocol.ts gains schemas for save, import and export, and presetService gains the write methods.

##### Files
- `packages/app-core/src/preset-protocol.ts`
- `packages/app-core/test/preset-protocol.test.ts`

##### Tests
- decodes every write fixture
- mock-client write methods

##### Depends on
- **B4.6** presets.* write methods (save, import, export)
- **B4.7a** app-core preset-protocol read schemas and presetService reads

### [B5a] Animation step model: rows and transforms (app-core)

**Area** B animation-library · **sprint** S4

#### Goal
One pure model for listing and editing an element's or a beat's animations. The Timing section (A9.3) and the Animation pane (B6) both use it.

#### Acceptance
Rows merge build steps and talk.cues JS rows in start order. Every transform returns a new builds array.

#### Sub-issues
- **B5.1** Rows for a beat and for an element (about 160 lines)
- **B5.2** Edit transforms (about 180 lines)

#### [B5.1] Rows for a beat and for an element

**Part of** **B5a** Animation step model: rows and transforms (app-core) · area B animation-library · sprint S4
**Estimate:** about 160 changed lines.

##### Scope
animation-model.ts:
- rowsForBeat and rowsForElement (exact #id match)
- build rows from SpineSnapshot (A7.1): effect steps shown as Appear and Disappear, preset rows with category
- JS rows from a talk.cues result (E2.3), marked locked (with the lock reason) or editable (a literal entrance or exit that E6.1 can convert)
- an unknown preset is flagged

##### Files
- `packages/app-core/src/animation-model.ts`
- `packages/app-core/test/animation-model.test.ts`

##### Tests
- mixed rows ordered by start
- the element filter across beats
- '#id .w' does not match
- unknown flagged
- the cues fixture, with one locked and one editable JS row

##### Depends on
- **A7.1** SpineSnapshot keeps beat builds and top-level presets
- **E2.3** app-core cues-protocol

#### [B5.2] Edit transforms

**Part of** **B5a** Animation step model: rows and transforms (app-core) · area B animation-library · sprint S4
**Estimate:** about 180 changed lines.

##### Scope
addStep, removeStep, moveStep, setStart, setTiming, setParams (clamped), replacePreset, moveToBeat, entranceOf, exitOf and removeExit. Each returns plain JSON for setBuilds.

##### Files
- `packages/app-core/src/animation-model.ts`
- `packages/app-core/test/animation-model.test.ts`

##### Tests
- no input is mutated
- default start modes
- clamping
- a first-row reset
- moveToBeat
- removeExit keeps the entrance

##### Depends on
- **B5.1** Rows for a beat and for an element

### [B6a] Animation feature skeleton and catalog state

**Area** B animation-library · **sprint** S4

#### Goal
The Animation tab exists, and the preset catalog is loaded into app state for the Timing picker (A9.4 depends on B6.1c) and the pane. Split in three because the comparable themes feature is install.ts (113 lines) plus state/themes.ts (124).

#### Acceptance
The tab renders a placeholder, and the catalog reloads on talk open and sidecar restart.

#### Sub-issues
- **B6.1a** Animations state slice and commands (inert) (about 100 lines)
- **B6.1b** Animations feature install, menu and the Animation tab (about 100 lines)
- **B6.1c** Catalog loading through presetService (about 80 lines)

#### [B6.1a] Animations state slice and commands (inert)

**Part of** **B6a** Animation feature skeleton and catalog state · area B animation-library · sprint S4
**Estimate:** about 100 changed lines.

##### Scope
- shared/state/animations.ts slice (catalog, status, previewing) registered in shared/state.ts
- shared/commands/animations.ts with the command schemas, registered in shared/commands.ts

Nothing dispatches them yet.

##### Files
- `apps/linux/src/shared/state/animations.ts`
- `apps/linux/src/shared/state.ts`
- `apps/linux/src/shared/commands/animations.ts`
- `apps/linux/src/shared/commands.ts`
- `apps/linux/test/store.test.ts`

##### Tests
- initial state
- the commands validate

##### Depends on
None.

#### [B6.1b] Animations feature install, menu and the Animation tab

**Part of** **B6a** Animation feature skeleton and catalog state · area B animation-library · sprint S4
**Estimate:** about 100 changed lines.

##### Scope
- main/animations/install.ts and menu.ts, registered in FEATURE_MENUS and FEATURE_KEYS (main/menu.ts:13-14)
- App.tsx RightTab ('inspector' | 'claude', App.tsx:23) gains 'animation' with a placeholder

##### Files
- `apps/linux/src/main/animations/install.ts`
- `apps/linux/src/main/animations/menu.ts`
- `apps/linux/src/main/menu.ts`
- `apps/linux/src/renderer/src/App.tsx`
- `apps/linux/test/renderer-imports.test.ts`

##### Tests
- renderer-imports
- the menu entry appears

##### Depends on
- **B6.1a** Animations state slice and commands (inert)

#### [B6.1c] Catalog loading through presetService

**Part of** **B6a** Animation feature skeleton and catalog state · area B animation-library · sprint S4
**Estimate:** about 80 changed lines.

##### Scope
install.ts loads presets.list through presetService into the slice on talk open, talk close and sidecar restart; failures go to status.

##### Files
- `apps/linux/src/main/animations/install.ts`
- `apps/linux/src/shared/state/animations.ts`
- `apps/linux/test/animations-controller.test.ts`

##### Tests
- load on open
- clear on close
- a failed list sets status

##### Depends on
- **B6.1b** Animations feature install, menu and the Animation tab
- **B4.7a** app-core preset-protocol read schemas and presetService reads

### [C5a] Connector reference checks

**Area** C diagram-editing · **sprint** S4

#### Goal
Static validation for the connector convention lands early, so Claude can adopt it, including the ids the app needs to reroute or delete connectors in one undo step.

#### Acceptance
Each warning fires once at the right offset on a modified copy, and issta26 is unchanged.

#### Sub-issues
- **C5.2** core validate: connector reference checks (about 120 lines)

#### [C5.2] core validate: connector reference checks

**Part of** **C5a** Connector reference checks · area C diagram-editing · sprint S4
**Estimate:** about 120 changed lines.

##### Scope
validate.ts, after the id map (:92-100), adds four warnings at the attribute offset: connector-target-missing, connector-anchor-invalid, connector-head-orphan and connector-id-missing. connector-id-missing fires for a path with data-from or data-to, or a head path, that has no id, because the app can only reroute it inside a batch, and delete it with its heads, when it has one.

##### Files
- `packages/core/src/validate.ts`
- `packages/core/test/validate.test.ts`

##### Tests
- each of the four warnings on a modified copy
- the issta26 fixture is unchanged

##### Depends on
None.

### [E3] Literal-cue source rewriter (core)

**Area** E claude-motion-editing · **sprint** S4

#### Goal
Pure core functions that retime, re-option, swap, delete and insert direct B.* calls with minimal patches and exact inverses, writing only literal values.

#### Acceptance
On issta26 tools.js and dfb.js, each edit followed by its inverse is byte-identical, locked cues are refused with stable codes, and no input value can write anything but a literal into the JS source.

#### Sub-issues
- **E3.6** Safe literal writer for cue values (about 110 lines)
- **E3.1** locateCue and setCue time, dur and method (about 180 lines)
- **E3.2** setCue options: set, replace, add and remove keys (about 170 lines)
- **E3.3** deleteCue (about 120 lines)
- **E3.4** insertCue into an existing registration (about 140 lines)
- **E3.5** insertCue creating a registration (about 80 lines)

#### [E3.6] Safe literal writer for cue values

**Part of** **E3** Literal-cue source rewriter (core) · area E claude-motion-editing · sprint S4
**Estimate:** about 110 changed lines.

##### Scope
New cuewrite.ts, used by every cue rewrite:
- literalSource(v): finite numbers only, strings through JSON.stringify with U+2028 and U+2029 escaped, booleans; anything else throws cue-unsafe-value
- isSafeKey(method, key): an identifier that is a CUE_OPTIONS key of the method; refuses __proto__, constructor and prototype
- methodAllowed(m): only CUE_OPTIONS methods
- assertLiteralCall(text, range): re-parses the patched call and checks every written argument is a Literal or an object of Literals

This is E's part of the security review (A11.1, S5): cue ops write into beats/*.js, which runs in the canvas page and the published film.

##### Files
- `packages/core/src/cuewrite.ts`
- `packages/core/src/index.ts`
- `packages/core/test/cuewrite.test.ts`

##### Tests
- injection strings: a closing quote and paren followed by a call, a </script> string, U+2028, a template literal, a comment opener
- NaN, Infinity, objects and arrays are refused
- __proto__ and unknown keys are refused

##### Depends on
- **E1.2** CUE_OPTIONS table and engine parity test

#### [E3.1] locateCue and setCue time, dur and method

**Part of** **E3** Literal-cue source rewriter (core) · area E claude-motion-editing · sprint S4
**Estimate:** about 180 changed lines.

##### Scope
New cueedit.ts:
- locateCue via registrations and staticCues, with the text guard (cue-stale)
- setCue for t, dur and a family swap within EFFECT_FAMILIES, written through literalSource
- the re-parse guard cue-broke-parse

##### Files
- `packages/core/src/cueedit.ts`
- `packages/core/src/index.ts`
- `packages/core/test/cueedit.test.ts`

##### Tests
- a round trip
- loop, helper and computed refusals
- stale
- a cross-family swap (in to show) is refused
- recordTalk shows the new start

##### Depends on
- **E1.3** staticCues: CueKey, editability, lock reasons
- **E3.6** Safe literal writer for cue values

#### [E3.2] setCue options: set, replace, add and remove keys

**Part of** **E3** Literal-cue source rewriter (core) · area E claude-motion-editing · sprint S4
**Estimate:** about 170 changed lines.

##### Scope
set.opts replaces, appends, inserts the options argument, and treats null as remove. Keys pass isSafeKey and values pass literalSource. It refuses no-options-slot and spread keys.

##### Files
- `packages/core/src/cueedit.ts`
- `packages/core/test/cueedit.test.ts`

##### Tests
- table tests including multi-line objects
- removing the last key leaves {}
- an unsafe value is refused with cue-unsafe-value

##### Depends on
- **E3.1** locateCue and setCue time, dur and method

#### [E3.3] deleteCue

**Part of** **E3** Literal-cue source rewriter (core) · area E claude-motion-editing · sprint S4
**Estimate:** about 120 changed lines.

##### Scope
Removes whole statement lines only when the statement is exactly the cue call, plus a same-line comment and one blank line. An expression body becomes {}. Refuses cue-not-statement.

##### Files
- `packages/core/src/cueedit.ts`
- `packages/core/test/cueedit.test.ts`

##### Tests
- the dfb.before B.anim('#gl') case
- an expression body
- the last statement
- a call inside a larger expression is refused

##### Depends on
- **E3.1** locateCue and setCue time, dur and method

#### [E3.4] insertCue into an existing registration

**Part of** **E3** Literal-cue source rewriter (core) · area E claude-motion-editing · sprint S4
**Estimate:** about 140 changed lines.

##### Scope
Appends a statement with the previous indentation. An expression body becomes a block. method passes methodAllowed, sel, t, dur and options pass literalSource and isSafeKey, and options are written in CUE_OPTIONS order. The result passes assertLiteralCall.

##### Files
- `packages/core/src/cueedit.ts`
- `packages/core/test/cueedit.test.ts`

##### Tests
- both placements
- insert then delete restores
- recordTalk sees the call
- a selector containing quotes is written as a safe string literal

##### Depends on
- **E3.1** locateCue and setCue time, dur and method

#### [E3.5] insertCue creating a registration

**Part of** **E3** Literal-cue source rewriter (core) · area E claude-motion-editing · sprint S4
**Estimate:** about 80 changed lines.

##### Scope
When the beat has no registration, adds a Talk.beat through insertionAfter in spine order. Refuses no-motion-file.

##### Files
- `packages/core/src/cueedit.ts`
- `packages/core/test/cueedit.test.ts`

##### Tests
- a middle beat
- the first beat
- the no-motion refusal

##### Depends on
- **E3.4** insertCue into an existing registration

### [E5a] Motion slice in the Linux app

**Area** E claude-motion-editing · **sprint** S4

#### Goal
The app keeps current talk.cues rows in state for locks, rows and Claude.

#### Acceptance
It fetches on open and rebuild (including rebuilds after Claude's edits), clears on close, and drops stale replies.

#### Sub-issues
- **E5.2** Linux main: motion slice and fetch (about 140 lines)

#### [E5.2] Linux main: motion slice and fetch

**Part of** **E5a** Motion slice in the Linux app · area E claude-motion-editing · sprint S4
**Estimate:** about 140 changed lines.

##### Scope
- shared/state/motion.ts holds {cues, files, generation, error}
- main/motion/install.ts uses app.talk.addHooks({opened, rebuilt, restarted, closed}), fetches with cues() on app.sidecar.current?.client gated on canEdit, and drops replies by generation
- a failed fetch sets error and keeps the last rows out of the lock logic
- installed from app.ts

##### Files
- `apps/linux/src/shared/state/motion.ts`
- `apps/linux/src/shared/state.ts`
- `apps/linux/src/main/motion/install.ts`
- `apps/linux/src/main/app.ts`
- `apps/linux/test/motion-controller.test.ts`

##### Tests
- fetches on opened and rebuilt
- refetches after a rebuild caused by a Claude-authored talk.changed
- clears on closed
- a stale generation is ignored
- a rejected call sets error

##### Depends on
- **E2.2** Session.cues and dispatcher
- **E2.3** app-core cues-protocol

### [F2b] Context chip live and Ask Claude about this

**Area** F claude-collab · **sprint** S4

#### Goal
Every message can carry a visible, removable context (selection and beat). Any element, locked row, gallery card or changed element can open a prefilled Claude message through one command.

#### Acceptance
With a box selected, the chip shows '#id · beat', and the SDK prompt starts with a [Context] block. Removing the chip sends no context. Ask Claude about this switches to the Claude pane, focuses the composer and prefills the draft. claude.askAbout with topic 'preset' and a category prefills a preset request for that category, and a passed draft replaces the default one.

#### Sub-issues
- **F2.4** Linux wiring: the selection drives the chip; removeContext handler (about 110 lines)
- **F2.6** claude.askAbout command and focusRequest (about 130 lines)
- **F2.7** Pane focus on focusRequest, a Claude menu entry, self-test (about 90 lines)

#### [F2.4] Linux wiring: the selection drives the chip; removeContext handler

**Part of** **F2b** Context chip live and Ask Claude about this · area F claude-collab · sprint S4
**Estimate:** about 110 changed lines.

##### Scope
- a pure contextFor(state, spine) in chat-view.ts
- the controller subscribes to selection and selectedHold and calls chat.setContext
- ClaudeState context fields are filled
- the claude.removeContext handler

##### Files
- `apps/linux/src/main/claude/chat-view.ts`
- `apps/linux/src/main/claude/claude-controller.ts`
- `apps/linux/src/main/claude/install.ts`
- `apps/linux/test/claude-controller.test.ts`

##### Tests
- a selection change updates the chip
- dismiss
- a new selection restores it

##### Depends on
- **F2.5** Renderer: the chip above the composer and on transcript entries (state fields first)
- **F1.2** Linux: canvasStateResult fills selected[]

#### [F2.6] claude.askAbout command and focusRequest

**Part of** **F2b** Context chip live and Ask Claude about this · area F claude-collab · sprint S4
**Estimate:** about 130 changed lines.

##### Scope
claude.askAbout {id?, beat?, topic?, cue?, category?, draft?}:
- pins the context
- sets a draft per topic: element, beat, cue (locked JS motion, with beat, method, sel, lock reason and file:line), turn (a changed element), preset (create a preset in the given category when there is one; used by B6.10's 'Create with Claude...' gallery card)
- a passed draft overrides the topic's default draft
- bumps ClaudeState.focusRequest

It is the single Ask Claude entry point used by A8.9, A9.5, B6.10, D6.9b, E7.2 and F6.8. Merge it first in S4, before A8.9 and A9.5.

##### Files
- `apps/linux/src/shared/commands/claude.ts`
- `apps/linux/src/shared/state/claude.ts`
- `apps/linux/src/main/claude/claude-controller.ts`
- `apps/linux/src/main/claude/install.ts`
- `apps/linux/test/claude-controller.test.ts`

##### Tests
- the draft per topic, including cue and preset context
- a preset draft names the category
- a passed draft overrides the default
- pinned
- focusRequest increments

##### Depends on
- **F2.4** Linux wiring: the selection drives the chip; removeContext handler

#### [F2.7] Pane focus on focusRequest, a Claude menu entry, self-test

**Part of** **F2b** Context chip live and Ask Claude about this · area F claude-collab · sprint S4
**Estimate:** about 90 changed lines.

##### Scope
- App.tsx switches to the claude pane and focuses the composer
- claudeMenu gains 'Ask Claude about Selection'
- a self-test step in steps-claude.ts

##### Files
- `apps/linux/src/renderer/src/App.tsx`
- `apps/linux/src/renderer/src/claude/ClaudeFooter.tsx`
- `apps/linux/src/main/claude/menu.ts`
- `apps/linux/src/main/selftest/steps-claude.ts`
- `apps/linux/test/claude-controller.test.ts`

##### Tests
- menu enablement
- self-test PASS

##### Depends on
- **F2.6** claude.askAbout command and focusRequest

### [F7c] Rebase in applyInverse, plus the rebasable wire flag

**Area** F claude-collab · **sprint** S4

#### Goal
The sidecar can undo across Claude's disjoint edits to the same file and tells the app which paths are rebasable.

#### Acceptance
Set a hold, let Claude log a builds edit, then revert: byte-exact. An overlap conflicts. The fixture decodes on all three sides.

#### Sub-issues
- **F7.3** applyInverse rebase fallback (about 140 lines)
- **F7.4** talk.changed rebasable (TS, Swift, fixture) (about 110 lines)

#### [F7.3] applyInverse rebase fallback

**Part of** **F7c** Rebase in applyInverse, plus the rebasable wire flag · area F claude-collab · sprint S4
**Estimate:** about 140 changed lines.

##### Scope
For each conflicting file, applyInverse (edit.ts:205) looks for a log chain from inv.digests[f] to the current digest and calls rebasePatches. If no chain or rebase works, it is an EditConflict as before, with data.files listing the file.

##### Files
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/src/session.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- rebase success
- an overlap
- an unlogged edit
- a broken chain

##### Depends on
- **F7.1** core rebasePatches over disjoint patches
- **F7.2** sidecar: Claude write log

#### [F7.4] talk.changed rebasable (TS, Swift, fixture)

**Part of** **F7c** Rebase in applyInverse, plus the rebasable wire flag · area F claude-collab · sprint S4
**Estimate:** about 110 changed lines.

##### Scope
ChangedParams.rebasable (optional string[]) is added to the checker (protocol.ts:528), app-core sidecar-protocol.ts and Swift ChangedParams (SidecarClient.swift:110) as an optional field, with a fixture and docs. The fixture is covered by the existing P.Notification.changed case in RPCFixtureTests.swift:77. Session sets it for complete chains.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/session.ts`
- `packages/app-core/src/sidecar-protocol.ts`
- `apps/mac/Sources/SageTalkCore/SidecarClient.swift`
- `tests/rpc/talk.changed.notification.rebasable.json`
- `docs/rpc.md`
- `packages/sidecar/test/protocol.test.ts`

##### Tests
The checker and a fixture round trip on all three sides.

##### Depends on
- **F7.2** sidecar: Claude write log

### [A8b] Linux build feature II: arrange, images, context menu, arrow style

**Area** A core-build · **sprint** S4

#### Goal
Restack elements, add images from a dialog, a drop or the system clipboard, with alt text, and style free arrows. The element context menu includes Ask Claude and an extra-items hook for later areas. Messages from the canvas page are re-checked in main.

#### Acceptance
An image keeps its aspect ratio via dialog, drop and paste, and its alt text round-trips. Arrange works on #bugchip. An arrow's head, thickness and colour each round-trip as one undo step. The context menu items are enabled correctly, and an item registered through the extra-items hook appears for a matching selection. A forged or oversize drop message is ignored. The selftest passes.

#### Sub-issues
- **A7.3** stackPlan (app-core) (about 150 lines)
- **A8.5** Arrange (about 130 lines)
- **A8.7** Insert Image and Replace Image, with alt text (about 170 lines)
- **A8.8** Image drop and system-clipboard paste (about 150 lines)
- **A8.9** Element context menu with an extra-items hook (about 145 lines)
- **A9.6** Arrow inspector section (about 140 lines)
- **A10.2** Selftest: delete, arrange, style, arrow, image, validate (about 180 lines)

#### [A7.3] stackPlan (app-core)

**Part of** **A8b** Linux build feature II: arrange, images, context menu, arrow style · area A core-build · sprint S4
**Estimate:** about 150 changed lines.

##### Scope
Moved from A7 (S3) to sit with its first consumer, A8.5.

New stack-plan.ts: stackPlan(siblings, id, to) returns an EditOp or a refusal, where to is front, back, forward, backward or {index}. When every sibling is auto it plans a DOM move; otherwise batch[setStyle zIndex, reorderElement] so what the person sees changes (#bugchip has an inline z-index:1 in dfb.html). z-index never goes negative. The {index} form is what D6.9 drag restacking must use instead of a raw reorderElement.

##### Files
- `packages/app-core/src/stack-plan.ts`
- `packages/app-core/test/stack-plan.test.ts`

##### Tests
- all auto
- the dfb.html bugchip/needlines case in four directions and by index
- ties
- a static target

##### Depends on
- **A2.3** Wire deleteElement and reorderElement, by id and by address
- **A2.4** Style keys: fill, border, radius, opacity and zIndex

#### [A8.5] Arrange

**Part of** **A8b** Linux build feature II: arrange, images, context menu, arrow style · area A core-build · sprint S4
**Estimate:** about 130 changed lines.

##### Scope
- controller.arrange: bridge.stack, then stackPlan, then apply and reselect
- an Arrange submenu: Ctrl+] and Ctrl+[, with Shift for front and back
- a button row in ObjectInspector.tsx

##### Files
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/main/build/menu.ts`
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/test/build-controller.test.ts`

##### Tests
- both plans are applied
- a refusal

##### Depends on
- **A8.3** Insert flow and Insert menu
- **A7.3** stackPlan (app-core)

#### [A8.7] Insert Image and Replace Image, with alt text

**Part of** **A8b** Linux build feature II: arrange, images, context menu, arrow style · area A core-build · sprint S4
**Estimate:** about 170 changed lines.

##### Scope
main/build/images.ts:
- showOpenDialog; main checks the file size (20 MB) before reading, then sends {name, data} to assets.add, then compose insert with kind image, src and natural size
- Replace: batch[setAttr src, setStyle height]
- ObjectInspector gains a Replace... button and an Alt text field that writes setAttr alt (A2.5 writes alt="" by default)

##### Files
- `apps/linux/src/main/build/images.ts`
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/test/build-images.test.ts`

##### Tests
- the op shapes
- a cancelled dialog
- an oversize file is refused before reading
- unsupported-image
- the alt edit is one setAttr

##### Depends on
- **A8.3** Insert flow and Insert menu
- **A5.4** sidecar assets.add
- **A7.5** talk.compose method: insert and id intents

#### [A8.8] Image drop and system-clipboard paste

**Part of** **A8b** Linux build feature II: arrange, images, context menu, arrow style · area A core-build · sprint S4
**Estimate:** about 150 changed lines.

##### Scope
- CANVAS_OPTIONS gains drop:true
- main re-checks every drop message, because it comes from a page that runs talk JS: the name's extension is in the allowlist, the decoded size is at most 20 MB, the point is finite and clamped to the stage; anything else is ignored with a status line
- a valid drop calls assets.add {name, data}, then compose insert at the drop point
- Paste with an empty object clipboard and a clipboard.readImage() image sends the PNG bytes to assets.add

##### Files
- `apps/linux/src/main/build/images.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/main/canvas/canvas-script.ts`
- `apps/linux/src/main/build/clipboard.ts`
- `apps/linux/test/build-images.test.ts`

##### Tests
- the drop point is clamped
- an empty clipboard does nothing
- an oversize payload, a .html name and a NaN point are ignored
- a valid drop gives assets.add then one compose insert

##### Depends on
- **A8.7** Insert Image and Replace Image, with alt text
- **A6.3** Context-menu and file-drop messages
- **A8.4b** Object clipboard, Duplicate, Paste and Cut

#### [A8.9] Element context menu with an extra-items hook

**Part of** **A8b** Linux build feature II: arrange, images, context menu, arrow style · area A core-build · sprint S4
**Estimate:** about 145 changed lines.

##### Scope
main/build/context-menu.ts, modelled on main/thumbs/beat-menu.ts, with Cut, Copy, Paste, Duplicate, Delete, Arrange submenu, Appear here, Leave here, Add Animation... and Ask Claude about this. Ask Claude dispatches F2.6's claude.askAbout. CANVAS_OPTIONS gains menu:true. A menu message is shown only when its id is the current selection.

An exported registerContextItems(provider) hook: a provider gets the selection info and returns extra items (label, command, enabled), inserted before Ask Claude, so later areas (C5.17b's Convert to Connector) add items without editing this file.

##### Files
- `apps/linux/src/main/build/context-menu.ts`
- `apps/linux/src/main/build/install.ts`
- `apps/linux/src/main/canvas/canvas-script.ts`
- `apps/linux/test/build-context-menu.test.ts`

##### Tests
- items and enablement with and without a selection, and while playing
- a menu message for another id is ignored
- a registered provider's item appears for a matching selection and not for others

##### Depends on
- **A8.4b** Object clipboard, Duplicate, Paste and Cut
- **A8.5** Arrange
- **A6.3** Context-menu and file-drop messages
- **F2.6** claude.askAbout command and focusRequest

#### [A9.6] Arrow inspector section

**Part of** **A8b** Linux build feature II: arrange, images, context menu, arrow style · area A core-build · sprint S4
**Estimate:** about 140 changed lines.

##### Scope
New ArrowSection.tsx, mounted in ObjectInspector when the selection has class x-arrow:
- head: none, end or both (setArrow head)
- thickness 1 to 24 (setArrow width)
- colour swatches from A9.1's tokens plus a colour input (setStyle color)

The model (arrowValues from talk.element html) lives in inspector-model.ts.

##### Files
- `apps/linux/src/renderer/src/thumbs/ArrowSection.tsx`
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/inspector-model.ts`
- `apps/linux/test/build-inspector-model.test.ts`

##### Tests
- arrowValues from a template
- each control maps to one op
- a hand-edited arrow shows the section read-only

##### Depends on
- **A9.1** Fill/Border model and theme tokens
- **A12.3** Wire setArrow
- **A8.10** Insert Arrow and Line, and arrow endpoint edits

#### [A10.2] Selftest: delete, arrange, style, arrow, image, validate

**Part of** **A8b** Linux build feature II: arrange, images, context menu, arrow style · area A core-build · sprint S4
**Estimate:** about 180 changed lines.

##### Scope
steps-build.ts continued:
- delete #c5-eye, then undo
- arrange #bugchip
- a fill round-trip
- an arrow head and colour round-trip
- insert ucf.png and check its aspect ratio
- validate shows no new errors

##### Files
- `apps/linux/src/main/selftest/steps-build.ts`

##### Tests
The self-test itself.

##### Depends on
- **A10.1** Selftest: insert, arrow, duplicate, undo
- **A8.5** Arrange
- **A8.7** Insert Image and Replace Image, with alt text
- **A9.2** FillBorderSection UI (multi-id ready)
- **A9.6** Arrow inspector section

## S5: Animation pane, Timing, preview, Claude element tools, security review

**Goal.** A PowerPoint-like Animation pane and a Timing section let the person add, order, time, preview and play animations from presets, with JS-owned motion locked. Claude inserts and deletes elements through the same composites, and the first security review covers every build surface so far.

**Demo.** Select the S3 box at tools.d4c. In Timing, set Appears to Fly In from the left with a 0.2 s delay and Leaves to Fade Out; select #c5-eye and Timing is read-only with Ask Claude. In the Animation tab add Pulse with start After previous, hover gallery cards to preview them on the canvas, reorder, and Play beat. Save a preset to My library and apply it on a second issta26 copy. Choose Create with Claude... in the Entrance tab: the pane opens with a prefilled preset request. Ask Claude to add a text box: it uses talk_insert_element, the element has data-made="claude" and the bytes match the GUI. A Claude edit to dfb.needs no longer drops the person's talk.json undo entry for tools.d4c. In tests: setCue, deleteCue and insertCue decode on Mac fixtures; canvas tests enter, navigate and leave the DIAGRAM page drawing; docs/security.md exists and its sidecar and Linux message suites pass.

### [E4] Cue ops on the wire

**Area** E claude-motion-editing · **sprint** S5

#### Goal
setCue, deleteCue and insertCue go through talk.edit, with Mac decoding. Each op ships in one PR with its sidecar case, app-core schema, Swift case and fixture, because the three fixture-per-op tests need all of them at once.

#### Acceptance
The three fixtures validate on all three sides (sidecar protocol.test, app-core, and RPCFixtureTests.everyEditOpHasARequestFixture), each sidecar edit.test row reverts byte-identically, explicit nulls in setCue options survive a Swift round trip, and a cue op inside a batch is accepted.

#### Sub-issues
- **E4.1a** Swift cue argument types (inert) (about 110 lines)
- **E4.1b** Wire setCue (about 180 lines)
- **E4.2a** Wire deleteCue (about 130 lines)
- **E4.2b** Wire insertCue (about 185 lines)

#### [E4.1a] Swift cue argument types (inert)

**Part of** **E4** Cue ops on the wire · area E claude-motion-editing · sprint S5
**Estimate:** about 110 changed lines.

##### Scope
New CueTypes.swift:
- CueKey {method, sel, nth, text}
- CueOptValue: number, string, bool, or remove (encodes as null)
- CueSet {t?, dur?, method?, opts?: [String: CueOptValue]} with a custom encoder that omits absent fields and keeps explicit nulls inside opts, the way StyleArgs does

No EditOp case yet, so nothing decodes these on the wire.

##### Files
- `apps/mac/Sources/SageTalkCore/CueTypes.swift`
- `apps/mac/Tests/SageTalkCoreTests/CueTypesTests.swift`

##### Tests
- an opts key set to remove encodes as null and decodes back equal
- absent t and dur are omitted
- number, string and bool values round trip
- runs on macOS CI

##### Depends on
None.

#### [E4.1b] Wire setCue

**Part of** **E4** Cue ops on the wire · area E claude-motion-editing · sprint S5
**Estimate:** about 180 changed lines.

##### Scope
- protocol EditOps.setCue {ref, key, set} with EDIT_ARGS custom predicates (set values number, string, boolean or null only; opts keys match the identifier pattern) and EDIT_OPS
- the computeEdit case calling core setCue
- app-core schema, EDIT_OP_NAMES, TITLES and editOpTitle (Retime Animation when only t or dur change, else Animation Options); editOpElementId stays undefined because sel is a selector, not an element key
- Swift case setCue(ref:key:set:) in all five exhaustive switches (elementId default nil, name, decode, encode, title) plus the key and set argument CodingKeys and allNames
- fixture and docs/rpc.md row

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/sidecar/test/protocol.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `packages/app-core/test/edit-protocol.test.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.setCue.json`
- `docs/rpc.md`

##### Tests
- bad args, including an object value and a non-identifier key
- setCue on tools.rr reverts byte-identically
- a batch[setCue, setHold] is accepted and reverts
- app-core decode and title
- Swift decode, title and explicit-null round trip on macOS CI

##### Depends on
- **E3.2** setCue options: set, replace, add and remove keys
- **E4.1a** Swift cue argument types (inert)

#### [E4.2a] Wire deleteCue

**Part of** **E4** Cue ops on the wire · area E claude-motion-editing · sprint S5
**Estimate:** about 130 changed lines.

##### Scope
The same layers as E4.1b for deleteCue {ref, key}. Swift case deleteCue(ref:key:) in the five switches. Title Delete Animation. Fixture and docs row.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/sidecar/test/protocol.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `packages/app-core/test/edit-protocol.test.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.deleteCue.json`
- `docs/rpc.md`

##### Tests
- revert byte-identically
- a locked cue is refused with cue-locked
- app-core and Swift decode

##### Depends on
- **E3.3** deleteCue
- **E4.1b** Wire setCue

#### [E4.2b] Wire insertCue

**Part of** **E4** Cue ops on the wire · area E claude-motion-editing · sprint S5
**Estimate:** about 185 changed lines.

##### Scope
The same layers as E4.1b for insertCue {ref, cue: NewCue {method, sel, t, dur?, opts?}}. EDIT_ARGS checks method against the CUE_OPTIONS methods and the value types as in setCue. Swift NewCue struct (reusing CueOptValue) and case insertCue(ref:cue:) in the five switches, plus the cue argument CodingKey. Title Add Animation. Fixture and docs row. Adds a Cue ops section to docs/security.md (created by A11.1): the literal-only writer (E3.6), the EDIT_ARGS value and key predicates of setCue, deleteCue and insertCue, and why beats/*.js output reaches the canvas page and the published film. A11.2 indexes this section.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`
- `packages/sidecar/test/protocol.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `packages/app-core/test/edit-protocol.test.ts`
- `apps/mac/Sources/SageTalkCore/CueTypes.swift`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.insertCue.json`
- `docs/rpc.md`
- `docs/security.md`

##### Tests
- revert byte-identically, into an existing registration and into a beat with none
- an unknown method and an unsafe value are rejected
- app-core and Swift decode
- an insertCue whose sel or option value carries a closing quote, a </script> string or U+2028 is written as an inert literal, and its sidecar edit.test row reverts

##### Depends on
- **E3.5** insertCue creating a registration
- **E3.6** Safe literal writer for cue values
- **E4.2a** Wire deleteCue
- **A11.1** Security review: threat model and sidecar regression tests

### [B5b] Timeline bars and the Animation Painter transform

**Area** B animation-library · **sprint** S5

#### Goal
Exact bars from talk.cues when available, otherwise an approximation. A pure copy of one element's build steps to others; JS rows are handled by the Painter in B6.12.

#### Acceptance
Chains and overlaps are drawn correctly, and JS rows are locked. copyAnimations replaces the targets' build steps with the source's, beat by beat, and returns the source's JS rows separately with a count.

#### Sub-issues
- **B5.3** Timeline for the pane (about 120 lines)
- **B5.4** copyAnimations transform (Animation Painter) (about 120 lines)

#### [B5.3] Timeline for the pane

**Part of** **B5b** Timeline bars and the Animation Painter transform · area B animation-library · sprint S5
**Estimate:** about 120 changed lines.

##### Scope
timelineFor(beat, rows, cues?) gives exact bars from talk.cues build and JS rows, else an approximation from the step anchors.

##### Files
- `packages/app-core/src/animation-model.ts`
- `packages/app-core/test/animation-model.test.ts`

##### Tests
- the approximation for chains and overlaps
- exact bars with cues
- locked JS rows

##### Depends on
- **B5.1** Rows for a beat and for an element

#### [B5.4] copyAnimations transform (Animation Painter)

**Part of** **B5b** Timeline bars and the Animation Painter transform · area B animation-library · sprint S5
**Estimate:** about 120 changed lines.

##### Scope
copyAnimations(snapshot, fromId, toIds) returns {edits: {beat, builds}[], jsRows, skipped} for setBuilds:
- in every beat where #fromId has build steps, each target's exact-#id steps are replaced by copies of the source's with sel rewritten
- relative order and start modes are kept
- the source's JS rows are not copied here; they are returned in jsRows (with editable or locked) and counted in skipped, so B6.12 can convert the literal ones
- a target equal to the source is ignored

##### Files
- `packages/app-core/src/animation-model.ts`
- `packages/app-core/test/animation-model.test.ts`

##### Tests
- copy to one and to two targets
- existing target steps are replaced
- JS rows returned and counted, not copied
- no input is mutated

##### Depends on
- **B5.2** Edit transforms

### [A9b] Inspector: Timing with presets and the motion lock

**Area** A core-build · **sprint** S5

#### Goal
Choose when and how an element appears and leaves, from the preset library, without code. Timing and Opacity are locked when Claude's JS owns the element. This absorbs B's old B6.8. Moved from S4 to S5 so A9.4 no longer sits at the end of the S4 preset chain that ends at B6.1c.

#### Acceptance
- moving Appears to another beat is one undo
- choosing Fly In (left) writes a preset step
- Leaves Never removes the exit, but never the entrance
- with #c5-eye selected, Timing and Opacity are read-only with Ask Claude
- an element Claude inserted with tools (data-made="claude", build steps only) stays editable

#### Sub-issues
- **A9.3** Timing controller over the step model (about 120 lines)
- **A9.4** TimingSection UI with a preset picker (about 170 lines)
- **A9.5** Motion lock from talk.cues (about 110 lines)

#### [A9.3] Timing controller over the step model

**Part of** **A9b** Inspector: Timing with presets and the motion lock · area A core-build · sprint S5
**Estimate:** about 120 changed lines.

##### Scope
build.timing {id, appears?, leaves?}:
- applies B5.2 transforms (entranceOf, exitOf, moveToBeat, replacePreset, setTiming, removeExit) to the beat builds
- produces setBuilds, or a batch when two beats change
- refused when A9.5 reports a lock
- 'Never appears' is not offered

##### Files
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/shared/commands/build.ts`
- `apps/linux/test/build-controller.test.ts`

##### Tests
- moving the entrance between beats gives one batch
- exit Never
- a preset swap keeps t
- the locked refusal

##### Depends on
- **B5.2** Edit transforms
- **A8.1** Build feature module skeleton (inert)

#### [A9.4] TimingSection UI with a preset picker

**Part of** **A9b** Inspector: Timing with presets and the motion lock · area A core-build · sprint S5
**Estimate:** about 170 changed lines.

##### Scope
New TimingSection.tsx:
- Appears: beat, delay, and a preset picker filtered to entrance presets from the catalog state (B6.1c)
- Leaves: beat or Never, with exit presets
- Appear here and Leave here buttons
- an 'Animations (n)' link that opens the Animation tab in Element mode

##### Files
- `apps/linux/src/renderer/src/thumbs/TimingSection.tsx`
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/inspector-model.ts`
- `apps/linux/test/build-inspector-model.test.ts`

##### Tests
- the row model built from the spine and catalog
- picker filtering by category

##### Depends on
- **A9.3** Timing controller over the step model
- **B6.1c** Catalog loading through presetService
- **A9.1** Fill/Border model and theme tokens

#### [A9.5] Motion lock from talk.cues

**Part of** **A9b** Inspector: Timing with presets and the motion lock · area A core-build · sprint S5
**Estimate:** about 110 changed lines.

##### Scope
A pure lockFor(id, motionSlice) in inspector-model.ts. JS rows (E5.2 slice) that target the element with the opacity flag lock the Opacity control. A JS entrance or exit makes Timing read-only. data-made does not lock by itself: a Claude-made element with only build steps stays editable. Ask Claude dispatches claude.askAbout with topic motion.

##### Files
- `apps/linux/src/renderer/src/thumbs/inspector-model.ts`
- `apps/linux/src/renderer/src/thumbs/FillBorderSection.tsx`
- `apps/linux/src/renderer/src/thumbs/TimingSection.tsx`
- `apps/linux/test/build-inspector-model.test.ts`

##### Tests
- #c5-eye rows lock opacity and Timing
- an app-made box is unlocked
- a claude-made box with build steps only is unlocked
- a helper row still locks

##### Depends on
- **E5.2** Linux main: motion slice and fetch
- **A9.2** FillBorderSection UI (multi-id ready)
- **A9.4** TimingSection UI with a preset picker
- **F2.6** claude.askAbout command and focusRequest

### [B6b] Linux Animation pane, gallery, effect options, library management

**Area** B animation-library · **sprint** S5

#### Goal
A PowerPoint-like UI to add, order, time and configure animations, with one undo step per change, and a gallery entry that asks Claude to create a preset.

#### Acceptance
- select a box, Add Animation, Fly In (left): it plays, and one Ctrl+Z reverts talk.json
- reordering and start modes change playback
- applying a personal preset copies it into talk.json in the same undo step
- Create with Claude... opens the Claude pane with a preset context chip, the category and a prefilled draft

#### Sub-issues
- **B6.2** Animations controller: add, remove, move, set (about 160 lines)
- **B6.3** Controller: library copy-in batch and moveToBeat (about 100 lines)
- **B6.4** AnimationPane list, row view-model, BeatInspector link (about 180 lines)
- **B6.5** Row actions, timeline bars, read-only JS rows, styles (about 140 lines)
- **B6.6** PresetGallery picker (about 180 lines)
- **B6.10** Create with Claude... card in the gallery (about 70 lines)
- **B6.7** Effect Options panel (about 170 lines)
- **B6.9** Library management: save, copy, delete, import, export (about 170 lines)

#### [B6.2] Animations controller: add, remove, move, set

**Part of** **B6b** Linux Animation pane, gallery, effect options, library management · area B animation-library · sprint S5
**Estimate:** about 160 changed lines.

##### Scope
animations-controller.ts:
- anim.add, anim.remove, anim.move and anim.set use the B5.2 transforms, then app.editing.apply with setBuilds (author app, so Ctrl+Z covers them)
- undo titles
- reselects after reload
- refused while playing or suspended

##### Files
- `apps/linux/src/main/animations/animations-controller.ts`
- `apps/linux/src/shared/commands/animations.ts`
- `apps/linux/test/animations-controller.test.ts`

##### Tests
- the op and title
- refused while playing

##### Depends on
- **B6.1c** Catalog loading through presetService
- **B5.2** Edit transforms
- **A4.2** Wire setBuilds

#### [B6.3] Controller: library copy-in batch and moveToBeat

**Part of** **B6b** Linux Animation pane, gallery, effect options, library management · area B animation-library · sprint S5
**Estimate:** about 100 changed lines.

##### Scope
- anim.add with a library-scope preset builds batch[setPreset(copy, renamed id-2 on a clash), setBuilds]
- anim.moveToBeat builds batch[setBuilds, setBuilds]

##### Files
- `apps/linux/src/main/animations/animations-controller.ts`
- `apps/linux/test/animations-controller.test.ts`

##### Tests
- setPreset comes first
- clash rename
- one batch

##### Depends on
- **B6.2** Animations controller: add, remove, move, set
- **A1.2** Wire batch: sidecar, app-core and Swift
- **B4.2** Wire setPreset (sidecar, app-core, Swift, fixtures)

#### [B6.4] AnimationPane list, row view-model, BeatInspector link

**Part of** **B6b** Linux Animation pane, gallery, effect options, library management · area B animation-library · sprint S5
**Estimate:** about 180 changed lines.

##### Scope
- AnimationPane.tsx with Beat and Element modes, an empty state, Add Animation, and a renderJsCue prop for E5.5
- AnimationRow.tsx
- animations-view.ts
- BeatInspector.tsx gets an 'Animations (n)' link; this replaces A's old BuildsList (A9.5 in the draft)

##### Files
- `apps/linux/src/renderer/src/animations/AnimationPane.tsx`
- `apps/linux/src/renderer/src/animations/AnimationRow.tsx`
- `apps/linux/src/renderer/src/animations/animations-view.ts`
- `apps/linux/src/renderer/src/App.tsx`
- `apps/linux/src/renderer/src/thumbs/BeatInspector.tsx`
- `apps/linux/test/animations-view.test.ts`

##### Tests
- row labels and icons
- renderer-imports

##### Depends on
- **B6.2** Animations controller: add, remove, move, set
- **B5.1** Rows for a beat and for an element

#### [B6.5] Row actions, timeline bars, read-only JS rows, styles

**Part of** **B6b** Linux Animation pane, gallery, effect options, library management · area B animation-library · sprint S5
**Estimate:** about 140 changed lines.

##### Scope
- up, down, remove and Play-from buttons
- B5.3 bars
- JS rows from the motion slice shown read-only, with their lock reason and Ask Claude (F2.6)
- animations.css

##### Files
- `apps/linux/src/renderer/src/animations/AnimationRow.tsx`
- `apps/linux/src/renderer/src/animations/animations-view.ts`
- `apps/linux/src/renderer/src/animations/animations.css`
- `apps/linux/test/animations-view.test.ts`

##### Tests
- bar geometry
- locked rows have no actions
- Ask Claude dispatch

##### Depends on
- **B6.4** AnimationPane list, row view-model, BeatInspector link
- **B5.3** Timeline for the pane
- **E5.2** Linux main: motion slice and fetch
- **F2.6** claude.askAbout command and focusRequest

#### [B6.6] PresetGallery picker

**Part of** **B6b** Linux Animation pane, gallery, effect options, library management · area B animation-library · sprint S5
**Estimate:** about 180 changed lines.

##### Scope
PresetGallery.tsx and gallery-model.ts:
- category tabs; Built-in, This talk and My library sections; search
- a Claude badge on presets whose made is 'claude'
- hover or focus sends anim.preview (wired in B7.3)
- Enter sends anim.add
- Format > Add Animation... (Ctrl+Shift+A)

##### Files
- `apps/linux/src/renderer/src/animations/PresetGallery.tsx`
- `apps/linux/src/renderer/src/animations/gallery-model.ts`
- `apps/linux/src/main/animations/menu.ts`
- `apps/linux/test/gallery-model.test.ts`

##### Tests
- filtering
- section order
- focus wraparound
- the Claude badge

##### Depends on
- **B6.4** AnimationPane list, row view-model, BeatInspector link

#### [B6.10] Create with Claude... card in the gallery

**Part of** **B6b** Linux Animation pane, gallery, effect options, library management · area B animation-library · sprint S5
**Estimate:** about 70 changed lines.

##### Scope
- gallery-model.ts adds a 'Create with Claude...' card at the end of every category tab
- choosing it dispatches claude.askAbout (F2.6) with topic 'preset', the selected element id and beat when there is one, F2.6's category parameter set to the current tab, and F2.6's draft override set to a prefilled 'Create a <category> preset that ...' for the person to finish
- Claude then uses talk_preset_save (B9.2); until B9 lands Claude can still answer in chat

##### Files
- `apps/linux/src/renderer/src/animations/PresetGallery.tsx`
- `apps/linux/src/renderer/src/animations/gallery-model.ts`
- `apps/linux/test/gallery-model.test.ts`

##### Tests
- the card is last in each tab and survives search
- the askAbout payload (topic, category, draft) with and without a selection

##### Depends on
- **B6.6** PresetGallery picker
- **F2.6** claude.askAbout command and focusRequest

#### [B6.7] Effect Options panel

**Part of** **B6b** Linux Animation pane, gallery, effect options, library management · area B animation-library · sprint S5
**Estimate:** about 170 changed lines.

##### Scope
EffectOptions.tsx and options-model.ts:
- controls per param type
- Start, Delay, Duration, Easing, Repeat (emphasis only) and Stagger (anim calls only)
- commits anim.set
- reuses inspector-controls.tsx

##### Files
- `apps/linux/src/renderer/src/animations/EffectOptions.tsx`
- `apps/linux/src/renderer/src/animations/options-model.ts`
- `apps/linux/test/options-model.test.ts`

##### Tests
- controls per type
- repeat is hidden when it does not apply
- clamping

##### Depends on
- **B6.5** Row actions, timeline bars, read-only JS rows, styles

#### [B6.9] Library management: save, copy, delete, import, export

**Part of** **B6b** Linux Animation pane, gallery, effect options, library management · area B animation-library · sprint S5
**Estimate:** about 170 changed lines.

##### Scope
library-controller.ts and dialogs.ts:
- preset.saveToLibrary and preset.copyToTalk
- preset.delete for library presets only, through shell.trashItem, and only when the path from list resolves (realpath) inside dirs.presetLibrary
- import: the main process reads the file picked in an Open dialog (filtered to .sagepreset, regular file, at most 64 KB) and sends its text to presets.import
- export: presets.export returns text, and the main process writes it to the Save dialog path

##### Files
- `apps/linux/src/main/animations/library-controller.ts`
- `apps/linux/src/main/animations/dialogs.ts`
- `apps/linux/src/shared/commands/animations.ts`
- `apps/linux/test/presets-library-controller.test.ts`

##### Tests
- the clash status
- deleting a built-in is refused
- a path outside the library is never trashed
- an over-size import file is refused before any RPC
- the export path

##### Depends on
- **B6.6** PresetGallery picker
- **B4.7b** app-core preset-protocol write schemas and presetService writes

### [B7a] Preview on the canvas and Play beat

**Area** B animation-library · **sprint** S5

#### Goal
See an animation on just that element without writing files, and play a beat or play from a row.

#### Acceptance
Hovering a gallery card plays the effect, and the element returns to its prior computed style in Chromium and WebKit. A rotated element previews spin starting from its rotation. Play beat plays from the previous hold to this beat's hold.

#### Sub-issues
- **B7.1** canvas.js preview API (anim calls) (about 150 lines)
- **B7.2** Preview emulation for draw and type (about 90 lines)
- **B7.3** Host preview wiring (about 130 lines)
- **B7.4** Play beat and Play from row (about 100 lines)

#### [B7.1] canvas.js preview API (anim calls)

**Part of** **B7a** Preview on the canvas and Play beat · area B animation-library · sprint S5
**Estimate:** about 150 changed lines.

##### Scope
SageCanvas.preview(sel, calls, {loop}) runs el.animate with fill:'backwards' (a delayed or staggered target shows its first keyframe during its delay; nothing persists after it ends). It applies LoweredCall.rel with the same rule as the runtime (A3.8 for opacity, A3.9 for rotate and scale): opacity keyframes scaled by the target's inline opacity (1 when unset; never the computed value, which is 0 under .stage [data-a]{opacity:0}, talk.css:65), rotate added to the inline rotate and scale multiplied by the inline scale. It hides the overlay. stopPreview ends it. It posts {type:'preview', state}, any pointer or key stops it, and it sits behind opts.build.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
Chromium and WebKit:
- mid-preview opacity changes
- computed style is restored after stop
- a data-a element before its entrance previews to opacity 1
- spin on an element with inline rotate 15deg starts at 15deg and ends there
- T.t is unchanged

##### Depends on
- **B1.3** expandPreset: params to lowered calls
- **A6.1** opts.build gate and Delete/Backspace keys

#### [B7.2] Preview emulation for draw and type

**Part of** **B7a** Preview on the canvas and Play beat · area B animation-library · sprint S5
**Estimate:** about 90 changed lines.

##### Scope
- draw sets dashoffset from getTotalLength, then restores the inline style
- type runs a rAF text loop, then restores the text

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
- the text is restored
- the dasharray is restored

##### Depends on
- **B7.1** canvas.js preview API (anim calls)

#### [B7.3] Host preview wiring

**Part of** **B7a** Preview on the canvas and Play beat · area B animation-library · sprint S5
**Estimate:** about 130 changed lines.

##### Scope
- CanvasBridge.preview and stopPreview
- parseCanvasMessage gains preview, with a closed state enum (the page runs talk JS, so the host re-checks every field)
- anim.preview (150 ms debounce, presets.expand, then the bridge) and anim.previewStop
- state.animations.previewing

##### Files
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `apps/linux/src/main/animations/animations-controller.ts`
- `packages/app-core/test/inspector.test.ts`
- `apps/linux/test/animations-controller.test.ts`

##### Tests
- parse, and a malformed preview message is dropped
- debounce
- the expand-failure status

##### Depends on
- **B7.1** canvas.js preview API (anim calls)
- **B6.2** Animations controller: add, remove, move, set
- **B4.5b** presets.* read handlers and docs

#### [B7.4] Play beat and Play from row

**Part of** **B7a** Preview on the canvas and Play beat · area B animation-library · sprint S5
**Estimate:** about 100 changed lines.

##### Scope
- anim.playBeat seeks to the previous hold, then T.play(stopAt) (talk.js:160) through film-host.ts
- anim.playFrom starts at the row start minus 0.2 s

##### Files
- `apps/linux/src/main/animations/animations-controller.ts`
- `apps/linux/src/main/films/film-host.ts`
- `apps/linux/test/animations-controller.test.ts`
- `apps/linux/test/film-host.test.ts`

##### Tests
Seek and stop times for the first beat and a middle beat.

##### Depends on
- **B7.3** Host preview wiring

### [B8a] Preset editor model

**Area** B animation-library · **sprint** S5

#### Goal
The pure draft model for the preset editor.

#### Acceptance
Operations round-trip to a valid doc, and the whitelist matches core.

#### Sub-issues
- **B8.1** Preset editor model (app-core) (about 170 lines)

#### [B8.1] Preset editor model (app-core)

**Part of** **B8a** Preset editor model · area B animation-library · sprint S5
**Estimate:** about 170 changed lines.

##### Scope
preset-editor.ts:
- a draft with a unique id
- meta, param, call and keyframe operations
- a whitelist copy with fixture parity
- toDoc()

The presets.get fixture now comes from B4.5a.

##### Files
- `packages/app-core/src/preset-editor.ts`
- `packages/app-core/test/preset-editor.test.ts`

##### Tests
- each operation
- unique ids
- round trip
- the whitelist matches the presets.get fixture, which a core test also checks against KEYFRAME_PROPS

##### Depends on
- **B4.7a** app-core preset-protocol read schemas and presetService reads

### [C1b] Drawing scope in the canvas

**Area** C diagram-editing · **sprint** S5

#### Goal
With opts.diagram on, enter a drawing, navigate its parts by mouse and keyboard, and report SVG info.

#### Acceptance
A double-click on #need1's icon selects need1>svg>rect:N, Escape climbs out, Tab stays in the drawing, and without the option behaviour is unchanged.

#### Sub-issues
- **C1.7** DIAGRAM synthetic page and the opts.diagram default (about 90 lines)
- **C1.3a** canvas: enter, select in and leave a drawing (about 140 lines)
- **C1.3b** canvas: keyboard navigation in a drawing (Enter, Escape, Tab) (about 80 lines)
- **C1.4** canvas and app-core: svg info in the select message (about 150 lines)

#### [C1.7] DIAGRAM synthetic page and the opts.diagram default

**Part of** **C1b** Drawing scope in the canvas · area C diagram-editing · sprint S5
**Estimate:** about 90 changed lines.

##### Scope
- canvas.js adds diagram:false to the enable() defaults
- the harness gets a DIAGRAM page with a scaled svg, a g wrapper, shapes, text, a Bezier path, a wire layer, an outermost svg and a CSS-rotated box
- a smoke test

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-harness.ts`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
Smoke test on both browsers.

##### Depends on
- **C1.2** engine tests: extract the canvas test harness (pure move)

#### [C1.3a] canvas: enter, select in and leave a drawing

**Part of** **C1b** Drawing scope in the canvas · area C diagram-editing · sprint S5
**Estimate:** about 140 changed lines.

##### Scope
- C.scope, enterDiagram and leaveDiagram
- candidate() admits inking parts inside the scope, and chainAt cuts the chain at the scope
- a double-click enters
- a press outside the scope leaves
- the select message gains scope

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- no change without the option
- scope selection by address
- an outside click leaves
- the scope field in select

##### Depends on
- **C1.7** DIAGRAM synthetic page and the opts.diagram default

#### [C1.3b] canvas: keyboard navigation in a drawing (Enter, Escape, Tab)

**Part of** **C1b** Drawing scope in the canvas · area C diagram-editing · sprint S5
**Estimate:** about 80 changed lines.

##### Scope
key(): Enter descends into the first part of the selected drawing or g, Escape climbs one level and then leaves the scope, and Tab and Shift+Tab cycle parts within the scope. Keys are ignored while text is being edited.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- Escape order
- Enter into a g
- Tab stays in scope
- keys ignored while editing text

##### Depends on
- **C1.3a** canvas: enter, select in and leave a drawing

#### [C1.4] canvas and app-core: svg info in the select message

**Part of** **C1b** Drawing scope in the canvas · area C diagram-editing · sprint S5
**Estimate:** about 150 changed lines.

##### Scope
- info() adds svg {kind, attrs, paint, axisAligned, textEditable, connector:null}
- app-core CanvasObject.svg and objectSchema, with bounded string lengths and attribute counts because the page runs talk JS

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/engine/test/canvas-diagram.test.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
- kinds and axisAligned
- inherited stroke paint
- parse with and without svg
- an oversized attrs block is rejected

##### Depends on
- **C1.3a** canvas: enter, select in and leave a drawing

### [F5a] Claude element tools on the GUI's composites

**Area** F claude-collab · **sprint** S5

#### Goal
Claude inspects, inserts and deletes elements through the same core composites and ops as the GUI (talk.compose functions in process), attributed to Claude, and elements it inserts carry data-made="claude".

#### Acceptance
A replayed talk_insert_element then talk_delete_element gives the same bytes as the GUI composites for the same arguments apart from data-made="claude", and talkc validate is clean. Every write tool is in EDITING_TOOLS and SPINE_TOOLS, enforced by a test.

#### Sub-issues
- **F5.1** talk_element read tool and the editReport helper (about 130 lines)
- **F5.5** Write-tool registry and the cross-package drift guard (about 80 lines)
- **F5.2** talk_insert_element via compose insert (about 130 lines)
- **F5.3** talk_delete_element via compose delete (about 90 lines)

#### [F5.1] talk_element read tool and the editReport helper

**Part of** **F5a** Claude element tools on the GUI's composites · area F claude-collab · sprint S5
**Estimate:** about 130 changed lines.

##### Scope
New packages/sidecar/src/claude/element-tools.ts (tools.ts is already 323 lines), concatenated into talkTools:
- a shared editReport that also reports assigned ids, the new hold and diagnostics
- talk_element {id}, which wraps A5.2 elementInfo plus talkCues rows for that target
- a summarize() case in translate.ts

##### Files
- `packages/sidecar/src/claude/element-tools.ts`
- `packages/sidecar/src/claude/tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/sidecar/test/claude-element-tools.test.ts`

##### Tests
- #c5-eye reports its scene and JS rows
- an unknown id
- a duplicate id

##### Depends on
- **A5.2** sidecar talk.element (elementInfo)
- **E1.4b** talkCues: join recording to sites, plus build rows

#### [F5.5] Write-tool registry and the cross-package drift guard

**Part of** **F5a** Claude element tools on the GUI's composites · area F claude-collab · sprint S5
**Estimate:** about 80 changed lines.

##### Scope
- TalkTool gains writes?: boolean
- spineToolBeat (translate.ts:83) also reads the 'at beat <chapter.beat>' form the element tools return
- a sidecar test that, for every tool with writes true, checks SPINE_TOOLS (translate.ts:82) and the EDITING_TOOLS literal in packages/app-core/src/claude-chat.ts:80 (read as text, since the sidecar does not depend on app-core)

Lands before the write tools so each later write tool (F5.2, F5.3, F5.4, F5.9 to F5.14, B9.2) must add itself to both lists in its own PR.

##### Files
- `packages/sidecar/src/claude/tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/sidecar/test/claude-tool-lists.test.ts`
- `packages/sidecar/test/claude-replay.test.ts`

##### Tests
- the guard passes for talk_insert_beat and talk_set_notes
- the guard fails for a fake write tool missing from a list
- spineToolBeat parses both result forms

##### Depends on
- **F5.1** talk_element read tool and the editReport helper

#### [F5.2] talk_insert_element via compose insert

**Part of** **F5a** Claude element tools on the GUI's composites · area F claude-collab · sprint S5
**Estimate:** about 130 changed lines.

##### Scope
The tool calls sidecar build/compose.ts insert in process with made 'claude' (the made arg A2.5 template and A2.8b insertElement add, passed through A7.5 compose insert), then ctx.edit with author claude. It reports the id, the hold and diagnostics. Added to EDITING_TOOLS and SPINE_TOOLS (writes true).

##### Files
- `packages/sidecar/src/claude/element-tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/app-core/src/claude-chat.ts`
- `packages/sidecar/test/claude-element-tools.test.ts`

##### Tests
- bytes equal the GUI composite apart from data-made="claude"
- validate is clean
- no-scene is refused
- the drift guard passes

##### Depends on
- **F5.5** Write-tool registry and the cross-package drift guard
- **A2.8b** Wire insertElement (kind, box, made, alt)
- **A7.5** talk.compose method: insert and id intents

#### [F5.3] talk_delete_element via compose delete

**Part of** **F5a** Claude element tools on the GUI's composites · area F claude-collab · sprint S5
**Estimate:** about 90 changed lines.

##### Scope
The tool calls compose delete (A7.6a) and reports any remaining JS refs and the affected beats. Added to EDITING_TOOLS and SPINE_TOOLS.

##### Files
- `packages/sidecar/src/claude/element-tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/app-core/src/claude-chat.ts`
- `packages/sidecar/test/claude-element-tools.test.ts`

##### Tests
- delete then applyInverse is identical
- refs are listed
- an unknown id
- the drift guard passes

##### Depends on
- **F5.5** Write-tool registry and the cross-package drift guard
- **A7.6a** talk.compose: delete intent

### [F7d] App keeps rebasable undo entries

**Area** F claude-collab · **sprint** S5

#### Goal
Undo for talk.json survives Claude's edits to other beats.

#### Acceptance
Set a hold on beat A, let Claude set builds on beat B, then Ctrl+Z: A's hold is restored and B's builds are kept, byte-exact.

#### Sub-issues
- **F7.5** App keeps rebasable entries; self-test (about 100 lines)

#### [F7.5] App keeps rebasable entries; self-test

**Part of** **F7d** App keeps rebasable undo entries · area F claude-collab · sprint S5
**Estimate:** about 100 changed lines.

##### Scope
externalChange(paths, rebasable) prunes only paths that are not rebasable. changedExternally passes c.rebasable. A self-test step.

##### Files
- `packages/app-core/src/edit-session.ts`
- `packages/app-core/test/edit-session.test.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/main/selftest/steps-editing.ts`

##### Tests
- rebasable entries are kept
- a later conflict prunes
- self-test PASS

##### Depends on
- **F7.3** applyInverse rebase fallback
- **F7.4** talk.changed rebasable (TS, Swift, fixture)
- **F3.3** Linux: pass changed paths, status helper, self-test

### [A11] Security review of the build surface

**Area** A core-build · **sprint** S5

#### Goal
An explicit, tested review of every new path where untrusted input (talk files Claude wrote, the canvas page that runs talk JS, imported presets, dropped or chosen files) reaches a write, a read or a render. A11.1 creates docs/security.md in S5; later areas add their own sections (B11.1, C4.12, D9.1, F8.1) and A11.2 signs off the release in S10.

#### Acceptance
docs/security.md lists each threat with its mitigation and the test that pins it, and every listed test passes. Any gap found is filed as its own fix PR before the release sprint.

#### Sub-issues
- **A11.1** Security review: threat model and sidecar regression tests (about 115 lines)
- **A11.1b** Security review: Linux canvas message suite (about 85 lines)

#### [A11.1] Security review: threat model and sidecar regression tests

**Part of** **A11** Security review of the build surface · area A core-build · sprint S5
**Estimate:** about 115 changed lines.

##### Scope
docs/security.md: threat model and checklist for the build surface, signed off against the code, with one section per area that later reviews extend:
- assets.add (A5.4): no RPC path reads, symlinked assets/, scripted SVG, name slugging, size caps; publish size warnings (A5.6)
- pasteElement and duplicate (A2.7a, A2.7b): the allowlist cases
- setAttr (A2.12): on*, srcdoc and script URLs
- preset import (B4.4a, B4.4b, B4.6): size and depth caps, the no-eval expression evaluator and identifier allowlist (B1.1 to B1.3)
- batch cost (A1.1): the 200-step cap and one recording per batch
- compose made: RPC callers cannot claim made 'claude' (A7.5)
- a placeholder line for the canvas page messages, filled by A11.1b

security.test.ts drives these through the sidecar RPC on a temp talk.

##### Files
- `docs/security.md`
- `packages/sidecar/test/security.test.ts`

##### Tests
The new suite: one negative case per checklist line, each through the public RPC entry point, not the inner helper.

##### Depends on
- **A1.1** Batch fold over an overlay host (inert)
- **A2.7b** core pasteElement
- **A2.12** core setAttr refuses event handlers and script URLs
- **A5.4** sidecar assets.add
- **A5.6** publish: large inlined asset warnings
- **A7.5** talk.compose method: insert and id intents
- **B4.4a** PresetLibrary reads (sidecar)
- **B4.4b** PresetLibrary writes (sidecar)
- **B4.6** presets.* write methods (save, import, export)

#### [A11.1b] Security review: Linux canvas message suite

**Part of** **A11** Security review of the build surface · area A core-build · sprint S5
**Estimate:** about 85 changed lines.

##### Scope
docs/security.md gains the canvas page messages section (delete, drop, menu, arrow): main acts only on the selected id and re-checks drop size, type and point (A8.2, A8.8, A8.9, A8.10).

build-security.test.ts drives the Linux message checks with a fake bridge.

##### Files
- `docs/security.md`
- `apps/linux/test/build-security.test.ts`

##### Tests
The new suite: a forged delete, arrow and menu message for an unselected id, an oversize drop, a .html drop name and a NaN drop point are each ignored, through the canvas message entry point.

##### Depends on
- **A11.1** Security review: threat model and sidecar regression tests
- **A8.2** Delete flow, and the Delete/Backspace/Escape key forwarding
- **A8.8** Image drop and system-clipboard paste
- **A8.9** Element context menu with an extra-items hook
- **A8.10** Insert Arrow and Line, and arrow endpoint edits

## S6: Claude's motion editable, Claude presets, turn review, preset editor

**Goal.** Literal JS cues become editable rows that can convert to builds and back, Claude creates and uses presets and every whitelisted op through tools, and the person reviews and reverts Claude's last turn in one step.

**Demo.** In the Animation pane at tools.rr, retime the B.in('#c5-eye') JS row and convert it to a build, then back, each one undo step; the locked lib.tools.tool row offers Ask Claude with its exact location. Ask Claude for a gentle swing-in preset: it appears under This talk marked New from Claude, and Claude applies it to #demo-note through talk_builds. The turn review card lists the changed beats and elements; Revert restores the bytes as one undoable step, and Ctrl+Z re-applies Claude's work. Duplicate & Edit Fly In in the preset editor and save it to the talk. A motion-path preset shows its route on the canvas. In tests: setSvgAttrs recolours a rect inside #need1 with exact undo and refuses a non-allowlisted attribute; the B11 preset security section and its tests pass.

### [C2a] setSvgAttrs in core

**Area** C diagram-editing · **sprint** S6

#### Goal
One exact, allowlisted core op recolours, restrokes and repositions SVG parts, landing before the canvas work that needs it.

#### Acceptance
x and y on need1>svg>rect:2 change only those attributes. #nl1's stroke is written as an attribute. A theme token is written as inline style. on* names, href, xlink:href and url( or javascript: values are refused. Every edit reverts byte-identically.

#### Sub-issues
- **C2.1** core: setSvgAttrs (about 190 lines)

#### [C2.1] core: setSvgAttrs

**Part of** **C2a** setSvgAttrs in core · area C diagram-editing · sprint S6
**Estimate:** about 190 changed lines.

##### Scope
New edit-svg.ts with:
- an attribute allowlist (geometry, d, points, transform, paint, dash, cap, join, opacity, font-size, font-weight, text-anchor, data-from, data-to, the anchor, route, gap and head data attributes, and data-made limited to app or claude)
- value checks (finite numbers, the path d grammar, colours and var() tokens, no url( or javascript:)
- paint precedence: a hex value is an attribute, a var() token goes to inline style

One makeEdit. Exported from edit.ts. This allowlist, not the existing setAttr (which accepts on*), is the gate for every SVG write.

##### Files
- `packages/core/src/edit-svg.ts`
- `packages/core/src/edit-html.ts`
- `packages/core/src/edit.ts`
- `packages/core/test/edit-svg.test.ts`

##### Tests
- fast-check round trip
- style patching
- inlineStyle
- null removes
- refusals: onclick, href, xlink:href, url(, javascript:, an unknown name

##### Depends on
- **C1.1** core: SVG-safe element addresses

### [E5b] Editable JS motion rows in the app

**Area** E claude-motion-editing · **sprint** S6

#### Goal
Literal JS cues are edited inline in the Animation pane and the Timing section, and locked cues explain why.

#### Acceptance
At tools.rr, changing the delay of the #c5-eye JS row changes playback, and Ctrl+Z restores beats/tools.js byte for byte. Helper and loop rows show a lock with the reason and file:line.

#### Sub-issues
- **E5.1** app-core cues-model: builders and labels (about 130 lines)
- **E5.3** CueRow component (about 160 lines)
- **E5.4** CueRow options popover (about 110 lines)
- **E5.5** Animation pane renders editable JS rows (about 80 lines)
- **E5.6** Timing section uses editable JS entrance and exit (about 100 lines)
- **E5.7** Self-test step: motion round trip (about 100 lines)

#### [E5.1] app-core cues-model: builders and labels

**Part of** **E5b** Editable JS motion rows in the app · area E claude-motion-editing · sprint S6
**Estimate:** about 130 changed lines.

##### Scope
cues-model.ts:
- lockLabel
- op builders retime, setDur, setOpt, swapEffect and removeCue, each filling the text guard
- optionFields(method)

Row listing and merging belong to B5.1.

##### Files
- `packages/app-core/src/cues-model.ts`
- `packages/app-core/test/cues-model.test.ts`

##### Tests
- each builder parses with editOpSchema
- labels
- option fields

##### Depends on
- **E2.3** app-core cues-protocol
- **E4.1b** Wire setCue
- **E4.2a** Wire deleteCue

#### [E5.3] CueRow component

**Part of** **E5b** Editable JS motion rows in the app · area E claude-motion-editing · sprint S6
**Estimate:** about 160 changed lines.

##### Scope
CueRow.tsx:
- an effect select (family swaps only), t and dur NumberFields, and delete
- a locked state with reason, file:line and ×N, plus an onAsk slot
- clicking the row selects its target
- commits through applyEdit

##### Files
- `apps/linux/src/renderer/src/thumbs/CueRow.tsx`
- `apps/linux/src/renderer/src/thumbs/thumbs.css`
- `apps/linux/test/motion-views.test.ts`

##### Tests
- an editable row has fields
- a locked row has a reason and no inputs
- a commit sends the expected op

##### Depends on
- **E5.1** app-core cues-model: builders and labels

#### [E5.4] CueRow options popover

**Part of** **E5b** Editable JS motion rows in the app · area E claude-motion-editing · sprint S6
**Estimate:** about 110 changed lines.

##### Scope
Lists optionFields with defaults as placeholders. It edits through setOpt, adds keys when allowed, treats a cleared field as null, and disables computed keys.

##### Files
- `apps/linux/src/renderer/src/thumbs/CueRow.tsx`
- `apps/linux/src/renderer/src/thumbs/thumbs.css`
- `apps/linux/test/motion-views.test.ts`

##### Tests
- y set and cleared
- show has no popover

##### Depends on
- **E5.3** CueRow component

#### [E5.5] Animation pane renders editable JS rows

**Part of** **E5b** Editable JS motion rows in the app · area E claude-motion-editing · sprint S6
**Estimate:** about 80 changed lines.

##### Scope
Pass CueRow through B6.4's renderJsCue prop, so editable JS rows in Beat and Element mode become inline editors. Locked rows keep B6.5's read-only view. JS and build rows share one list.

##### Files
- `apps/linux/src/renderer/src/animations/AnimationPane.tsx`
- `apps/linux/src/renderer/src/animations/AnimationRow.tsx`
- `apps/linux/test/motion-views.test.ts`

##### Tests
tools.rr rows render CueRow for literal rows and a lock for helper rows.

##### Depends on
- **E5.3** CueRow component
- **B6.5** Row actions, timeline bars, read-only JS rows, styles

#### [E5.6] Timing section uses editable JS entrance and exit

**Part of** **E5b** Editable JS motion rows in the app · area E claude-motion-editing · sprint S6
**Estimate:** about 100 changed lines.

##### Scope
TimingSection (A9.4) shows the element's literal JS entrance and exit through CueRow instead of read-only. A9.5's lock still applies to locked JS rows.

##### Files
- `apps/linux/src/renderer/src/thumbs/TimingSection.tsx`
- `apps/linux/src/renderer/src/thumbs/inspector-model.ts`
- `apps/linux/test/motion-views.test.ts`

##### Tests
- #c5-eye has an editable entrance
- a B.lib.tools.tool element stays locked

##### Depends on
- **E5.3** CueRow component
- **A9.4** TimingSection UI with a preset picker
- **A9.5** Motion lock from talk.cues

#### [E5.7] Self-test step: motion round trip

**Part of** **E5b** Editable JS motion rows in the app · area E claude-motion-editing · sprint S6
**Estimate:** about 100 changed lines.

##### Scope
New steps-motion.ts:
- retime #c5-eye through the command path
- check the talk.cues start
- undo and check the sha256 of tools.js
- setCue on a helper row is refused with cue-locked
- setCue with a stale text guard is refused with cue-stale

##### Files
- `apps/linux/src/main/selftest/steps-motion.ts`
- `apps/linux/src/main/selftest/index.ts`

##### Tests
bash apps/linux/scripts/selftest.sh fixtures/issta26 passes.

##### Depends on
- **E5.5** Animation pane renders editable JS rows

### [E6] Convert between JS cues and build steps

**Area** E claude-motion-editing · **sprint** S6

#### Goal
Move an editable JS entrance or exit into the builds, where presets and start modes apply, and back. Each move is one undo step.

#### Acceptance
Converting B.in('#c5-eye') to a build and back restores both files after two undos, the recording of #c5-eye is identical, and a later same-target JS site blocks the conversion.

#### Sub-issues
- **E6.1** app-core conversion composites (about 170 lines)
- **E6.2** Convert actions in the UI (about 130 lines)

#### [E6.1] app-core conversion composites

**Part of** **E6** Convert between JS cues and build steps · area E claude-motion-editing · sprint S6
**Estimate:** about 170 changed lines.

##### Scope
cueToBuildOp gives batch[deleteCue, setBuilds(+step)], mapping to A3.1 step keys (effect, t with start 'beat', dur, ease, params, stagger). buildToCueOp is the reverse through insertCue. conversionBlocker reports a later same-target site. The pure cueToStep mapping is exported. No other sub-issue depends on it today (B5.4 and B6.11 skip JS rows); if B6.11 later copies literal JS entrance and exit rows, it takes cueToStep with a dep on E6.1.

##### Files
- `packages/app-core/src/cues-model.ts`
- `packages/app-core/test/cues-model.test.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- the mapping
- the blocker
- a sidecar batch row comparing recordTalk, then revert

##### Depends on
- **E4.2a** Wire deleteCue
- **E4.2b** Wire insertCue
- **A1.2** Wire batch: sidecar, app-core and Swift
- **A3.1** Step schema and checkBuildStep (effect or preset)
- **A4.2** Wire setBuilds
- **A3.3** Recorder runs lowered steps (origin 'build')

#### [E6.2] Convert actions in the UI

**Part of** **E6** Convert between JS cues and build steps · area E claude-motion-editing · sprint S6
**Estimate:** about 130 changed lines.

##### Scope
motion.toBuild and motion.toScript commands, handled in main/motion/install.ts. A CueRow menu item, disabled with the blocker reason. 'Move into beat script' on Animation pane build rows.

##### Files
- `apps/linux/src/shared/commands/motion.ts`
- `apps/linux/src/shared/commands.ts`
- `apps/linux/src/main/motion/install.ts`
- `apps/linux/src/renderer/src/thumbs/CueRow.tsx`
- `apps/linux/test/motion-controller.test.ts`

##### Tests
- the command produces the batch
- the disabled reason

##### Depends on
- **E6.1** app-core conversion composites
- **E5.3** CueRow component

### [E7] Docs and the Claude seam for locked motion

**Area** E claude-motion-editing · **sprint** S6

#### Goal
Claude writes motion the GUI can tune, and a locked row hands off to Claude with the exact location.

#### Acceptance
The academic-talk-film skill, the only skill bundled into the app's Claude pane, describes literal cues. Ask Claude on a helper row prefills the beat, helper and file:line.

#### Sub-issues
- **E7.1** Skill docs: literal cues (about 50 lines)
- **E7.2** Ask Claude about a locked cue (about 80 lines)

#### [E7.1] Skill docs: literal cues

**Part of** **E7** Docs and the Claude seam for locked motion · area E claude-motion-editing · sprint S6
**Estimate:** about 50 changed lines.

##### Scope
In skill/academic-talk-film/references (bundled into the Claude pane; lecture-slide-film shares this engine reference):
- engine-api.md, under Registering motion: the GUI rewrites literal t, dur and options, may delete or append direct calls, and writes only literal values
- gotchas.md: loops, helpers, conditionals and computed values are locked in the GUI; prefer direct calls with literal arguments for motion the person may tune

Nothing goes into lecture-slide-film/references/authoring.md.

##### Files
- `skill/academic-talk-film/references/engine-api.md`
- `skill/academic-talk-film/references/gotchas.md`

##### Tests
packages/core/test/skill.test.ts passes, including the check that every named reference exists.

##### Depends on
- **E4.2b** Wire insertCue

#### [E7.2] Ask Claude about a locked cue

**Part of** **E7** Docs and the Claude seam for locked motion · area E claude-motion-editing · sprint S6
**Estimate:** about 80 changed lines.

##### Scope
cueAskText(cue) in cues-model.ts. CueRow onAsk dispatches claude.askAbout with topic cue and the cue context (beat, method, sel, lock reason, file:line).

##### Files
- `packages/app-core/src/cues-model.ts`
- `packages/app-core/test/cues-model.test.ts`
- `apps/linux/src/renderer/src/thumbs/CueRow.tsx`

##### Tests
- the text for helper, loop and computed cues
- the callback fires

##### Depends on
- **E5.3** CueRow component
- **F2.6** claude.askAbout command and focusRequest

### [B9] Claude creates and uses presets

**Area** B animation-library · **sprint** S6

#### Goal
Claude lists, reads and creates talk presets through the same op and validation as the GUI, and its presets appear in the picker like built-ins. Claude writes only to the talk, so its preset work is part of the turn that the review card reverts in one step; only the person saves to My library. B owns all preset tools; F's draft talk_presets tool is dropped, and any setPreset that F5.9's talk_edit keeps goes through B9.2's exported checks. Docs go to the academic-talk-film skill, the only one bundled into the Claude pane (runtime.ts:24, translate.ts:12, bridge.ts:50). Listed before B11 and F5b in the S6 order.

#### Acceptance
Asked for a gentle swing-in preset on the selected box, Claude calls talk_preset_save (setPreset, author claude, made 'claude') and then F's talk_builds. The gallery shows it under This talk as New from Claude with a Claude badge, validate is clean, and Revert on the turn review card removes it. SKILL.md links references/presets.md.

#### Sub-issues
- **B9.1** talk_preset_list and talk_preset_get tools (about 150 lines)
- **B9.2** talk_preset_save tool and the shared Claude preset checks (about 160 lines)
- **B9.3** presets.md reference, SKILL.md link and skill test (about 190 lines)
- **B9.4** Cross-doc preset mentions in the bundled skill (about 60 lines)
- **B9.5** Catalog refresh on Claude and external changes (about 100 lines)

#### [B9.1] talk_preset_list and talk_preset_get tools

**Part of** **B9** Claude creates and uses presets · area B animation-library · sprint S6
**Estimate:** about 150 changed lines.

##### Scope
presetTools(ctx) is spread next to themeTools in claude/tools.ts (:217). ToolContext gains presets (PresetLibrary reads only). Translate summaries. main.ts and bridge.ts pass the library through.

##### Files
- `packages/sidecar/src/claude/tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/sidecar/src/claude/bridge.ts`
- `packages/sidecar/src/main.ts`
- `packages/sidecar/test/claude-preset-tools.test.ts`

##### Tests
- all three scopes
- an unknown id
- summaries

##### Depends on
- **B4.4a** PresetLibrary reads (sidecar)

#### [B9.2] talk_preset_save tool and the shared Claude preset checks

**Part of** **B9** Claude creates and uses presets · area B animation-library · sprint S6
**Estimate:** about 160 changed lines.

##### Scope
{preset, replace?}:
- talk scope only; there is no library scope, so Claude never writes outside the talk and every save is in the turn F6 can revert
- the checks live in an exported checkClaudePreset(ctx, doc, replace) that parses, runs a dry-run expand, stamps made: 'claude' (forced, whatever Claude passes) and applies the replace guard (replacing an id used by steps needs replace:true), so F5.9 can route a talk_edit setPreset through the same function (F5.9 then depends on B9.2) instead of whitelisting a bare setPreset
- problems are returned as an error result
- writes through ctx.edit setPreset (author claude)
- adds talk_preset_save to EDITING_TOOLS (app-core claude-chat.ts:80) and SPINE_TOOLS (translate.ts:82) for parity with F5.5 and F5.7's drift guard; its result names no beat, so spineToolBeat returns undefined

##### Files
- `packages/sidecar/src/claude/tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/app-core/src/claude-chat.ts`
- `packages/sidecar/test/claude-preset-tools.test.ts`

##### Tests
- an invalid preset returns problems
- the write is a setPreset with author claude and made 'claude', also when Claude passes made 'app'
- a scope argument of library is refused
- the guard
- checkClaudePreset called directly gives the same result as the tool

##### Depends on
- **B9.1** talk_preset_list and talk_preset_get tools
- **B4.2** Wire setPreset (sidecar, app-core, Swift, fixtures)

#### [B9.3] presets.md reference, SKILL.md link and skill test

**Part of** **B9** Claude creates and uses presets · area B animation-library · sprint S6
**Estimate:** about 190 changed lines.

##### Scope
- new skill/academic-talk-film/references/presets.md covering the format, expressions, whitelist, the composition rule (presets animate the individual opacity, rotate and scale properties and compose with the element's inline values through rel; only hand-written JS animates transform, matching D8.7), start modes, the built-in list, talk-only saves and examples
- SKILL.md lists references/presets.md next to engine-api.md and themes.md (SKILL.md:120-123), so the bundled Claude finds it
- skill.test.ts adds references/presets.md to the docs whose named files must exist (skill.test.ts:104)

##### Files
- `skill/academic-talk-film/references/presets.md`
- `skill/academic-talk-film/SKILL.md`
- `packages/core/test/skill.test.ts`

##### Tests
- every built-in id appears
- every fenced example parses
- no fenced preset example uses transform as a keyframe property
- SKILL.md names references/presets.md

##### Depends on
- **B2.3** Motion-path presets and freeze lock

#### [B9.4] Cross-doc preset mentions in the bundled skill

**Part of** **B9** Claude creates and uses presets · area B animation-library · sprint S6
**Estimate:** about 60 changed lines.

##### Scope
Preset sections in skill/academic-talk-film/references/engine-api.md (preset steps in builds, pointing to presets.md) and gotchas.md (talk presets shadow built-ins; inline opacity and rotation compose with presets through rel, so presets never animate transform; JS ownership locks rows). The lecture-slide-film authoring.md edit is dropped because the Claude pane never loads that skill. The SYSTEM_APPEND sentence is part of F5.7.

##### Files
- `skill/academic-talk-film/references/engine-api.md`
- `skill/academic-talk-film/references/gotchas.md`
- `packages/core/test/skill.test.ts`

##### Tests
skill.test: engine-api.md and gotchas.md mention presets.md.

##### Depends on
- **B9.3** presets.md reference, SKILL.md link and skill test

#### [B9.5] Catalog refresh on Claude and external changes

**Part of** **B9** Claude creates and uses presets · area B animation-library · sprint S6
**Estimate:** about 100 changed lines.

##### Scope
presets.list reloads on talk.changed touching talk.json, on Claude turn end and on focus. New talk-scope ids that arrive with a talk.changed of author claude are flagged 'New from Claude' for the session; the persistent badge comes from made.

##### Files
- `apps/linux/src/main/animations/install.ts`
- `apps/linux/src/shared/state/animations.ts`
- `apps/linux/test/animations-controller.test.ts`

##### Tests
- reload
- the new-id flag only for author claude

##### Depends on
- **B6.1c** Catalog loading through presetService
- **B9.2** talk_preset_save tool and the shared Claude preset checks

### [B11] Preset security review

**Area** B animation-library · **sprint** S6

#### Goal
An explicit security review of the untrusted-preset surface named in the risks: the format, the expander, the library folder, import and export, preview messages and Claude's preset tool. Complements A's app-wide review (A11.1, which creates docs/security.md in S5); A11.2's release sign-off indexes this section.

#### Acceptance
The adversarial tests pass, every finding is fixed or recorded, and docs/security.md has a Presets section listing the trust boundaries and the caps.

#### Sub-issues
- **B11.1** Security review: presets, library and Claude preset tool (about 170 lines)

#### [B11.1] Security review: presets, library and Claude preset tool

**Part of** **B11** Preset security review · area B animation-library · sprint S6
**Estimate:** about 170 changed lines.

##### Scope
- core adversarial tests: fast-check fuzzing of parsePreset and the expression evaluator (no throw other than PresetError, no prototype pollution, output always passes SAFE_CSS), CSS injection attempts through params and keyframes, over-deep and over-long input
- sidecar tests: symlinked library folder and files, a planted ../ id, a 10 MB import text, concurrent saves
- check: Claude cannot reach the library write path, made is always 'claude' on Claude saves (checkClaudePreset), import and export never take a path over RPC, the delete path stays inside the library, a malformed preview message is dropped
- docs/security.md gains a Presets section; the file and its layout come from A11.1

##### Files
- `packages/core/test/presets-security.test.ts`
- `packages/sidecar/test/presets-security.test.ts`
- `docs/security.md`

##### Tests
The adversarial suites above.

##### Depends on
- **A11.1** Security review: threat model and sidecar regression tests
- **B1.2** Safe expression evaluator and template substitution
- **B1.3** expandPreset: params to lowered calls
- **B4.4b** PresetLibrary writes (sidecar)
- **B4.6** presets.* write methods (save, import, export)
- **B6.9** Library management: save, copy, delete, import, export
- **B9.2** talk_preset_save tool and the shared Claude preset checks
- **B7.3** Host preview wiring

### [B8b] Preset editor controller and sheet

**Area** B animation-library · **sprint** S6

#### Goal
Duplicate & Edit any preset with live validation and preview, then save it to the talk or the library.

#### Acceptance
Editing Fly In's distance updates the preview. Save to This talk makes one setPreset undo step. Problems show inline.

#### Sub-issues
- **B8.2** Preset editor controller (about 140 lines)
- **B8.3** Preset editor sheet (about 150 lines)

#### [B8.2] Preset editor controller

**Part of** **B8b** Preset editor controller and sheet · area B animation-library · sprint S6
**Estimate:** about 140 changed lines.

##### Scope
preset.editor.* commands: open, update, validate (debounced, through presets.expand problems), preview through anim.preview, saveToTalk (setPreset, author app) and saveToLibrary (presets.save).

##### Files
- `apps/linux/src/main/animations/editor-controller.ts`
- `apps/linux/src/shared/commands/animations.ts`
- `apps/linux/test/preset-editor-controller.test.ts`

##### Tests
- debounce
- both save paths
- problems in state

##### Depends on
- **B8.1** Preset editor model (app-core)
- **B7.3** Host preview wiring
- **B4.7b** app-core preset-protocol write schemas and presetService writes

#### [B8.3] Preset editor sheet

**Part of** **B8b** Preset editor controller and sheet · area B animation-library · sprint S6
**Estimate:** about 150 changed lines.

##### Scope
PresetEditor.tsx with metadata, params, the call list, problems and save buttons.

##### Files
- `apps/linux/src/renderer/src/animations/PresetEditor.tsx`
- `apps/linux/src/renderer/src/animations/animations.css`

##### Tests
renderer-imports. The logic is covered by B8.1 and B8.2.

##### Depends on
- **B8.2** Preset editor controller
- **B6.6** PresetGallery picker

### [B7b] Motion-path overlay

**Area** B animation-library · **sprint** S6

#### Goal
Show a path preset's route on the canvas.

#### Acceptance
The overlay is offset by the element centre and removed on deselect.

#### Sub-issues
- **B7.5** Motion-path overlay (display) (about 130 lines)

#### [B7.5] Motion-path overlay (display)

**Part of** **B7b** Motion-path overlay · area B animation-library · sprint S6
**Estimate:** about 130 changed lines.

##### Scope
SageCanvas.showPath(id, points, {closed}) draws an overlay with ghost markers, hidden on deselect or play. The host calls it when a path row is selected.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`
- `apps/linux/src/main/canvas/canvas-bridge.ts`

##### Tests
- the offset
- removal on deselect

##### Depends on
- **B7.1** canvas.js preview API (anim calls)
- **B2.3** Motion-path presets and freeze lock

### [F5b] Claude builds, cues, talk_edit and talk_compose tools, plus the tool docs

**Area** F claude-collab · **sprint** S6

#### Goal
Claude edits builds (including preset steps), reads JS cues, and uses every whitelisted GUI op and compose intent through the same ops, attributed to Claude. Presets are saved only through talk_preset_save. The system prompt and the bundled skill name every tool.

#### Acceptance
talk_builds add then get round-trips, an invalid step writes nothing. talk_edit with a batch of setStyle on two scenes is one Claude edit whose inverse is exact, and a refused op (stretchBeat, setPreset, setAttr onclick) writes nothing. talk_edit setArrow moves a free arrow's endpoint and reverts exactly. talk_compose duplicate gives the GUI's bytes. SYSTEM_APPEND names every tool in toolHandlers, and the rules live in skill/academic-talk-film.

#### Sub-issues
- **F5.4** talk_builds: get, set, add, remove (about 160 lines)
- **F5.8** talk_cues read tool (about 90 lines)
- **F5.9** talk_edit tool: whitelisted leaf ops (about 190 lines)
- **F5.10** talk_edit batch with cost caps (about 110 lines)
- **F5.11** talk_compose tool: insert, delete and duplicate intents (about 170 lines)
- **F5.7** System prompt and academic-talk-film docs for every app tool; drift guard (about 90 lines)

#### [F5.4] talk_builds: get, set, add, remove

**Part of** **F5b** Claude builds, cues, talk_edit and talk_compose tools, plus the tool docs · area F claude-collab · sprint S6
**Estimate:** about 160 changed lines.

##### Scope
A tool over setBuilds. Steps are checked with core checkBuildStep and the preset catalog (unknown preset ids are refused) before any edit. It reports the new hold. Added to EDITING_TOOLS and SPINE_TOOLS (the drift guard enforces it).

##### Files
- `packages/sidecar/src/claude/element-tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/app-core/src/claude-chat.ts`
- `packages/sidecar/test/claude-builds-tools.test.ts`

##### Tests
- an add and get round trip
- invalid steps return problems
- remove by sel
- set null
- the inverse is exact

##### Depends on
- **F5.5** Write-tool registry and the cross-package drift guard
- **A3.1** Step schema and checkBuildStep (effect or preset)
- **A4.2** Wire setBuilds
- **B3.6** Validation rules for presets

#### [F5.8] talk_cues read tool

**Part of** **F5b** Claude builds, cues, talk_edit and talk_compose tools, plus the tool docs · area F claude-collab · sprint S6
**Estimate:** about 90 changed lines.

##### Scope
Wraps talkCues for one beat and marks rows literal or locked.

##### Files
- `packages/sidecar/src/claude/element-tools.ts`
- `packages/sidecar/test/claude-element-tools.test.ts`

##### Tests
Rows are formatted, with locked rows marked.

##### Depends on
- **F5.1** talk_element read tool and the editReport helper
- **E2.2** Session.cues and dispatcher

#### [F5.9] talk_edit tool: whitelisted leaf ops

**Part of** **F5b** Claude builds, cues, talk_edit and talk_compose tools, plus the tool docs · area F claude-collab · sprint S6
**Estimate:** about 190 changed lines.

##### Scope
New claude/edit-tools.ts with a deny-by-default table CLAUDE_EDIT_OPS of the leaf ops landed by S6: setText, setStyle, setAttr, deleteElement, reorderElement, insertElement, pasteElement, setArrow, setHold, setBuilds, setCue, deleteCue, insertCue. talk_edit {op, args} validates args with the sidecar's editParamCheckers, then calls ctx.edit with author claude.
- insertElement and pasteElement are forced to made 'claude', whatever Claude passes
- setArrow (A12.3) edits a free arrow's endpoints, head and width
- setAttr refuses on* names and javascript: URLs
- setPreset is not in the table: Claude writes presets only through talk_preset_save (B9.2), which runs the preset checks, the dry-run expand and the made 'claude' stamp
- stretchBeat and the beat structure ops stay with the existing beat tools
- reports through editReport; added to EDITING_TOOLS and SPINE_TOOLS

##### Files
- `packages/sidecar/src/claude/edit-tools.ts`
- `packages/sidecar/src/claude/tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/app-core/src/claude-chat.ts`
- `packages/sidecar/test/claude-edit-tools.test.ts`

##### Tests
- each whitelisted op round trips and its inverse is exact
- setArrow on an inserted arrow reverts exactly
- an op outside the table is refused, setPreset included, with a pointer to talk_preset_save
- made is forced to claude
- setAttr onclick and href=javascript: are refused

##### Depends on
- **F5.5** Write-tool registry and the cross-package drift guard
- **A2.3** Wire deleteElement and reorderElement, by id and by address
- **A2.4** Style keys: fill, border, radius, opacity and zIndex
- **A2.8b** Wire insertElement (kind, box, made, alt)
- **A2.8c** Wire pasteElement
- **A4.2** Wire setBuilds
- **A12.3** Wire setArrow
- **B4.2** Wire setPreset (sidecar, app-core, Swift, fixtures)
- **E4.2a** Wire deleteCue
- **E4.2b** Wire insertCue

#### [F5.10] talk_edit batch with cost caps

**Part of** **F5b** Claude builds, cues, talk_edit and talk_compose tools, plus the tool docs · area F claude-collab · sprint S6
**Estimate:** about 110 changed lines.

##### Scope
talk_edit accepts {op: 'batch', title, ops}, where each sub-op must be in CLAUDE_EDIT_OPS. Caps: at most 50 ops, and at most 20 ops that trigger recordTalk (setText and the cue ops), because each runs a recording (edit.ts:63). Nested batches, stretchBeat and element addresses are refused by A1. One Claude edit, one inverse, one summarize row.

##### Files
- `packages/sidecar/src/claude/edit-tools.ts`
- `packages/sidecar/test/claude-edit-tools.test.ts`

##### Tests
- a batch of setStyle on two scenes plus setHold reverts byte-identically
- the caps are enforced before any write
- a sub-op outside the table refuses the whole batch

##### Depends on
- **F5.9** talk_edit tool: whitelisted leaf ops
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [F5.11] talk_compose tool: insert, delete and duplicate intents

**Part of** **F5b** Claude builds, cues, talk_edit and talk_compose tools, plus the tool docs · area F claude-collab · sprint S6
**Estimate:** about 170 changed lines.

##### Scope
talk_compose {intent, ...} calls compose in process for a deny-by-default table CLAUDE_COMPOSE_INTENTS (insert, delete, duplicate), with made 'claude', then ctx.edit with author claude.
- an image insert takes src as an existing assets/ path inside the talk, or from as a path that realpath resolves inside the talk or a materials folder (the bridge readRoots), copied through A5.4's checked assets.add; symlinks that escape are refused
- reports the ids, the hold and diagnostics; added to EDITING_TOOLS and SPINE_TOOLS

##### Files
- `packages/sidecar/src/claude/edit-tools.ts`
- `packages/sidecar/src/claude/translate.ts`
- `packages/app-core/src/claude-chat.ts`
- `packages/sidecar/test/claude-compose-tools.test.ts`

##### Tests
- duplicate bytes equal the GUI composite apart from data-made
- an image from materials is copied; a path outside readRoots and a symlink escape are refused
- an unknown intent is refused

##### Depends on
- **F5.5** Write-tool registry and the cross-package drift guard
- **A7.5** talk.compose method: insert and id intents
- **A7.6a** talk.compose: delete intent
- **A7.6b** talk.compose: duplicate intent
- **A5.4** sidecar assets.add

#### [F5.7] System prompt and academic-talk-film docs for every app tool; drift guard

**Part of** **F5b** Claude builds, cues, talk_edit and talk_compose tools, plus the tool docs · area F claude-collab · sprint S6
**Estimate:** about 90 changed lines.

##### Scope
SYSTEM_APPEND lists the tools, the preset sentence, the ownership rule (data-made app and claude, builds and presets belong to the GUI model; literal cues only), and that Claude's turn is reviewed and reverted from the card. The rules go into the skill the app bundles: skill/academic-talk-film/references/engine-api.md (tools, builds, made) and gotchas.md (ownership and literal cues), with a line in SKILL.md pointing at them. Nothing goes into skill/lecture-slide-film, which the app's Claude never loads. A docs/rpc.md note.

##### Files
- `packages/sidecar/src/claude/bridge.ts`
- `skill/academic-talk-film/references/engine-api.md`
- `skill/academic-talk-film/references/gotchas.md`
- `skill/academic-talk-film/SKILL.md`
- `docs/rpc.md`
- `packages/sidecar/test/claude-bridge.test.ts`

##### Tests
- SYSTEM_APPEND names every toolHandlers tool
- SKILL.md links the references that mention talk_edit and talk_compose

##### Depends on
- **F5.2** talk_insert_element via compose insert
- **F5.3** talk_delete_element via compose delete
- **F5.4** talk_builds: get, set, add, remove
- **F5.8** talk_cues read tool
- **F5.9** talk_edit tool: whitelisted leaf ops
- **F5.10** talk_edit batch with cost caps
- **F5.11** talk_compose tool: insert, delete and duplicate intents
- **B9.2** talk_preset_save tool and the shared Claude preset checks

### [F6a] Review and revert Claude's last turn

**Area** F claude-collab · **sprint** S6

#### Goal
After a turn, the person sees what Claude changed and can accept it, revert it all or revert one file. Each revert is a single undoable step. Claude's edits never sit on the person's undo stack, so Ctrl+Z stays for the person's own edits.

#### Acceptance
The review card lists the beats, elements, files and excluded files with reasons. Ctrl+Z after a turn never undoes Claude's write. Revert restores the bytes as one step, and Ctrl+Z then re-applies Claude's work. A file the person edited afterwards reports a conflict (unless F7 can rebase it) while the others still revert.

#### Sub-issues
- **F6.1** app-core: lastTurn model and inverseForFiles (about 150 lines)
- **F6.2** EditSession.performRevert (about 80 lines)
- **F6.3** Linux: turnAccept and turnRevert commands, lastTurn view, self-test (about 170 lines)
- **F6.4** Renderer: turn review card (about 170 lines)

#### [F6.1] app-core: lastTurn model and inverseForFiles

**Part of** **F6a** Review and revert Claude's last turn · area F claude-collab · sprint S6
**Estimate:** about 150 changed lines.

##### Scope
ClaudeChat.apply handles claude.turn with review, accept, markReverted and markConflict. A new turn replaces an unreviewed one, which counts as accepted. inverseForFiles goes in edit-protocol.ts.

##### Files
- `packages/app-core/src/claude-chat.ts`
- `packages/app-core/src/edit-protocol.ts`
- `packages/app-core/test/claude-chat.test.ts`
- `packages/app-core/test/edit-session.test.ts`

##### Tests
- transitions
- per-file inverse
- replacement by a later turn

##### Depends on
- **F4.6** claude.turn notification protocol (TS, Swift, fixture), inert

#### [F6.2] EditSession.performRevert

**Part of** **F6a** Review and revert Claude's last turn · area F claude-collab · sprint S6
**Estimate:** about 80 changed lines.

##### Scope
Runs serially, pushes the re-apply inverse as one undo entry titled "Revert Claude's changes", rethrows conflicts without touching the stacks, and prunes redo by files. Claude's own writes still only reach the stacks through externalChange pruning.

##### Files
- `packages/app-core/src/edit-session.ts`
- `packages/app-core/test/edit-session.test.ts`

##### Tests
- the pushed entry re-applies
- a conflict leaves the stacks
- unrelated redo is kept

##### Depends on
- **F3.2** EditSession: queued externalChange(paths); conflicts prune

#### [F6.3] Linux: turnAccept and turnRevert commands, lastTurn view, self-test

**Part of** **F6a** Review and revert Claude's last turn · area F claude-collab · sprint S6
**Estimate:** about 170 changed lines.

##### Scope
Commands, controller wiring with markConflict, ClaudeState.lastTurn, and a self-test step: a scripted Claude write, Ctrl+Z leaves it in place, Revert restores the pre-turn bytes, Ctrl+Z re-applies Claude's bytes.

##### Files
- `apps/linux/src/main/claude/claude-controller.ts`
- `apps/linux/src/main/claude/install.ts`
- `apps/linux/src/main/claude/chat-view.ts`
- `apps/linux/src/shared/commands/claude.ts`
- `apps/linux/src/shared/state/claude.ts`
- `apps/linux/test/claude-controller.test.ts`
- `apps/linux/src/main/selftest/steps-claude.ts`

##### Tests
- revert all and revert one
- a conflict
- accept
- self-test PASS

##### Depends on
- **F6.1** app-core: lastTurn model and inverseForFiles
- **F6.2** EditSession.performRevert

#### [F6.4] Renderer: turn review card

**Part of** **F6a** Review and revert Claude's last turn · area F claude-collab · sprint S6
**Estimate:** about 170 changed lines.

##### Scope
TurnReview.tsx with a summary, expandable lists where beats seek and elements select, Accept, Revert and per-file Revert, and the excluded files with reasons (mixed, created, too large, written outside Claude's file tools).

##### Files
- `apps/linux/src/renderer/src/claude/TurnReview.tsx`
- `apps/linux/src/renderer/src/claude/ClaudePane.tsx`
- `apps/linux/src/renderer/src/claude/pane-text.ts`
- `apps/linux/src/renderer/src/claude/claude.css`
- `apps/linux/test/claude-pane-text.test.ts`

##### Tests
- summary and reason strings
- renderer-imports

##### Depends on
- **F6.3** Linux: turnAccept and turnRevert commands, lastTurn view, self-test

## S7: Layout tools: multi-select, align, group, draw-to-place, Painter

**Goal.** The person selects several objects, aligns, distributes, matches size, groups and ungroups, draws new elements by dragging, and paints one element's animations onto others, each one undo step. Claude's last-turn changes are marked on the canvas.

**Demo.** At dfb.needs, marquee-select #need1 to #need5, distribute them horizontally and undo once; align them to the slide centre from the inspector. Group #need1 and #need2 with Ctrl+G, then ungroup with Ctrl+Shift+G, each byte-exact. Arm Box and drag it on the stage with snapping. Use the Animation Painter to copy #bugchip's literal B.in entrance onto the S3 box and #demo-note in one undo step. Drag a motion-path preset's handles to reshape its route. After a Claude turn, its changed elements have dashed outlines and the navigator shows Claude dots. In tests: insertSvgElement adds a rect inside #need1's svg; deleteSvgParts removes #nl1 and #nl2 in one edit; connector anchor and elbow routes match fixtures.

### [D1] Multi-selection in the canvas overlay

**Area** D layout-tools · **sprint** S7

#### Goal
Shift or Ctrl-click, marquee and selectAll select several objects. Drag, nudge and resize post one message for the whole set.

#### Acceptance
Under opts.build on Chromium and WebKit: shift-click #need1 and #need2 gives a 2-item selection; a marquee selects both; dragging posts one moveMany; a union handle posts resizeMany. Without opts.build the existing canvas tests pass unchanged.

#### Sub-issues
- **D1.1** Selection set model, toggle and selection message (about 160 lines)
- **D1.2** Member outlines, union handles, Escape and Tab for the set (about 110 lines)
- **D1.3** Marquee selection and selectAll (about 170 lines)
- **D1.4** Move and nudge the set as one message (about 180 lines)
- **D1.5** Resize the set and scale x-group members (about 170 lines)

#### [D1.1] Selection set model, toggle and selection message

**Part of** **D1** Multi-selection in the canvas overlay · area D layout-tools · sprint S7
**Estimate:** about 160 changed lines.

##### Scope
canvas.js, gated by A6.1's opts.build: C.set, with the primary kept in C.sel; toggle with the id-only and no-nesting rules (set members are always ids, never addresses, because A1.1 refuses addresses inside a batch); selectMany(ids, {silent}) and items(); shift or ctrl-click toggles; select gains ids, and a selection message is posted.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
Toggling; an address maps to its id'd ancestor; ancestor replacement; silent selectMany; a regression run without the gate.

##### Depends on
- **A6.1** opts.build gate and Delete/Backspace keys

#### [D1.2] Member outlines, union handles, Escape and Tab for the set

**Part of** **D1** Multi-selection in the canvas overlay · area D layout-tools · sprint S7
**Estimate:** about 110 changed lines.

##### Scope
A .sc-m outline pool. Union box handles appear only when every member is movable. Escape clears the set, and Tab collapses it to the primary.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
Outlines and union box; Escape and Tab; a single selection has no .sc-m.

##### Depends on
- **D1.1** Selection set model, toggle and selection message

#### [D1.3] Marquee selection and selectAll

**Part of** **D1** Multi-selection in the canvas overlay · area D layout-tools · sprint S7
**Estimate:** about 170 changed lines.

##### Scope
An empty-stage drag draws a marquee that selects fully contained outermost objects; Shift adds. C.selectAll(). A hitBlocked hook that D6.6 (lock) and D6.8 (hide) fill in.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
Containment; shift-add; a 2 px drag deselects; selectAll skips #ghost and #black.

##### Depends on
- **D1.1** Selection set model, toggle and selection message

#### [D1.4] Move and nudge the set as one message

**Part of** **D1** Multi-selection in the canvas overlay · area D layout-tools · sprint S7
**Estimate:** about 180 changed lines.

##### Scope
startDrag captures every member. targets() accepts a Set. The union rect snaps. Per-member deltas are divided by unit(el). onUp and nudges post moveMany {items:[{id,left,top,position?}]}.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
moveMany with a union guide; noSnapKey; one nudge message for the set; a single-move regression.

##### Depends on
- **D1.2** Member outlines, union handles, Escape and Tab for the set

#### [D1.5] Resize the set and scale x-group members

**Part of** **D1** Multi-selection in the canvas overlay · area D layout-tools · sprint S7
**Estimate:** about 170 changed lines.

##### Scope
Union handles scale each member's box about the anchor (Alt about the centre, Shift keeps aspect). A .x-group resize also scales its children. Posts resizeMany. When any member has a non-zero rotate angle the union resize handles are hidden and the set can only move (rotated set resize is out of this release; single rotated resize is D8.8).

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
Proportional scaling; Alt about the centre; a group plus children; handles hidden when a member has inline rotate.

##### Depends on
- **D1.4** Move and nudge the set as one message

### [D2a] Host plumbing for multi-selection

**Area** D layout-tools · **sprint** S7

#### Goal
Linux turns multi-moves into one undoable batch, keeps the set across reloads and routes Select All. Delete, Duplicate and talk_state act on the whole set.

#### Acceptance
At dfb.needs: drag #need1 and #need2 together, and one Ctrl+Z restores scenes/dfb.html byte for byte, with the menu reading 'Undo Move 2 Objects'; both stay selected after reload; Ctrl+A selects all visible objects, and Ctrl+A in a focused text field selects its text instead.

#### Sub-issues
- **D2.1** app-core: parse selection, moveMany and resizeMany into a batch (about 140 lines)
- **D2.2** EditingState.multi, bridge selectMany and items, selectedIds (about 120 lines)
- **D2.3** EditingController: multi messages, batch apply, restore and refresh (about 180 lines)
- **D2.4** Route Edit > Select All (about 70 lines)

#### [D2.1] app-core: parse selection, moveMany and resizeMany into a batch

**Part of** **D2a** Host plumbing for multi-selection · area D layout-tools · sprint S7
**Estimate:** about 140 changed lines.

##### Scope
CanvasItem and its schema. New message cases selection, moveMany and resizeMany. Because these messages come from a page that runs talk JS Claude wrote, the parser rejects more than 500 items, non-finite numbers, duplicate ids and addresses (a batch cannot carry addresses, A1.1). canvasMessageEditOp maps them to a batch of setStyle; a single item gives a plain setStyle. pluralTitle ('Move 2 Objects').

##### Files
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
Valid and invalid messages, including the item cap, an address and a NaN; batch args; the title; the single-item case.

##### Depends on
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [D2.2] EditingState.multi, bridge selectMany and items, selectedIds

**Part of** **D2a** Host plumbing for multi-selection · area D layout-tools · sprint S7
**Estimate:** about 120 changed lines.

##### Scope
EditingState.multi; bridge selectMany, items and selectAll; the canvas.selectMany command; EditingController.selectedIds(). A8.2's Delete, A8.4b's Duplicate and F1.2's talk_state switch to selectedIds().

##### Files
- `apps/linux/src/shared/state.ts`
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `apps/linux/src/shared/commands/canvas.ts`
- `apps/linux/src/main/app.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/main/build/controller.ts`
- `apps/linux/src/main/claude/chat-view.ts`
- `apps/linux/test/store.test.ts`

##### Tests
emptyEditing; command validation; delete with two ids sends one compose delete; duplicate with two ids; talk_state lists both ids.

##### Depends on
- **D2.1** app-core: parse selection, moveMany and resizeMany into a batch
- **D1.1** Selection set model, toggle and selection message
- **A8.2** Delete flow, and the Delete/Backspace/Escape key forwarding
- **A8.4b** Object clipboard, Duplicate, Paste and Cut
- **F1.2** Linux: canvasStateResult fills selected[]

#### [D2.3] EditingController: multi messages, batch apply, restore and refresh

**Part of** **D2a** Host plumbing for multi-selection · area D layout-tools · sprint S7
**Estimate:** about 180 changed lines.

##### Scope
handle() covers selection, moveMany and resizeMany. restore() silently reselects the set after a reload. perform() refreshes multi through items(). A fake editing harness that later D tests reuse.

##### Files
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/test/helpers/editing-harness.ts`
- `apps/linux/test/editing-multi.test.ts`

##### Tests
Multi set and clear; silent restore; one perform per moveMany; the refresh.

##### Depends on
- **D2.2** EditingState.multi, bridge selectMany and items, selectedIds

#### [D2.4] Route Edit > Select All

**Part of** **D2a** Host plumbing for multi-selection · area D layout-tools · sprint S7
**Estimate:** about 70 changed lines.

##### Scope
Replace role selectAll with edit.selectAll through A8.4a's routeEditCommand helper: a focused text field goes to webContents.selectAll, canvas text editing goes to the canvas, otherwise bridge.selectAll.

##### Files
- `apps/linux/src/main/menu.ts`
- `apps/linux/src/shared/commands/canvas.ts`
- `apps/linux/src/main/app.ts`
- `apps/linux/test/editing-multi.test.ts`

##### Tests
A focused field does not call the bridge; with nothing focused the bridge is called.

##### Depends on
- **D2.3** EditingController: multi messages, batch apply, restore and refresh
- **D1.3** Marquee selection and selectAll
- **A8.4a** routeEditCommand and routed Cut/Copy/Paste menu items

### [B6c] Animation Painter

**Area** B animation-library · **sprint** S7

#### Goal
PowerPoint's Animation Painter: copy one element's animations to one or more other elements in one undo step. Lands in S7 after the selection set (D2.2) so it paints the whole selection; listed after D2a in the S7 order. Literal JS entrances and exits are copied as build steps through E6.1's cueToStep (decision 5); locked JS rows are skipped with their lock reason.

#### Acceptance
Select #need1 with a fly-in, arm the Painter, select #need2 and #need3: both get the same steps in one batch, and one Ctrl+Z reverts every file. A literal JS entrance on #need1 arrives on the targets as a build step; locked JS rows are reported as not copied, with their lock reason.

#### Sub-issues
- **B6.11** Animation Painter command, controller and button (about 150 lines)
- **B6.12** Painter copies literal JS entrances and exits through cueToStep (about 90 lines)

#### [B6.11] Animation Painter command, controller and button

**Part of** **B6c** Animation Painter · area B animation-library · sprint S7
**Estimate:** about 150 changed lines.

##### Scope
- anim.paintArm stores the source id; the next selection change applies copyAnimations (B5.4) to every id in the selection (D2.2 selectedIds) as one batch of setBuilds, titled 'Animation Painter'
- double-click arms it sticky until Escape, like PowerPoint
- status reports the JS rows not copied (B6.12 then converts the literal ones)
- a Painter button in AnimationPane and Format > Animation Painter

##### Files
- `apps/linux/src/main/animations/animations-controller.ts`
- `apps/linux/src/shared/commands/animations.ts`
- `apps/linux/src/renderer/src/animations/AnimationPane.tsx`
- `apps/linux/src/main/animations/menu.ts`
- `apps/linux/test/animations-controller.test.ts`

##### Tests
- one batch for two targets
- sticky mode and Escape
- the skipped-row status
- painting onto the source is a no-op

##### Depends on
- **B5.4** copyAnimations transform (Animation Painter)
- **B6.4** AnimationPane list, row view-model, BeatInspector link
- **A1.2** Wire batch: sidecar, app-core and Swift
- **D2.2** EditingState.multi, bridge selectMany and items, selectedIds

#### [B6.12] Painter copies literal JS entrances and exits through cueToStep

**Part of** **B6c** Animation Painter · area B animation-library · sprint S7
**Estimate:** about 90 changed lines.

##### Scope
- animations-controller.ts: for each editable JS row in copyAnimations' jsRows whose kind is entrance or exit, E6.1's cueToStep maps the cue to a build step, the sel is rewritten to each target, and the step is added to that target's setBuilds in the same Painter batch; the source cue is left untouched (no deleteCue)
- locked rows, and editable rows that cueToStep refuses, stay skipped and the status lists each with its lock reason
- the undo title stays 'Animation Painter'

##### Files
- `apps/linux/src/main/animations/animations-controller.ts`
- `apps/linux/test/animations-controller.test.ts`

##### Tests
- a literal JS entrance on the source becomes a build step on two targets, in the one batch
- the source's cue file is not edited
- a locked JS row is skipped and its lock reason is in the status
- one undo reverts every file

##### Depends on
- **B6.11** Animation Painter command, controller and button
- **E6.1** app-core conversion composites

### [D3a] Align, distribute and match size

**Area** D layout-tools · **sprint** S7

#### Goal
The inspector shows a selected set. Align to the selection or the slide, distribute evenly and match size, each one undo step, from the menu and the inspector.

#### Acceptance
At dfb.needs on the 1920x1080 stage: the inspector shows '2 objects' for #need1 and #need2. Distributing #need1, #need5 and #need4 horizontally moves #need5 off left 810 and makes the two gaps equal within 1 px; one undo restores scenes/dfb.html byte for byte. #need3 (left 330) aligned to the slide's horizontal centre ends with left plus half its width at 960 within 1 px.

#### Sub-issues
- **D3.1** app-core arrange.ts (pure) (about 180 lines)
- **D2.5** Inspector multi view (about 110 lines)
- **D3.2a** Layout feature module skeleton (inert) (about 100 lines)
- **D3.2b** Arrange controller and the Format > Arrange items (about 150 lines)
- **D3.3** Inspector Arrange buttons (about 130 lines)

#### [D3.1] app-core arrange.ts (pure)

**Part of** **D3a** Align, distribute and match size · area D layout-tools · sprint S7
**Estimate:** about 180 changed lines.

##### Scope
align, distribute, matchSize, unionMove and arrangeOp, in stage px converted through unit. Unmovable items are skipped. Rotated items align by their axis-aligned bounding box.

##### Files
- `packages/app-core/src/arrange.ts`
- `packages/app-core/test/arrange.test.ts`

##### Tests
The edge and target table; distribute 3 and 5, and fewer than 3; unit 0.5; matchSize; a rotated item uses its bounding box.

##### Depends on
- **D2.1** app-core: parse selection, moveMany and resizeMany into a batch

#### [D2.5] Inspector multi view

**Part of** **D3a** Align, distribute and match size · area D layout-tools · sprint S7
**Estimate:** about 110 changed lines.

##### Scope
MultiInspector.tsx with 'N objects', member chips and union X/Y through arrangeOp's unionMove. The single view is unchanged. Moved here from D2a so it lands after D3.1 in sprint 7.

##### Files
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/src/renderer/src/layout/MultiInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/thumbs.css`

##### Tests
Typecheck. unionMove is tested in D3.1. The D7.2 header check.

##### Depends on
- **D2.3** EditingController: multi messages, batch apply, restore and refresh
- **D3.1** app-core arrange.ts (pure)

#### [D3.2a] Layout feature module skeleton (inert)

**Part of** **D3a** Align, distribute and match size · area D layout-tools · sprint S7
**Estimate:** about 100 changed lines.

##### Scope
main/layout/install.ts and main/layout/menu.ts with an empty Format > Arrange submenu, shared/commands/layout.ts with the command schema, registration in shared/commands.ts, layoutMenu added to FEATURE_MENUS (main/menu.ts:13) and the install call in app.ts. No command does anything yet.

##### Files
- `apps/linux/src/main/layout/install.ts`
- `apps/linux/src/main/layout/menu.ts`
- `apps/linux/src/shared/commands/layout.ts`
- `apps/linux/src/shared/commands.ts`
- `apps/linux/src/main/menu.ts`
- `apps/linux/src/main/app.ts`
- `apps/linux/test/layout-arrange.test.ts`

##### Tests
The menu renders with the submenu disabled; layout commands parse and unknown ones are rejected.

##### Depends on
- **D2.2** EditingState.multi, bridge selectMany and items, selectedIds

#### [D3.2b] Arrange controller and the Format > Arrange items

**Part of** **D3a** Align, distribute and match size · area D layout-tools · sprint S7
**Estimate:** about 150 changed lines.

##### Scope
main/layout/arrange-controller.ts reads bridge items, runs arrangeOp, then applies one op. Menu items for Align (left, centre, right, top, middle, bottom; to selection or slide), Distribute horizontally and vertically, and Match width, height and size, enabled by selection count.

##### Files
- `apps/linux/src/main/layout/arrange-controller.ts`
- `apps/linux/src/main/layout/menu.ts`
- `apps/linux/src/main/layout/install.ts`
- `apps/linux/src/shared/commands/layout.ts`
- `apps/linux/test/layout-arrange.test.ts`

##### Tests
Enablement by count; one op applied per command; a bad edge is rejected.

##### Depends on
- **D3.2a** Layout feature module skeleton (inert)
- **D3.1** app-core arrange.ts (pure)

#### [D3.3] Inspector Arrange buttons

**Part of** **D3a** Align, distribute and match size · area D layout-tools · sprint S7
**Estimate:** about 130 changed lines.

##### Scope
ArrangeButtons.tsx in the ObjectInspector Arrange section and in MultiInspector, with icons.

##### Files
- `apps/linux/src/renderer/src/layout/ArrangeButtons.tsx`
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/src/renderer/src/layout/MultiInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/icons.tsx`

##### Tests
Typecheck. The D7.2 self-test.

##### Depends on
- **D3.2b** Arrange controller and the Format > Arrange items
- **D2.5** Inspector multi view

### [D4] Group and ungroup

**Area** D layout-tools · **sprint** S7

#### Goal
Ctrl+G wraps siblings in an x-group div and Ctrl+Shift+G removes it. Each is an exact-inverse op, refused when it would change layout or what Claude's motion selects. The wrapper records who made it.

#### Acceptance
Grouping #need1 and #need2 keeps their rects identical, the wrapper carries class x-group and data-made="app", and undo is byte-identical. Ungrouping #stations is refused with layout-changed. Grouping is refused with motion-selection-changed on the patched dfb.js copy. macOS CI decodes the groupElements and ungroupElement fixtures.

#### Sub-issues
- **D4.1a** core groupElements op (about 150 lines)
- **D4.1b** groupElements refusals (about 90 lines)
- **D4.2** core ungroupElement op (about 140 lines)
- **D4.3** Wire groupElements (one PR) (about 170 lines)
- **D4.4** Wire ungroupElement (one PR) (about 120 lines)
- **D4.5** Sidecar motion guard for group and ungroup (about 160 lines)
- **D4.6** canvas.js planGroup and planUngroup (live-DOM trial) (about 190 lines)
- **D4.7** Linux Group and Ungroup commands and menu (about 170 lines)
- **D4.8** Group and Ungroup buttons (about 50 lines)

#### [D4.1a] core groupElements op

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 150 changed lines.

##### Scope
New edit-group.ts groupElements(scene, {ids, id, box, children, made?}, taken). It builds the wrapper div (class x-group, data-made from made, default app), moves the members inside it in document order, rebases each member's left and top through patchStyle, and returns makeEdit. Exported from edit.ts.

##### Files
- `packages/core/src/edit-group.ts`
- `packages/core/src/edit.ts`
- `packages/core/test/edit-group.test.ts`

##### Tests
The dfb.html group round trip; a between-member node goes below the wrapper; a member with no style attribute; made claude is written.

##### Depends on
None.

#### [D4.1b] groupElements refusals

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 90 changed lines.

##### Scope
Refusals in edit-group.ts: members that are not siblings, nested members, members inside an svg, a taken or malformed wrapper id, a children map that does not match ids, and a non-finite box.

##### Files
- `packages/core/src/edit-group.ts`
- `packages/core/test/edit-group.test.ts`

##### Tests
One test per refusal code.

##### Depends on
- **D4.1a** core groupElements op

#### [D4.2] core ungroupElement op

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 140 changed lines.

##### Scope
Removes the wrapper tags and rebases children. Refuses text in the wrapper, children without ids, extra style keys on the wrapper (including rotate, reason group-rotated) and an incomplete children map.

##### Files
- `packages/core/src/edit-group.ts`
- `packages/core/test/edit-group.test.ts`

##### Tests
Group then ungroup round trip; the core accepts #stations; refusals, including a rotated wrapper.

##### Depends on
- **D4.1a** core groupElements op

#### [D4.3] Wire groupElements (one PR)

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 170 changed lines.

##### Scope
protocol EditOps, EDIT_OPS and the checker (with made as app or claude); computeEdit using A2.8a's shared takenIds helper; app-core zod schema and TITLES 'Group'; Swift GroupArgs struct plus the new case in all five EditOp switch sites (elementId, name, decode, encode, title, EditProtocol.swift:248-350); fixture and docs/rpc.md row.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `docs/rpc.md`
- `packages/sidecar/test/edit.test.ts`
- `packages/sidecar/test/protocol.test.ts`
- `tests/rpc/talk.edit.request.groupElements.json`

##### Tests
Apply, revert and redo; a bad box; a bad made value; fixture coverage in TS and Swift.

##### Depends on
- **D4.1b** groupElements refusals
- **A2.8a** Extract takenIds into a shared sidecar helper

#### [D4.4] Wire ungroupElement (one PR)

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 120 changed lines.

##### Scope
The same plumbing for ungroupElement with the title 'Ungroup', including the five Swift switch sites.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `docs/rpc.md`
- `packages/sidecar/test/edit.test.ts`
- `tests/rpc/talk.edit.request.ungroupElement.json`

##### Tests
Group then ungroup reverts; fixture coverage.

##### Depends on
- **D4.2** core ungroupElement op
- **D4.3** Wire groupElements (one PR)

#### [D4.5] Sidecar motion guard for group and ungroup

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 160 changed lines.

##### Scope
New edit-guards.ts guardMotionTargets, which runs recordTalk before and after on a memoryHost and compares target ids and id-less counts per call. Codes motion-selection-changed and wrapper-referenced. It runs for every author, so Claude's talk_edit (F5.9) is guarded too.

##### Files
- `packages/sidecar/src/edit-guards.ts`
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
The patched dfb.js copy is refused; the unpatched copy is accepted; a referenced wrapper is refused; the guard runs with author claude.

##### Depends on
- **D4.4** Wire ungroupElement (one PR)

#### [D4.6] canvas.js planGroup and planUngroup (live-DOM trial)

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 190 changed lines.

##### Scope
A trial wrap or unwrap in the live DOM compares rects and computed styles within 0.5 px, then restores the nodes exactly. Returns the plan or a reason, and posts nothing.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
The union and offsets, with outerHTML identical after; the layout-changed rule; not-siblings; #stations; both engines.

##### Depends on
- **D1.1** Selection set model, toggle and selection message

#### [D4.7] Linux Group and Ungroup commands and menu

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 170 changed lines.

##### Scope
group-controller.ts: plan, then an id from talk.compose (intent id, kind group), then groupElements with made app, then select the group. The plan comes from the page, so main re-checks that its ids equal the selection and its numbers are finite before sending the op. Ungroup reselects the children. Refusals show a status line with an Ask Claude action through F2.6. Ctrl+G and Ctrl+Shift+G.

##### Files
- `apps/linux/src/main/layout/group-controller.ts`
- `apps/linux/src/main/layout/menu.ts`
- `apps/linux/src/main/layout/install.ts`
- `apps/linux/src/shared/commands/layout.ts`
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `apps/linux/test/layout-group.test.ts`

##### Tests
Args come from the plan; a plan with foreign ids is dropped; the refusal status; children reselected; enablement.

##### Depends on
- **D4.3** Wire groupElements (one PR)
- **D4.4** Wire ungroupElement (one PR)
- **D4.5** Sidecar motion guard for group and ungroup
- **D4.6** canvas.js planGroup and planUngroup (live-DOM trial)
- **D3.2a** Layout feature module skeleton (inert)
- **A7.5** talk.compose method: insert and id intents
- **F2.6** claude.askAbout command and focusRequest

#### [D4.8] Group and Ungroup buttons

**Part of** **D4** Group and ungroup · area D layout-tools · sprint S7
**Estimate:** about 50 changed lines.

##### Scope
ArrangeButtons gains Group and Ungroup buttons with icons.

##### Files
- `apps/linux/src/renderer/src/layout/ArrangeButtons.tsx`
- `apps/linux/src/renderer/src/thumbs/icons.tsx`

##### Tests
Typecheck. The D7.2 self-test.

##### Depends on
- **D4.7** Linux Group and Ungroup commands and menu
- **D3.3** Inspector Arrange buttons

### [D5] Draw-to-place tool mode

**Area** D layout-tools · **sprint** S7

#### Goal
Choosing Text, Box, Ellipse or Image arms a tool. Dragging on the stage draws the box with snapping, and the element is inserted there as one undo step through talk.compose.

#### Acceptance
Arm Box and drag near #need1's edge: the box snaps to it and matches the HUD. Esc disarms. A click inserts the default size. One Ctrl+Z removes the box and its default lifetime steps.

#### Sub-issues
- **D5.1** canvas.js tool mode (about 160 lines)
- **D5.2** Host: parse place and tool, layout.tool, place through compose insert (about 140 lines)
- **D5.3** Toolbar and Insert menu arm the tool (about 60 lines)

#### [D5.1] canvas.js tool mode

**Part of** **D5** Draw-to-place tool mode · area D layout-tools · sprint S7
**Estimate:** about 160 changed lines.

##### Scope
setTool(kind) sets a crosshair; a draw drag snaps through targets and nearest, with a W x H HUD; Shift squares and Alt draws from the centre; release posts place {kind, root, box}; Escape posts tool null; it disarms after one placement. Box kinds only: the endpoint drag for line and arrow kinds (Shift on 15 degree steps, the same step as A12.5 and D8.4) is D5.4a, which C5.8 reuses.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
A snapped place; Shift square; Alt centre; Escape; root; both engines.

##### Depends on
- **D1.1** Selection set model, toggle and selection message

#### [D5.2] Host: parse place and tool, layout.tool, place through compose insert

**Part of** **D5** Draw-to-place tool mode · area D layout-tools · sprint S7
**Estimate:** about 140 changed lines.

##### Scope
app-core parses place and tool (finite box, known kind). EditingState.tool. layout.tool calls bridge.setTool. place calls compose insert with an explicit box and root; a zero size uses the default. Escape forwarding is already in A8.2.

##### Files
- `packages/app-core/src/inspector-canvas.ts`
- `apps/linux/src/shared/state.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `apps/linux/src/shared/commands/layout.ts`
- `packages/app-core/test/inspector.test.ts`
- `apps/linux/test/layout-tool.test.ts`

##### Tests
Parse, including a bad kind and a NaN box; place calls compose with the box and root; default size for a zero box.

##### Depends on
- **D5.1** canvas.js tool mode
- **D2.3** EditingController: multi messages, batch apply, restore and refresh
- **D3.2a** Layout feature module skeleton (inert)
- **A7.5** talk.compose method: insert and id intents
- **A8.2** Delete flow, and the Delete/Backspace/Escape key forwarding

#### [D5.3] Toolbar and Insert menu arm the tool

**Part of** **D5** Draw-to-place tool mode · area D layout-tools · sprint S7
**Estimate:** about 60 changed lines.

##### Scope
BuildToolbar (through A8.6's tool slot) and the Insert menu send layout.tool and show a pressed state.

##### Files
- `apps/linux/src/renderer/src/canvas/BuildToolbar.tsx`
- `apps/linux/src/main/build/menu.ts`

##### Tests
layout-tool.test checks the Insert item command.

##### Depends on
- **D5.2** Host: parse place and tool, layout.tool, place through compose insert
- **A8.6** BuildToolbar with a tool slot

### [D7a] Layout conventions docs

**Area** D layout-tools · **sprint** S7

#### Goal
The app's Claude knows the x-group, data-name and data-locked conventions.

#### Acceptance
skill/academic-talk-film/references/engine-api.md and gotchas.md describe them, and packages/core/test/skill.test.ts passes.

#### Sub-issues
- **D7.1** Skill docs for x-group, data-name and data-locked (about 40 lines)

#### [D7.1] Skill docs for x-group, data-name and data-locked

**Part of** **D7a** Layout conventions docs · area D layout-tools · sprint S7
**Estimate:** about 40 changed lines.

##### Scope
A paragraph each in the bundled academic-talk-film skill (the only skill the Claude pane loads, runtime.ts:24, translate.ts:12): engine-api.md describes the x-group wrapper, data-name and data-locked; gotchas.md says not to target an x-group wrapper from motion and not to unlock or rename elements the person locked. Nothing goes to skill/lecture-slide-film.

##### Files
- `skill/academic-talk-film/references/engine-api.md`
- `skill/academic-talk-film/references/gotchas.md`

##### Tests
skill.test passes.

##### Depends on
None.

### [C4a] Shape ops in core: insert, multi-part delete, and addresses in batches

**Area** C diagram-editing · **sprint** S7

#### Goal
Core can add shapes and wire layers inside drawings, delete several SVG parts (with or without ids) in one edit, and a batch may carry an element address where it is safe, so delete and head toggles are one undo step.

#### Acceptance
An inserted rect in #need1's svg round trips. A wire layer at index 0 of #c4 is accepted and a nested svg is refused. deleteSvgParts removes two id-less rects of #need1 in one edit and reverts byte-identically. A batch whose first write to a scene uses an address folds; a later address step in the same file is refused with batch-address.

#### Sub-issues
- **C4.11** sidecar batch: allow an address in the first write to a file (about 60 lines)
- **C4.1** core: insertSvgElement (shapes inside svg or g) (about 160 lines)
- **C4.8** core: insertSvgElement may add a wire-layer <svg> under an HTML parent (about 70 lines)
- **C4.9** core: deleteSvgParts (several parts, ids or addresses, one edit) (about 140 lines)

#### [C4.11] sidecar batch: allow an address in the first write to a file

**Part of** **C4a** Shape ops in core: insert, multi-part delete, and addresses in batches · area C diagram-editing · sprint S7
**Estimate:** about 60 changed lines.

##### Scope
foldEdits (A1.1, sidecar edit.ts) refuses a step only when its editOpElementId is an address (A1.1's rule, so cue ops pass). This sub-issue relaxes that rule: an addressed op is allowed when no earlier step of the batch wrote the file it patches, because the address then resolves against unchanged text. The check runs after the step is computed, on its patched files. Otherwise batch-address is kept.

##### Files
- `packages/sidecar/src/edit.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- batch[setAttr on need1>svg>rect:2, setHold] folds and reverts
- an address after a write to the same scene is refused
- an address in a second scene after a write to the first folds
- a cue op step still passes

##### Depends on
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [C4.1] core: insertSvgElement (shapes inside svg or g)

**Part of** **C4a** Shape ops in core: insert, multi-part delete, and addresses in batches · area C diagram-editing · sprint S7
**Estimate:** about 160 changed lines.

##### Scope
Allowed tags: rect, circle, ellipse, line, polyline, polygon, path, text, tspan and g. Attributes use C2.1's allowlist plus id and class. script, foreignObject, a, use, image, animate, set, style and iframe are refused. Self-closing tags. Uses A2.6's insertChildPatch for placement. The parent is resolved by id or address. Duplicate ids are refused.

##### Files
- `packages/core/src/edit-svg.ts`
- `packages/core/src/edit.ts`
- `packages/core/test/edit-svg.test.ts`

##### Tests
- inline and indented parents
- round trip
- refusals for each forbidden tag and for on* attributes

##### Depends on
- **C2.1** core: setSvgAttrs
- **A2.6** core insertElement and exported insertChildPatch

#### [C4.8] core: insertSvgElement may add a wire-layer <svg> under an HTML parent

**Part of** **C4a** Shape ops in core: insert, multi-part delete, and addresses in batches · area C diagram-editing · sprint S7
**Estimate:** about 70 changed lines.

##### Scope
Tag svg is allowed only under an HTML parent and requires class x-wires and an id. It has a restricted style (position, inset, size, pointer-events, z-index) and an explicit end tag.

##### Files
- `packages/core/src/edit-svg.ts`
- `packages/core/test/edit-svg.test.ts`

##### Tests
- index 0 of #c4
- a nested svg is refused
- a missing id is refused
- round trip

##### Depends on
- **C4.1** core: insertSvgElement (shapes inside svg or g)

#### [C4.9] core: deleteSvgParts (several parts, ids or addresses, one edit)

**Part of** **C4a** Shape ops in core: insert, multi-part delete, and addresses in batches · area C diagram-editing · sprint S7
**Estimate:** about 140 changed lines.

##### Scope
edit-svg.ts deleteSvgParts(scene, keys): every key (id or address) resolves against the same pre-edit text, keys nested in another key are dropped, and each range is removed with A2.1's range helper (its line too when nothing else is on it), all in one makeEdit. Refuses an empty list, more than 200 keys, the scene root, and a key that is not inside an <svg> or is not an x-wires layer (deleteElement covers HTML).

##### Files
- `packages/core/src/edit-svg.ts`
- `packages/core/src/edit.ts`
- `packages/core/test/edit-svg.test.ts`

##### Tests
- two id-less rects of #need1 in one edit
- a connector plus its id-less heads
- nested keys
- the inverse is exact
- refusals

##### Depends on
- **C2.1** core: setSvgAttrs
- **A2.1** core deleteElement

### [C5b] Connector geometry (pure, in canvas.js)

**Area** C diagram-editing · **sprint** S7

#### Goal
Anchors and routes for connectors, usable without enable(), including elements rotated with D's rotate key.

#### Acceptance
Exact d strings for the straight, elbow and curve routes on synthetic boxes, and anchors on the DIAGRAM page's rotated box follow its rotation.

#### Sub-issues
- **C5.1** canvas: connector model, anchors, straight route (about 190 lines)
- **C5.14** canvas: elbow and curve routes, gap, heads (about 140 lines)

#### [C5.1] canvas: connector model, anchors, straight route

**Part of** **C5b** Connector geometry (pure, in canvas.js) · area C diagram-editing · sprint S7
**Estimate:** about 190 changed lines.

##### Scope
SageCanvas.wires: parseAnchor, restBox, anchorPoint, the straight route, toLayer and routeOf. info() fills svg.connector. restBox and anchorPoint apply the element's rest rotation read from computed style (the CSS rotate property or transform), so elements rotated with D's rotate key get rotated anchors.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- fractional and named anchors
- ellipse
- a scaled layer
- the rest box mid-entrance
- a rotated box
- the info block

##### Depends on
- **C1.7** DIAGRAM synthetic page and the opts.diagram default
- **C1.4** canvas and app-core: svg info in the select message

#### [C5.14] canvas: elbow and curve routes, gap, heads

**Part of** **C5b** Connector geometry (pure, in canvas.js) · area C diagram-editing · sprint S7
**Estimate:** about 140 changed lines.

##### Scope
Elbow and curve routes, data-gap, and headPath.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- exact d strings
- gap
- head orientation

##### Depends on
- **C5.1** canvas: connector model, anchors, straight route

### [B7c] Motion-path handles

**Area** B animation-library · **sprint** S7

#### Goal
Edit a motion path by dragging handles on the canvas.

#### Acceptance
A path drag writes params.points as one undo step.

#### Sub-issues
- **B7.6** Motion-path handles: drag and write (about 170 lines)

#### [B7.6] Motion-path handles: drag and write

**Part of** **B7c** Motion-path handles · area B animation-library · sprint S7
**Estimate:** about 170 changed lines.

##### Scope
Draggable handles; Shift locks an axis; Alt-click adds a point; Delete removes one. Posts path. parseCanvasMessage accepts it only with at most 64 finite points within four stage sizes (the page runs talk JS). The host maps it to anim.set params.points with the title 'Edit Motion Path'. The animations controller also makes B7.5's pending host call: CanvasBridge.showPath(id, params.points, closed) when a row with a path preset is selected, and hidePath when that row selection clears (the Linux app had no Animations pane when B7.5 landed).

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `apps/linux/src/main/animations/animations-controller.ts`
- `packages/engine/test/canvas.test.ts`

##### Tests
- the drag posts rounded points
- a path message with NaN or 65 points is dropped
- the controller produces setBuilds

##### Depends on
- **B7.5** Motion-path overlay (display)
- **B6.2** Animations controller: add, remove, move, set

### [F6b] Attribution marks on the canvas, navigator and inspector

**Area** F claude-collab · **sprint** S7

#### Goal
The person sees exactly which beats and elements Claude changed in its last turn.

#### Acceptance
After a turn, the canvas outlines changed elements, the navigator shows Claude dots, and the inspector shows a note. Accept or Revert clears all of these.

#### Sub-issues
- **F6.5** Navigator badges: Claude vs other (about 90 lines)
- **F6.6** Engine canvas.js: C.mark(ids) (about 110 lines)
- **F6.7** Linux: CanvasBridge.mark and re-mark after reload (about 80 lines)
- **F6.8** Inspector note and Ask Claude on changed elements (about 70 lines)

#### [F6.5] Navigator badges: Claude vs other

**Part of** **F6b** Attribution marks on the canvas, navigator and inspector · area F claude-collab · sprint S7
**Estimate:** about 90 changed lines.

##### Scope
HoldRow changed becomes 'claude', 'other' or undefined, derived through an inspector-model.ts helper, with CSS.

##### Files
- `apps/linux/src/renderer/src/thumbs/HoldRow.tsx`
- `apps/linux/src/renderer/src/thumbs/NavigatorPane.tsx`
- `apps/linux/src/renderer/src/thumbs/thumbs.css`
- `apps/linux/src/renderer/src/thumbs/inspector-model.ts`
- `apps/linux/test/thumbs-model.test.ts`

##### Tests
- claude wins over other
- accepted shows none

##### Depends on
- **F6.3** Linux: turnAccept and turnRevert commands, lastTurn view, self-test

#### [F6.6] Engine canvas.js: C.mark(ids)

**Part of** **F6b** Attribution marks on the canvas, navigator and inspector · area F claude-collab · sprint S7
**Estimate:** about 110 changed lines.

##### Scope
Dashed outlines from the element's bounding rect (so rotated elements are covered), pointer-events none, hidden while playing, cleared by mark([]). A new API the Mac never calls, so it is inert there.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
On Chromium and WebKit:
- one outline per id
- missing ids ignored
- clear
- hidden during play

##### Depends on
None.

#### [F6.7] Linux: CanvasBridge.mark and re-mark after reload

**Part of** **F6b** Attribution marks on the canvas, navigator and inspector · area F claude-collab · sprint S7
**Estimate:** about 80 changed lines.

##### Scope
bridge.mark. Marks are reapplied after each reload during review and cleared on accept or revert.

##### Files
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/main/claude/install.ts`
- `apps/linux/test/claude-controller.test.ts`

##### Tests
- re-sent after a reload
- cleared on accept

##### Depends on
- **F6.3** Linux: turnAccept and turnRevert commands, lastTurn view, self-test
- **F6.6** Engine canvas.js: C.mark(ids)

#### [F6.8] Inspector note and Ask Claude on changed elements

**Part of** **F6b** Attribution marks on the canvas, navigator and inspector · area F claude-collab · sprint S7
**Estimate:** about 70 changed lines.

##### Scope
An ObjectInspector note with Ask Claude about this (claude.askAbout topic 'turn') and Accept.

##### Files
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/inspector-model.ts`
- `apps/linux/test/thumbs-model.test.ts`

##### Tests
The note text per change kind.

##### Depends on
- **F6.3** Linux: turnAccept and turnRevert commands, lastTurn view, self-test
- **F2.6** claude.askAbout command and focusRequest

## S8: Rotation, arrow drawing, Layers panel, editing inside drawings

**Goal.** Objects rotate from a handle or field with presets composing on their angle, arrows are drawn tail to head, the Layers panel lists and locks objects, and SVG drawings can be entered, edited, resized and extended. Claude gets the group and drawing ops.

**Demo.** Rotate the S3 box 30 degrees with the canvas handle (15 degree snapping) and set 45 in the Rotation field; a spin preset on it starts from its own angle, and the handle never appears on the free arrow. Arm Arrow and drag from #c4-eye towards #bugchip with Shift for 15 degree steps. In the Layers tab, click the hidden #fifty-n to seek and select it; a locked object cannot be clicked on the canvas. Double-click #need1's icon, recolour its rect with var(--a1) in the Shape inspector, drag and resize it, then Insert > Shape in Drawing adds a rectangle; delete #nl2 from #needlines. Each step undoes byte for byte. Claude groups #need3 and #need4 through talk_edit and the wrapper carries data-made="claude".

### [D8a] Rotation: style key, canvas handle and inspector field

**Area** D layout-tools · **sprint** S8

#### Goal
Objects can be rotated from a canvas handle with snapping or from an inspector field, as one exact undo step, and entrances, exits and emphasis still play correctly on rotated objects. Rotation is never offered for a free arrow, inside a drawing, in node mode or for SVG parts.

#### Acceptance
Rotate #need3 with the handle while holding Shift: it snaps to 45 degrees and scenes/dfb.html gains rotate:45deg in its inline style; one Ctrl+Z restores the bytes. Type 30 in the inspector Rotation field: the same key is written. At dfb.needs the B.in entrance on a rotated #need3 ends at rotate 30deg. Selecting an x-arrow shows its endpoint handles and no rotate handle or Rotation field; the same holds inside a drawing scope and for an SVG part. macOS CI decodes setStyle-rotate.json.

#### Sub-issues
- **D8.1** core: the rotate style key (about 90 lines)
- **D8.2** Wire the rotate key (about 110 lines)
- **D8.3** canvas: rotated frames for outlines and info (about 175 lines)
- **D8.4** canvas: rotate handle with snapping and exclusions (about 195 lines)
- **D8.5** Host: parse rotate and apply it (about 90 lines)
- **D8.6** Inspector Rotation field (about 100 lines)
- **D8.7** Skill docs for rotation (about 30 lines)

#### [D8.1] core: the rotate style key

**Part of** **D8a** Rotation: style key, canvas handle and inspector field · area D layout-tools · sprint S8
**Estimate:** about 90 changed lines.

##### Scope
Representation decision: rotation is the CSS individual rotate property in the inline style (rotate:15deg), not transform:rotate() and not a wrapper. The engine animates transform through WAAPI (talk.js:62-94, B.in and B.out keyframes), which would replace an inline transform on every frame and through fill both; the rotate property composes with an animated transform (applied as translate, rotate, scale, then transform), so entrances end rotated, and no DOM change touches selectors, the motion guard or exact undo. Presets that animate rotate compose with this static angle through B1.3's rel, applied at runtime by A3.9. STYLE_KEYS and StyleProps (edit-html.ts:72-95) gain rotate; a number means degrees and is written with a deg unit (a UNIT table beside UNITLESS); a string must match a plain deg value; values outside -360 to 360 are refused with bad-style; null removes.

##### Files
- `packages/core/src/edit-html.ts`
- `packages/core/test/edit-html.test.ts`

##### Tests
A number writes rotate:15deg; a deg string; null removes; out of range and a non-deg string are refused; round trip byte-identical.

##### Depends on
- **A2.4** Style keys: fill, border, radius, opacity and zIndex

#### [D8.2] Wire the rotate key

**Part of** **D8a** Rotation: style key, canvas handle and inspector field · area D layout-tools · sprint S8
**Estimate:** about 110 changed lines.

##### Scope
protocol StyleArgs and STYLE_PROPS with the checker message; app-core styleArgsSchema and styleTitle 'Rotate'; Swift StyleArgs at every site (stored property, init parameter and assignment, CodingKeys at EditProtocol.swift:146, the decoder at :149-151, the isEmpty check at :158 and title at :161); fixture setStyle-rotate.json; docs/rpc.md row.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/test/protocol.test.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `docs/rpc.md`
- `tests/rpc/talk.edit.request.setStyle-rotate.json`

##### Tests
Checker accepts a number and refuses an object; zod parse; title; Swift and TS fixture coverage.

##### Depends on
- **D8.1** core: the rotate style key

#### [D8.3] canvas: rotated frames for outlines and info

**Part of** **D8a** Rotation: style key, canvas handle and inspector field · area D layout-tools · sprint S8
**Estimate:** about 175 changed lines.

##### Scope
angleOf(el) sums the computed rotate of the element and its ancestors up to the stage; frameOf(el) gives centre (the centre of the bounding rect, valid for any transform-origin), width and height from offsetWidth and offsetHeight times unit, and the angle. place() draws the outline and handles in the rotated frame, except for an x-arrow selection, where A12.5's two endpoint handles stay in place of the rotated frame. Resize handles are hidden while the angle is not 0 (D8.8 adds rotated resize); move still works because left and top are a translation. Union boxes (D1.2) keep using bounding rects. info() gains rotate, and app-core CanvasObject gets it. An engine composition test: an element with inline rotate:30deg and B.in keeps computed rotate 30deg mid-entrance and at rest.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
Outline corners match the rotated box within 0.5 px; resize handles hidden at 30 degrees; an x-arrow keeps its two endpoint handles and gets no rotated frame; info.rotate; the B.in composition check; both engines.

##### Depends on
- **D1.2** Member outlines, union handles, Escape and Tab for the set
- **A6.2** activeRoot, stack, root and paint info
- **A12.5** canvas: arrow endpoint handles

#### [D8.4] canvas: rotate handle with snapping and exclusions

**Part of** **D8a** Rotation: style key, canvas handle and inspector field · area D layout-tools · sprint S8
**Estimate:** about 195 changed lines.

##### Scope
rotatable(el) is false for an x-arrow (its direction comes from its endpoints), for an SVG part (any element inside an svg other than an outermost positioned svg, which rotates like a box), while C.scope is set (a drawing scope, C1.3a) and while C.nodes is set (node mode, read defensively so the check is inert until C2.12 lands). info() reports rotatable. A .sc-rot handle above the top edge of a single movable and rotatable selection under opts.build. Dragging computes the angle from the frame centre to the pointer; Shift snaps to 15 degree steps; without Shift the angle snaps magnetically to 0, 90, 180 and 270 within 4 degrees unless noSnapKey is held. A HUD shows degrees. The live preview writes el.style.rotate only; Escape during the drag restores the inline style exactly. Release posts {type:'rotate', id, rotate} normalised to the range above -180 up to 180, or rotate null at 0.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
Shift gives 15 degree steps; the magnetic 90; noSnapKey; Escape restores the style attribute; null at 0; no handle for a set or an unmovable element; no handle and rotatable false for an x-arrow, an SVG part, inside an entered drawing scope and with C.nodes set; an outermost svg gets the handle; both engines.

##### Depends on
- **D8.3** canvas: rotated frames for outlines and info
- **C1.3a** canvas: enter, select in and leave a drawing

#### [D8.5] Host: parse rotate and apply it

**Part of** **D8a** Rotation: style key, canvas handle and inspector field · area D layout-tools · sprint S8
**Estimate:** about 90 changed lines.

##### Scope
app-core parseCanvasMessage gains rotate (finite, within 360, ids only); canvasMessageEditOp maps it to setStyle {rotate}. CanvasObject gains rotatable from info(). The editing controller applies rotate through its existing generic path, and drops a rotate message whose id is not the current single selection or whose object is not rotatable.

##### Files
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`
- `apps/linux/test/editing-multi.test.ts`

##### Tests
Parse valid and invalid; rotatable is parsed; the op args; one perform per rotate message with the title 'Rotate'; a rotate for a non-rotatable object is dropped.

##### Depends on
- **D8.4** canvas: rotate handle with snapping and exclusions
- **D8.2** Wire the rotate key
- **D2.3** EditingController: multi messages, batch apply, restore and refresh

#### [D8.6] Inspector Rotation field

**Part of** **D8a** Rotation: style key, canvas handle and inspector field · area D layout-tools · sprint S8
**Estimate:** about 100 changed lines.

##### Scope
ObjectInspector's Position row (ObjectInspector.tsx:32) gains a Rotation number field in degrees, committing setStyle {rotate} through the same setStyle path as X and Y, with 0 sent as null. The field is hidden when the selected object is not rotatable (an x-arrow, an SVG part, inside a drawing scope or in node mode, all from CanvasObject.rotatable). inspector-model gains rotationValue for parse and clamping and showRotation for the visibility rule.

##### Files
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/inspector-model.ts`
- `apps/linux/test/build-inspector-model.test.ts`

##### Tests
rotationValue clamps and parses; 0 maps to null; showRotation is false for rotatable false (x-arrow, SVG part, scope, node mode) and true for a box; typecheck.

##### Depends on
- **D8.5** Host: parse rotate and apply it
- **D8.3** canvas: rotated frames for outlines and info

#### [D8.7] Skill docs for rotation

**Part of** **D8a** Rotation: style key, canvas handle and inspector field · area D layout-tools · sprint S8
**Estimate:** about 30 changed lines.

##### Scope
engine-api.md documents the rotate key and the inline rotate property. gotchas.md says that B.in and B.out offsets on a rotated element move along its rotated axes; that presets which animate rotate or scale (spin, teeter, grow) compose with the static angle through rel, so they start from the element's own rotation; and that only hand-written JS motion should animate transform, never the rotate property, which would replace the static angle through fill both.

##### Files
- `skill/academic-talk-film/references/engine-api.md`
- `skill/academic-talk-film/references/gotchas.md`

##### Tests
skill.test passes.

##### Depends on
- **D8.2** Wire the rotate key
- **B1.3** expandPreset: params to lowered calls
- **A3.9** runBuilds applies LoweredCall.rel to rotate and scale

### [A3b] Runtime rel composition for rotate and scale

**Area** A core-build · **sprint** S8

#### Goal
Presets that rotate or scale compose with the element's static transform at runtime, as B's presets expect, so a spin on an element that is already rotated starts from its own angle.

#### Acceptance
A spin preset on an element with inline rotate:30deg starts at 30deg and ends a full turn later. A rel scale on an element with scale 2 multiplies it. Calls without rel and talks without builds are unchanged, and lastEnd still equals recordTalk.

#### Sub-issues
- **A3.9** runBuilds applies LoweredCall.rel to rotate and scale (about 60 lines)

#### [A3.9] runBuilds applies LoweredCall.rel to rotate and scale

**Part of** **A3b** Runtime rel composition for rotate and scale · area A core-build · sprint S8
**Estimate:** about 60 changed lines.

##### Scope
talk-layout.js runBuilds: for a lowered call with rel, a rotate keyframe value is added to the target's static rotate (the inline or computed rotate property, which D8.1 writes), and a scale keyframe value is multiplied by the static scale, the same composition B7.1 uses in preview. Opacity keeps A3.8's op scaling. Calls without rel produce byte-identical keyframes.

##### Files
- `packages/engine/src/talk-layout.js`
- `packages/core/test/browser.test.ts`

##### Tests
browser.test (Chromium):
- spin on an element with inline rotate:30deg starts at 30deg and ends at 390deg
- a rel scale on scale:2 ends at twice the preset value
- a call without rel keeps the old keyframes
- lastEnd per beat still equals recordTalk

##### Depends on
- **A3.8** Engine runBuilds over lowered steps with anchors, plus Chromium parity
- **B1.3** expandPreset: params to lowered calls
- **D8.1** core: the rotate style key

### [D5b] Draw-to-place for arrows

**Area** D layout-tools · **sprint** S8

#### Goal
The free arrow primitive that A ships in sprint 3 can also be drawn by dragging from tail to head, with snapping and 15 degree steps (the same step as A12.5's endpoint handles and D8.4's rotate handle).

#### Acceptance
Arm Arrow and drag from #need1's right edge to #need2's left edge: the endpoints snap to both edges, one arrow element is inserted with data-made="app", and one Ctrl+Z removes it. Shift keeps the angle on 15 degree steps.

#### Sub-issues
- **D5.4a** canvas: endpoint drag for the arrow tool (about 130 lines)
- **D5.4b** Host: parse arrow place, compose insert and toolbar button (about 80 lines)

#### [D5.4a] canvas: endpoint drag for the arrow tool

**Part of** **D5b** Draw-to-place for arrows · area D layout-tools · sprint S8
**Estimate:** about 130 changed lines.

##### Scope
canvas.js: setTool('arrow') (and 'line' if A ships one) uses an exported endpoint drag: pointer down sets the tail, the drag sets the head, each endpoint snaps to target edges and centres, Shift constrains to 15 degree steps (the same step as A12.5 and D8.4), and the HUD shows length and angle; release posts place {kind:'arrow', root, x1, y1, x2, y2} in stage px. C5.8 reuses this endpoint drag for connectors.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
Endpoint order; snapped endpoints; Shift 15 degree steps; Escape disarms; both engines.

##### Depends on
- **D5.1** canvas.js tool mode

#### [D5.4b] Host: parse arrow place, compose insert and toolbar button

**Part of** **D5b** Draw-to-place for arrows · area D layout-tools · sprint S8
**Estimate:** about 80 changed lines.

##### Scope
app-core parses place {kind:'arrow', root, x1, y1, x2, y2} (finite endpoints, known kind). The host calls compose insert with kind arrow and the endpoints; a zero length uses A's default arrow. The toolbar Arrow button arms the tool.

##### Files
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/renderer/src/canvas/BuildToolbar.tsx`
- `apps/linux/test/layout-tool.test.ts`

##### Tests
Parse of a valid and a bad endpoint; place calls compose with the endpoints; the zero length default; the Arrow button command.

##### Depends on
- **D5.4a** canvas: endpoint drag for the arrow tool
- **D5.2** Host: parse place and tool, layout.tool, place through compose insert
- **D5.3** Toolbar and Insert menu arm the tool
- **A7.5** talk.compose method: insert and id intents

### [D6b] Layers panel: state, controller, pane and canvas lock

**Area** D layout-tools · **sprint** S8

#### Goal
A navigator tab lists the chapter's objects as a stacking-order tree with beat ranges and marks Claude's elements. Selecting a hidden row seeks and selects it. Locked objects cannot be clicked on the canvas.

#### Acceptance
In the dfb chapter (scene root #c4), #stations is the parent of #src1 to #stn5. Clicking the hidden #fifty-n seeks and selects it. Rows made by Claude show a Claude dot. An element with data-locked cannot be clicked or marquee-selected on the canvas but can be selected from Layers.

#### Sub-issues
- **D6.3a** Layers state slice and commands (about 90 lines)
- **D6.3b** LayersController (about 170 lines)
- **D6.4** LayersPane UI and navigator tab (about 185 lines)
- **D6.6** Lock in the canvas (data-locked) (about 100 lines)

#### [D6.3a] Layers state slice and commands

**Part of** **D6b** Layers panel: state, controller, pane and canvas lock · area D layout-tools · sprint S8
**Estimate:** about 90 changed lines.

##### Scope
shared/state/layers.ts with rows, the chapter and the hidden set; registration in shared/state.ts; layers.select, layers.refresh and layers.toggleHidden in shared/commands/layout.ts.

##### Files
- `apps/linux/src/shared/state/layers.ts`
- `apps/linux/src/shared/state.ts`
- `apps/linux/src/shared/commands/layout.ts`
- `apps/linux/test/store.test.ts`

##### Tests
The empty slice; command validation.

##### Depends on
- **D3.2a** Layout feature module skeleton (inert)

#### [D6.3b] LayersController

**Part of** **D6b** Layers panel: state, controller, pane and canvas lock · area D layout-tools · sprint S8
**Estimate:** about 170 changed lines.

##### Scope
main/layout/layers-controller.ts refreshes on boot, rebuild and chapter change through bridge.layers(times). The snapshot comes from the page, so main validates it with a schema before use: at most 2000 rows, ids that match the id pattern, name and snippet at most 120 chars, made only app or claude, finite numbers. layers.select seeks first for hidden rows (revealHold); an additive select calls selectMany.

##### Files
- `apps/linux/src/main/layout/layers-controller.ts`
- `apps/linux/src/main/layout/install.ts`
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `apps/linux/test/layers-controller.test.ts`

##### Tests
Refresh triggers; seek then select; additive select; an oversized or malformed snapshot is dropped.

##### Depends on
- **D6.3a** Layers state slice and commands
- **D6.1** canvas.js layers snapshot probe
- **D6.2** app-core layers model
- **D2.2** EditingState.multi, bridge selectMany and items, selectedIds

#### [D6.4] LayersPane UI and navigator tab

**Part of** **D6b** Layers panel: state, controller, pane and canvas lock · area D layout-tools · sprint S8
**Estimate:** about 185 changed lines.

##### Scope
NavigatorTab adds layers (Beats | Layers | Materials). LayersPane renders the tree with dimming for rows hidden at the current time and highlighting for the selection. Rows show a Claude dot when made is claude (the data-made mark from user decision 4) and an animation-count badge from SpineSnapshot builds, which opens the Animation pane in Element mode. All names render as text.

##### Files
- `apps/linux/src/renderer/src/App.tsx`
- `apps/linux/src/renderer/src/layout/LayersPane.tsx`
- `apps/linux/src/renderer/src/layout/layers.css`

##### Tests
Typecheck. The D7.2 self-test.

##### Depends on
- **D6.3b** LayersController
- **B6.4** AnimationPane list, row view-model, BeatInspector link

#### [D6.6] Lock in the canvas (data-locked)

**Part of** **D6b** Layers panel: state, controller, pane and canvas lock · area D layout-tools · sprint S8
**Estimate:** about 100 changed lines.

##### Scope
locked(el) feeds D1.3's hitBlocked. A locked element is not movable, not marquee-selected, can still be selected by the host, and info() reports locked. app-core CanvasObject gets locked.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`
- `packages/app-core/src/inspector-canvas.ts`

##### Tests
A click falls through; host select; no drag; the marquee skips it; the gate.

##### Depends on
- **D1.3** Marquee selection and selectAll

### [C1c] Wires in layers and the Linux drawing scope UI

**Area** C diagram-editing · **sprint** S8

#### Goal
Select wires in pointer-events:none layers, and enable drawings in the Linux app with a scope pill and menu.

#### Acceptance
A click on the midpoint of nl1 selects nl1. The scope pill shows. Enter Drawing and Leave Drawing are enabled correctly.

#### Sub-issues
- **C1.5** canvas: select wires in full-stage layers by geometry (about 170 lines)
- **C1.6a** Linux: diagram feature module skeleton (inert) (about 110 lines)
- **C1.6b** Linux: enable drawings, scope state and pill (about 130 lines)

#### [C1.5] canvas: select wires in full-stage layers by geometry

**Part of** **C1c** Wires in layers and the Linux drawing scope UI · area C diagram-editing · sprint S8
**Estimate:** about 170 changed lines.

##### Scope
isLayer and wireAt (isPointInFill, or sampled distance within max(sw/2, 6 px)), used only when the normal chain is empty.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- 3 px hits and 20 px misses
- a card wins
- issta26 nl1
- an undrawn wire is not hit

##### Depends on
- **C1.3a** canvas: enter, select in and leave a drawing

#### [C1.6a] Linux: diagram feature module skeleton (inert)

**Part of** **C1c** Wires in layers and the Linux drawing scope UI · area C diagram-editing · sprint S8
**Estimate:** about 110 changed lines.

##### Scope
- main/diagram install.ts and menu.ts, registered from app.ts and main/menu.ts
- shared/commands/diagram.ts with enterDrawing and leaveDrawing (no bare accelerator)
- the menu entries exist but stay disabled until C1.6b

##### Files
- `apps/linux/src/main/diagram/install.ts`
- `apps/linux/src/main/diagram/menu.ts`
- `apps/linux/src/main/menu.ts`
- `apps/linux/src/main/app.ts`
- `apps/linux/src/shared/commands.ts`
- `apps/linux/src/shared/commands/diagram.ts`
- `apps/linux/test/diagram-menu.test.ts`

##### Tests
- the commands register
- the menu items are present and disabled

##### Depends on
- **A8.1** Build feature module skeleton (inert)

#### [C1.6b] Linux: enable drawings, scope state and pill

**Part of** **C1c** Wires in layers and the Linux drawing scope UI · area C diagram-editing · sprint S8
**Estimate:** about 130 changed lines.

##### Scope
- CANVAS_OPTIONS diagram:true
- EditingState.scope
- the select handler stores the scope
- CanvasHost pill
- menu enablement for Enter Drawing and Leave Drawing

Escape forwarding is already in A8.2.

##### Files
- `apps/linux/src/main/canvas/canvas-script.ts`
- `apps/linux/src/shared/state.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/renderer/src/canvas/CanvasHost.tsx`
- `apps/linux/src/main/diagram/menu.ts`
- `apps/linux/test/diagram-menu.test.ts`
- `apps/linux/test/store.test.ts`

##### Tests
- menu enablement
- the scope patch and reset

##### Depends on
- **C1.6a** Linux: diagram feature module skeleton (inert)
- **C1.3b** canvas: keyboard navigation in a drawing (Enter, Escape, Tab)
- **C1.4** canvas and app-core: svg info in the select message
- **A8.2** Delete flow, and the Delete/Backspace/Escape key forwarding

### [C2b] Move, resize and inspect SVG parts

**Area** C diagram-editing · **sprint** S8

#### Goal
Wire setSvgAttrs, then move and resize SVG parts on the canvas and edit their paint and geometry in the Shape inspector, each one exact undo, with an end-to-end self-test.

#### Acceptance
Dragging a rect in #need1 changes only its x and y. A path move merges into one translate. The Shape inspector writes a hex stroke as an attribute and a token as inline style. Mac decodes the fixture. The drawing self-test passes.

#### Sub-issues
- **C2.2** Wire setSvgAttrs end to end (about 185 lines)
- **C2.3** canvas and app-core: drag and nudge attribute-positioned parts (about 190 lines)
- **C2.8** canvas: move path, polyline, polygon and g by transform, with reload (about 140 lines)
- **C2.4** canvas: resize handles for rect, image, ellipse and circle (about 150 lines)
- **C2.9** canvas: line endpoint handles and path/g scale (about 170 lines)
- **C2.5** canvas: an outermost positioned <svg> moves and resizes as a box (about 60 lines)
- **C2.6** Linux: Shape inspector paint section (about 170 lines)
- **C2.7** Linux: Shape inspector geometry rows (about 150 lines)
- **C2.10** Self-test: edit a drawing part (about 60 lines)

#### [C2.2] Wire setSvgAttrs end to end

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 185 changed lines.

##### Scope
- protocol and computeEdit, plus the addressedEdit union (edit.ts:95)
- app-core schema and titles
- Swift: a new setSvgAttrs case plus entries in every exhaustive switch in EditProtocol.swift (elementId :249, name :256, the CodingKeys list :277, decode :284, encode :305, title :336)
- fixture and docs/rpc.md row

Merged one at a time with the other EditProtocol.swift PRs.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.setSvgAttrs.json`
- `docs/rpc.md`
- `packages/sidecar/test/edit.test.ts`
- `packages/app-core/test/address.test.ts`

##### Tests
- x and y on an address assigns an id and reverts
- nl1 stroke
- fixture coverage (RPCFixtureTests on macOS CI)

##### Depends on
- **C2.1** core: setSvgAttrs

#### [C2.3] canvas and app-core: drag and nudge attribute-positioned parts

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 190 changed lines.

##### Scope
svgMovable, an svg drag through the inverse CTM, nudges, and the svg message mapped to setSvgAttrs. app-core re-validates the message (key length, attribute count, finite numbers, string caps) because the page runs talk JS; the core allowlist stays the final gate. Exposes svgMoveAttrs for D's align.

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/engine/test/canvas-diagram.test.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
- viewBox scaling
- the rotated circle
- Shift
- one nudge message
- a malformed svg message is dropped

##### Depends on
- **C1.4** canvas and app-core: svg info in the select message
- **C2.2** Wire setSvgAttrs end to end

#### [C2.8] canvas: move path, polyline, polygon and g by transform, with reload

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 140 changed lines.

##### Scope
A DOMMatrix merge and serialization. reload is set when a dash is inline. app-core honours reload.

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/engine/test/canvas-diagram.test.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
- the translate merge
- matrix()
- nl1 reload

##### Depends on
- **C2.3** canvas and app-core: drag and nudge attribute-positioned parts

#### [C2.4] canvas: resize handles for rect, image, ellipse and circle

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 150 changed lines.

##### Scope
Axis-aligned parts only. Shift keeps aspect, Alt resizes about the centre.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- the se handle
- circle r
- no handles on rotated parts

##### Depends on
- **C2.3** canvas and app-core: drag and nudge attribute-positioned parts

#### [C2.9] canvas: line endpoint handles and path/g scale

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 170 changed lines.

##### Scope
.sc-end handles for lines. A scale about the opposite edge for path and g, with reload.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- an endpoint drag
- the opposite edge stays fixed
- the scale merge

##### Depends on
- **C2.8** canvas: move path, polyline, polygon and g by transform, with reload
- **C2.4** canvas: resize handles for rect, image, ellipse and circle

#### [C2.5] canvas: an outermost positioned <svg> moves and resizes as a box

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 60 changed lines.

##### Scope
movable() admits positioned outermost svgs under opts.diagram. Layers stay backgrounds.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- the move message
- not movable without the option

##### Depends on
- **C1.3a** canvas: enter, select in and leave a drawing

#### [C2.6] Linux: Shape inspector paint section

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 170 changed lines.

##### Scope
ShapeInspector.tsx with Fill, Stroke, width, dash and cap, using A9.1's token list. shape-model.ts. ObjectInspector switches to it when o.svg is set.

##### Files
- `apps/linux/src/renderer/src/thumbs/ShapeInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/shape-model.ts`
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `apps/linux/test/shape-model.test.ts`

##### Tests
- hex gives an attribute
- var gives inline style
- None
- dash

##### Depends on
- **C1.4** canvas and app-core: svg info in the select message
- **C2.2** Wire setSvgAttrs end to end
- **A9.1** Fill/Border model and theme tokens

#### [C2.7] Linux: Shape inspector geometry rows

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 150 changed lines.

##### Scope
Rows per kind with a translate merge. Disabled with a hint when the part is not axis-aligned.

##### Files
- `apps/linux/src/renderer/src/thumbs/ShapeInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/shape-model.ts`
- `apps/linux/test/shape-model.test.ts`

##### Tests
- the mapping per kind
- the merge
- rotate is refused

##### Depends on
- **C2.6** Linux: Shape inspector paint section

#### [C2.10] Self-test: edit a drawing part

**Part of** **C2b** Move, resize and inspect SVG parts · area C diagram-editing · sprint S8
**Estimate:** about 60 changed lines.

##### Scope
steps-editing.ts: double-click need1's icon, drag the part, check setSvgAttrs, undo, and compare hashes.

##### Files
- `apps/linux/src/main/selftest/steps-editing.ts`

##### Tests
Self-test PASS.

##### Depends on
- **C2.3** canvas and app-core: drag and nudge attribute-positioned parts
- **C1.6b** Linux: enable drawings, scope state and pill

### [C4b] Add, delete and restack shapes inside a drawing

**Area** C diagram-editing · **sprint** S8

#### Goal
Insert rectangles, ellipses, lines, arrows and text into a drawing at the centre or by drawing them. Delete and restack parts, with or without ids. Each action is one undo step, and the SVG ops are covered by adversarial tests.

#### Acceptance
With #need1 in scope, Insert Rectangle adds an inline rect that is selected after the reload, and Ctrl+Z removes it byte-identically. Delete on an id-less part and Bring Forward work. Deleting a connector removes its heads in the same undo step. The diagram security tests pass.

#### Sub-issues
- **C4.2** Wire insertSvgElement end to end (about 170 lines)
- **C4.10** Wire deleteSvgParts end to end (about 150 lines)
- **C4.3** app-core: SVG shape templates (about 120 lines)
- **C4.4** canvas and bridge: drawing insert context, select with scope (about 100 lines)
- **C4.5** Linux: Insert > Shape in Drawing (about 170 lines)
- **C4.6** Delete SVG parts and connectors with their heads (about 120 lines)
- **C4.7** Draw-to-place inside a drawing (about 110 lines)
- **C4.12** Security tests for diagram ops and canvas svg messages (about 110 lines)

#### [C4.2] Wire insertSvgElement end to end

**Part of** **C4b** Add, delete and restack shapes inside a drawing · area C diagram-editing · sprint S8
**Estimate:** about 170 changed lines.

##### Scope
- protocol and computeEdit, with takenIds (A2.8a's shared helper) across files
- app-core 'Insert Shape'
- Swift: a new insertSvgElement case plus entries in every exhaustive switch in EditProtocol.swift (elementId, name, CodingKeys, decode, encode, title)
- fixture and docs/rpc.md row

Merged one at a time with the other EditProtocol.swift PRs.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.insertSvgElement.json`
- `docs/rpc.md`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- revert
- duplicate-id from layers.html
- a bad tag
- fixture coverage (macOS CI)

##### Depends on
- **C4.1** core: insertSvgElement (shapes inside svg or g)
- **A2.8a** Extract takenIds into a shared sidecar helper

#### [C4.10] Wire deleteSvgParts end to end

**Part of** **C4b** Add, delete and restack shapes inside a drawing · area C diagram-editing · sprint S8
**Estimate:** about 150 changed lines.

##### Scope
- protocol and computeEdit (keys must share one scene)
- app-core schema and title 'Delete Shapes'
- Swift: a new deleteSvgParts case plus entries in every exhaustive switch in EditProtocol.swift
- fixture and docs/rpc.md row

Merged after C4.2, never in parallel with another Swift op PR.

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/src/edit.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/mac/Sources/SageTalkCore/EditProtocol.swift`
- `tests/rpc/talk.edit.request.deleteSvgParts.json`
- `docs/rpc.md`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- two addressed rects revert
- keys across scenes are refused
- fixture coverage (macOS CI)

##### Depends on
- **C4.9** core: deleteSvgParts (several parts, ids or addresses, one edit)
- **C4.2** Wire insertSvgElement end to end

#### [C4.3] app-core: SVG shape templates

**Part of** **C4b** Add, delete and restack shapes inside a drawing · area C diagram-editing · sprint S8
**Estimate:** about 120 changed lines.

##### Scope
shapeTemplate for rect, rounded rect, ellipse, line, arrow (one path with its head in d) and text, with paint copied from neighbours and a made argument (app or claude) written as data-made. Ids come from talk.compose, not from here.

##### Files
- `packages/app-core/src/svg-shapes.ts`
- `packages/app-core/test/svg-shapes.test.ts`

##### Tests
- attrs per kind
- arrow orientation
- box to attrs
- made app and claude

##### Depends on
None.

#### [C4.4] canvas and bridge: drawing insert context, select with scope

**Part of** **C4b** Add, delete and restack shapes inside a drawing · area C diagram-editing · sprint S8
**Estimate:** about 100 changed lines.

##### Scope
diagramInfo() and select(id, {scope}), plus the bridge methods.

##### Files
- `packages/engine/src/canvas.js`
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- the scaled centre
- a g becomes the parent
- scope re-entry after a reload

##### Depends on
- **C1.3a** canvas: enter, select in and leave a drawing

#### [C4.5] Linux: Insert > Shape in Drawing

**Part of** **C4b** Add, delete and restack shapes inside a drawing · area C diagram-editing · sprint S8
**Estimate:** about 170 changed lines.

##### Scope
diagram.insertShape: diagramInfo, then an id from talk.compose, then the template with made app, then apply, then select in scope; text starts editing. A self-test step.

##### Files
- `apps/linux/src/shared/commands/diagram.ts`
- `apps/linux/src/main/diagram/install.ts`
- `apps/linux/src/main/diagram/menu.ts`
- `apps/linux/src/main/selftest/steps-editing.ts`
- `apps/linux/test/diagram-insert.test.ts`

##### Tests
- the op mapping
- a no-scope status
- self-test

##### Depends on
- **C4.2** Wire insertSvgElement end to end
- **C4.3** app-core: SVG shape templates
- **C4.4** canvas and bridge: drawing insert context, select with scope
- **C1.6b** Linux: enable drawings, scope state and pill
- **A7.5** talk.compose method: insert and id intents

#### [C4.6] Delete SVG parts and connectors with their heads

**Part of** **C4b** Add, delete and restack shapes inside a drawing · area C diagram-editing · sprint S8
**Estimate:** about 120 changed lines.

##### Scope
In scope, A's Delete acts on the part key. compose delete (A7.6a) groups keys per scene: SVG parts, any SVG address, and a connector together with the head paths that name it become one deleteSvgParts op. When an id key has lifetime steps, removeStepsOps join it in a batch, which C4.11 allows because deleteSvgParts is the first write to that scene; with no steps the plain op is returned without a batch. Address resolution for deleteElement and reorderElement on HTML elements is A2.3's (addressedEdit union and dispatch), so this sub-issue does not touch sidecar edit.ts; Bring Forward on an id-less part uses A2.3's addressed reorderElement.

##### Files
- `packages/sidecar/src/build/compose.ts`
- `apps/linux/src/main/diagram/install.ts`
- `packages/sidecar/test/compose.test.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- delete an addressed rect and revert
- a connector with id-less heads goes in one undo step
- a connector with lifetime steps gives one batch that reverts
- Bring Forward on an id-less part reverts through A2.3's addressed reorderElement

##### Depends on
- **C4.10** Wire deleteSvgParts end to end
- **C4.11** sidecar batch: allow an address in the first write to a file
- **A7.6a** talk.compose: delete intent
- **A2.3** Wire deleteElement and reorderElement, by id and by address
- **A8.2** Delete flow, and the Delete/Backspace/Escape key forwarding

#### [C4.7] Draw-to-place inside a drawing

**Part of** **C4b** Add, delete and restack shapes inside a drawing · area C diagram-editing · sprint S8
**Estimate:** about 110 changed lines.

##### Scope
When D's tool is armed in a scope, the dragged box (D5.1) or the line and arrow endpoints (D5.4a's endpoint drag) are converted to user units through toUser().

##### Files
- `packages/engine/src/canvas.js`
- `apps/linux/src/main/diagram/install.ts`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- a user-unit box in a scaled svg
- user-unit line endpoints in a scaled svg

##### Depends on
- **C4.5** Linux: Insert > Shape in Drawing
- **D5.1** canvas.js tool mode
- **D5.4a** canvas: endpoint drag for the arrow tool

#### [C4.12] Security tests for diagram ops and canvas svg messages

**Part of** **C4b** Add, delete and restack shapes inside a drawing · area C diagram-editing · sprint S8
**Estimate:** about 110 changed lines.

##### Scope
Adversarial, table-driven tests, with fixes where they fail:
- core setSvgAttrs, insertSvgElement and deleteSvgParts refuse script, foreignObject, iframe, a, use, image, animate, set and style tags, on* attributes, href and xlink:href, javascript: and url( values, values over 4096 characters and more than 32 attributes per op
- app-core drops oversized or malformed svg messages and select svg info blocks from the canvas page

Adds a Diagram section to docs/security.md (created by A11.1). Only messages that exist in S8 are tested here: the text and connect caps land with their parsers in C3.2 and C5.8, and the nodes (C2.15) and convert (C5.17a) caps are tested in A11.2.

##### Files
- `packages/core/test/edit-svg-security.test.ts`
- `packages/app-core/test/inspector-security.test.ts`
- `packages/core/src/edit-svg.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `docs/security.md`

##### Tests
Every hostile case is refused with its code, and the scene bytes are unchanged.

##### Depends on
- **C4.10** Wire deleteSvgParts end to end
- **C2.3** canvas and app-core: drag and nudge attribute-positioned parts
- **A11.1** Security review: threat model and sidecar regression tests

### [F5c] Claude tools for group, ungroup and drawing ops

**Area** F claude-collab · **sprint** S8

#### Goal
Claude can group, ungroup and edit inside SVG drawings with the same ops the GUI uses, through talk_edit, and everything it creates is marked as made by Claude.

#### Acceptance
talk_edit groupElements on #need1 and #need2 then ungroupElement reverts byte for byte, the new group carries data-made="claude", and D4.5's motion guard refuses the same cases it refuses for the GUI. talk_edit setSvgAttrs, insertSvgElement and deleteSvgParts round trip, inserted SVG parts carry data-made="claude", and they carry no script, on* or foreignObject.

#### Sub-issues
- **F5.12** talk_edit gains groupElements, ungroupElement, setSvgAttrs, insertSvgElement and deleteSvgParts (about 150 lines)

#### [F5.12] talk_edit gains groupElements, ungroupElement, setSvgAttrs, insertSvgElement and deleteSvgParts

**Part of** **F5c** Claude tools for group, ungroup and drawing ops · area F claude-collab · sprint S8
**Estimate:** about 150 changed lines.

##### Scope
Rows added to CLAUDE_EDIT_OPS, with the sidecar checkers reused.
- groupElements is forced to made 'claude' on the new group, and insertSvgElement is forced to data-made="claude" on the inserted part, whatever Claude passes, as F5.9 does for insertElement
- deleteSvgParts (C4.10) takes the same addressed keys as the GUI, all in one scene
- setSvgAttrs and insertSvgElement refuse script, on* attributes, foreignObject and javascript: hrefs from Claude
- the group ops run through the same sidecar edit path, so D4.5's guard applies

Docs lines in skill/academic-talk-film/references/engine-api.md. Rotation needs no row: once D's rotate style key lands, setStyle carries it.

##### Files
- `packages/sidecar/src/claude/edit-tools.ts`
- `skill/academic-talk-film/references/engine-api.md`
- `packages/sidecar/test/claude-edit-tools.test.ts`

##### Tests
- group then ungroup inverse is exact
- made is forced to claude on groupElements and on insertSvgElement
- deleteSvgParts on two addressed rects reverts exactly
- the motion guard refusal reaches Claude as an error
- a script or onload part is refused

##### Depends on
- **F5.10** talk_edit batch with cost caps
- **D4.4** Wire ungroupElement (one PR)
- **D4.5** Sidecar motion guard for group and ungroup
- **C2.2** Wire setSvgAttrs end to end
- **C4.2** Wire insertSvgElement end to end
- **C4.10** Wire deleteSvgParts end to end

## S9: Connectors, node editing, SVG text, finishing and verification

**Goal.** Connectors are drawn with a tool and stay attached while dragging, paths are edited point by point, SVG text is retyped, the Layers panel and rotation are finished, and every area passes its self-test and security review.

**Demo.** Draw a connector from #c4-eye to #bugchip, drag #bugchip and watch it reroute in the same undo step; talkc reroute --check reports nothing stale. Ask Claude to connect #need1 to #need2: it uses talk_compose connect. Retype the 'patch' label in the tools.cr loop ring. Edit Points on #nl1: drag its vertex, add a vertex and remove it, each one exact undo. In Layers, rename, lock and restack #fifty-n. Rotate #need1 to #need5 as a set about their centre in one undo step, and restyle all five with Fill & Border. Edit a preset's keyframes in the keyframe table. bash apps/linux/scripts/selftest.sh fixtures/issta26 passes every area's steps, and the D9 and F8 adversarial suites pass.

### [C3] Retype SVG text

**Area** C diagram-editing · **sprint** S9

#### Goal
Retype and restyle text inside drawings, each one exact undo through setText and setSvgAttrs.

#### Acceptance
Double-click 'patch' in the loop ring, type 'fix' and press Enter: the file has >fix<, and undo is identical. A text with tspans goes to the tspan.

#### Sub-issues
- **C3.1** canvas: in-place SVG text editor (about 170 lines)
- **C3.3** canvas: SVG text integration (about 90 lines)
- **C3.2** Linux: SVG text in the Shape inspector (about 130 lines)

#### [C3.1] canvas: in-place SVG text editor

**Part of** **C3** Retype SVG text · area C diagram-editing · sprint S9
**Estimate:** about 170 changed lines.

##### Scope
An overlay input over the client box with live textContent. Commits an escaped text message. Escape restores. Refuses svg-text-parts and non-axis-aligned text.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- escaping
- Escape
- the tspan refusal
- WebKit

##### Depends on
- **C1.3a** canvas: enter, select in and leave a drawing

#### [C3.3] canvas: SVG text integration

**Part of** **C3** Retype SVG text · area C diagram-editing · sprint S9
**Estimate:** about 90 changed lines.

##### Scope
Typing starts an edit. takeText and commitText. Tab. Double-click in scope.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- takeText
- the issta26 .loopring commit

##### Depends on
- **C3.1** canvas: in-place SVG text editor

#### [C3.2] Linux: SVG text in the Shape inspector

**Part of** **C3** Retype SVG text · area C diagram-editing · sprint S9
**Estimate:** about 130 changed lines.

##### Scope
A Content field through svgTextHtml. Size, Weight and Anchor. The refused-reason status. app-core parses the text message with caps (key length, text length, finite fields) because the page runs talk JS.

##### Files
- `apps/linux/src/renderer/src/thumbs/ShapeInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/shape-model.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `packages/app-core/test/inspector.test.ts`
- `apps/linux/test/shape-model.test.ts`

##### Tests
- escaping
- the reason parse
- anchor and size ops
- an oversized or malformed text message is dropped

##### Depends on
- **C3.1** canvas: in-place SVG text editor
- **C2.6** Linux: Shape inspector paint section

### [C2c] Node-level path editing

**Area** C diagram-editing · **sprint** S9

#### Goal
Edit the points of paths, polylines and polygons: drag vertices, drag Bezier control handles, and add or remove vertices. Each gesture is one setSvgAttrs and one exact undo, and untouched segments keep their bytes.

#### Acceptance
In need1's check path (M 113 80 L 121 88 L 136 72), dragging the middle vertex rewrites only those two numbers. Adding a vertex, removing it, and dragging a control handle on the DIAGRAM page's Bezier path each give one undo step that restores the bytes. Parse then serialize is the identity on every d and points value in issta26.

#### Sub-issues
- **C2.11** canvas: path data model (pure) (about 180 lines)
- **C2.12** canvas: node mode and vertex drag (about 180 lines)
- **C2.13** canvas: Bezier control handles (about 170 lines)
- **C2.14** canvas: add and remove vertices (about 180 lines)
- **C2.15** Linux: Edit Points command, node inspector row and self-test (about 170 lines)

#### [C2.11] canvas: path data model (pure)

**Part of** **C2c** Node-level path editing · area C diagram-editing · sprint S9
**Estimate:** about 180 changed lines.

##### Scope
SageCanvas.pathd, usable without enable():
- parse d into segments (M L H V C S Q T A Z, absolute or relative) keeping each token's text
- nodes() gives vertices with their in and out control points in user units
- setNode and setControl rewrite only the changed numbers, keeping the command letter (relative values recomputed) and the number style
- an H or V segment whose vertex moves off its axis becomes L
- an arc keeps its radii and flags when its endpoint moves
- the same model for polyline and polygon points

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-pathd.test.ts`

##### Tests
- identity on every issta26 d and points
- relative and absolute moves
- H to L
- arc endpoint
- only changed tokens differ

##### Depends on
- **C2.8** canvas: move path, polyline, polygon and g by transform, with reload
- **C2.9** canvas: line endpoint handles and path/g scale
- **C1.7** DIAGRAM synthetic page and the opts.diagram default

#### [C2.12] canvas: node mode and vertex drag

**Part of** **C2c** Node-level path editing · area C diagram-editing · sprint S9
**Estimate:** about 180 changed lines.

##### Scope
Under opts.diagram, Enter or a double-click on a selected path, polyline or polygon enters node mode (C.nodes). Vertex handles are placed through getScreenCTM, so a transform from C2.8 is honoured. Dragging a vertex moves it with its own control points; Shift constrains the angle with the shared angle-snap step from D5.4a, so it matches D5.4 and A12.5; it snaps to the path's other vertices within 6 px; arrow keys nudge the selected vertex. A release posts one svg message with the new d or points. Escape leaves node mode.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- one message per drag
- a transformed path
- Shift uses the shared step, and snap
- nudge
- Escape leaves
- both browsers

##### Depends on
- **C2.11** canvas: path data model (pure)
- **C2.3** canvas and app-core: drag and nudge attribute-positioned parts
- **D5.4a** canvas: endpoint drag for the arrow tool

#### [C2.13] canvas: Bezier control handles

**Part of** **C2c** Node-level path editing · area C diagram-editing · sprint S9
**Estimate:** about 170 changed lines.

##### Scope
The selected vertex shows its in and out handles for C, S, Q and T segments. Dragging one keeps the opposite handle collinear (smooth) unless Alt is held. When an S or T segment's implied reflected handle would change, that segment is written as C or Q, so no other part of the drawing moves. One svg message per drag.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- smooth keeps collinearity
- Alt breaks it
- the S to C rewrite leaves other segments byte-identical

##### Depends on
- **C2.12** canvas: node mode and vertex drag

#### [C2.14] canvas: add and remove vertices

**Part of** **C2c** Node-level path editing · area C diagram-editing · sprint S9
**Estimate:** about 180 changed lines.

##### Scope
A double-click on a segment splits it at the nearest t (de Casteljau for C and Q, a point on the line for L; arcs are refused with a reason). Delete or Backspace on a selected vertex removes it; neighbouring curve segments merge into one C from the outer handles. Refused when fewer than 2 vertices would remain. In node mode the canvas consumes Delete and Backspace before A6.1's element delete. Polyline and polygon points too. One svg message per action.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- split L and C
- the arc refusal
- remove and merge
- the 2-vertex refusal
- Delete does not post an element delete in node mode

##### Depends on
- **C2.12** canvas: node mode and vertex drag

#### [C2.15] Linux: Edit Points command, node inspector row and self-test

**Part of** **C2c** Node-level path editing · area C diagram-editing · sprint S9
**Estimate:** about 170 changed lines.

##### Scope
- diagram.editPoints in the diagram menu and the Shape inspector
- app-core parses the nodes message {active, count, selected}
- the Shape inspector shows X and Y for the selected vertex and a Done button
- status hints
- a self-test step: enter need1's check path, drag a vertex, add one, remove one, undo three times and compare hashes

The nodes message caps tests are in A11.2.

##### Files
- `apps/linux/src/shared/commands/diagram.ts`
- `apps/linux/src/main/diagram/install.ts`
- `apps/linux/src/main/diagram/menu.ts`
- `packages/app-core/src/inspector-canvas.ts`
- `apps/linux/src/renderer/src/thumbs/ShapeInspector.tsx`
- `apps/linux/src/main/selftest/steps-editing.ts`
- `apps/linux/test/diagram-menu.test.ts`

##### Tests
- the nodes parse
- menu enablement
- self-test PASS

##### Depends on
- **C2.14** canvas: add and remove vertices
- **C2.13** canvas: Bezier control handles
- **C2.7** Linux: Shape inspector geometry rows
- **C1.6b** Linux: enable drawings, scope state and pill

### [C5c] Stale-connector checks in render validation and the CLI

**Area** C diagram-editing · **sprint** S9

#### Goal
talkc validate --render reports connectors that no longer meet their elements, and talkc reroute fixes them for Claude and scripts.

#### Acceptance
On a copy where a connector names #bugchip, moving #bugchip gives one connector-stale warning, and talkc reroute clears it.

#### Sub-issues
- **C5.11** talkc validate --render: connector-stale (about 100 lines)
- **C5.12** talkc reroute (about 150 lines)

#### [C5.11] talkc validate --render: connector-stale

**Part of** **C5c** Stale-connector checks in render validation and the CLI · area C diagram-editing · sprint S9
**Estimate:** about 100 changed lines.

##### Scope
talk-render.ts loads canvas.js from defaultEngineDir() (compile.ts:25), or skips if it is missing. It runs wires.stale() once per chapter. No packaging change: stage-resources.sh:77 and package.sh:92 already copy all of packages/engine/src, canvas.js included.

##### Files
- `packages/core/src/talk-render.ts`
- `packages/core/test/talk-render.test.ts`

##### Tests
- one warning
- none when unmodified
- skipped when missing

##### Depends on
- **C5.14** canvas: elbow and curve routes, gap, heads

#### [C5.12] talkc reroute

**Part of** **C5c** Stale-connector checks in render validation and the CLI · area C diagram-editing · sprint S9
**Estimate:** about 150 changed lines.

##### Scope
cli.ts reroute <talk> [--check] writes new d values through setSvgAttrs and applyToTexts.

##### Files
- `packages/core/src/cli.ts`
- `packages/core/src/talk-render.ts`
- `packages/core/test/cli.test.ts`

##### Tests
- it fixes the stale copy
- --check exit codes
- a no-op without connectors

##### Depends on
- **C5.11** talkc validate --render: connector-stale
- **C2.1** core: setSvgAttrs

### [C5d] Connectors drawn with a tool, rerouted while dragging

**Area** C diagram-editing · **sprint** S9

#### Goal
Draw a connector between elements with a tool; it reroutes in the same undo step when an attached element moves. A drag with no attached end places A's free arrow through D5.4's endpoint drag, so there is one free-arrow element and one endpoint drag.

#### Acceptance
- drawing from #c4-eye to #bugchip creates #c4-x-wires and a path with ids, heads and the default lifetime
- dragging #bugchip reroutes it and one undo restores both
- a drag between two empty points inserts A's free arrow through D5.4's place {kind:'arrow', x1, y1, x2, y2}
- the self-test passes

#### Sub-issues
- **C5.3** canvas and app-core: reroute while dragging, one undo step (about 180 lines)
- **C5.5** canvas: connector end handles, attach and detach (about 190 lines)
- **C5.8** canvas: connector tool mode (about 160 lines)
- **C5.9a** compose intent connect (wire layer, path, heads, lifetime) (about 160 lines)
- **C5.9b** connect on the wire and in the Linux app (about 130 lines)
- **C5.15** Linux: Connector tool, Insert > Connector, self-test (about 110 lines)

#### [C5.3] canvas and app-core: reroute while dragging, one undo step

**Part of** **C5d** Connectors drawn with a tool, rerouted while dragging · area C diagram-editing · sprint S9
**Estimate:** about 180 changed lines.

##### Scope
A connector index by target. Live d during drag. move and resize gain reroute, listing only connectors that have ids (targets always have ids, since data-from and data-to name them). Id-less connectors are left in place and reported as stale. app-core maps the message to batch[setStyle or setSvgAttrs on the target, setSvgAttrs(d) per connector id], so no address enters the batch.

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/engine/test/canvas-diagram.test.ts`
- `packages/app-core/test/inspector.test.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
- both attached connectors reroute
- an id-less connector is reported, not batched
- the batch mapping
- the sidecar batch reverts

##### Depends on
- **C5.14** canvas: elbow and curve routes, gap, heads
- **C2.2** Wire setSvgAttrs end to end
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [C5.5] canvas: connector end handles, attach and detach

**Part of** **C5d** Connectors drawn with a tool, rerouted while dragging · area C diagram-editing · sprint S9
**Estimate:** about 190 changed lines.

##### Scope
End handles, a drop attaches with a named or fractional anchor, a drop on empty stage detaches, and the body cannot be dragged while both ends are attached.

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/engine/test/canvas-diagram.test.ts`

##### Tests
- B@e
- fractional
- detach
- head follows
- body refused

##### Depends on
- **C5.14** canvas: elbow and curve routes, gap, heads
- **C2.3** canvas and app-core: drag and nudge attribute-positioned parts

#### [C5.8] canvas: connector tool mode

**Part of** **C5d** Connectors drawn with a tool, rerouted while dragging · area C diagram-editing · sprint S9
**Estimate:** about 160 changed lines.

##### Scope
setTool('connect') as one mode of D5.1's tool framework. It reuses D5.4a's endpoint drag (tail on press, head on drag, edge and centre snapping, the HUD and the shared Shift angle step), adding only a rubber band and the end-on-element hit test. A drag with at least one end on an element posts connect {from?, to?, anchors, d, heads}; a drag between two empty points posts D5.4's place {kind:'arrow', root, x1, y1, x2, y2}. app-core parses connect with caps (key length, anchor strings, d length, finite numbers) because the page runs talk JS.

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/engine/test/canvas-diagram.test.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
- A to B
- one free end
- both free posts place {kind:'arrow', x1, y1, x2, y2}
- Shift uses the shared step
- Escape cancels
- parse, and an oversized or malformed connect message is dropped

##### Depends on
- **C5.1** canvas: connector model, anchors, straight route
- **D5.1** canvas.js tool mode
- **D5.4a** canvas: endpoint drag for the arrow tool

#### [C5.9a] compose intent connect (wire layer, path, heads, lifetime)

**Part of** **C5d** Connectors drawn with a tool, rerouted while dragging · area C diagram-editing · sprint S9
**Estimate:** about 160 changed lines.

##### Scope
sidecar build/compose.ts connect {root, from?, to?, anchors, d, heads, route?, made}: at least one end must be attached and d must pass C2.1's path grammar. Returns batch[insertSvgElement of the <root>-x-wires layer if absent, insertSvgElement path with a fresh id, data-from, data-to and data-made, insertSvgElement heads with ids, insertLifetimeOps for the path]. Every step is keyed by id, so the batch carries no address.

##### Files
- `packages/sidecar/src/build/compose.ts`
- `packages/sidecar/test/compose.test.ts`

##### Tests
- the first connector creates the layer
- the second reuses it
- fresh ids for path and heads
- the lifetime steps
- made claude
- both ends free is refused

##### Depends on
- **C5.8** canvas: connector tool mode
- **C4.8** core: insertSvgElement may add a wire-layer <svg> under an HTML parent
- **C4.2** Wire insertSvgElement end to end
- **A7.5** talk.compose method: insert and id intents

#### [C5.9b] connect on the wire and in the Linux app

**Part of** **C5d** Connectors drawn with a tool, rerouted while dragging · area C diagram-editing · sprint S9
**Estimate:** about 130 changed lines.

##### Scope
- the protocol result checker for connect
- request and response fixtures
- docs/rpc.md rows
- app-core build-protocol connect types
- the Linux diagram handler applies the batch and selects the new path in scope

##### Files
- `packages/sidecar/src/protocol.ts`
- `packages/app-core/src/build-protocol.ts`
- `apps/linux/src/main/diagram/install.ts`
- `tests/rpc/build/talk.compose.connect.request.json`
- `tests/rpc/build/talk.compose.connect.response.json`
- `docs/rpc.md`
- `apps/linux/test/diagram-connect.test.ts`

##### Tests
- the checker accepts the fixture and rejects a bad result
- the handler applies one batch and selects the path

##### Depends on
- **C5.9a** compose intent connect (wire layer, path, heads, lifetime)
- **C1.6b** Linux: enable drawings, scope state and pill

#### [C5.15] Linux: Connector tool, Insert > Connector, self-test

**Part of** **C5d** Connectors drawn with a tool, rerouted while dragging · area C diagram-editing · sprint S9
**Estimate:** about 110 changed lines.

##### Scope
A Connector tool in BuildToolbar's slot and an Insert > Connector item. connect messages go to C5.9b's handler and a free drag goes to D5.4b's place handler with kind arrow and the endpoints. Insert > Arrow stays A's. A self-test step draws #c4-eye to #bugchip, drags #bugchip, then undoes both.

##### Files
- `apps/linux/src/renderer/src/canvas/BuildToolbar.tsx`
- `apps/linux/src/main/diagram/menu.ts`
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `apps/linux/src/main/selftest/steps-editing.ts`
- `apps/linux/test/diagram-menu.test.ts`

##### Tests
- enablement
- a free drag reaches D5.4b's place handler
- self-test PASS

##### Depends on
- **C5.9b** connect on the wire and in the Linux app
- **C5.3** canvas and app-core: reroute while dragging, one undo step
- **A8.6** BuildToolbar with a tool slot
- **D5.4b** Host: parse arrow place, compose insert and toolbar button

### [F5d] Claude connect intent

**Area** F claude-collab · **sprint** S9

#### Goal
Claude draws connectors that stay attached, through the same compose intent as the GUI's connector tool.

#### Acceptance
talk_compose connect between two ids gives the GUI's bytes apart from data-made, and talkc validate --render reports no connector-stale.

#### Sub-issues
- **F5.13** talk_compose gains connect (about 110 lines)

#### [F5.13] talk_compose gains connect

**Part of** **F5d** Claude connect intent · area F claude-collab · sprint S9
**Estimate:** about 110 changed lines.

##### Scope
CLAUDE_COMPOSE_INTENTS gains connect {root, from?, to?, points, head}, calling C5.9a's compose connect in process with made 'claude', then ctx.edit with author claude. C's convert intent (arrowToConnector, C5.16) lands in S10, so F5.14 registers it there. Docs: connectors and the x-wires layer in skill/academic-talk-film/references/engine-api.md and gotchas.md.

##### Files
- `packages/sidecar/src/claude/edit-tools.ts`
- `skill/academic-talk-film/references/engine-api.md`
- `skill/academic-talk-film/references/gotchas.md`
- `packages/sidecar/test/claude-compose-tools.test.ts`

##### Tests
- connect bytes equal the GUI composite apart from data-made
- validate --render is clean
- an unknown endpoint id is refused

##### Depends on
- **F5.11** talk_compose tool: insert, delete and duplicate intents
- **C5.9a** compose intent connect (wire layer, path, heads, lifetime)
- **C5.9b** connect on the wire and in the Linux app

### [D2b] Fill & Border for the whole selection

**Area** D layout-tools · **sprint** S9

#### Goal
Style several objects at once.

#### Acceptance
One swatch click on #need1, #need2 and #need3 is one undo step that restores scenes/dfb.html byte for byte.

#### Sub-issues
- **D2.6** Fill & Border for the selection (about 70 lines)

#### [D2.6] Fill & Border for the selection

**Part of** **D2b** Fill & Border for the whole selection · area D layout-tools · sprint S9
**Estimate:** about 70 changed lines.

##### Scope
MultiInspector renders A9.2's FillBorderSection with the member ids. styleAll in arrange.ts returns one batch of setStyle (ids only), or a plain setStyle for one id.

##### Files
- `apps/linux/src/renderer/src/layout/MultiInspector.tsx`
- `packages/app-core/src/arrange.ts`
- `packages/app-core/test/arrange.test.ts`

##### Tests
styleAll gives a batch, or a plain setStyle for one id.

##### Depends on
- **D2.5** Inspector multi view
- **A9.2** FillBorderSection UI (multi-id ready)

### [D3b] Equal-spacing smart guides

**Area** D layout-tools · **sprint** S9

#### Goal
Polish for the snapping system.

#### Acceptance
Dragging #need5 near the equal gap between #need3 and #need4 snaps exactly and shows gap markers.

#### Sub-issues
- **D3.4** Equal-spacing smart guides (about 170 lines)

#### [D3.4] Equal-spacing smart guides

**Part of** **D3b** Equal-spacing smart guides · area D layout-tools · sprint S9
**Estimate:** about 170 changed lines.

##### Scope
moveTo snaps to neighbour gaps and shows .sc-gap markers, for single and set drags.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
An exact snap with markers; noSnapKey; both engines.

##### Depends on
- **D1.4** Move and nudge the set as one message

### [D6c] Layers panel: rename, lock, hide and restack

**Area** D layout-tools · **sprint** S9

#### Goal
Rename, lock, hide in the editor and restack from the Layers panel, with a row context menu.

#### Acceptance
Rename and lock of #fifty-n undo byte-identically. Hiding writes no files. Dragging #bugchip (inline z-index:1) above #need1 in Layers changes what is painted on top, as one undo step.

#### Sub-issues
- **D6.5** Rename (data-name) and keyboard navigation (about 140 lines)
- **D6.7** Lock and Unlock commands and UI (about 120 lines)
- **D6.8** Hide in editor (session-only) (about 160 lines)
- **D6.9a** Restack by drag through stackPlan (about 110 lines)
- **D6.9b** Layers row context menu (about 110 lines)

#### [D6.5] Rename (data-name) and keyboard navigation

**Part of** **D6c** Layers panel: rename, lock, hide and restack · area D layout-tools · sprint S9
**Estimate:** about 140 changed lines.

##### Scope
Inline rename sends setAttr with the name fixed to data-name; the value is trimmed, control characters are removed and it is capped at 80 chars; no other attribute name is reachable from the command (setAttr accepts on* names today, edit-html.ts:50). Arrow-key navigation in the tree. info() gains name. The 'Rename' title.

##### Files
- `apps/linux/src/renderer/src/layout/LayersPane.tsx`
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/src/edit-protocol.ts`
- `apps/linux/src/renderer/src/thumbs/ObjectInspector.tsx`
- `packages/app-core/test/inspector.test.ts`
- `packages/sidecar/test/edit.test.ts`

##### Tests
Name parse and title; data-name revert; a value with quotes is escaped; the command cannot set another attribute.

##### Depends on
- **D6.4** LayersPane UI and navigator tab

#### [D6.7] Lock and Unlock commands and UI

**Part of** **D6c** Layers panel: rename, lock, hide and restack · area D layout-tools · sprint S9
**Estimate:** about 120 changed lines.

##### Scope
layout.lock is one batch of setAttr data-locked for a set (ids only). Arrange menu Ctrl+L. A Layers lock icon. The inspector hint. Compose delete (A7.6a's delete intent) refuses locked ids.

##### Files
- `apps/linux/src/main/layout/arrange-controller.ts`
- `apps/linux/src/main/layout/menu.ts`
- `apps/linux/src/shared/commands/layout.ts`
- `apps/linux/src/renderer/src/layout/LayersPane.tsx`
- `packages/sidecar/src/build/compose.ts`
- `apps/linux/test/layout-arrange.test.ts`

##### Tests
The label follows the selection; one batch for two; delete of a locked id is refused.

##### Depends on
- **D6.6** Lock in the canvas (data-locked)
- **D6.4** LayersPane UI and navigator tab
- **D3.2b** Arrange controller and the Format > Arrange items
- **A7.6a** talk.compose: delete intent

#### [D6.8] Hide in editor (session-only)

**Part of** **D6c** Layers panel: rename, lock, hide and restack · area D layout-tools · sprint S9
**Estimate:** about 160 changed lines.

##### Scope
setHidden(ids) through a #sc-hidden style element that feeds hitBlocked. Reapplied on restore. An eye toggle per row and Show All.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`
- `apps/linux/src/main/layout/layers-controller.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/renderer/src/layout/LayersPane.tsx`
- `apps/linux/test/layers-controller.test.ts`

##### Tests
outerHTML unchanged; not hittable; reapplied after reload; no edit sent.

##### Depends on
- **D6.3b** LayersController
- **D6.4** LayersPane UI and navigator tab
- **D1.3** Marquee selection and selectAll

#### [D6.9a] Restack by drag through stackPlan

**Part of** **D6c** Layers panel: rename, lock, hide and restack · area D layout-tools · sprint S9
**Estimate:** about 110 changed lines.

##### Scope
Dragging a row computes the target sibling index and calls A7.3's stackPlan(siblings, id, {index}) with siblings from bridge.stack (A6.2), so an element with an inline z-index such as #bugchip is restacked through batch[setStyle zIndex, reorderElement] and the painted order really changes. A raw reorderElement {index} is never sent alone.

##### Files
- `apps/linux/src/renderer/src/layout/LayersPane.tsx`
- `apps/linux/src/main/layout/layers-controller.ts`
- `apps/linux/src/shared/commands/layout.ts`
- `apps/linux/test/layers-controller.test.ts`

##### Tests
A drop index maps to the stackPlan call; #bugchip gets a zIndex op; an all-auto sibling list gives a plain reorder.

##### Depends on
- **D6.4** LayersPane UI and navigator tab
- **A7.3** stackPlan (app-core)
- **A8.5** Arrange

#### [D6.9b] Layers row context menu

**Part of** **D6c** Layers panel: rename, lock, hide and restack · area D layout-tools · sprint S9
**Estimate:** about 110 changed lines.

##### Scope
layer-menu.ts offers Arrange items, Group and Ungroup, Lock, Rename, Hide, Delete and Ask Claude (F2.6's claude.askAbout with the row id).

##### Files
- `apps/linux/src/main/layout/layer-menu.ts`
- `apps/linux/src/main/layout/install.ts`
- `apps/linux/src/shared/commands/layout.ts`
- `apps/linux/test/layer-menu.test.ts`

##### Tests
Enablement per row; each item dispatches its command.

##### Depends on
- **D6.9a** Restack by drag through stackPlan
- **D4.7** Linux Group and Ungroup commands and menu
- **D6.5** Rename (data-name) and keyboard navigation
- **D6.7** Lock and Unlock commands and UI
- **D6.8** Hide in editor (session-only)
- **F2.6** claude.askAbout command and focusRequest

### [D8b] Rotation: rotated resize and rotating a set

**Area** D layout-tools · **sprint** S9

#### Goal
Rotated objects resize in their own frame, and a selected set rotates about its centre as one undo step.

#### Acceptance
Resize a 30 degree rotated #need3 by a corner: the opposite corner stays put within 0.5 px. Rotate #need1 and #need2 together by 90 degrees: both turn about the union centre, and one Ctrl+Z restores scenes/dfb.html byte for byte. A set that contains an x-arrow shows no union rotate handle.

#### Sub-issues
- **D8.8** canvas: resize in the rotated frame (about 170 lines)
- **D8.9** canvas: rotate a set (about 150 lines)
- **D8.10** Host: rotateMany into one batch (about 80 lines)

#### [D8.8] canvas: resize in the rotated frame

**Part of** **D8b** Rotation: rotated resize and rotating a set · area D layout-tools · sprint S9
**Estimate:** about 170 changed lines.

##### Scope
Resize handles return for rotated elements. The drag delta is projected onto the element's local axes; Shift keeps aspect and Alt resizes about the centre; the opposite handle stays fixed in stage px, and left and top are derived from the new centre in parent units through unit(). Elements whose transform-origin is not the centre keep their handles hidden. Posts the existing resize message.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
A corner drag at 30 degrees keeps the opposite corner within 0.5 px; Shift aspect; Alt centre; a non-centre origin hides handles; both engines.

##### Depends on
- **D8.3** canvas: rotated frames for outlines and info
- **D1.5** Resize the set and scale x-group members

#### [D8.9] canvas: rotate a set

**Part of** **D8b** Rotation: rotated resize and rotating a set · area D layout-tools · sprint S9
**Estimate:** about 150 changed lines.

##### Scope
A union rotate handle when every member is movable and rotatable (D8.4's rotatable, so no x-arrow, SVG part, drawing scope or node mode). Dragging turns each member's centre about the union centre and adds the delta to its angle, with the same snapping as D8.4. Release posts rotateMany {items:[{id, left, top, rotate}]}.

##### Files
- `packages/engine/src/canvas.js`
- `packages/engine/test/canvas.test.ts`

##### Tests
Two members at 90 degrees land at the expected centres; snapping; Escape restores both inline styles; no union handle when a member is an x-arrow; both engines.

##### Depends on
- **D8.4** canvas: rotate handle with snapping and exclusions
- **D1.5** Resize the set and scale x-group members

#### [D8.10] Host: rotateMany into one batch

**Part of** **D8b** Rotation: rotated resize and rotating a set · area D layout-tools · sprint S9
**Estimate:** about 80 changed lines.

##### Scope
app-core parses rotateMany with the D2.1 caps (500 items, finite numbers, ids only) and maps it to a batch of setStyle {left, top, rotate}, titled through pluralTitle ('Rotate 2 Objects').

##### Files
- `packages/app-core/src/inspector-canvas.ts`
- `packages/app-core/test/inspector.test.ts`
- `apps/linux/test/editing-multi.test.ts`

##### Tests
Parse valid and invalid; batch args; the title; one perform.

##### Depends on
- **D8.9** canvas: rotate a set
- **D8.2** Wire the rotate key
- **D2.3** EditingController: multi messages, batch apply, restore and refresh

### [D7b] Layout self-test

**Area** D layout-tools · **sprint** S9

#### Goal
End-to-end proof of the layout tools, rotation and arrow drawing.

#### Acceptance
bash apps/linux/scripts/selftest.sh fixtures/issta26 passes the layout and rotation steps.

#### Sub-issues
- **D7.2** Self-test steps for layout tools (about 170 lines)
- **D7.3** Self-test steps for rotation and arrow drawing (about 130 lines)

#### [D7.2] Self-test steps for layout tools

**Part of** **D7b** Layout self-test · area D layout-tools · sprint S9
**Estimate:** about 170 changed lines.

##### Scope
steps-layout.ts covers multi-select with align and distribute, group and ungroup, revealing the hidden #fifty-n from Layers, and Ctrl+A in a text field selecting text rather than objects.

##### Files
- `apps/linux/src/main/selftest/steps-layout.ts`
- `apps/linux/src/main/selftest/index.ts`

##### Tests
The self-test.

##### Depends on
- **D2.4** Route Edit > Select All
- **D3.2b** Arrange controller and the Format > Arrange items
- **D4.8** Group and Ungroup buttons
- **D6.4** LayersPane UI and navigator tab

#### [D7.3] Self-test steps for rotation and arrow drawing

**Part of** **D7b** Layout self-test · area D layout-tools · sprint S9
**Estimate:** about 130 changed lines.

##### Scope
steps-layout.ts continued: rotate #need3 with the handle at 45 degrees and check the computed rotate and a byte-identical undo; type 30 in the inspector Rotation field; select an x-arrow and check that no rotate handle or Rotation field shows; rotate #need1 and #need2 as a set and undo once; draw an arrow from #need1 to #need2 with the tool and undo.

##### Files
- `apps/linux/src/main/selftest/steps-layout.ts`

##### Tests
The self-test.

##### Depends on
- **D7.2** Self-test steps for layout tools
- **D8.6** Inspector Rotation field
- **D8.8** canvas: resize in the rotated frame
- **D8.10** Host: rotateMany into one batch
- **D5.4b** Host: parse arrow place, compose insert and toolbar button

### [D9] Layout security review

**Area** D layout-tools · **sprint** S9

#### Goal
Every message and snapshot that the layout tools accept from the page is covered by adversarial tests and documented in docs/security.md, so A11.2's release sign-off can index area D's section.

#### Acceptance
The adversarial suites pass: oversized, non-finite, duplicate, address and foreign-id payloads for selection, moveMany, resizeMany, rotate, rotateMany, place and tool are rejected before any edit is sent; a malformed or oversized layers snapshot is dropped; a planGroup result with foreign ids or non-finite numbers is dropped. docs/security.md has a Layout section listing each surface and its caps.

#### Sub-issues
- **D9.1** Adversarial tests for layout messages and the layers snapshot (about 120 lines)

#### [D9.1] Adversarial tests for layout messages and the layers snapshot

**Part of** **D9** Layout security review · area D layout-tools · sprint S9
**Estimate:** about 120 changed lines.

##### Scope
New app-core and Linux suites that feed hostile payloads through parseCanvasMessage and the editing, layers and group controllers: more than 500 items, NaN and Infinity, duplicate ids, addresses in batches, ids outside the current selection, unknown tool kinds, place boxes and endpoints that are not finite, rotate outside 360 or on a non-rotatable object, a layers snapshot over 2000 rows or with long names, bad ids or a made value other than app or claude, and a planGroup result whose ids differ from the selection. A Layout section in docs/security.md (created by A11.1) lists these surfaces and caps.

##### Files
- `packages/app-core/test/layout-security.test.ts`
- `apps/linux/test/layout-security.test.ts`
- `docs/security.md`

##### Tests
Each hostile payload is rejected or dropped with no perform call; the valid baseline of each message still applies.

##### Depends on
- **D2.1** app-core: parse selection, moveMany and resizeMany into a batch
- **D5.4b** Host: parse arrow place, compose insert and toolbar button
- **D6.3b** LayersController
- **D4.7** Linux Group and Ungroup commands and menu
- **D8.5** Host: parse rotate and apply it
- **D8.10** Host: rotateMany into one batch
- **A11.1** Security review: threat model and sidecar regression tests

### [B8c] Keyframe table

**Area** B animation-library · **sprint** S9

#### Goal
Edit preset keyframes in a table.

#### Acceptance
Clearing a cell deletes the property, and offsets stay sorted in 0..1.

#### Sub-issues
- **B8.4** Keyframe table (about 160 lines)

#### [B8.4] Keyframe table

**Part of** **B8c** Keyframe table · area B animation-library · sprint S9
**Estimate:** about 160 changed lines.

##### Scope
KeyframeTable.tsx and keyframe-table-model.ts: an offset row and property columns, a whitelist picker and hints.

##### Files
- `apps/linux/src/renderer/src/animations/KeyframeTable.tsx`
- `apps/linux/src/renderer/src/animations/keyframe-table-model.ts`
- `apps/linux/test/keyframe-table-model.test.ts`

##### Tests
- column union
- cleared cells
- offsets

##### Depends on
- **B8.3** Preset editor sheet

### [B10] Animation library end-to-end verification

**Area** B animation-library · **sprint** S9

#### Goal
Prove the library works in the real Linux app on the sample talk.

#### Acceptance
bash apps/linux/scripts/selftest.sh fixtures/issta26 passes the animation steps, and the copy validates clean before and after.

#### Sub-issues
- **B10.1** Self-test steps for animations (about 180 lines)
- **B10.2** Self-test step: Claude preset save (scripted) (about 80 lines)
- **B10.3** Self-test steps: Animation Painter and Create with Claude (about 90 lines)

#### [B10.1] Self-test steps for animations

**Part of** **B10** Animation library end-to-end verification · area B animation-library · sprint S9
**Estimate:** about 180 changed lines.

##### Scope
steps-animations.ts:
- add fly-in at tools.d4c
- check lastEnd growth and opacity
- a pulse preview restores the style
- spin played at runtime on an element with an inline rotate starts from that rotation (A3.9)
- undo hash
- a library save and apply
- validate

##### Files
- `apps/linux/src/main/selftest/steps-animations.ts`
- `apps/linux/src/main/selftest/index.ts`

##### Tests
The self-test.

##### Depends on
- **B6.5** Row actions, timeline bars, read-only JS rows, styles
- **B7.4** Play beat and Play from row
- **B6.9** Library management: save, copy, delete, import, export
- **A3.9** runBuilds applies LoweredCall.rel to rotate and scale

#### [B10.2] Self-test step: Claude preset save (scripted)

**Part of** **B10** Animation library end-to-end verification · area B animation-library · sprint S9
**Estimate:** about 80 changed lines.

##### Scope
Invoke the talk_preset_save handler directly, then assert it shows as New from Claude with the Claude badge, is present in talk.json with made 'claude', and that a turn revert (F6.3 turnRevert) removes it byte for byte.

##### Files
- `apps/linux/src/main/selftest/steps-animations.ts`

##### Tests
The self-test.

##### Depends on
- **B10.1** Self-test steps for animations
- **B9.5** Catalog refresh on Claude and external changes
- **F6.3** Linux: turnAccept and turnRevert commands, lastTurn view, self-test

#### [B10.3] Self-test steps: Animation Painter and Create with Claude

**Part of** **B10** Animation library end-to-end verification · area B animation-library · sprint S9
**Estimate:** about 90 changed lines.

##### Scope
- paint #need1's steps onto #need2 and #need3, including a literal JS entrance copied as a build step (B6.12), and check one undo step restores the hash
- choose Create with Claude... and assert the Claude pane gets the preset context chip, the category and the draft (no model call)

##### Files
- `apps/linux/src/main/selftest/steps-animations.ts`

##### Tests
The self-test.

##### Depends on
- **B10.1** Self-test steps for animations
- **B6.11** Animation Painter command, controller and button
- **B6.12** Painter copies literal JS entrances and exits through cueToStep
- **B6.10** Create with Claude... card in the gallery

### [F8] Security review of the Claude collaboration surface

**Area** F claude-collab · **sprint** S9

#### Goal
An explicit review, with adversarial tests, that the Claude tools, context, turn recording and rebase add no path for Claude or talk content to read outside the talk and materials, run script in the editor, or bypass the person's review.

#### Acceptance
docs/security.md has a Claude section listing each boundary and its test. The adversarial test file passes. Findings that touch other areas are filed against A11.1, and A11.2 indexes the Claude section at release.

#### Sub-issues
- **F8.1** Claude surface security review and adversarial tests (about 160 lines)

#### [F8.1] Claude surface security review and adversarial tests

**Part of** **F8** Security review of the Claude collaboration surface · area F claude-collab · sprint S9
**Estimate:** about 160 changed lines.

##### Scope
Review and test:
- talk_edit and talk_compose tables are deny-by-default; made is forced to claude on insertElement, pasteElement, groupElements and insertSvgElement; setPreset is not in talk_edit, so presets only arrive through B9.2's checked talk_preset_save
- no Claude tool takes a path outside the talk or readRoots (realpath, no symlink escape); assets copies go through A5.4's checks (size, type, SVG with script, on* or foreignObject refused)
- setAttr, setSvgAttrs and pasteElement from Claude refuse on*, javascript: and srcdoc, and pasteElement uses A2.7's parse5 allowlist; deleteSvgParts keys stay in one scene
- contextPreamble cannot be closed or forged by talk text
- claude.turn and the write log respect their byte caps; batch cost caps hold
- canUseTool is never shadowed (no allowedTools); Bash writes are excluded from turn inverses, never reverted blindly
- rebase refuses overlaps

Writes the Claude section of docs/security.md, which A11.1 creates in S5.

##### Files
- `docs/security.md`
- `packages/sidecar/test/claude-security.test.ts`

##### Tests
One adversarial case per boundary above, all refusing without writing.

##### Depends on
- **F5.12** talk_edit gains groupElements, ungroupElement, setSvgAttrs, insertSvgElement and deleteSvgParts
- **F5.13** talk_compose gains connect
- **F2.2** Sidecar: contextPreamble and the bridge send prefix
- **F4.7** Build the turn inverse and emit claude.turn
- **F7.3** applyInverse rebase fallback
- **F6.3** Linux: turnAccept and turnRevert commands, lastTurn view, self-test
- **A11.1** Security review: threat model and sidecar regression tests

## S10: Connector finishing and release sign-off

**Goal.** Connectors get an inspector, Claude's existing lines and the person's free arrows convert into attached connectors, connectors follow inspector, arrange and rotate edits, and one release review indexes every security section.

**Demo.** Drag an end of the S3 free arrow at tools.d4c onto #d4c-out: it becomes a connector, and Convert to Connector from the context menu does the same for a second arrow; each is one undo step. Change its route to elbow and its heads in the Connector inspector. Rotate #bugchip in the Rotation field and align #need1 and #need2: attached connectors reroute in the same step. Edit #bugchip in a text editor to move it: the app flags the connector as stale. Ask Claude to convert an arrow: it uses talk_compose arrowToConnector and the result is marked as Claude's. docs/security.md indexes every area's section, the nodes and convert message caps tests pass, and the full self-test passes.

### [C5e] Connector inspector, attaching lines and arrows, stale connectors, docs

**Area** C diagram-editing · **sprint** S10

#### Goal
Inspect and edit connectors, attach Claude's existing lines, convert A's free arrows into connectors, keep connectors in step with inspector, arrange and rotate edits, flag stale ones, and teach Claude the convention in the skill it loads.

#### Acceptance
- Attach on #nl1 leaves d unchanged, and then an X change on #need1 in the inspector reroutes #nl1 in one undo step
- rotating an attached element reroutes its connectors in one undo step
- dropping a free arrow's end on #bugchip converts it to a connector that keeps its id and builds, and one undo restores the bytes
- a hand move shows the stale status, and Reroute clears it
- skill tests find the connector section in academic-talk-film

#### Sub-issues
- **C5.4** Reroute for inspector, menu, arrange and rotate edits (about 190 lines)
- **C5.6** Linux: Connector inspector (about 170 lines)
- **C5.7** Arrowheads and attaching existing lines (about 170 lines)
- **C5.10** Stale connectors in the app (about 180 lines)
- **C5.16** compose intent arrowToConnector (about 170 lines)
- **C5.17a** canvas and app-core: convert a free arrow by dropping an end (about 100 lines)
- **C5.17b** Linux: Convert to Connector command, menus and self-test (about 110 lines)
- **C5.13** Docs: drawings and connectors for Claude, in academic-talk-film (about 80 lines)

#### [C5.4] Reroute for inspector, menu, arrange and rotate edits

**Part of** **C5e** Connector inspector, attaching lines and arrows, stale connectors, docs · area C diagram-editing · sprint S10
**Estimate:** about 190 changed lines.

##### Scope
rerouteFor in canvas.js and the bridge. EditingController.apply wraps geometry setStyle on connected elements in a batch with setSvgAttrs(d) for connectors that have ids. Used by D's moveMany and align, and by the rotate (D8.5) and rotateMany (D8.10) setStyle paths, whose new rotation C5.1's rotated anchors pick up.

##### Files
- `packages/engine/src/canvas.js`
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/test/editing-reroute.test.ts`

##### Tests
- an X change gives a batch
- no connectors gives plain setStyle
- a moveMany batch is extended
- a rotate on an attached element gives one batch with the connector d
- a rotateMany batch is extended

##### Depends on
- **C5.3** canvas and app-core: reroute while dragging, one undo step
- **D2.3** EditingController: multi messages, batch apply, restore and refresh
- **D8.5** Host: parse rotate and apply it
- **D8.10** Host: rotateMany into one batch

#### [C5.6] Linux: Connector inspector

**Part of** **C5e** Connector inspector, attaching lines and arrows, stale connectors, docs · area C diagram-editing · sprint S10
**Estimate:** about 170 changed lines.

##### Scope
ConnectorInspector.tsx and connector-model.ts: From/To, Route, Gap, Detach and Reroute. The diagram.connector command.

##### Files
- `apps/linux/src/renderer/src/thumbs/ConnectorInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/connector-model.ts`
- `apps/linux/src/renderer/src/thumbs/ShapeInspector.tsx`
- `apps/linux/src/main/diagram/install.ts`
- `apps/linux/src/shared/commands/diagram.ts`
- `apps/linux/src/main/canvas/canvas-bridge.ts`
- `apps/linux/test/connector-model.test.ts`

##### Tests
- anchor values
- a route change
- detach

##### Depends on
- **C5.5** canvas: connector end handles, attach and detach
- **C2.6** Linux: Shape inspector paint section

#### [C5.7] Arrowheads and attaching existing lines

**Part of** **C5e** Connector inspector, attaching lines and arrows, stale connectors, docs · area C diagram-editing · sprint S10
**Estimate:** about 170 changed lines.

##### Scope
attachGuess. Attach is one addressed setSvgAttrs that assigns the id and writes data-from and data-to, with no batch. Head on is one insertSvgElement of a head path with an id; head off is one deleteSvgParts with the head's id or address.

##### Files
- `packages/engine/src/canvas.js`
- `apps/linux/src/renderer/src/thumbs/ConnectorInspector.tsx`
- `apps/linux/src/renderer/src/thumbs/connector-model.ts`
- `apps/linux/src/main/diagram/install.ts`
- `packages/engine/test/canvas-diagram.test.ts`
- `apps/linux/test/connector-model.test.ts`

##### Tests
- attachGuess('nl1')
- the route reproduces d within 0.5
- attach is one op and assigns nl1's id unchanged
- head on and off with an id-less head

##### Depends on
- **C5.6** Linux: Connector inspector
- **C4.2** Wire insertSvgElement end to end
- **C4.10** Wire deleteSvgParts end to end

#### [C5.10] Stale connectors in the app

**Part of** **C5e** Connector inspector, attaching lines and arrows, stale connectors, docs · area C diagram-editing · sprint S10
**Estimate:** about 180 changed lines.

##### Scope
wires.stale() posts connectors {stale} with dashed outlines. A status line. diagram.rerouteAll sends one batch for connectors with ids; an id-less stale connector gets its own Reroute, one addressed setSvgAttrs that assigns an id, and the status counts them.

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `apps/linux/src/main/canvas/editing-controller.ts`
- `apps/linux/src/main/diagram/install.ts`
- `apps/linux/src/shared/commands/diagram.ts`
- `packages/engine/test/canvas-diagram.test.ts`
- `apps/linux/test/editing-reroute.test.ts`

##### Tests
- stale is detected
- rerouteAll gives one batch with no address
- an id-less connector reroutes alone

##### Depends on
- **C5.14** canvas: elbow and curve routes, gap, heads
- **C2.2** Wire setSvgAttrs end to end
- **A1.2** Wire batch: sidecar, app-core and Swift

#### [C5.16] compose intent arrowToConnector

**Part of** **C5e** Connector inspector, attaching lines and arrows, stale connectors, docs · area C diagram-editing · sprint S10
**Estimate:** about 170 changed lines.

##### Scope
sidecar build/compose.ts arrowToConnector {id, from?, to?, anchors, d, heads, made}: reads the arrow with A12.1's readArrow and refuses anything that is not A's free arrow (A12.4's insertElement kind arrow), then returns batch[deleteElement(arrow), insertSvgElement of the x-wires layer if absent, insertSvgElement path reusing the arrow's id with data-from, data-to and the arrow's stroke and width, insertSvgElement heads]. Builds and cues that name the id still target it. Result checker, request and response fixtures, docs/rpc.md row. Registration for Claude (CLAUDE_COMPOSE_INTENTS and the drift lists) is F5.14.

##### Files
- `packages/sidecar/src/build/compose.ts`
- `packages/sidecar/src/protocol.ts`
- `packages/sidecar/test/compose.test.ts`
- `tests/rpc/build/talk.compose.arrowToConnector.request.json`
- `tests/rpc/build/talk.compose.arrowToConnector.response.json`
- `docs/rpc.md`

##### Tests
- the arrow's id and lifetime steps survive
- the layer is reused when present
- a box is refused
- a hand-edited arrow (readArrow null) is refused
- the batch reverts byte-identically

##### Depends on
- **C5.9b** connect on the wire and in the Linux app
- **A12.1** core arrow template and geometry
- **A12.4** insertElement kind arrow
- **A7.5** talk.compose method: insert and id intents
- **A2.3** Wire deleteElement and reorderElement, by id and by address

#### [C5.17a] canvas and app-core: convert a free arrow by dropping an end

**Part of** **C5e** Connector inspector, attaching lines and arrows, stale connectors, docs · area C diagram-editing · sprint S10
**Estimate:** about 100 changed lines.

##### Scope
canvas.js extends A12.5's arrow endpoint drag under opts.diagram instead of adding a second set of handles: on release, an end over an element (C5.5's attach hit test and anchor) posts convert {id, end, target, anchor}; a release elsewhere posts A12.5's arrow message as before. app-core parseCanvasMessage gains convert with caps (id and anchor string lengths, end in tail or head).

##### Files
- `packages/engine/src/canvas.js`
- `packages/app-core/src/inspector-canvas.ts`
- `packages/engine/test/canvas-diagram.test.ts`
- `packages/app-core/test/inspector.test.ts`

##### Tests
- a release over #bugchip posts convert
- a release on empty stage still posts arrow
- no extra handles are drawn on x-arrow
- without opts.diagram only arrow is posted
- convert parse

##### Depends on
- **A12.5** canvas: arrow endpoint handles
- **C5.5** canvas: connector end handles, attach and detach

#### [C5.17b] Linux: Convert to Connector command, menus and self-test

**Part of** **C5e** Connector inspector, attaching lines and arrows, stale connectors, docs · area C diagram-editing · sprint S10
**Estimate:** about 110 changed lines.

##### Scope
The convert handler calls compose arrowToConnector and applies the batch. A Convert to Connector command in the diagram menu and an item added to A8.9's element context menu attach each end to the element under it (attachGuess) and call the same handler; the item is enabled only when an x-arrow is selected. A self-test step inserts an arrow, drops its end on #bugchip, and undoes.

##### Files
- `apps/linux/src/main/diagram/install.ts`
- `apps/linux/src/main/diagram/menu.ts`
- `apps/linux/src/shared/commands/diagram.ts`
- `apps/linux/src/main/build/context-menu.ts`
- `apps/linux/src/main/selftest/steps-editing.ts`
- `apps/linux/test/diagram-menu.test.ts`

##### Tests
- the command needs an arrow selected
- the context menu item is present for x-arrow only
- self-test PASS

##### Depends on
- **C5.17a** canvas and app-core: convert a free arrow by dropping an end
- **C5.16** compose intent arrowToConnector
- **C5.7** Arrowheads and attaching existing lines
- **A8.9** Element context menu with an extra-items hook

#### [C5.13] Docs: drawings and connectors for Claude, in academic-talk-film

**Part of** **C5e** Connector inspector, attaching lines and arrows, stale connectors, docs · area C diagram-editing · sprint S10
**Estimate:** about 80 changed lines.

##### Scope
The connector convention goes in the skill the app's Claude loads (runtime.ts:24, bridge.ts:50), not in lecture-slide-film:
- references/engine-api.md: data-from, data-to, anchors, routes, gap, heads with ids, x-wires layers, data-made, talkc reroute, and the arrowToConnector and connect intents
- references/gotchas.md: stale connectors, connector-id-missing, rest boxes vs runtime transforms
- SKILL.md: index lines for both
- docs/rpc.md cross-links

##### Files
- `skill/academic-talk-film/references/engine-api.md`
- `skill/academic-talk-film/references/gotchas.md`
- `skill/academic-talk-film/SKILL.md`
- `docs/rpc.md`
- `packages/core/test/skill.test.ts`

##### Tests
skill.test.ts asserts the connector section, connector-id-missing and talkc reroute in the academic-talk-film docs.

##### Depends on
- **C5.2** core validate: connector reference checks
- **C5.12** talkc reroute
- **C5.16** compose intent arrowToConnector

### [F5e] Claude convert-arrow intent

**Area** F claude-collab · **sprint** S10

#### Goal
Claude can turn a free arrow into an attached connector through the same compose intent as the GUI's Convert to Connector, attributed to Claude.

#### Acceptance
talk_compose arrowToConnector on an x-arrow gives the GUI's bytes apart from data-made, keeps the arrow's id and its lifetime steps, and a non-arrow id is refused without writing. The drift guard and the security suite stay green.

#### Sub-issues
- **F5.14** talk_compose gains arrowToConnector (about 60 lines)

#### [F5.14] talk_compose gains arrowToConnector

**Part of** **F5e** Claude convert-arrow intent · area F claude-collab · sprint S10
**Estimate:** about 60 changed lines.

##### Scope
CLAUDE_COMPOSE_INTENTS gains arrowToConnector {id, from?, to?}, calling C5.16's compose intent in process with made 'claude', then ctx.edit with author claude. talk_compose is already in EDITING_TOOLS and SPINE_TOOLS, so the drift lists only gain the intent name in the expected table. A line in skill/academic-talk-film/references/engine-api.md says Claude converts a free arrow with this intent instead of deleting and redrawing it. A claude-security.test.ts case: a non-arrow id is refused without writing.

##### Files
- `packages/sidecar/src/claude/edit-tools.ts`
- `skill/academic-talk-film/references/engine-api.md`
- `packages/sidecar/test/claude-compose-tools.test.ts`
- `packages/sidecar/test/claude-security.test.ts`

##### Tests
- convert bytes equal the GUI composite apart from data-made
- the arrow's id and lifetime steps survive
- a non-arrow id is refused without writing

##### Depends on
- **C5.16** compose intent arrowToConnector
- **F5.13** talk_compose gains connect
- **F8.1** Claude surface security review and adversarial tests

### [A11b] Release security sign-off

**Area** A core-build · **sprint** S10

#### Goal
One release review that indexes every area's security section and covers the surfaces that landed after S5, so nothing new reaches a write, a read or a render untested.

#### Acceptance
docs/security.md has an index that links the A, B, C, D, E and F sections, each with its tests passing. Oversize or forged nodes and convert canvas messages are ignored by main.

#### Sub-issues
- **A11.2** Release sign-off: index every section, nodes and convert message caps (about 60 lines)

#### [A11.2] Release sign-off: index every section, nodes and convert message caps

**Part of** **A11b** Release security sign-off · area A core-build · sprint S10
**Estimate:** about 60 changed lines.

##### Scope
docs/security.md:
- an index of every area's section (A11.1, A11.1b, B11.1, C4.12, D9.1, E's cue ops through E4.2b, F8.1) with the date and code revision signed off
- a section for the S9 and S10 canvas messages: C's nodes (C2.15) and convert (C5.17a, C5.17b)

build-security.test.ts gains caps tests for those two messages.

##### Files
- `docs/security.md`
- `apps/linux/test/build-security.test.ts`

##### Tests
- a nodes message with too many points, a NaN point or an unselected id is ignored
- a convert message for an unselected id or an unknown target is ignored
- every test the index lists exists

##### Depends on
- **A11.1** Security review: threat model and sidecar regression tests
- **A11.1b** Security review: Linux canvas message suite
- **B11.1** Security review: presets, library and Claude preset tool
- **C4.12** Security tests for diagram ops and canvas svg messages
- **D9.1** Adversarial tests for layout messages and the layers snapshot
- **E4.2b** Wire insertCue
- **F8.1** Claude surface security review and adversarial tests
- **C5.17a** canvas and app-core: convert a free arrow by dropping an end
- **C5.17b** Linux: Convert to Connector command, menus and self-test
- **C2.15** Linux: Edit Points command, node inspector row and self-test

## Risks

- Throughput: 310 sub-issues over 10 sprints, about 31 per two-week sprint (S3 has 41, S7 has 39), so one developer must merge about 3 small PRs a day. If review is slower, keep the sprint order and stretch the dates; dependencies always point to the same or an earlier sprint.
- EditProtocol.swift PRs merge one at a time, never in parallel, each with a macOS CI run, because they all edit the same op lists (name, encode, title, decode, allNames, CodingKeys): A1.2, A2.3, A2.4, A2.8b, A2.8c, A4.2, A12.3, A12.4, B4.2, E4.1b, E4.2a, E4.2b, D4.3, D4.4, D8.2, C2.2, C4.2, C4.10. ClaudeProtocol.swift and SidecarClient.swift PRs (F1.1, F2.1, F4.6, F7.4) also need a macOS run. Swift is not available on Linux.
- canvas.js grows from about 1244 to well over 3000 lines across A, B, C, D and F. Every addition is gated by opts.build or opts.diagram, every canvas test runs on Chromium and WebKit, and splitting the Linux-only code into a second injected file should be considered after S9.
- The builds pipeline runs in two places (compiled film and the A3.8 runtime port). The Chromium parity test guards it; WebKit (Mac presenter, published sites) needs a manual check or a WebKit pass in talk-render tests.
- Rotation uses the CSS rotate property, which composes with B.in and B.out transform keyframes, but those keyframes then run in the element's rotated frame: a y slide on a 90 degree element moves sideways. Presets compose through rel (A3.9, S8), so the gap between D8 landing and A3.9 is one sprint.
- First-owner WAAPI fills: builds run after JS, so the JS owner of opacity and transform wins. The motion lock (A9.5), first-owner diagnostics and E6.1's conversion refusal cover this.
- Inline opacity beats .stage [data-a]{opacity:0}; compose and timing transforms never remove an app-made element's last entrance, otherwise it would be visible and trip ghost-visible.
- Performance: the batch fold reloads after every step, setText guards and talk.cues re-record, and the group motion guard records twice. Caching the recording per talk digest is the shared follow-up, owned by the sidecar Session.
- Undo across Claude edits is per file until F7c and F7d land (S4 and S5); until then a Claude edit to talk.json drops the person's talk.json undo entries. Digest checks mean the watcher can over-prune but never clobber.
- Untrusted input (Claude-written talk files, the canvas page that runs talk JS, imported presets, dropped files) reaches writes and renders through many new paths. A11.1 (S5), B11.1, C4.12, D9.1 and F8.1 review them by area, and A11.2 in S10 must index all of them before release.
- Rewriting Claude's beats/*.js from the GUI reverses ownership. Patches change only literal tokens or whole lines, with a re-parse guard, a text guard and E7.1 docs.
- Grouping changes DOM structure, so CSS child combinators and JS child selectors can change meaning; linkedom's stubbed getComputedStyle means CSS-only effects rely on the canvas trial alone.
- Connector routes use rest boxes: elements resized by runtime B.set or L.grow can look stale. They are flagged (C5.10, C5.11) rather than fixed.
- The first JSON-module import (B2.1) must work under vitest, tsx and the esbuild bundle; B2.4 proves it in the packaged sidecar in S2.
- Binary assets are outside undo, so unreferenced images accumulate in assets/ and are inlined on publish; A5.6 only warns on size.
- Routed cut, copy, paste and select-all replace Electron roles and must keep native text behaviour in every field; A10 and D7.2 test this.
