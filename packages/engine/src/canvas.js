// canvas.js — the editing overlay for the app's canvas (PLAN 5.3, 12.4).
//
// Injected by the Mac app into the canvas film of an editable talk; never part of a build, a
// presentation, or a published file. There is no edit mode: whenever the film is paused the
// canvas is directly editable (Keynote-style), and while it plays the overlay steps aside and
// lets the engine have every click and key. It selects, moves, resizes and edits the text of
// objects (elements with an id) and reports every change to the host as one precise message;
// the host writes the source through the sidecar (talk.edit) and reloads. Nothing here writes
// files.
//
// Messages (posted as {kind: 'canvas', ...msg} to window.sageHost.post, which the Linux app's
// preload provides, else to window.webkit.messageHandlers.sage on the Mac; or to opts.post(msg)). Numbers are stage px (the 1920x1080 stage); left/top are the element's
// CSS left/top (its offset parent's coordinates, which for a top-level positioned object are
// the stage's), rounded to whole px. `rect` is the element's box in the page's client px (where
// the host floats its format bar):
//   {type: 'select', id: null}                                  selection cleared
//   {type: 'select', id, tag, left, top, width, height, fontSize, movable, editable, html, src, alt,
//    rect, text[, scope]}         text: {bold, italic, underline, color, align, family} (computed);
//                                 scope (opts.diagram only): the entered drawing's key, or null
//    [, svg]                      svg (opts.diagram, SVG elements only): {kind, attrs, paint:
//                                 {fill, stroke, strokeWidth, dash, cap}, truncated (attrs partial),
//                                 axisAligned, textEditable, connector}; connector: a path with
//                                 data-from or data-to gives {from, to, fromAnchor, toAnchor, route}, else null
//   {type: 'move', id, left, top[, position]}                   drag ended, or nudges settled
//   {type: 'moveMany', items: [{id, left, top[, position]}]}    (opts.build) the same for a set
//   {type: 'svg', id, attrs[, reload]}                          a drawing part's drag, nudges or
//                                                               handle drag settled (opts.diagram):
//                                                               setSvgAttrs attrs in its user units
//                                                               ({x, y}, {width, height}, {r}, ...,
//                                                               or {transform}); reload true: it
//                                                               has an inline dash, reload the film
//   {type: 'wire', id, end, attrs, heads}                       a connector end dropped (C5.5): attrs {d, data-<end>,
//                                                               data-<end>-anchor} (null: detached); heads [{id, d}]
//   {type: 'resize', id, left, top, width, height[, position]}  handle drag ended
//   {type: 'resizeMany', items: [{id, left, top, width, height[, position]}]}  (opts.build) a union
//                                                               handle drag ended, or an x-group's
//                                                               (its children follow the group)
//                                                               position 'relative': the object
//                                                               was in the page flow
//   {type: 'text', id, html[, rebind]}                          in-place text committed (changed); rebind:
//                                                               it replaced parts the film animates
//   {type: 'style', id, style}                                  a format change for the whole element
//                                                               (setStyle keys: fontWeight, color, ...)
//   {type: 'editing', id}                                       the caret went into #id's text (id null: left it)
//   {type: 'format', id, bold, italic, underline, color, range} the text selection's formatting while editing
//   {type: 'rect', id, rect}                                    the selected element's client box changed
//   {type: 'playing', playing}                                  the film started or stopped (overlay hidden or back)
//   {type: 'rebind'}                                            an in-place edit replaced parts the
//                                                               film animates and then was cancelled
//                                                               or typed back: reload the film
//   {type: 'refused', id, reason}                               'block-children': text edit refused;
//                                                               'connector-attached': a body drag, both ends attached;
//                                                               'no-scene' (id null): a tool draw
//                                                               outside every visible .scene[id];
//                                                               in node mode 'arc', 'smooth' (S, T)
//                                                               or 'min-vertices' (C2.14)
//   {type: 'delete', id}                                        (opts.build) Delete or Backspace with
//                                                               #id selected and no text being edited
//                                                               (once per press; then selects nothing)
//   {type: 'selection', id, ids, items}                         (opts.build) two or more objects are
//                                                               selected; id is the primary, items
//                                                               [{id, left, top, width, height, movable}]
//   Under opts.build a select message with an id also carries ids: [id].
//   {type: 'place', tool, root, box}                            a draw with the armed tool ended; root
//                                                               is the visible .scene under the press,
//                                                               box {left, top, width, height} in stage
//                                                               px (a click, or a side drawn to 0:
//                                                               width and height 0)
//   {type: 'place', tool: 'arrow', root, x1, y1, x2, y2}        an arrow draw ended: the tail (x1, y1)
//                                                               is the press, the head the release,
//                                                               in stage px
//   {type: 'connect', root, from?, to?, anchors, d, heads}      a connect draw ended with an end on an
//                                                               element: from and to name the ids under
//                                                               the press and the release (a free end has
//                                                               none), anchors {from?, to?} theirs ('auto'),
//                                                               d the straight route in stage px, heads
//                                                               the ends with an arrowhead (['to'])
//   {type: 'refused', id, reason: 'same-target'}                a connect draw began and ended on #id
//   {type: 'refused', id, reason: 'bad-id'}                     a connect end is on an id the host cannot take
//   {type: 'tool', tool: null}                                  Escape or a text edit disarmed the tool
//   {type: 'arrow', id, from, to}                               (opts.build) an x-arrow endpoint drag ended;
//                                                               from and to are {x, y} in the CSS px of its left and top
//   {type: 'convert', id, end, target, anchor}                  (opts.build and opts.diagram) an x-arrow end ('tail' or
//                                                               'head') was dropped on #target at anchor: make it a connector
//   {type: 'menu', id, x, y}                                    (opts.build and opts.menu) a right-click at
//                                                               stage point (x, y) selected #id (null: nothing)
//   {type: 'drop', name, mime, data, x, y}                      (opts.build and opts.drop) an image file
//                                                               (data: base64, at most 20 MB) dropped at (x, y)
//   {type: 'rotate', id, rotate}                                (opts.build) a rotate handle drag ended; rotate
//                                                               in degrees above -180 up to 180, null at 0
//   {type: 'rotateMany', items: [{id, left, top, rotate[, position]}]}  (opts.build) the union rotate
//                                                               handle drag ended; rotate as for rotate
//   {type: 'preview', state}                                    (opts.build) state 'playing' or 'stopped'
//
// Selection (Keynote): a click selects the OUTERMOST object under the pointer (a card, not its
// title); a click on the selected object goes one level deeper toward the pointer, and once
// there a click on the deepest text puts the caret in it; a double-click goes straight to the
// deepest text with the caret. While inside a group a click on a sibling selects the sibling.
// Escape (not editing) selects the parent object, then deselects. Objects are elements with an
// id (not scenes, full-stage backgrounds or #slideno) at effective opacity >= 0.05, and inside
// them the elements without an id that draw something (a card's title, an image); those are
// named by an element address, `g1>div.t` (the nearest ancestor with an id, then one
// tag.class[:n] step per level; core edit-html.ts resolves it, and the edit gives the element
// an id, which the host passes back with adopt()). Text is a leaf: nothing inside an editable
// text object is selected separately. Every message's `id` is that id or address.
// Chrome: a 1 px outline with small square handles (larger invisible hit zones); a lighter
// outline shows what a click would select. Dragging and resizing show a size/position HUD.
// Snapping (hold Cmd to disable): only to smart guides, the other visible objects' edges and
// centres and the stage's, within 5 screen px; there is no grid. Shift-drag keeps to one axis;
// Shift on a corner keeps the aspect ratio (images always do); Option resizes about the centre.
// Clicks: a click on empty stage deselects. Keys while something is selected: arrows
// nudge 1 px (Shift: 10 px), Enter edits its text (all selected), typing a character starts
// editing with it, Cmd-B/I/U format it, Escape goes up a level, Tab cycles objects. While
// editing text: Escape or Enter commits and leaves the text (the object stays selected),
// Shift-Enter is a line break, a click elsewhere commits; Cmd-B/I/U format the selected range.
// Inside the edited text a press places the caret, a drag selects (Shift-click extends, a
// double-click takes the word, a triple-click all of it); the canvas does this itself, since a
// transparent full-stage layer above the text would otherwise take the press and move the box.
// Space is never taken from the engine unless the caret is in text.
// opts.build (off by default; the Mac leaves it off) turns on building: Delete and Backspace ask
// the host to delete the selected object, and select messages also carry cls, made (data-made or
// null), paint ({fill, borderWidth, borderStyle, borderColor, radius, opacity}, computed) and root
// (the id of the enclosing .scene, or null) and rotate (its own computed rotate in degrees, 0
// when none, about another axis or without effect). activeRoot() and stack(id) answer the host's queries.
// preview(key, calls, {loop}) plays LoweredCall anim calls on one element without touching the
// film (fill backwards, so a delay shows the first keyframe: stopPreview, a press or a key ends
// it, and the element shows its own style again).
// Shift or Ctrl-click toggles an object in a set of
// selected objects (C.set, the primary kept in C.sel); selectMany(ids) sets one. Set members are
// always ids (an address stands for its nearest ancestor with an id) and never nest: an added
// object replaces the members inside it, and one inside a member is refused. Each member has a
// light outline (.sc-m), the box goes around their union and has handles only when every member
// moves; Escape clears the set and Tab collapses it to the primary. Dragging a member moves the
// whole set (its union box snaps) and arrows nudge it, each posting one moveMany. A union handle
// scales every member's box about the anchor (Option: the centre; Shift keeps the aspect) into
// one resizeMany; an .x-group scales its positioned children with it, alone or in a set. The
// union handles hide while any member has a non-zero rotate (the set can still move).
// A selected free arrow (svg.x-arrow) moves as a box and
// shows two round endpoint handles in place of the box handles; dragging one previews the new
// shaft (Shift: 45 degree steps about the other end; the noSnapKey: no smart guides).
// A single movable, rotatable selection has a round rotate handle above its top edge (.sc-rot):
// dragging it turns the object about its centre (Shift: 15 degree steps; else it snaps to 0, 90,
// 180 and 270 within 4 degrees unless the noSnapKey is held), Escape puts it back. A set whose
// members all move and turn has one above its union: each member's centre turns about the union
// centre and its rotate gains the same snapped delta.
// Drawings (opts.diagram): a double-click on an svg drawing enters it (the scope) and selects the
// part under the pointer; inside, clicks select its parts by address, and a press outside it leaves.
// An axis-aligned rect, image, ellipse or circle there shows handles (a circle only its corners,
// always keeping its aspect) that rewrite its sizing attributes. A line shows a round handle on
// each end (Shift keeps its angle to 45 degree steps); a path, polyline, polygon or g shows handles
// that scale it about the opposite edge (or, with Alt, its centre) by a merged transform.
// Enter or a double-click on a selected path, polyline or polygon enters node mode (C.nodes): a
// handle on each vertex, placed through its screen matrix. A vertex drag moves it with its own
// controls (Shift keeps the move on LINE_ANGLE_STEP steps; it snaps to the other vertices within
// NODE_SNAP px), arrows nudge the vertex pressed last, and a release posts one svg message with
// the new d or points. Escape leaves node mode. A double-click on a segment splits it there; Delete
// or Backspace removes the pressed vertex (never the part). Each posts one svg message. The pressed
// vertex shows its in and out handles (S and T ones too); dragging one keeps the other collinear
// unless Alt is held, and an S or T whose implied control changes is written as a C or Q so the rest
// of the path keeps its shape. opts.reportNodes (off by default) posts {type: 'nodes', id, active,
// count, selected: {index, x, y} in user units, or null} whenever node mode's state settles, and
// {type: 'nodes', active: false} when it ends.
// Keys there: Enter enters the selected drawing (or a g) at its first part, Escape climbs a level
// and then leaves with the drawing selected, Tab cycles the drawing's parts.
// Connectors (SageCanvas.wires, usable without enable()): a <path data-from data-to [data-from-anchor
// data-to-anchor data-route data-gap]> whose ends name element or drawing part ids (route straight, elbow or
// curve; gap pulls attached ends back, in the path's units); anchors follow the rest transforms
// (scales, turns) of the element and its ancestors, not an entrance's (an opacity fade changes nothing).
// Tool mode: setTool(kind) (text, box, ellipse or image; null disarms) shows a crosshair, and a
// press on the stage draws a box instead of selecting: both corners snap like a move, a HUD shows
// W x H, Shift squares it and Alt draws it from the press outward. The release posts place and
// disarms, so one arming places one element. setTool('arrow') draws an endpoint drag instead: the
// press is the tail and the release the head, each snapped to target edges and centres, Shift keeps
// the angle on LINE_ANGLE_STEP (15) degree steps and the HUD shows length and angle. endpointDrag(e, done) is
// the reusable drag. setTool('connect') uses it too: a draw with an end on an element posts connect,
// the element under the head is outlined while dragging, and one between two free points posts the
// arrow's place.
// planGroup(ids) and planUngroup(id) plan core groupElements and ungroupElement by a trial
// wrap or unwrap in the live DOM that every rect and computed style must survive (0.5 px); the
// nodes are put back exactly, and nothing is posted.
// opts.menu and opts.drop (with opts.build) take the right-click and image drops for the host;
// without them the browser's defaults are untouched.
(function () {
  'use strict';
  if (window.SageCanvas) return;

  const W = 1920, H = 1080;
  const INLINE = new Set(['SPAN', 'B', 'I', 'EM', 'STRONG', 'SMALL', 'CODE', 'BR', 'U', 'SUB', 'SUP', 'A', 'MARK', 'S']);
  const SVG_KINDS = new Set(['svg', 'g', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan', 'use', 'image']);
  /** Rotation or skew below this share of the scale counts as none (rounding in the matrix). */
  const AXIS_EPS = 1e-4;
  // The svg block's bounds, the same as app-core's select schema: an attribute past them (a long
  // path d, say) is left out and a paint string past them reads "other", so the rest still arrives.
  const SVG_MAX_ATTRS = 32, SVG_MAX_NAME = 64, SVG_MAX_VALUE = 4096, SVG_MAX_PAINT = 256;
  /** Geometry and paint attributes, kept ahead of the rest when the count cap bites. */
  const SVG_KEY_ATTR = /^(x|y|[xy][12]|c[xy]|r[xy]?|width|height|points|d|transform|fill|stroke|stroke-.+)$/;
  /** The attribute pairs that place a part, by tag: a move shifts each pair (C2.3). */
  const SVG_MOVE = { rect: [['x', 'y']], image: [['x', 'y']], use: [['x', 'y']], text: [['x', 'y']],
    circle: [['cx', 'cy']], ellipse: [['cx', 'cy']], line: [['x1', 'y1'], ['x2', 'y2']] };
  /** The parts a move places by a merged transform instead (C2.8). */
  const SVG_BY_TRANSFORM = new Set(['path', 'polyline', 'polygon', 'g']);
  const SVG_MIN_SCALE_PX = 1; // resizeTo never sizes an axis below 1 stage px
  /** The attributes that size a part, by tag: its handles rewrite them with the box's place (C2.4). */
  const SVG_SIZE = { rect: ['x', 'y', 'width', 'height'], image: ['x', 'y', 'width', 'height'],
    ellipse: ['cx', 'cy', 'rx', 'ry'], circle: ['cx', 'cy', 'r'] };
  /** A plain user-unit number (no unit, percentage or list), the only kind a move rewrites. */
  const SVG_NUMBER = /^\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?\s*$/;
  /** A transform attribute that is one translate(tx [ty]), or empty. */
  const SVG_NUM = '[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?';
  const SVG_TRANSLATE = new RegExp(`^\\s*(?:translate\\(\\s*(${SVG_NUM})(?:(?:\\s*,\\s*|\\s+)(${SVG_NUM}))?\\s*\\)\\s*)?$`);
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  /** A selected connector's end handles (C5.5), at its d's first and last points. */
  const END_HANDLES = ['from', 'to'];
  const ANCHOR_SNAP = 10; // screen px within which a dropped end takes a named anchor
  const WIRE_ID = /^[A-Za-z_][\w-]*$/; // the ids core's setSvgAttrs takes for data-from and data-to
  const WIRE_MAX_HEADS = 4; // app-core's bound on a wire message's heads
  const MIN_OPACITY = 0.05;
  /** SVG containers whose contents are never drawn where they stand. */
  const NON_RENDERING = 'defs, clipPath, mask, symbol, marker, pattern, linearGradient, radialGradient, filter, title, desc, metadata, style, script';
  const DRAG_START = 3; // screen px before a press becomes a drag
  const MAX_DROP_BYTES = 20 * 1024 * 1024;
  const ANGLE_STEP = Math.PI / 4; // Shift on an arrow endpoint: 45 degree steps, as D5.4
  const ROT_STEP = 15; // Shift on the rotate handle: 15 degree steps
  const ROT_MAGNET = 4; // degrees within which the rotate handle snaps to a right angle
  const ROT_GAP = 24; // screen px from the top edge to the rotate handle
  const GROUP_DEPTH = 8; // x-group levels whose children scale with a group resize
  const INLINE_CMDS = { bold: 'bold', italic: 'italic', underline: 'underline', color: 'foreColor' };
  const LINE_KINDS = new Set(['arrow']);
  const TOOL_KINDS = new Set(['text', 'box', 'ellipse', 'image', 'connect', ...LINE_KINDS]);
  const CONNECT_ID = /^[A-Za-z_][\w-]{0,127}$/; // ids talk.compose connect accepts
  const LINE_ANGLE_STEP = 15; // degrees: Shift steps while the arrow tool draws a line or a vertex moves (not the 45 degree endpoint handles)
  const NODE_SNAP = 6; // screen px: a dragged vertex snaps onto another vertex of its part this close
  const CTL_HIDE = 7; // screen px: a control handle this close to its vertex is hidden, so a press there moves the vertex
  const NODE_ATTR = { path: 'd', polyline: 'points', polygon: 'points' };
  const SPLIT_STEPS = 64; // samples per segment when a double-click looks for the nearest point to split
  const SNIPPET_MAX = 80; // chars of an element's text in a layers row
  const PROBE_TIMES_MAX = 500; // times one layers probe renders
  const LAYER_ROWS_MAX = 2000; // rows in one layers snapshot (main's schema allows no more)
  const SNIPPET_SCAN = SNIPPET_MAX * 8; // raw chars read before collapsing whitespace
  const MADE = new Set(['app', 'claude']);

  /** Text with its whitespace collapsed, cut to SNIPPET_MAX code points (no lone surrogate). */
  function capText(s) {
    const head = s.slice(0, SNIPPET_SCAN).replace(/[\uD800-\uDBFF]$/, '').replace(/\s+/g, ' ').trim();
    return Array.from(head).slice(0, SNIPPET_MAX).join('');
  }
  /** Within this many px a trial keeps a rect or a length. */
  const TRIAL_PX = 0.5;
  /** Computed style a group or ungroup trial changes by design (the members' placement). */
  const PLACE_KEYS = /^(left|top|right|bottom|inset)/;
  const refusal = (reason, message) => ({ ok: false, reason, message });
  const nameOf = (el) => (el.id ? `#${el.id}` : `<${el.tagName.toLowerCase()}>`);
  /** A wrapper's own paint and stacking at their initial values: any other value shows, clips or stacks. */
  const PAINT = { opacity: '1', filter: 'none', 'backdrop-filter': 'none', 'mix-blend-mode': 'normal', isolation: 'auto',
    transform: 'none', 'clip-path': 'none', 'mask-image': 'none', 'overflow-x': 'visible', 'overflow-y': 'visible',
    'background-color': 'rgba(0, 0, 0, 0)', 'background-image': 'none', 'box-shadow': 'none', 'outline-style': 'none', 'z-index': 'auto',
    ...Object.fromEntries(['top', 'right', 'bottom', 'left'].map((e) => [`border-${e}-style`, 'none'])) };
  /** The first paint or stacking effect of its own el has ('' is an unknown property), or null. */
  const paintOf = (el) => {
    const cs = getComputedStyle(el), k = Object.keys(PAINT).find((n) => ![PAINT[n], ''].includes(cs.getPropertyValue(n)));
    return k ? `${k} ${cs.getPropertyValue(k)}` : ['::before', '::after'].find((p) => !['none', 'normal'].includes(getComputedStyle(el, p).content)) ?? null;
  };
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  /** Moves a connected node keeping its state where the engine can (moveBefore), else inserts it. */
  const move = (parent, node, ref) => (parent.moveBefore ? parent.moveBefore(node, ref) : parent.insertBefore(node, ref));
  /** True when the two values differ only in px lengths, each by at most TRIAL_PX (other numbers exact). */
  const near = (a, b) => {
    const num = /-?\d*\.?\d+(?:e[-+]?\d+)?(?=px)/gi, na = a.match(num) || [], nb = b.match(num) || [];
    return a.replace(num, '#') === b.replace(num, '#') && na.length === nb.length && na.every((n, i) => Math.abs(+n - +nb[i]) <= TRIAL_PX);
  };
  /** The name of the first rect or style value that changed between two looks, or null. */
  const lookDiff = (a, b) => {
    if (!near(a.rect, b.rect)) return 'its box';
    return Object.keys(a.style).find((k) => a.style[k] !== b.style[k] && !near(a.style[k], b.style[k] ?? '')) ?? null;
  };

  const EASE = { out: 'cubic-bezier(.16,1,.3,1)', inOut: 'cubic-bezier(.65,0,.35,1)', in: 'cubic-bezier(.7,0,.84,0)', spring: 'cubic-bezier(.34,1.56,.64,1)', linear: 'linear' }; // talk.js
  const ANGLE = /^(?:z\s+|0\s+0\s+1\s+)?(-?(?:\d+\.?\d*|\.\d+))(deg|turn|rad|grad)$/;
  const DEG = { deg: 1, turn: 360, rad: 180 / Math.PI, grad: 0.9 };
  /** A z rotation in deg (NaN for any other axis or form, which then plays absolute). */
  const degrees = (v) => { const m = ANGLE.exec(String(v).trim()); return m ? m[1] * DEG[m[2]] : NaN; };
  /** A scale value as numbers ([] when unset, none, or not plain numbers). */
  const scales = (v) => {
    const s = String(v).trim();
    if (!s || s === 'none') return [];
    const n = s.split(/\s+/).map(Number);
    return n.every(Number.isFinite) ? n : [];
  };
  /**
   * LoweredCall.rel, the runtime's rule (A3.8, A3.9): a keyframe value relative to the element's
   * inline value. Opacity is scaled by the inline opacity (1 when unset: never the computed one,
   * which a [data-a] element has at 0), rotate adds to the inline rotate, scale multiplies it.
   */
  const REL = {
    opacity: (v, st) => {
      if (typeof v !== 'number') return v; // as the runtime's scaleKf
      const o = parseFloat(st.opacity) / (String(st.opacity).trim().endsWith('%') ? 100 : 1);
      return v * (Number.isFinite(o) ? o : 1);
    },
    rotate: (v, st) => {
      const a = degrees(st.rotate), b = degrees(v);
      return Number.isFinite(a) && Number.isFinite(b) ? `${a + b}deg` : v;
    },
    scale: (v, st) => {
      const a = scales(st.scale), b = scales(v);
      if (!a.length || !b.length) return v;
      const at = (n, i) => (n.length === 1 && i < 2 ? n[0] : n[i] ?? 1);
      return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => at(a, i) * at(b, i)).join(' ');
    },
  };

  const round = (v) => Math.round(v);
  /** True when a part's computed CSS value for n (cs may be null) is absent or the attribute's own px. */
  const svgCssKept = (el, cs, n) => {
    const v = cs && cs.getPropertyValue(n), a = parseFloat(el.getAttribute(n)) || 0;
    return !v || (/px$/.test(v) && Math.abs(parseFloat(v) - a) <= 1e-4 * (1 + Math.abs(a)));
  };
  const r2 = (v) => Math.round(v * 100) / 100;
  /** A transform number to 6 decimals (-0 writes as 0). */
  const svgRound = (v) => Number(v.toFixed(6)) || 0;
  const TURN = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };
  /** A computed rotate in degrees: a bare angle or one about z; 0 for 'none' or another axis (no 2D turn). */
  const turnDeg = (v) => {
    const m = /^(?:z\s+|0\s+0\s+1\s+)?(-?[\d.]+(?:e-?\d+)?)(deg|grad|rad|turn)$/.exec((v || '').trim());
    return m ? parseFloat(m[1]) * TURN[m[2]] : 0;
  };
  const REPLACED = new Set(['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED', 'INPUT']);
  /** False for a box CSS transforms skip: display:contents, or a non-replaced inline. */
  const transformable = (n, cs) => cs.display !== 'contents' && !(cs.display === 'inline' && n instanceof HTMLElement && !REPLACED.has(n.tagName));
  /** A computed transform as a DOMMatrix (identity for 'none'). */
  const matrixOf = (cs) => (cs.transform === 'none' ? new DOMMatrix() : new DOMMatrix(cs.transform));
  /** A node's own 2D turn in degrees: its rotate key and its transform's. */
  const ownAngle = (n, cs) => {
    if (!transformable(n, cs)) return 0;
    const m = matrixOf(cs);
    return turnDeg(cs.rotate) + (Math.atan2(m.b, m.a) * 180) / Math.PI;
  };
  /** An element's own x and y scale: its scale key times its transform's. */
  const ownScale = (n, cs) => {
    if (!transformable(n, cs)) return [1, 1];
    const [sx, sy = sx] = cs.scale === 'none' ? [1] : cs.scale.split(/\s+/).map(parseFloat), m = matrixOf(cs);
    return [sx * Math.hypot(m.a, m.b), sy * Math.hypot(m.c, m.d)];
  };
  /** p turned about o to the nearest ANGLE_STEP, keeping its distance. */
  const snapAngle = (o, p) => {
    const len = Math.hypot(p.x - o.x, p.y - o.y), a = Math.round(Math.atan2(p.y - o.y, p.x - o.x) / ANGLE_STEP) * ANGLE_STEP;
    return { x: o.x + len * Math.cos(a), y: o.y + len * Math.sin(a) };
  };
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
  /** Degrees in the range above -180 up to 180. */
  const normDeg = (a) => { const v = ((a % 360) + 360) % 360; return v > 180 ? v - 360 : v; };
  /** A rotate handle angle in whole degrees: Shift to ROT_STEP steps, else a right angle within ROT_MAGNET (when snapping). */
  const snapRotate = (a, { snap = true, shift = false } = {}) => {
    if (shift) return normDeg(Math.round(a / ROT_STEP) * ROT_STEP);
    const right = Math.round(a / 90) * 90;
    return normDeg(snap && Math.abs(a - right) <= ROT_MAGNET ? right : Math.round(a));
  };
  const hex2 = (n) => Math.max(0, Math.min(255, Math.round(+n))).toString(16).padStart(2, '0');
  /** A computed paint string within the select schema's bound ("other" past it). */
  const paintText = (v) => (v.length <= SVG_MAX_PAINT ? v : 'other');
  /** A computed stroke-width in px, or its CSS value when it keeps another unit (a percentage). */
  const strokeWidthOf = (v) => (/px$/.test(v) ? r2(parseFloat(v) || 0) : paintText(v || '0'));
  /** rgb()/rgba() with full alpha to #rrggbb; anything else unchanged. */
  const toHex = (c) => {
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(String(c || '').trim());
    if (!m || (m[4] !== undefined && parseFloat(m[4]) < (m[4].endsWith('%') ? 100 : 1))) return c;
    return '#' + hex2(m[1]) + hex2(m[2]) + hex2(m[3]);
  };

  const ANCHORS = { center: [0.5, 0.5], top: [0.5, 0], right: [1, 0.5], bottom: [0.5, 1], left: [0, 0.5],
    'top-left': [0, 0], 'top-right': [1, 0], 'bottom-left': [0, 1], 'bottom-right': [1, 1] };
  const FRACTION = String.raw`(?:0(?:\.\d+)?|1(?:\.0+)?|\.\d+)`;
  const FRACTION_ANCHOR = new RegExp(`^(${FRACTION})\\s*,\\s*(${FRACTION})$`);
  const ANGLE_UNIT = { deg: 1, rad: 180 / Math.PI, turn: 360, grad: 0.9 };
  /** Degrees of a computed rotate value ("30deg", "z 0.5turn"); none, or a 3D axis, counts as 0. */
  const rotateDeg = (v) => {
    const m = /^(?:z\s+|0\s+0\s+1\s+)?(-?[\d.]+)(deg|rad|turn|grad)$/.exec(String(v || '').trim());
    return m ? parseFloat(m[1]) * ANGLE_UNIT[m[2]] : 0;
  };
  const cssMatrix = (v) => new DOMMatrix(!v || v === 'none' ? undefined : v);
  /** Degrees of rotation in a matrix or a computed transform (an entrance's translate and scale have none). */
  const matrixDeg = (v) => { const m = typeof v === 'string' ? cssMatrix(v) : v; return (Math.atan2(m.b, m.a) * 180) / Math.PI; };
  /** True when every used corner radius (CSS scales overlapping ones down) spans half the box on both axes: the element draws an ellipse. */
  const roundCorners = (cs, w, h) => {
    const px = (v, l) => (v.endsWith('%') ? (parseFloat(v) * l) / 100 : parseFloat(v) || 0);
    const r = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((c) => { const [x, y = x] = cs[`border${c}Radius`].split(' '); return [px(x, w), px(y, h)]; });
    const f = Math.min(1, w / (r[0][0] + r[1][0]), w / (r[2][0] + r[3][0]), h / (r[0][1] + r[3][1]), h / (r[1][1] + r[2][1]));
    return r.every(([x, y]) => r2(x * f) >= r2(w / 2) && r2(y * f) >= r2(h / 2));
  };
  /** A point in the user units of node (a connector path) in stage px; null when node is not rendered. */
  const fromUser = (node, q) => {
    const g = C.geom(), m = node.getScreenCTM(), c = m && new DOMPoint(q.x, q.y).matrixTransform(m);
    return c ? { x: (c.x - g.x) / g.k, y: (c.y - g.y) / g.k } : null;
  };
  /** True when a running or filling animation (an entrance, say; not an opacity fade) drives n's transform. */
  const drivesTransform = (n) => n.getAnimations().some((a) => a.effect?.getKeyframes().some((k) => 'transform' in k));
  /** n's rest transform about its origin: the rotate property and, unless an animation drives it, the transform (only its turn when one does); whole: as drawn now. */
  const restMatrix = (n, whole = false) => {
    const cs = getComputedStyle(n), [ox, oy] = cs.transformOrigin.split(' ').map(parseFloat);
    const t = !whole && drivesTransform(n) ? new DOMMatrix().rotate(matrixDeg(cs.transform)) : cssMatrix(cs.transform);
    return new DOMMatrix().translate(ox, oy).rotate(rotateDeg(cs.rotate)).multiply(t).translate(-ox, -oy);
  };
  /** Where an outermost svg's box sits in its parent p, in p's CSS px: its drawn centre mapped back through p's drawn chain, less n's own transform. */
  const svgOffset = (n, p) => {
    const a = C.rectOf(n), o = restChain(p, true).inverse().transformPoint({ x: a.x + a.w / 2, y: a.y + a.h / 2 });
    const c = restMatrix(n, true).transformPoint({ x: n.clientWidth / 2, y: n.clientHeight / 2 });
    return [o.x - c.x || 0, o.y - c.y || 0]; // 0 when p is drawn flat (an entrance at scale 0)
  };
  /** The matrix from n's CSS box px to stage px at rest (whole: as drawn now): layout offsets and each box's transform, up to the stage. */
  const restChain = (n, whole = false) => {
    const stage = C.stage || document.querySelector('.stage');
    let m = new DOMMatrix();
    while (n && n !== stage) {
      const svg = n instanceof SVGElement, p = svg ? n.parentElement : n.offsetParent, edge = p && p !== stage;
      const [dx, dy] = svg ? svgOffset(n, p) : [n.offsetLeft + (edge ? p.clientLeft : 0), n.offsetTop + (edge ? p.clientTop : 0)];
      m = new DOMMatrix().translate(dx, dy).multiply(restMatrix(n, whole)).multiply(m);
      n = p;
    }
    return m;
  };
  /** A drawing part's CTM in root's user units at rest: getCTM, rebuilt from the transforms at rest (the attribute, for an animated node) when an animation drives one on the way. */
  const partCTM = (el, root) => {
    const chain = [];
    for (let n = el; n && n !== root; n = n.parentElement) chain.unshift(n);
    if (!chain.some(drivesTransform)) return el.getCTM() ?? new DOMMatrix();
    const local = (n) => (drivesTransform(n) ? DOMMatrix.fromMatrix(n.transform?.baseVal.consolidate()?.matrix) : restMatrix(n, true));
    return chain.reduce((m, n) => m.multiply(local(n)), DOMMatrix.fromMatrix(root.getCTM() ?? undefined));
  };
  /** The axis, in path's user units, an end at anchor a of el leaves along: its edge's outward normal (a left or right edge, else a top or bottom one) through the box's turn, snapped to 'h' or 'v'; null off the edges or at 45 degrees. */
  const legAxis = (path, el, a) => {
    const n = !a || a.kind === 'auto' ? null : a.fx === 0 || a.fx === 1 ? [2 * a.fx - 1, 0] : a.fy === 0 || a.fy === 1 ? [0, 2 * a.fy - 1] : null;
    if (!n) return null;
    const b = wires.restBox(el), at = (k) => wires.toLayer(path, b.m.transformPoint({ x: a.fx * b.w + n[0] * k, y: a.fy * b.h + n[1] * k }));
    const p = at(0), q = at(LEG_PROBE), dx = p && q && Math.abs(q.x - p.x), dy = p && q && Math.abs(q.y - p.y);
    return !p || !q || dx === dy ? null : dx > dy ? 'h' : 'v';
  };
  /** Each end's leg axis, an end with none taking the dominant axis from a to b. */
  const legAxes = (a, b, axes) => {
    const dom = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? 'h' : 'v';
    return axes.map((x) => x ?? dom);
  };
  /** The controls of a curve: each leaves its end along that end's axis, to the midline. */
  const controls = (a, b, axes) => {
    const [s, t] = legAxes(a, b, axes), mx = r2((a.x + b.x) / 2), my = r2((a.y + b.y) / 2);
    return [s === 'h' ? { x: mx, y: a.y } : { x: a.x, y: my }, t === 'h' ? { x: mx, y: b.y } : { x: b.x, y: my }];
  };
  /** The bends of an elbow: two on the midline when both ends share an axis, else one corner. */
  const bends = (a, b, axes) => {
    const [s, t] = legAxes(a, b, axes);
    if (s === t) return controls(a, b, axes);
    return [s === 'h' ? { x: b.x, y: a.y } : { x: a.x, y: b.y }];
  };
  /** Each route's points from a to b (axes: each end's leg axis or null): a polyline, or a cubic's a, c1, c2, b. */
  const ROUTES = {
    straight: (a, b) => ({ pts: [a, b] }),
    elbow: (a, b, axes) => ({ pts: a.x === b.x || a.y === b.y ? [a, b] : [a, ...bends(a, b, axes), b] }),
    curve: (a, b, axes) => ({ pts: [a, ...controls(a, b, axes), b], cubic: true }),
  };
  /** The shift that pulls pts[i] toward the first point from pts[j] on (step 1 or -1) apart from it, by gap, at most half their distance. */
  const pull = (pts, i, j, gap) => {
    while (pts[j + j - i] && pts[j].x === pts[i].x && pts[j].y === pts[i].y) j += j - i; // a control on its end
    const dx = pts[j].x - pts[i].x, dy = pts[j].y - pts[i].y, len = Math.hypot(dx, dy), k = len && Math.min(gap, len / 2) / len;
    return { x: dx * k, y: dy * k };
  };
  /** The route with its attached ends pulled back by their gaps along their first legs (a cubic's control moves with its end). */
  const withGaps = ({ pts, cubic }, gaps) => {
    const n = pts.length, s = [pull(pts, 0, 1, gaps[0]), pull(pts, n - 1, n - 2, gaps[1])];
    const side = (at) => (at === 0 || (cubic && at === 1) ? 0 : at === n - 1 || (cubic && at === n - 2) ? 1 : -1);
    return { cubic, pts: pts.map((q, at) => (side(at) < 0 ? q : { x: r2(q.x + s[side(at)].x), y: r2(q.y + s[side(at)].y) })) };
  };
  const dOf = ({ pts: [a, ...rest], cubic }) => {
    const xy = (q) => `${q.x} ${q.y}`;
    return cubic ? `M ${xy(a)} C ${rest.map(xy).join(' ')}` : `M ${xy(a)}${rest.map((q) => ` L ${xy(q)}`).join('')}`;
  };
  /** data-gap: a non-negative decimal number of the path's user units, else 0. */
  const gapOf = (path) => {
    const v = path.getAttribute('data-gap') ?? '', g = DECIMAL.test(v) ? parseFloat(v) : 0;
    return Number.isFinite(g) && g > 0 ? g : 0;
  };
  const DECIMAL = /^\s*(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s*$/i;
  /** How far (box px) legAxis steps along an edge's normal to see where it points. */
  const LEG_PROBE = 100;
  const HEAD_SIZE = 10;
  const HEAD_D = /^[\s,MLC\d.eE+-]*$/;
  const NUMBER = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

  const wires = {
    /** {kind: 'auto'} (also when missing), {kind: 'named', name, fx, fy}, {kind: 'fraction', fx, fy}, or null when invalid. */
    parseAnchor(v) {
      const s = String(v ?? 'auto').trim();
      if (s === 'auto') return { kind: 'auto' };
      if (Object.hasOwn(ANCHORS, s)) return { kind: 'named', name: s, fx: ANCHORS[s][0], fy: ANCHORS[s][1] };
      const m = FRACTION_ANCHOR.exec(s);
      return m ? { kind: 'fraction', fx: +m[1], fy: +m[2] } : null;
    },
    /**
     * The element's box at rest {w, h, m, angle, round}: w and h in box px, m from box px to stage
     * px, composed from layout offsets and the rest transforms of the element and its ancestors
     * (scales, and turns such as D's rotate key), so an animation's transform is left out; angle
     * (degrees) is m's turn, round marks an ellipse. A part inside a drawing takes its bbox mapped
     * into the outermost svg, whose offset is read in its parent's own frame.
     */
    restBox(el) {
      if (el instanceof SVGElement && el.ownerSVGElement) {
        let root = el.ownerSVGElement;
        while (root.ownerSVGElement) root = root.ownerSVGElement;
        const bb = el.getBBox(), cs = getComputedStyle(root); // getCTM starts at root's content box
        const m = restChain(root).translate(parseFloat(cs.paddingLeft), parseFloat(cs.paddingTop)).multiply(partCTM(el, root)).translate(bb.x, bb.y);
        return { w: bb.width, h: bb.height, m, angle: matrixDeg(m), round: /^(circle|ellipse)$/.test(el.localName) };
      }
      const cs = getComputedStyle(el), svg = el instanceof SVGElement, m = restChain(el);
      const w = svg ? el.clientWidth : el.offsetWidth, h = svg ? el.clientHeight : el.offsetHeight;
      return { w, h, m, angle: matrixDeg(m), round: !svg && roundCorners(cs, w, h) };
    },
    /** The anchor (a string or a parsed one) of el in stage px; auto, or an invalid one, faces toward (else the centre). */
    anchorPoint(el, anchor, toward) {
      const b = wires.restBox(el), a = typeof anchor === 'object' && anchor ? anchor : wires.parseAnchor(anchor);
      const out = (lx, ly) => b.m.transformPoint({ x: lx, y: ly });
      const onEdge = (dx, dy) => { // from the centre along a box-local direction to the outline
        const k = b.round ? 1 / Math.hypot((2 * dx) / b.w, (2 * dy) / b.h) : Math.min(b.w / 2 / Math.abs(dx), b.h / 2 / Math.abs(dy));
        return out(b.w / 2 + dx * k, b.h / 2 + dy * k);
      };
      let p = out(b.w / 2, b.h / 2);
      if (!a || a.kind === 'auto') {
        const t = toward && b.m.inverse().transformPoint(toward), vx = t ? t.x - b.w / 2 : 0, vy = t ? t.y - b.h / 2 : 0;
        if (vx || vy) p = onEdge(vx, vy);
      } else if (a.kind === 'named' && b.round && a.name !== 'center') p = onEdge((a.fx - 0.5) * b.w, (a.fy - 0.5) * b.h);
      else p = out(a.fx * b.w, a.fy * b.h);
      return { x: r2(p.x), y: r2(p.y) };
    },
    /** A stage point in the user units of node (a connector path or its layer), rounded to 0.01. */
    toLayer(node, p) {
      const g = C.geom(), m = node.getScreenCTM?.();
      const q = m && new DOMPoint(g.x + p.x * g.k, g.y + p.y * g.k).matrixTransform(m.inverse());
      return q ? { x: r2(q.x), y: r2(q.y) } : null;
    },
    /** The connector model of a path with data-from or data-to, or null. */
    model(el) {
      if (!(el instanceof SVGPathElement) || !(el.hasAttribute('data-from') || el.hasAttribute('data-to'))) return null;
      const at = (n) => el.getAttribute(n), id = (n) => ((at(n)?.length ?? 0) <= SVG_MAX_VALUE && at(n)) || null;
      // within the select schema's bounds, like paint: an over-long anchor or route reads "other"
      return { from: id('data-from'), to: id('data-to'), fromAnchor: paintText(at('data-from-anchor') ?? 'auto'),
        toAnchor: paintText(at('data-to-anchor') ?? 'auto'), route: paintText(at('data-route') ?? 'straight') };
    },
    /**
     * The d a connector path should have now, in its own user units: each attached end at its
     * anchor, a free end where the path ends today. Null for a missing target, no attached end,
     * a route not drawn here, or a path not rendered (display none).
     */
    routeOf(path) {
      const m = wires.model(path), draw = m && Object.hasOwn(ROUTES, m.route) && ROUTES[m.route];
      if (!draw || !path.getClientRects().length) return null; // not rendered
      const ends = [[m.from, m.fromAnchor, 0], [m.to, m.toAnchor, 1]].map(([id, anchor, last]) => {
        const el = id ? document.getElementById(id) : null;
        if (id && !el?.getClientRects().length) return null; // missing, or not rendered
        if (el) return { el, anchor };
        const q = path.getTotalLength() > 0 && fromUser(path, path.getPointAtLength(last ? path.getTotalLength() : 0));
        return q ? { free: q } : null;
      });
      if (ends.includes(null) || ends.every((e) => e.free)) return null; // a free end needs a drawn d
      const [p, q] = wires.endPoints(ends).map((e) => wires.toLayer(path, e));
      const gap = gapOf(path);
      const axes = ends.map((e) => (e.el && ['named', 'fraction'].includes(wires.parseAnchor(e.anchor)?.kind) ? legAxis(path, e.el, wires.parseAnchor(e.anchor)) : null));
      return p && q ? dOf(withGaps(draw(p, q, axes), ends.map((e) => (e.el ? gap : 0)))) : null;
    },
    /**
     * A triangle head (size long and wide, in d's units) at the 'to' or 'from' end of a route's d,
     * pointing out along its last leg (a cubic's control); null when d has no leg; throws on a size that is not a positive number, or a d with other commands.
     */
    headPath(d, end = 'to', size = HEAD_SIZE) {
      if (end !== 'to' && end !== 'from') throw new Error(`headPath: end must be 'to' or 'from', not ${end}`);
      if (!(typeof size === 'number' && Number.isFinite(size) && size > 0)) throw new Error(`headPath: size must be a positive number, not ${size}`);
      if (!HEAD_D.test(String(d ?? ''))) throw new Error('headPath: d must use only absolute M, L and C commands');
      const nums = String(d ?? '').match(NUMBER)?.map(Number) ?? [];
      const pts = Array.from({ length: nums.length >> 1 }, (_, i) => ({ x: nums[2 * i], y: nums[2 * i + 1] }));
      const ordered = end === 'to' ? pts : pts.toReversed(), tip = ordered.at(-1);
      const back = tip && ordered.findLast((q) => q.x !== tip.x || q.y !== tip.y);
      if (!back) return null;
      const len = Math.hypot(tip.x - back.x, tip.y - back.y), ux = (tip.x - back.x) / len, uy = (tip.y - back.y) / len;
      const bx = tip.x - ux * size, by = tip.y - uy * size, nx = (-uy * size) / 2, ny = (ux * size) / 2;
      return `M ${r2(tip.x)} ${r2(tip.y)} L ${r2(bx + nx)} ${r2(by + ny)} L ${r2(bx - nx)} ${r2(by - ny)} Z`;
    },
    /** The stage points of two ends, each {el, anchor} or {free: point}: an auto anchor faces the other end. */
    endPoints(ends) {
      const auto = (e) => !!e.el && !['named', 'fraction'].includes(wires.parseAnchor(e.anchor)?.kind);
      const ref = (e) => e.free ?? wires.anchorPoint(e.el, auto(e) ? 'center' : e.anchor);
      return ends.map((e, i) => (auto(e) ? wires.anchorPoint(e.el, 'auto', ref(ends[1 - i])) : ref(e)));
    },
  };

  // --- path data (C2.11): pure, so SageCanvas.pathd works without enable() --------------
  /** The numbers each path command takes; a points list reads as one M and its implicit Ls. */
  const PD_ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  const PD_TOKEN = /([MLHVCSQTAZ])|([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)|([ \t\n\r\f]*,[ \t\n\r\f]*|[ \t\n\r\f]+)/iy;
  const PD_FLAG = /[01]/y; // an arc flag is one digit, so "0110" is two flags and a 10
  /** The point a vertex's in and out handles are, by command: the index into its points. */
  const PD_IN = { C: 1, S: 0, Q: 0 }, PD_OUT = { C: 0, Q: 0 };
  const PD_EPS = 1e-6;
  const pdRead = (re, s, i) => {
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) throw new Error(`pathd: cannot read "${s.slice(i, i + 12)}" at ${i}`);
    return m;
  };
  /** True when number text b written right after a needs a space to stay apart from it. */
  const pdGap = (a, b) => !(/^[-+]/.test(b) || (b[0] === '.' && a.includes('.') && !/e/i.test(a)));
  /** v as path text in old's style (no leading zero if old had none), apart from its neighbours. */
  const pdNum = (v, old, prev, next) => {
    if (!Number.isFinite(v)) throw new Error(`pathd: the edit gives a number out of range for "${old}"`);
    let s = String(svgRound(v));
    if (/^[-+]?\./.test(old)) s = s.replace(/^(-?)0\./, '$1.');
    return (prev && !/\s$/.test(prev) && pdGap(prev, s) ? ' ' : '') + s + (next && pdGap(s, next) ? ' ' : '');
  };
  /** Each segment's command (U upper, rel) and its points in absolute user units. */
  const pdGeom = (p) => {
    let cur = { x: 0, y: 0 }, start = cur;
    return p.segs.map((sg) => {
      const v = sg.nums.map((i) => p.tokens[i].v), U = sg.cmd.toUpperCase(), rel = sg.cmd !== U;
      const at = (x, y) => ({ x: (rel ? cur.x : 0) + x, y: (rel ? cur.y : 0) + y });
      const pts = U === 'Z' ? [start] : U === 'H' ? [{ x: (rel ? cur.x : 0) + v[0], y: cur.y }]
        : U === 'V' ? [{ x: cur.x, y: (rel ? cur.y : 0) + v[0] }] : U === 'A' ? [at(v[5], v[6])]
        : v.flatMap((_, k) => (k % 2 ? [] : [at(v[k], v[k + 1])]));
      cur = pts[pts.length - 1], start = U === 'M' ? cur : start;
      return { U, rel, pts };
    });
  };
  /** Rewrites an H or V segment as an L to (x, y), given relative when it is. An implicit
   *  repeat after a converted one continues its L run; a kept repeat gets its letter back. */
  const pdToL = (p, texts, conv, i, x, y) => {
    const sg = p.segs[i], ti = sg.nums[0], old = p.tokens[ti].text, L = sg.cmd === sg.cmd.toUpperCase() ? 'L' : 'l';
    const rep = (j) => p.segs[j]?.letter === -1 && p.segs[j].cmd === sg.cmd;
    const more = rep(i + 1) && !conv.has(i + 1), joins = rep(i + 1) && conv.has(i + 1), cont = rep(i) && conv.has(i - 1);
    const prev = cont && p.tokens[ti - 1]?.t === 'num' ? texts[ti - 1].split(' ').pop() : null, next = p.tokens[ti + 1];
    if (sg.letter >= 0) texts[sg.letter] = L;
    texts[ti] = (sg.letter >= 0 || cont ? '' : L) + pdNum(x, old, prev) + ' '
      + pdNum(y, old, null, !more && !joins && next?.t === 'num' ? next.text : null) + (more ? ' ' + sg.cmd : '');
  };
  /** The indices of the H and V segments whose vertex g moves off their axis. */
  const pdOffAxis = (g) => {
    let cur = { x: 0, y: 0 }, start = cur;
    return new Set(g.flatMap(({ U, pts }, i) => {
      const end = U === 'Z' ? start : pts[pts.length - 1];
      const off = (U === 'H' && Math.abs(end.y - cur.y) > PD_EPS) || (U === 'V' && Math.abs(end.x - cur.x) > PD_EPS);
      cur = end, start = U === 'M' ? end : start;
      return off ? [i] : [];
    }));
  };
  /** The control an S (U C) or T (U Q) after segment prev, ending at cur, implies: prev's last control reflected. */
  const pdRefl = (prev, cur, U) => {
    const c = prev?.U === U && prev.pts[prev.pts.length - 2];
    return c ? { x: 2 * cur.x - c.x, y: 2 * cur.y - c.y } : cur;
  };
  /** g with each S as a C and each T as a Q (was keeps the letter), their implied controls made explicit. */
  const pdFull = (g) => {
    let cur = { x: 0, y: 0 }, prev = null;
    return g.map((s) => {
      const Q = { S: 'C', T: 'Q' }[s.U], f = Q ? { ...s, U: Q, was: s.U, pts: [pdRefl(prev, cur, Q), ...s.pts] } : s;
      cur = s.pts[s.pts.length - 1], prev = f;
      return f;
    });
  };
  /** The inverse of pdFull, keeping as a C or Q each S or T whose control no longer is the implied one. */
  const pdFold = (f) => f.map((s, i) => {
    const q = s.was && pdRefl(f[i - 1], f[i - 1]?.pts.at(-1) ?? { x: 0, y: 0 }, s.U), c = s.pts[0];
    return q && Math.hypot(q.x - c.x, q.y - c.y) <= PD_EPS ? { ...s, U: s.was, pts: s.pts.slice(1) } : s;
  });
  /** Gives an S written as a C (or a T as a Q) its letter and first control, and a repeat after one its own letter. */
  const pdLetter = (p, g, texts, i, want) => {
    const sg = p.segs[i], up = sg.cmd.toUpperCase(), ext = g[i].U !== up, ti = sg.nums[0];
    if (!ext && (sg.letter >= 0 || !i || g[i - 1].U === p.segs[i - 1].cmd.toUpperCase())) return;
    const L = ext ? (sg.cmd === up ? g[i].U : g[i].U.toLowerCase()) : sg.cmd, old = p.tokens[ti].text;
    if (sg.letter >= 0) texts[sg.letter] = L;
    else if (p.tokens[ti - 1]?.t === 'sep') texts[ti - 1] = texts[ti - 1].replace(/,/g, ' '); // no comma before a letter
    texts[ti] = (sg.letter >= 0 ? '' : L) + (ext ? pdNum(want[0], old) + ' ' + pdNum(want[1], old) + ' ' : '') + texts[ti];
  };
  /** The text of p with geometry g, rewriting only the numbers whose values change. */
  const pdWrite = (p, g) => {
    const texts = p.tokens.map((t) => t.text), conv = pdOffAxis(g);
    let cur = { x: 0, y: 0 }, start = cur;
    p.segs.forEach((sg, i) => {
      const { U, rel, pts } = g[i], end = U === 'Z' ? start : pts[pts.length - 1];
      const d = (q) => (rel ? [q.x - cur.x, q.y - cur.y] : [q.x, q.y]);
      if (conv.has(i)) pdToL(p, texts, conv, i, ...d(end));
      else {
        const want = U === 'H' ? [d(end)[0]] : U === 'V' ? [d(end)[1]]
          : U === 'A' ? [...sg.nums.slice(0, 5).map((ti) => p.tokens[ti].v), ...d(end)] : pts.flatMap(d);
        const ext = U === sg.cmd.toUpperCase() ? 0 : 2; // an S written as a C, or a T as a Q
        sg.nums.forEach((ti, k) => {
          if (Math.abs(want[k + ext] - p.tokens[ti].v) <= PD_EPS) return;
          const prev = p.tokens[ti - 1], next = p.tokens[ti + 1], num = (t) => t?.t === 'num' && !t.flag;
          texts[ti] = pdNum(want[k + ext], p.tokens[ti].text, num(prev) ? texts[ti - 1] : null, num(next) ? next.text : null);
        });
        pdLetter(p, g, texts, i, want);
      }
      cur = end, start = U === 'M' ? end : start;
    });
    return texts.join('');
  };
  /** An Error a refused vertex edit throws, with the reason the canvas posts. */
  const pdRefuse = (reason) => Object.assign(new Error(`pathd: refused (${reason})`), { reason });
  const pdLerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  /** The pen before each segment of geometry g. */
  const pdFroms = (g) => {
    let cur = { x: 0, y: 0 }, start = cur;
    return g.map(({ U, pts }) => { const f = cur; cur = U === 'Z' ? start : pts[pts.length - 1]; start = U === 'M' ? cur : start; return f; });
  };
  /** The control polygon of segment s from pen f (Z closes to its start), or null when it cannot be split (arcs, S, T). */
  const pdPoly = (s, f) => ('LHVZ'.includes(s.U) ? [f, s.pts[0]] : 'QC'.includes(s.U) ? [f, ...s.pts] : null);
  /** De Casteljau: the levels of polygon q at t (the last level is the point on the curve). */
  const pdCast = (q, t) => (q.length === 1 ? [q] : [q, ...pdCast(q.slice(1).map((b, k) => pdLerp(q[k], b, t)), t)]);
  const pdAt = (s, f, t) => { const q = pdPoly(s, f); return q && pdCast(q, t).at(-1)[0]; };
  const pdRound = (dp) => (q) => ({ x: Number(q.x.toFixed(dp)) || 0, y: Number(q.y.toFixed(dp)) || 0 });
  /** The point at t on an arc from f to e with numbers v (rx ry rotation large sweep), as SVG's F.6.5. */
  const pdArcAt = (f, [rx0, ry0, rot, large, sweep], e, t) => {
    const c = Math.cos((rot * Math.PI) / 180), sn = Math.sin((rot * Math.PI) / 180), dx = (f.x - e.x) / 2, dy = (f.y - e.y) / 2;
    const x1 = c * dx + sn * dy, y1 = c * dy - sn * dx, l = Math.hypot(x1 / rx0, y1 / ry0);
    if (!rx0 || !ry0 || !(l > 0)) return pdLerp(f, e, t);
    const rx = Math.abs(rx0) * Math.max(1, l), ry = Math.abs(ry0) * Math.max(1, l), u = rx * rx * y1 * y1 + ry * ry * x1 * x1;
    const k = (large !== sweep ? 1 : -1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - u) / u)), cx = (k * rx * y1) / ry, cy = (-k * ry * x1) / rx;
    const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const th = ang(1, 0, (x1 - cx) / rx, (y1 - cy) / ry), d = ang((x1 - cx) / rx, (y1 - cy) / ry, (-x1 - cx) / rx, (-y1 - cy) / ry);
    const a = th + t * (!sweep && d > 0 ? d - 2 * Math.PI : sweep && d < 0 ? d + 2 * Math.PI : d), px = rx * Math.cos(a), py = ry * Math.sin(a);
    return { x: c * px - sn * py + (f.x + e.x) / 2 + c * cx - sn * cy, y: sn * px + c * py + (f.y + e.y) / 2 + sn * cx + c * cy };
  };
  /** The first control each S and T of g implies (the reflection of the control before it), else null. */
  const pdImplied = (g) => {
    const fs = pdFroms(g);
    let last = null;
    return g.map((s, i) => {
      const f = fs[i], pu = g[i - 1]?.U ?? '', fam = s.U === 'S' ? 'CS' : 'QT';
      const imp = 'ST'.includes(s.U) ? (pu && fam.includes(pu) ? { x: 2 * f.x - last.x, y: 2 * f.y - last.y } : f) : null;
      last = s.U === 'C' ? s.pts[1] : 'SQ'.includes(s.U) ? s.pts[0] : imp;
      return imp;
    });
  };
  /** Refuses (smooth) an edit from g to h whose last n segments are an S or T with a moved implied control. */
  const pdKeepSmooth = (g, h, n) => {
    const a = pdImplied(g).slice(g.length - n), b = pdImplied(h).slice(h.length - n);
    if (a.some((q, k) => q && Math.hypot(q.x - b[k].x, q.y - b[k].y) > PD_EPS)) throw pdRefuse('smooth');
  };
  /** Segment text for command U (cased by rel) through absolute points pts from pen f. */
  const pdSegText = (kind, U, rel, f, pts, sep) => {
    const n = (v, o) => String(svgRound(rel ? v - o : v));
    const end = pts[pts.length - 1];
    const nums = U === 'H' ? [n(end.x, f.x)] : U === 'V' ? [n(end.y, f.y)] : pts.flatMap((q) => [n(q.x, f.x), n(q.y, f.y)]);
    return kind === 'points' ? nums.join(sep) : `${rel ? U.toLowerCase() : U} ${nums.join(' ')}`;
  };
  /** Replaces segments a..b (inclusive) of p with text, whose last command is last; an implicit
   *  repeat after them gets its letter back when it would read as another command. */
  const pdSplice = (p, a, b, text, last) => {
    const first = p.segs[a], next = p.segs[b + 1], tk = p.tokens;
    let i = first.letter >= 0 ? first.letter : first.nums[0];
    let j = (p.segs[b].nums.at(-1) ?? p.segs[b].letter) + 1;
    if (!text && tk[i - 1]?.t === 'sep') i -= 1; // a removal takes its separator along
    else if (!text && i === 0 && tk[j]?.t === 'sep') j += 1;
    const implied = last === 'M' ? 'L' : last === 'm' ? 'l' : last;
    const mid = text + (p.kind === 'd' && next?.letter === -1 && implied !== next.cmd ? ` ${next.cmd}` : '');
    const before = mid || tk[i - 1]?.text || '', after = tk[j];
    const gap = after?.t === 'num' && /[\d.]$/.test(before) && pdGap(before.split(/[\s,]/).pop(), after.text) ? ' ' : '';
    return tk.slice(0, i).map((t) => t.text).join('') + mid + gap + tk.slice(j).map((t) => t.text).join('');
  };
  /** The separator inside a points pair of p (the first one there), else a space. */
  const pdPairSep = (p) => (p.kind === 'points' && p.tokens[p.segs[0].nums[0] + 1]?.t === 'sep' ? p.tokens[p.segs[0].nums[0] + 1].text : ' ');
  /** A curve's handle off its start (from pen f) or, with end, into its end, as a cubic's. */
  const pdHandle = (s, f, end) => (s.U === 'C' ? s.pts[end ? 1 : 0]
    : s.U === 'Q' ? pdLerp(end ? s.pts[1] : f, s.pts[0], 2 / 3) : end ? s.pts[s.pts.length - 1] : f);

  const PATHD = {
    /** Tokens ({t: cmd|num|sep, text, v}) and segments ({cmd, letter: token index or -1, nums}) of a d or points value. */
    parse(text, kind = 'd') {
      const s = String(text), tokens = [], segs = [], pts = kind === 'points';
      let seg = null;
      const full = () => !seg || seg.nums.length === PD_ARGS[seg.cmd.toUpperCase()];
      for (let i = 0; i < s.length;) {
        const m = pdRead(PD_TOKEN, s, i);
        if (m[3]) tokens.push({ t: 'sep', text: m[3] });
        else if (m[1]) {
          if (pts || !full()) throw new Error(`pathd: unexpected "${m[1]}" at ${i}`);
          seg = { cmd: m[1], letter: tokens.length, nums: [] };
          segs.push(seg);
          tokens.push({ t: 'cmd', text: m[1] });
        } else {
          if (full()) {
            const last = seg ? seg.cmd : pts ? null : undefined;
            if (last === undefined || /z/i.test(last)) throw new Error(`pathd: a number with no command at ${i}`);
            seg = { cmd: last === null ? 'M' : last === 'M' ? 'L' : last === 'm' ? 'l' : last, letter: -1, nums: [] };
            segs.push(seg);
          }
          const flag = /a/i.test(seg.cmd) && (seg.nums.length === 3 || seg.nums.length === 4);
          const t = flag ? pdRead(PD_FLAG, s, i)[0] : m[2];
          seg.nums.push(tokens.length);
          tokens.push({ t: 'num', text: t, v: +t, ...(flag ? { flag } : {}) });
        }
        i += tokens[tokens.length - 1].text.length;
      }
      if (!full()) throw new Error('pathd: the last command is missing numbers');
      const bad = tokens.findIndex((t, k) => t.text.includes(',') && (tokens[k - 1]?.t !== 'num' || tokens[k + 1]?.t !== 'num'));
      if (bad >= 0) throw new Error(`pathd: a comma must sit between two numbers (token ${bad})`);
      return { kind, tokens, segs };
    },
    serialize(p) { return p.tokens.map((t) => t.text).join(''); },
    /** The vertices ({seg, x, y, in, out}, handles null where there are none) in user units.
     *  The first control of an S or T reflects the one before it and has no handle, so moving
     *  a vertex before an S or T reshapes it while its bytes stay the same. */
    nodes(text, kind) { return this.nodesOf(pdGeom(this.parse(text, kind))); },
    /** As nodes, with the implied handles of S and T segments too. */
    handles(text, kind) { return this.nodesOf(pdFull(pdGeom(this.parse(text, kind)))); },
    nodesOf(g) {
      return g.flatMap((s, i) => {
        if (s.U === 'Z') return [];
        const n = g[i + 1], e = s.pts[s.pts.length - 1];
        return [{ seg: i, x: e.x, y: e.y, in: s.U in PD_IN ? { ...s.pts[PD_IN[s.U]] } : null, out: n && n.U in PD_OUT ? { ...n.pts[PD_OUT[n.U]] } : null }];
      });
    },
    /** Applies edit(g, node) to the geometry of text and writes the result. */
    edit(text, kind, n, x, y, edit) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('pathd: a point needs finite x and y');
      if (!Number.isInteger(n) || n < 0) throw new Error(`pathd: no vertex ${n}`);
      const p = this.parse(text, kind), g = pdGeom(p), node = this.nodesOf(g)[n];
      if (!node) throw new Error(`pathd: no vertex ${n}`);
      return pdWrite(p, edit(g, node));
    },
    /** Moves vertex n to (x, y) with its handles. */
    setNode(text, n, x, y, kind) {
      return this.edit(text, kind, n, x, y, (g, v) => g.map((s, i) => {
        const k = i === v.seg ? s.pts.length - 1 : i === v.seg + 1 ? PD_OUT[s.U] : undefined;
        const at = (j) => j === k || (i === v.seg && j === PD_IN[s.U]);
        return k === undefined ? s : { ...s, pts: s.pts.map((q, j) => (at(j) ? { x: q.x + x - v.x, y: q.y + y - v.y } : q)) };
      }));
    },
    /** Moves the in or out handle of vertex n to (x, y). */
    setControl(text, n, which, x, y, kind) {
      return this.edit(text, kind, n, x, y, (g, v) => {
        const i = which === 'in' ? v.seg : v.seg + 1, k = g[i] && (which === 'in' ? PD_IN : PD_OUT)[g[i].U];
        if (which !== 'in' && which !== 'out') throw new Error(`pathd: no handle "${which}"`);
        if (k === undefined) throw new Error(`pathd: vertex ${n} has no ${which} handle`);
        return g.map((s, j) => (j === i ? { ...s, pts: s.pts.map((q, m) => (m === k ? { x, y } : q)) } : s));
      });
    },
    /** Geometry of p; closed (a polygon) adds its implicit closing edge as a Z. */
    geomOf(p, closed) { const g = pdGeom(p); return closed ? [...g, { U: 'Z', rel: false, pts: [g[0].pts[0]] }] : g; },
    /** The segment count and at(seg, t): a point in user units, or null where it cannot be split. */
    sampler(text, kind, closed) {
      const p = this.parse(text, kind), g = this.geomOf(p, closed), fs = pdFroms(g), imp = pdImplied(g);
      const at = (seg, t) => { // S and T through their implied controls, so the nearest one refuses
        const s = g[seg];
        if (s?.U === 'A') return pdArcAt(fs[seg], p.segs[seg].nums.map((i) => p.tokens[i].v), s.pts[0], t);
        return s ? pdAt('ST'.includes(s.U) ? { U: s.U === 'S' ? 'C' : 'Q', pts: [imp[seg], ...s.pts] } : s, fs[seg], t) : null;
      };
      return { count: g.length, at };
    },
    /** Splits segment seg at t (de Casteljau for C and Q), new numbers to dp decimals. */
    split(text, kind, seg, t, dp = 2, closed = false) {
      const p = this.parse(text, kind), g = this.geomOf(p, closed), s = g[seg], f = pdFroms(g)[seg];
      if (!s || !(t > 0 && t < 1)) throw new Error(`pathd: cannot split segment ${seg} at ${t}`);
      if (s.U === 'A') throw pdRefuse('arc');
      if (!pdAt(s, f, t)) throw pdRefuse('smooth');
      const lv = pdCast(pdPoly(s, f), t).map((l) => l.map(pdRound(dp))), m = lv.at(-1)[0];
      if ([f, s.pts.at(-1)].some((q) => Math.hypot(q.x - m.x, q.y - m.y) < 10 ** -dp)) throw new Error('pathd: the split point rounds onto an end');
      const halves = [lv.slice(1).map((l) => l[0]), [...lv.slice(1, -1).map((l) => l.at(-1)).reverse(), s.pts.at(-1)]];
      const sep = pdPairSep(p), w = (h, from) => pdSegText(kind, s.U, s.rel, from, h, sep);
      if (s.U === 'Z') { // a line to m before the close, or a last point before a polygon's implicit one
        const L = pdSegText(kind, 'L', s.rel, f, [m], sep), v = String(text), end = v.trimEnd().length;
        return p.segs[seg] ? pdSplice(p, seg, seg, `${L} ${p.segs[seg].cmd}`, p.segs[seg].cmd) : `${v.slice(0, end)} ${L}${v.slice(end)}`;
      }
      const out = pdSplice(p, seg, seg, `${w(halves[0], f)} ${w(halves[1], m)}`, p.segs[seg].cmd);
      if (kind === 'd') pdKeepSmooth(g, pdGeom(this.parse(out, kind)), g.length - seg - 1);
      return out;
    },
    /** Removes vertex n; curves on both sides merge into one C from the outer handles. The
     *  segments after the edit keep their absolute points: a relative one whose pen moved is rewritten. */
    remove(text, kind, n, dp = 6) {
      const p = this.parse(text, kind), g = pdGeom(p), fs = pdFroms(g), all = this.nodesOf(g), v = all[n];
      if (!v) throw new Error(`pathd: no vertex ${n}`);
      const sub = (u) => g.slice(0, u.seg + 1).filter((s) => s.U === 'M').length; // the subpath u is in
      if (all.length - 1 < 2 || all.filter((u) => sub(u) === sub(v)).length === 2) throw pdRefuse('min-vertices');
      const i = v.seg, s = g[i], nx = g[i + 1], drawn = nx && !'MZ'.includes(nx.U);
      const sep = pdPairSep(p), w = (U, rel, pts) => pdSegText(kind, U, rel, fs[i], pts, sep);
      const cut = (a, b, text, last) => { // the tail after b keeps its geometry
        const q = this.parse(pdSplice(p, a, b, text, last), kind), h = pdGeom(q), tail = g.slice(b + 1);
        const out = [...h.slice(0, h.length - tail.length), ...tail];
        pdKeepSmooth(g, out, tail.length);
        return pdWrite(q, out);
      };
      if (!drawn) return cut(i, s.U === 'M' && nx?.U === 'Z' ? i + 1 : i, '', p.segs[i - 1]?.cmd); // an end vertex goes
      const ne = nx.pts[nx.pts.length - 1];
      if (s.U === 'M') return cut(i, i + 1, w('M', s.rel, [ne]), p.segs[i].cmd);
      if (s.U === 'A' || nx.U === 'A') throw pdRefuse('arc');
      if ('ST'.includes(s.U) || 'ST'.includes(nx.U)) throw pdRefuse('smooth');
      const line = 'LHV'.includes(s.U) && 'LHV'.includes(nx.U);
      if (line && nx.U === 'L' && !nx.rel) return cut(i, i, '', p.segs[i - 1].cmd); // the next line keeps its bytes
      const hd = (u, f, end) => (u.U === 'Q' ? pdRound(dp)(pdHandle(u, f, end)) : pdHandle(u, f, end)); // a Q's new cubic handle
      const pts = line ? [ne] : [hd(s, fs[i], false), hd(nx, fs[i + 1], true), ne];
      const U = line ? 'L' : 'C';
      return cut(i, i + 1, w(U, nx.rel, pts), nx.rel ? U.toLowerCase() : U);
    },
    /** Moves the in or out handle of vertex n (an S or T one too) to (x, y). smooth turns the opposite
     *  handle onto the same line at its own length. An S or T whose implied control would change is
     *  written as a C or Q, so no other segment changes shape. The turned handle is rounded to dp decimals. */
    setHandle(text, n, which, x, y, kind, smooth = true, dp = 6) {
      if (which !== 'in' && which !== 'out') throw new Error(`pathd: no handle "${which}"`);
      return this.edit(text, kind, n, x, y, (g, v) => {
        const f = pdFull(g), at = (w) => {
          const i = w === 'in' ? v.seg : v.seg + 1, k = f[i] && (w === 'in' ? PD_IN : PD_OUT)[f[i].U];
          return k === undefined ? null : { i, k };
        };
        const h = at(which), o = smooth && at(which === 'in' ? 'out' : 'in');
        if (!h) throw new Error(`pathd: vertex ${n} has no ${which} handle`);
        const q = o && f[o.i].pts[o.k], r = Math.hypot(x - v.x, y - v.y), len = q && Math.hypot(q.x - v.x, q.y - v.y) / r;
        const t = (a, b) => Number((a + (a - b) * len).toFixed(dp));
        const moves = [{ ...h, to: { x, y } }, ...(q && r > PD_EPS ? [{ ...o, to: { x: t(v.x, x), y: t(v.y, y) } }] : [])];
        return pdFold(f.map((s, i) => ({ ...s, pts: s.pts.map((p, k) => moves.find((m) => m.i === i && m.k === k)?.to ?? p) })));
      });
    },
  };

  const C = {
    /** The path data model (C2.11), pure: parse, nodes, setNode, setControl. */
    pathd: PATHD,
    on: false,
    /** The film is playing: the overlay is hidden and every event goes to the engine. */
    suspended: false,
    sel: null,
    /** (opts.build) The ids of a set of two or more selected objects, else empty. */
    set: [],
    /** The object a click would select (its light outline), while paused. */
    hover: null,
    editing: null,
    /** The key of the drawing (an svg) whose parts a click selects, under opts.diagram; null outside one. */
    scope: null,
    /** Connector geometry (C5b). */
    wires,
    /** Node mode: {key, attr (d or points), sel (the vertex arrows nudge, or null)}, else null. */
    nodes: null,
    opts: null,
    stage: null,
    film: null,
    overlay: null,
    drag: null,
    nudge: null,
    /** The armed draw-to-place kind, else null. */
    toolKind: null,
    prev: null,
    lastRect: '',
    /** The running preview: {el, anims, loop}. */
    previewing: null,

    // --- lifecycle ---------------------------------------------------------------------

    enable(opts = {}) {
      if (this.on) return;
      this.stage = document.querySelector('.stage');
      this.film = document.querySelector('.film');
      if (!this.stage || !this.film) return;
      // snap: the smart-guide distance in screen px. noSnapKey: the modifier held to drag without
      // snapping (Command on the Mac; the Linux app passes 'ctrlKey'). diagram: a drawing's parts
      // can be entered and selected (the drawing scope); off, a drawing is one object. build: building is on.
      this.opts = Object.assign({ snap: 5, nudgeDelay: 300, post: null, noSnapKey: 'metaKey', diagram: false, build: false, menu: false, drop: false }, opts);
      this.on = true;
      this.buildOverlay();
      for (const [target, type, fn] of this.listeners()) target.addEventListener(type, fn, true);
      const T = window.T;
      if (T) {
        // Follow play state: playing hides the overlay, a pause (or seek) brings it back.
        this.prev = { onRender: T.onRender, play: Object.prototype.hasOwnProperty.call(T, 'play') ? T.play : null,
          pause: Object.prototype.hasOwnProperty.call(T, 'pause') ? T.pause : null };
        const play = T.play, pause = T.pause;
        T.onRender = (t) => { this.prev?.onRender?.(t); this.rendered(); };
        T.play = function (...a) { C.leaveText(); const r = play.apply(this, a); C.follow(); return r; };
        T.pause = function (...a) { const r = pause.apply(this, a); C.follow(); return r; };
      }
      this.suspended = !!T?.playing;
      this.film.classList.toggle('sage-canvas-on', !this.suspended);
      this.update();
    },

    disable() {
      if (!this.on) return;
      this.stopPreview();
      this.flushNudge();
      if (this.editing) this.commitText();
      if (this.drag?.rot) this.restoreStyle(this.drag);
      for (const [target, type, fn] of this.listeners()) target.removeEventListener(type, fn, true);
      const T = window.T;
      if (T && this.prev) {
        T.onRender = this.prev.onRender;
        if (this.prev.play) T.play = this.prev.play; else delete T.play;
        if (this.prev.pause) T.pause = this.prev.pause; else delete T.pause;
      }
      this.prev = null;
      this.overlay?.remove();
      this.overlay = null;
      this.film.classList.remove('sage-canvas-on', 'sc-tool');
      this.on = false;
      this.suspended = false;
      this.sel = null;
      this.scope = null;
      this.set = [];
      this.hover = null;
      this.drag = null;
      this.toolKind = null;
      this.nodes = null;
      this._nodesSig = null;
      this.lastRect = '';
    },

    listeners() {
      if (!this._ls) {
        this._ls = [
          [window, 'pointerdown', (e) => this.onDown(e)], [window, 'pointermove', (e) => this.onMove(e)], [window, 'pointerup', (e) => this.onUp(e)],
          [window, 'click', (e) => this.onClick(e)], [window, 'dblclick', (e) => this.onDblClick(e)], [window, 'keydown', (e) => this.onKey(e)],
          [window, 'resize', () => this.update()], [document, 'selectionchange', () => this.onSelectionChange()],
          [document, 'mouseleave', () => this.setHover(null)], [window, 'contextmenu', (e) => this.onMenu(e)],
          [window, 'dragover', (e) => this.onDragOver(e)], [window, 'drop', (e) => this.onDrop(e)],
        ];
      }
      return this._ls;
    },

    post(msg) {
      if (this.opts?.post) return this.opts.post(msg);
      const wrapped = Object.assign({ kind: 'canvas' }, msg);
      try {
        if (window.sageHost?.post) window.sageHost.post(wrapped);
        else window.webkit.messageHandlers.sage.postMessage(wrapped);
      } catch (e) { /* no host */ }
    },

    // --- play state ------------------------------------------------------------------------

    /** Called after play() and pause() (seek pauses too): hide or bring back the overlay. */
    follow() {
      if (!this.on) return;
      const playing = !!window.T?.playing;
      if (playing === this.suspended) return;
      this.suspended = playing;
      if (playing) {
        this.stopPreview();
        this.leaveText();
        if (this.drag?.svg) this.applySvgAttrs(this.drag.el, {}, this.drag.svg);
        if (this.drag?.rot) this.restoreStyle(this.drag);
        this.drag = null;
        this.guides(null, null);
        this.hud(null);
        this.drawBox(null);
        this.drawLine(null);
        this.hover = null;
      }
      this.film.classList.toggle('sage-canvas-on', !playing);
      this.update();
      this.post({ type: 'playing', playing });
      if (!playing) this.revalidate();
    },

    /** Ends text editing (committing it) and settles nudges, before the film moves. */
    leaveText() {
      this.flushNudge();
      if (this.editing) this.commitText();
    },

    /** After every engine render: redraw, and while paused keep the selection honest. */
    rendered() {
      if (this._probing) return;
      this.update();
      if (this.suspended || window.T?.playing) return;
      clearTimeout(this._rv);
      this._rv = setTimeout(() => this.revalidate(), 0);
    },

    /**
     * The film moved while something was selected: keep the selection when the element still
     * exists and shows, and report its state at the new time; otherwise clear it.
     */
    revalidate() {
      if (!this.on || this.suspended || this.previewing || this.editing || this.drag) return;
      const s = this.scopeEl(); // an entered drawing that stopped showing is left, clearing its part
      if (this.scope && !(s && this.visible(s))) { this.exitScope(); this.select(null); return; }
      if (!this.sel) return;
      if (this.set.length) { this.revalidateSet(); return; }
      const el = this.el(this.sel);
      if (!el || !this.visible(el)) { this.select(null); return; }
      const msg = this.selectMsg(this.sel);
      const key = JSON.stringify(msg);
      if (key !== this._lastInfo) { this._lastInfo = key; this.post(msg); }
    },

    /** Drops the set's members that are gone or hidden; the rest stay selected. */
    revalidateSet() {
      const kept = this.set.filter((m) => { const el = this.el(m); return el && this.visible(el); });
      if (kept.length !== this.set.length) this.selectSet(kept, kept.includes(this.sel) ? this.sel : kept[0] ?? null);
    },

    // --- geometry ----------------------------------------------------------------------

    geom() {
      const r = (this.stage || document.querySelector('.stage')).getBoundingClientRect(); // wires work before enable()
      return { x: r.left, y: r.top, k: r.width / W || 1 };
    },
    toStage(cx, cy) { const g = this.geom(); return { x: (cx - g.x) / g.k, y: (cy - g.y) / g.k }; },
    /** The element's box in stage px (transforms included). */
    rectOf(el) {
      const g = this.geom(), b = el.getBoundingClientRect();
      return { x: (b.left - g.x) / g.k, y: (b.top - g.y) / g.k, w: b.width / g.k, h: b.height / g.k };
    },
    /** The element's box in client px (the web view's points). */
    clientRect(el) {
      const b = el.getBoundingClientRect();
      return { x: r2(b.left), y: r2(b.top), w: r2(b.width), h: r2(b.height) };
    },
    /** Stage px per CSS px of the element's own coordinates (a scaled ancestor, e.g. a camera). */
    unit(el) {
      if (el instanceof SVGSVGElement) {
        const cs = getComputedStyle(el), span = this.span(el, parseFloat(cs.width), parseFloat(cs.height));
        return (span && this.rectOf(el).w / span) || 1;
      }
      const p = el.offsetParent;
      if (!p || p === this.stage || !this.stage.contains(p) || !p.offsetWidth) return 1;
      return this.rectOf(p).w / this.span(p, p.offsetWidth, p.offsetHeight) || 1;
    },
    /** CSS px of a w by h box's bounding width once turned as el is (a turned box spans both sides). */
    span(el, w, h) {
      const t = (this.angleOf(el) * Math.PI) / 180;
      return w * Math.abs(Math.cos(t)) + h * Math.abs(Math.sin(t));
    },
    /** Degrees the element is turned on the stage: its own turn and its ancestors' summed. */
    angleOf(el) {
      let a = 0;
      for (let n = el; n && n !== this.stage; n = n.parentElement) a += ownAngle(n, getComputedStyle(n));
      return a;
    },
    /**
     * The element's unturned box in stage px: its centre (that of its bounding rect, whatever the
     * transform-origin), its width and height (its own scale included), and its angle.
     */
    frameOf(el) {
      const r = this.rectOf(el), u = this.unit(el), cs = getComputedStyle(el), isSvg = el instanceof SVGSVGElement;
      const b = isSvg ? { width: parseFloat(cs.width), height: parseFloat(cs.height) } : this.box(el);
      const [sx, sy] = isSvg ? [1, 1] : ownScale(el, cs); // an svg's unit already holds its own scale
      return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: b.width * u * sx, h: b.height * u * sy, angle: this.angleOf(el) };
    },
    /**
     * True when the element is drawn turned. An x-arrow never is (its endpoint handles stand in),
     * nor an SVG part, which keeps its bounding box.
     */
    drawnTurned(el) {
      if (this.isArrow(el) || (el instanceof SVGElement && !(el instanceof SVGSVGElement))) return false;
      return this.angleOf(el) % 360 !== 0;
    },
    /** CSS box: left/top as the element's inline-positioning values, width/height in CSS px. */
    box(el) {
      const cs = getComputedStyle(el);
      // An object in the page flow moves by a relative offset, which starts at 0.
      const flow = cs.position === 'static' || cs.position === 'relative';
      let left = cs.position === 'static' ? NaN : parseFloat(cs.left), top = cs.position === 'static' ? NaN : parseFloat(cs.top);
      if (!Number.isFinite(left)) left = flow ? 0 : el.offsetLeft ?? 0;
      if (!Number.isFinite(top)) top = flow ? 0 : el.offsetTop ?? 0;
      const r = this.rectOf(el), u = this.unit(el);
      const width = el.offsetWidth ?? r.w / u, height = el.offsetHeight ?? r.h / u;
      return { left, top, width, height };
    },

    // --- what can be selected ------------------------------------------------------------

    opacity(el) {
      let o = 1;
      for (let n = el; n && n !== this.stage; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
        o *= parseFloat(cs.opacity);
        if (o < MIN_OPACITY) return o;
      }
      return o;
    },
    visible(el) { return this.opacity(el) >= MIN_OPACITY; },
    /** True when the element draws something itself (text, an image, a background, a border). */
    paints(el) {
      if (el instanceof SVGElement) return this.inks(el);
      if (/^(IMG|CANVAS|VIDEO|INPUT|TEXTAREA|IFRAME)$/.test(el.tagName)) return true;
      if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) return true;
      const cs = getComputedStyle(el);
      const seen = (c) => !/^(transparent|rgba\(.*,\s*0\))$/.test(c);
      return seen(cs.backgroundColor) || cs.backgroundImage !== 'none' || cs.boxShadow !== 'none' ||
        ['Top', 'Right', 'Bottom', 'Left'].some((s) => parseFloat(cs[`border${s}Width`]) > 0 && seen(cs[`border${s}Color`]));
    },
    /**
     * True when an SVG element shows ink. A shape shows ink with a visible fill, or with a
     * stroke that is not dashed away: B.draw hides a line it has not drawn yet behind a dash
     * offset, so an undrawn icon is there and opaque but shows nothing. An <svg> or a group
     * shows ink when a shape inside it does.
     */
    inks(el) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'image' || tag === 'use' || tag === 'text' || tag === 'foreignobject') return true;
      if (!(el instanceof SVGGeometryElement)) {
        return [...el.querySelectorAll('path, line, polyline, polygon, rect, circle, ellipse, text, image, use, foreignObject')]
          .some((n) => this.visible(n) && this.inks(n));
      }
      const cs = getComputedStyle(el);
      const seen = (c) => !!c && c !== 'none' && !/^(transparent|rgba\(.*,\s*0\))$/.test(c);
      if (seen(cs.fill) && parseFloat(cs.fillOpacity) > 0) return true;
      if (!seen(cs.stroke) || !(parseFloat(cs.strokeWidth) > 0) || !(parseFloat(cs.strokeOpacity) > 0)) return false;
      if (!cs.strokeDasharray || cs.strokeDasharray === 'none') return true;
      const dash = parseFloat(cs.strokeDasharray), offset = parseFloat(cs.strokeDashoffset) || 0;
      let length = Infinity;
      try { length = el.getTotalLength(); } catch (err) { /* not measurable: assume it shows */ }
      // One dash as long as the whole line, shifted entirely off it: nothing is drawn.
      return !(dash >= length - 1 && offset >= dash - 0.5);
    },
    isBackground(el) { const r = this.rectOf(el); return r.w >= W * 0.98 && r.h >= H * 0.98; },
    selectable(el) {
      return !!(el && el.id && el !== this.stage && this.stage.contains(el) && !el.classList.contains('scene') &&
        !el.closest('#slideno') && !this.isBackground(el) && this.visible(el));
    },
    /**
     * Any object outside an SVG drawing moves, except inline markup inside a line of text. One
     * in the page flow moves by a relative offset.
     */
    movable(el) {
      if (el instanceof SVGElement) return this.isArrow(el) || this.svgMovable(el);
      const cs = getComputedStyle(el);
      return cs.position !== 'static' || cs.display !== 'inline';
    },
    /** (opts.build) True for a free arrow: its endpoints are edited, not its box. */
    isArrow(el) { return !!(this.opts.build && el instanceof SVGSVGElement && el.classList.contains('x-arrow')); },
    /**
     * True when the rotate handle may turn the element: never an x-arrow (its endpoints set its
     * direction), an SVG part (only an outermost positioned svg turns, as a box), inside an entered
     * drawing or in node mode (C.nodes, read defensively), nor a box CSS transforms skip.
     */
    rotatable(el) {
      if (!el || this.scope || this.nodes || this.isArrow(el) || el.parentElement?.closest('svg')) return false;
      const cs = getComputedStyle(el);
      return el instanceof SVGSVGElement ? cs.position !== 'static' : !(el instanceof SVGElement) && transformable(el, cs);
    },
    /**
     * An arrow's endpoints in stage px, read as core readArrow reads them (a head's tip, else the
     * shaft's end), mapped through the shaft's screen transform (a scaled parent, the viewBox), with
     * `origin`, what maps stage px back to its CSS px: left/top plus the stage delta over `u`.
     */
    arrowEnds(el) {
      const line = el.querySelector(':scope > line.shaft'), head = el.dataset.head;
      if (!line) return null;
      const tips = [...el.querySelectorAll(':scope > path.head')].map((n) => {
        const m = /^M\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/.exec(n.getAttribute('d') || '');
        return m && { x: +m[1], y: +m[2] };
      });
      const n = (k) => +line.getAttribute(k);
      const a = head === 'both' ? tips[1] : { x: n('x1'), y: n('y1') };
      const b = head === 'none' ? { x: n('x2'), y: n('y2') } : tips[0];
      if (!a || !b) return null;
      const m = line.getScreenCTM(), r = this.rectOf(el), bx = this.box(el);
      if (!m) return null;
      const stage = (q) => this.toStage(m.a * q.x + m.c * q.y + m.e, m.b * q.x + m.d * q.y + m.f);
      return { from: stage(a), to: stage(b), origin: { x: bx.left, y: bx.top, sx: r.x, sy: r.y, u: this.unit(el) } };
    },
    /**
     * True when a drawing part (opts.diagram) is placed by plain-number attributes (rect, image,
     * use and text by x/y, circle and ellipse by cx/cy, line by both ends) or by its transform
     * attribute (path, polyline, polygon and g), and its screen matrix inverts, so a stage delta
     * maps to its user units. A text whose tspans or textPath place it, a shape whose CSS x, y, cx
     * or cy overrides the attribute, or a by-transform part whose rendered transform is not its
     * attribute (inline, stylesheet or animated CSS, or SMIL), does not follow its own attributes.
     */
    svgMovable(el) {
      const byT = el instanceof SVGElement && SVG_BY_TRANSFORM.has(el.tagName.toLowerCase());
      if (byT && !this.rendersOwnTransform(el)) return false; // CSS or SMIL overrides the attribute
      const pairs = this.opts?.diagram && el instanceof SVGElement && (byT ? [] : SVG_MOVE[el.tagName.toLowerCase()]);
      const m = pairs && el.getScreenCTM?.(), det = m ? m.a * m.d - m.b * m.c : 0;
      const plain = (n) => !el.hasAttribute(n) || SVG_NUMBER.test(el.getAttribute(n));
      const text = el.tagName.toLowerCase() === 'text', cs = !text && pairs && getComputedStyle(el);
      const tspansPlaced = text && !!el.querySelector('[x],[y],[dx],[dy],textPath');
      return Number.isFinite(det) && det !== 0 && pairs.flat().every((n) => plain(n) && svgCssKept(el, cs, n)) && !tspansPlaced;
    },
    /** True when what renders el is its transform attribute: no CSS or SMIL transform beats it. */
    rendersOwnTransform(el) {
      if (el.style.transform || this.animatesTransform(el)) return false;
      if (el.querySelector(':scope > animateTransform, :scope > animateMotion')) return false;
      const m = el.transform.baseVal.consolidate()?.matrix ?? new DOMMatrix();
      const cs = getComputedStyle(el).transform, r = cs && cs !== 'none' ? new DOMMatrix(cs) : new DOMMatrix();
      return ['a', 'b', 'c', 'd', 'e', 'f'].every((k) => Math.abs(m[k] - r[k]) <= 1e-4 * (1 + Math.abs(m[k])));
    },
    /** True when a film animation (talk.js anim, as B.in and B.out use) drives el's CSS transform. */
    animatesTransform(el) {
      return (el.getAnimations?.() ?? []).some((a) => (a.effect?.getKeyframes?.() ?? []).some((k) => 'transform' in k));
    },
    /** A movable part's placing attributes as numbers (an absent one is 0). */
    svgPos(el) {
      if (SVG_BY_TRANSFORM.has(el.tagName.toLowerCase())) return { transform: el.getAttribute('transform') };
      return Object.fromEntries(SVG_MOVE[el.tagName.toLowerCase()].flat().map((n) => [n, parseFloat(el.getAttribute(n)) || 0]));
    },
    /**
     * The setSvgAttrs attrs that move a part by (dx, dy) stage px from `from` (its svgPos; now by
     * default), through the inverse of its screen matrix; null when it cannot move. An axis that does
     * not move is left out, and a moved one keeps its source precision. The delta rounds to what
     * resolves 0.01 stage px (2 to 6 decimals), so small user units still move. D's align uses it.
     */
    svgMoveAttrs(el, dx, dy, from = null) {
      if (!this.svgMovable(el)) return null;
      const byT = SVG_BY_TRANSFORM.has(el.tagName.toLowerCase()), base = from ?? this.svgPos(el);
      // a transform moves in its parent's user units, so the delta maps through the parent's matrix
      const inv = (byT ? el.parentNode : el).getScreenCTM().inverse(), k = this.geom().k;
      const ux = (inv.a * dx + inv.c * dy) * k, uy = (inv.b * dx + inv.d * dy) * k;
      const dp = this.svgDp(inv, k);
      const add = (n, u) => (u === 0 ? [] : [[n, Number((base[n] + u).toFixed(6))]]);
      const q = (u) => Number(u.toFixed(dp));
      if (byT) return this.svgTranslate(base.transform, q(ux), q(uy));
      return Object.fromEntries(SVG_MOVE[el.tagName.toLowerCase()].flatMap(([x, y]) => [...add(x, q(ux)), ...add(y, q(uy))]));
    },
    /** Decimals that resolve 0.01 stage px in a part's user units (2 to 6). */
    svgDp(inv, k) { return Math.min(6, Math.max(2, Math.ceil(2 - Math.log10(Math.hypot(inv.a, inv.b) * k)))); },
    /**
     * True when a movable rect, image, ellipse or circle maps to the stage without rotation or skew
     * and every size (width, height, r, rx, ry) is there as a plain number that no CSS overrides, so
     * its handles can rewrite them. An absent x, y, cx or cy is 0, as for a move.
     */
    svgResizable(el) {
      const names = this.svgMovable(el) && SVG_SIZE[el.tagName.toLowerCase()], cs = names && getComputedStyle(el);
      const sized = (n) => /^c?[xy]$/.test(n) || (el.hasAttribute(n) && SVG_NUMBER.test(el.getAttribute(n)) && svgCssKept(el, cs, n));
      return !!names && this.axisAligned(el) && names.every(sized);
    },
    /** A resizable part's sizing attributes as numbers (an absent place is 0). */
    svgSize(el) { return Object.fromEntries(SVG_SIZE[el.tagName.toLowerCase()].map((n) => [n, parseFloat(el.getAttribute(n)) || 0])); },
    /**
     * The setSvgAttrs attrs that fit a part (sized `from` at stage box R) to the unrounded stage box r
     * from resizeTo, so an edge the gesture leaves and an Alt centre stay exact: each edge moves by its stage delta through the part's scale (a flipped axis swaps
     * its edges). Like svgMoveAttrs it rounds each delta, not the total, so an attribute whose edge
     * does not move is left out and a moved one keeps its source precision.
     */
    svgResizeAttrs(el, from, R, r) {
      const inv = el.getScreenCTM().inverse(), k = this.geom().k, dp = this.svgDp(inv, k);
      const axis = (s, lo, hi) => ({ lo: (s > 0 ? lo : hi) * s, grow: (hi - lo) * Math.abs(s) });
      const ax = axis(inv.a * k, r.left - R.x, r.left + r.width - (R.x + R.w));
      const ay = axis(inv.d * k, r.top - R.y, r.top + r.height - (R.y + R.h));
      const q = (v) => Number(v.toFixed(dp)), f = from;
      const mid = (a) => a.lo + a.grow / 2;
      const deltas = 'width' in f ? { x: ax.lo, y: ay.lo, width: ax.grow, height: ay.grow }
        : 'r' in f ? { cx: mid(ax), cy: mid(ay), r: ax.grow / 2 }
        : { cx: mid(ax), cy: mid(ay), rx: ax.grow / 2, ry: ay.grow / 2 };
      return Object.fromEntries(Object.entries(deltas).map(([n, d]) => [n, q(d)]).filter(([, d]) => d !== 0)
        .map(([n, d]) => [n, Number((f[n] + d).toFixed(6))]));
    },
    /**
     * The transform attrs that put a parent-space (ux, uy) translate ahead of `transform`: one merged
     * translate() while it stays a translate, matrix() otherwise. {} when it does not move.
     */
    svgTranslate(transform, ux, uy) {
      if (ux === 0 && uy === 0) return {};
      const t = SVG_TRANSLATE.exec(transform ?? ''), num = (v) => parseFloat(v) || 0; // double precision, as written
      if (t) return { transform: `translate(${svgRound(num(t[1]) + ux)} ${svgRound(num(t[2]) + uy)})` };
      return this.svgPrepend(transform, new DOMMatrix([1, 0, 0, 1, ux, uy]));
    },
    /**
     * The transform attrs that put parent-space matrix m ahead of `transform`, merged into one
     * translate() or matrix(); {} when m rounds to no change.
     */
    svgPrepend(transform, m) {
      if ([m.a - 1, m.b, m.c, m.d - 1, m.e, m.f].every((v) => svgRound(v) === 0)) return {};
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      if (transform) g.setAttribute('transform', transform);
      const t = m.multiply(g.transform.baseVal.consolidate()?.matrix ?? new DOMMatrix());
      const [a, b, c, d, e, f] = [t.a, t.b, t.c, t.d, t.e, t.f].map(svgRound);
      const plain = a === 1 && b === 0 && c === 0 && d === 1;
      return { transform: plain ? `translate(${e} ${f})` : `matrix(${a} ${b} ${c} ${d} ${e} ${f})` };
    },
    /** True when a path, polyline, polygon or g moves by its transform, so its handles scale it. */
    svgScalable(el) { return SVG_BY_TRANSFORM.has(el.tagName.toLowerCase()) && this.svgMovable(el); },
    /** True when a line moves by its ends, so it shows end handles. */
    svgLine(el) { return el.tagName.toLowerCase() === 'line' && this.svgMovable(el); },
    /** What a press on el (or its handle h) drags from: svgPos, svgSize, or null for no drawing drag. */
    svgDragFrom(el, h) {
      if (!h) return this.svgMovable(el) ? this.svgPos(el) : null;
      if (h.startsWith('end')) return this.svgLine(el) ? this.svgPos(el) : null;
      return this.svgResizable(el) ? this.svgSize(el) : this.svgScalable(el) ? this.svgPos(el) : null;
    },
    /** A line's two ends in stage px. */
    svgEnds(el) {
      const m = el.getScreenCTM(), p = this.svgPos(el);
      return [1, 2].map((n) => { const c = new DOMPoint(p[`x${n}`], p[`y${n}`]).matrixTransform(m); return this.toStage(c.x, c.y); });
    },
    /** The setSvgAttrs attrs that move line end n (1 or 2) of svgPos `from` by (dx, dy) stage px. */
    svgEndAttrs(el, n, dx, dy, from) {
      const inv = el.getScreenCTM().inverse(), k = this.geom().k, dp = this.svgDp(inv, k);
      const u = [[`x${n}`, (inv.a * dx + inv.c * dy) * k], [`y${n}`, (inv.b * dx + inv.d * dy) * k]].map(([a, v]) => [a, Number(v.toFixed(dp))]);
      return Object.fromEntries(u.filter(([, v]) => v !== 0).map(([a, v]) => [a, Number((from[a] + v).toFixed(6))]));
    },
    /**
     * The transform attrs that scale a by-transform part from stage box R to the unrounded stage box
     * r from resizeTo (so the edges the gesture leaves stay put): the stage-space scale, taken into
     * its parent's user units, merged ahead of `transform`.
     */
    svgScaleAttrs(el, transform, R, r) {
      const g = this.geom(), mp = DOMMatrix.fromMatrix(el.parentNode.getScreenCTM()); // an SVGMatrix does not multiply a DOMMatrix
      // an axis thinner than resizeTo's 1 px clamp cannot scale (the clamp alone would grow it), so it keeps its place
      const canX = R.w >= SVG_MIN_SCALE_PX, canY = R.h >= SVG_MIN_SCALE_PX;
      const sx = canX ? r.width / R.w : 1, sy = canY ? r.height / R.h : 1;
      const ox = canX ? r.left : R.x, oy = canY ? r.top : R.y;
      const c = new DOMMatrix().translate(g.x + ox * g.k, g.y + oy * g.k).scale(sx, sy).translate(-(g.x + R.x * g.k), -(g.y + R.y * g.k));
      return this.svgPrepend(transform, mp.inverse().multiply(c).multiply(mp));
    },
    /** Posts a settled drawing move; a part with an inline dash (B.draw's) asks the host to reload. */
    postSvg(el, attrs) {
      const dashed = [el, ...el.querySelectorAll('*')].some((n) => n.style?.strokeDasharray);
      this.post({ type: 'svg', id: this.keyOf(el), attrs, ...(dashed ? { reload: true } : {}) });
    },
    /**
     * Shows a move from svgPos `from` now (the host writes the source from the svg message); an
     * axis left out of attrs goes back to `from`, in case an earlier step of the gesture moved it.
     */
    applySvgAttrs(el, attrs, from) {
      for (const [n, v] of Object.entries(from)) {
        if (n in attrs) el.setAttribute(n, String(attrs[n]));
        else if (v === null) el.removeAttribute(n); // a transform the part did not have
        else if (el.hasAttribute(n)) el.setAttribute(n, String(v));
      }
    },
    /** True when a move changes any attribute (svgMoveAttrs leaves out the unmoved ones). */
    svgMoved(attrs) { return Object.keys(attrs).length > 0; },
    /** True when the element sits in the page flow: a move makes it position:relative. */
    inFlow(el) { return getComputedStyle(el).position === 'static'; },
    editable(el) {
      if (el instanceof SVGElement || el.closest('svg') || !el.textContent.trim()) return false;
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      for (const c of el.children) { if (!INLINE.has(c.tagName)) return false; if (!ownText && c.hasAttribute('data-a')) return false; }
      return true;
    },

    // --- objects without an id: element addresses ---------------------------------------

    /** The class an address step names: the first class when it is a plain name (core stepClass). */
    stepClass(cls) {
      const first = String(cls ?? '').trim().split(/\s+/)[0] || '';
      return /^[A-Za-z_][\w-]*$/.test(first) ? first : '';
    },
    /** `g1>div.t`: the nearest ancestor with an id, then tag.class[:n] per level; null when none. */
    addressOf(el) {
      const steps = [];
      let n = el;
      for (; n && n !== this.stage && !n.id; n = n.parentElement) {
        const p = n.parentElement;
        if (!p) return null;
        const tag = n.tagName.toLowerCase(), cls = this.stepClass(n.getAttribute('class'));
        if (!/^[a-z][a-z0-9-]*$/.test(tag)) return null;
        let i = 0;
        for (const c of p.children) { if (c === n) break; if (c.tagName.toLowerCase() === tag && this.stepClass(c.getAttribute('class')) === cls) i++; }
        steps.unshift(tag + (cls ? '.' + cls : '') + (i ? ':' + i : ''));
      }
      if (!n || n === this.stage || !this.stage.contains(n)) return null;
      return steps.length ? `${n.id}>${steps.join('>')}` : n.id;
    },
    /** The id or address the host knows the element by. */
    keyOf(el) { return el ? el.id || this.addressOf(el) : null; },
    /** The element for an id or an address, or null. */
    resolve(key) {
      if (!key) return null;
      if (!key.includes('>')) return document.getElementById(key);
      const [base, ...steps] = key.split('>');
      let cur = document.getElementById(base);
      for (const st of steps) {
        const m = /^([a-z][a-z0-9-]*)(?:\.([A-Za-z_][\w-]*))?(?::(\d+))?$/.exec(st);
        if (!cur || !m) return null;
        const like = [...cur.children].filter((c) => c.tagName.toLowerCase() === m[1] && this.stepClass(c.getAttribute('class')) === (m[2] || ''));
        cur = like[m[3] ? +m[3] : 0] || null;
      }
      return cur;
    },

    /**
     * True when a click can select the element: an object with an id (selectable), or, inside
     * one, an element without an id that draws something or holds text (not inline markup of
     * a text, not inside an SVG drawing).
     */
    candidate(el) {
      if (!el || el === this.stage || !this.stage.contains(el)) return false;
      if (this.inScope(el) && el.closest(NON_RENDERING)) return false; // defs, clip paths: never drawn
      if (el.id) return this.selectable(el);
      if (this.inScope(el)) return this.visible(el) && this.inks(el) && !!this.addressOf(el);
      if (el.closest('#slideno') || (el.closest('svg') && el.tagName.toLowerCase() !== 'svg')) return false;
      if (el.tagName !== 'IMG' && getComputedStyle(el).display === 'inline') return false;
      if (!this.visible(el) || this.isBackground(el)) return false;
      if (!this.paints(el) && !this.editable(el)) return false;
      // only to reach what has no id of its own: a wrapper around named objects stays out of the way
      if (el.querySelector('[id]')) return false;
      return !!this.addressOf(el);
    },
    /** The entered drawing's element, or null. */
    scopeEl() { return this.scope ? this.el(this.scope) : null; },
    /** True when the element is a part inside the entered drawing (not the drawing itself). */
    inScope(el) { const s = this.scopeEl(); return !!s && s !== el && s.contains(el); },

    /**
     * Enters the drawing #key (an svg) under opts.diagram: its parts become selectable. Only a
     * drawing the canvas offers (itself or inside an object) is entered: never a background or
     * one under #slideno. True when entered.
     */
    enterDiagram(key) {
      const el = this.el(key);
      if (!this.on || !this.opts.diagram || !(el instanceof SVGSVGElement) || !this.stage.contains(el)) return false;
      if (el.closest('#slideno') || this.isBackground(el) || !this.visible(el)) return false;
      const prev = this.scope;
      this.scope = null; // the candidate rules outside any scope decide
      const offered = this.candidate(el) || !!this.parentCandidate(el);
      this.scope = offered ? this.keyOf(el) : prev;
      return offered;
    },
    /**
     * Leaves the drawing scope; a part selected in it gives way to the object holding the
     * drawing. Returns the drawing's key, or null when none was entered.
     */
    leaveDiagram() {
      const s = this.scopeEl(), part = this.sel && this.el(this.sel);
      const key = this.exitScope();
      if (s && part && s.contains(part)) this.select(this.keyOf(this.candidate(s) ? s : this.parentCandidate(s)));
      return key;
    },
    /** Clears the scope without touching the selection; returns the drawing's key, or null. */
    exitScope() {
      const key = this.scope;
      this.scope = null;
      return key;
    },

    /** The nearest enclosing candidate (Escape goes up to it), or null. */
    parentCandidate(el) {
      for (let n = el?.parentElement; n && n !== this.stage; n = n.parentElement) if (this.candidate(n)) return n;
      return null;
    },

    /**
     * The objects under a stage point, outermost first (a card, then its title), for the
     * topmost element there that draws something. Text is a leaf: the chain ends at the first
     * editable text. Empty when nothing selectable is there. Inside a drawing scope the chain
     * holds only the drawing's parts: it is cut at the scope. Elements inside skip are looked beneath.
     */
    chainAt(x, y, skip = null) {
      const g = this.geom(), scope = this.scopeEl(), top = scope || this.stage;
      for (const e of document.elementsFromPoint(g.x + x * g.k, g.y + y * g.k)) {
        if (!top.contains(e) || e === top || skip?.contains(e)) continue;
        // invisible at this time, or an empty container whose content is hidden: look beneath it
        if (!this.visible(e) || !this.paints(e)) continue;
        const out = [];
        for (let n = e; n && n !== top; n = n.parentElement) if (this.candidate(n)) out.unshift(n);
        const leaf = out.findIndex((n) => this.editable(n));
        if (leaf >= 0) out.length = leaf + 1;
        if (out.length) return out;
      }
      return [];
    },

    /**
     * What a press on `chain` selects (Keynote): the selection itself when it is under the
     * pointer (with the next deeper object, which a click without a drag goes to); inside a
     * group, the object at the selection's level; otherwise the outermost object.
     */
    pick(chain) {
      const sel = this.el(this.sel);
      const i = sel ? chain.indexOf(sel) : -1;
      if (i >= 0) return { el: sel, deeper: chain[i + 1] || null, was: true };
      if (sel) {
        for (let j = chain.length - 1; j >= 0; j--) {
          if (chain[j].contains(sel)) return { el: chain[j + 1] || chain[j], deeper: null, was: false };
        }
      }
      return { el: chain[0] || null, deeper: null, was: false };
    },

    /** Id (or address) of the object a click at a stage point selects from nothing, or null. */
    hitTest(x, y) { return this.keyOf(this.chainAt(x, y)[0]); },

    /** Visible selectable objects that show something, in document order (Tab, snapping). */
    objects() {
      const shows = (el) => this.paints(el) || [...el.querySelectorAll('*')].some((c) => this.paints(c) && this.visible(c));
      return [...this.stage.querySelectorAll('[id]')].filter((el) => this.selectable(el) && shows(el));
    },

    el(id) { return this.resolve(id); },

    // --- selection -----------------------------------------------------------------------

    /** The element's computed text formatting (the format bar's state when not editing). */
    textInfo(el) {
      const cs = getComputedStyle(el);
      const w = parseInt(cs.fontWeight, 10);
      return {
        bold: (Number.isFinite(w) ? w : cs.fontWeight === 'bold' ? 700 : 400) >= 600,
        italic: cs.fontStyle === 'italic' || cs.fontStyle.startsWith('oblique'),
        underline: (cs.textDecorationLine || cs.textDecoration || '').includes('underline'),
        color: toHex(cs.color), align: cs.textAlign === 'start' ? 'left' : cs.textAlign === 'end' ? 'right' : cs.textAlign,
        family: cs.fontFamily,
      };
    },

    info(id) {
      const el = this.el(id);
      if (!el) return null;
      const b = this.box(el), cs = getComputedStyle(el), editable = this.editable(el);
      return {
        type: 'select', id, tag: el.tagName.toLowerCase(),
        left: r2(b.left), top: r2(b.top), width: r2(b.width), height: r2(b.height),
        fontSize: r2(parseFloat(cs.fontSize) || 0), editable,
        // a drawing part moves by its attributes, not by the hosts' left/top and width/height rows
        movable: this.movable(el) && !(el instanceof SVGElement),
        html: editable ? el.innerHTML : null, src: el.tagName === 'IMG' ? el.getAttribute('src') : null,
        alt: el.tagName === 'IMG' ? el.getAttribute('alt') : null,
        rect: this.clientRect(el), text: this.textInfo(el), ...this.scopeField(), ...this.svgField(el),
        ...(this.opts.build ? this.buildInfo(el) : {}),
      };
    },
    /** The select message's svg field: a drawing part's info, only under opts.diagram. */
    svgField(el) { return this.opts?.diagram && el instanceof SVGElement ? { svg: this.svgInfo(el) } : {}; },
    /**
     * A drawing part for the Shape inspector: its kind, its own attributes, its computed
     * (inherited) paint, whether it maps to the stage without rotation or skew (so geometry rows
     * apply), and whether its text can be retyped in place (a text with no tspan parts).
     */
    svgInfo(el) {
      const tag = el.tagName.toLowerCase(), cs = getComputedStyle(el);
      return {
        kind: SVG_KINDS.has(tag) ? tag : 'other',
        ...this.svgAttrs(el),
        paint: {
          fill: paintText(toHex(cs.fill)), stroke: paintText(toHex(cs.stroke)), strokeWidth: strokeWidthOf(cs.strokeWidth),
          dash: paintText(cs.strokeDasharray || 'none'), cap: paintText(cs.strokeLinecap || 'butt'),
        },
        axisAligned: this.axisAligned(el),
        textEditable: tag === 'text' && el.children.length === 0,
        connector: wires.model(el),
      };
    },
    /**
     * The part's own attributes within the select schema's bounds: oversized and prototype-named
     * ones are omitted, geometry and paint rank first under the count cap, and `truncated` says so.
     */
    svgAttrs(el) {
      const all = [...el.attributes];
      const fits = all.filter((a) => a.name !== '__proto__' && a.name.length <= SVG_MAX_NAME && a.value.length <= SVG_MAX_VALUE);
      const kept = [...fits.filter((a) => SVG_KEY_ATTR.test(a.name)), ...fits.filter((a) => !SVG_KEY_ATTR.test(a.name))].slice(0, SVG_MAX_ATTRS);
      return { attrs: Object.fromEntries(kept.map((a) => [a.name, a.value])), truncated: kept.length < all.length };
    },
    /** True when the element's screen matrix (CSS transforms of its ancestors included) has no rotation or skew. */
    axisAligned(el) {
      const m = el.getScreenCTM?.();
      if (!m) return false;
      return Math.abs(m.b) + Math.abs(m.c) <= AXIS_EPS * (Math.abs(m.a) + Math.abs(m.d));
    },
    /** The select message's scope field: only under opts.diagram, so messages are unchanged without it. */
    scopeField() { return this.opts?.diagram ? { scope: this.scope } : {}; },

    /** What building needs to know about an element: its class, who made it, its paint and scene. */
    buildInfo(el) {
      const cs = getComputedStyle(el);
      return {
        cls: el.getAttribute('class') ?? '', made: el.getAttribute('data-made'),
        paint: {
          fill: toHex(cs.backgroundColor), borderWidth: r2(parseFloat(cs.borderTopWidth) || 0), borderStyle: cs.borderTopStyle,
          borderColor: toHex(cs.borderTopColor), radius: this.cornerRadius(el, cs), opacity: r2(parseFloat(cs.opacity)),
        },
        root: el.closest('.scene')?.id || null, rotate: r2(transformable(el, cs) ? turnDeg(cs.rotate) : 0),
        rotatable: this.rotatable(el),
      };
    },

    /**
     * The top-left corner radius in px, percentages resolved against the border box; null when
     * the corner is elliptical (its two radii differ), as no single px length describes it.
     */
    cornerRadius(el, cs) {
      const toPx = (v, size) => (v.endsWith('%') ? (parseFloat(v) / 100) * size : v.endsWith('px') ? parseFloat(v) : NaN);
      const [h, v = h] = cs.borderTopLeftRadius.trim().split(/\s+/);
      const rh = toPx(h, el.offsetWidth), rv = toPx(v, el.offsetHeight);
      return Number.isFinite(rh) && Math.abs(rh - rv) < 0.01 ? r2(rh) : null;
    },

    /** Id of the scene the stage shows (the topmost visible one), or null when none shows. */
    activeRoot() {
      const shown = [...this.stage.querySelectorAll('.scene')].filter((s) => s.id && this.visible(s));
      return shown.length ? shown[shown.length - 1].id : null;
    },

    /**
     * The element siblings of #id (it included), in document order, each with its key, its
     * z-index (a number, or 'auto') and its position; null when #id is not there.
     */
    stack(id) {
      const el = this.el(id);
      if (!el || !el.parentElement) return null;
      return [...el.parentElement.children].map((c) => {
        const cs = getComputedStyle(c), z = parseInt(cs.zIndex, 10);
        return { id: this.keyOf(c), z: Number.isFinite(z) ? z : 'auto', position: cs.position };
      });
    },

    /** Selects #id (null clears). `silent` restores a selection without telling the host. */
    select(id, { silent = false } = {}) {
      if (!this.on) return null;
      if (id && !this.el(id)) id = null;
      if (id && id.includes('>') && this.el(id).id) id = this.el(id).id; // it has an id now (after a reload)
      if (id && this.scope && !this.inScope(this.el(id))) this.exitScope(); // a selection outside the drawing leaves it
      if (id !== this.sel) { this.flushNudge(); if (this.editing) this.commitText(); }
      if (this.nodes && id !== this.nodes.key) this.nodes = null;
      this.sel = id;
      this.set = [];
      this.redraw();
      const msg = id ? this.selectMsg(id) : { type: 'select', id: null, ...this.scopeField() };
      this.lastRect = id ? this.rectKey(msg.rect) : '';
      this._lastInfo = JSON.stringify(msg);
      if (!silent) this.post(msg);
      return msg;
    },

    selection() { return this.sel; },

    /** The select message for #id; under opts.build it names the selected ids too. */
    selectMsg(id) {
      const msg = this.info(id);
      return this.opts.build ? { ...msg, ids: [id] } : msg;
    },

    /** Redraws the chrome for a new selection; its message carries the rect, so no rect message. */
    redraw() {
      this._selecting = true;
      this.update();
      this._selecting = false;
    },

    /** The selected objects' boxes: the set's members, else the one selection. */
    items() {
      const keys = this.set.length ? this.set : this.sel ? [this.sel] : [];
      return keys.map((id) => [id, this.el(id)]).filter(([, el]) => el).map(([id, el]) => {
        const b = this.box(el);
        return { id, left: r2(b.left), top: r2(b.top), width: r2(b.width), height: r2(b.height), movable: this.movable(el) };
      });
    },

    /** The id a set holds for an id or address (its nearest ancestor with an id), when selectable, else null. */
    memberOf(key) {
      let n = this.el(key);
      while (n && n !== this.stage && !n.id) n = n.parentElement;
      return this.selectable(n) ? n.id : null;
    },

    /** ids with id added, without nesting: it replaces the members inside it; inside a member, ids as they are. */
    withMember(ids, id) {
      const el = this.el(id);
      if (ids.some((m) => this.el(m).contains(el))) return ids;
      return [...ids.filter((m) => !el.contains(this.el(m))), id];
    },

    /** (opts.build) Adds the object to the selected set, or takes it out. Null when nothing changes. */
    toggle(key) {
      if (!this.on || !this.opts.build) return null;
      const id = this.memberOf(key);
      if (!id) return null;
      if (!this.set.length && this.sel !== id && this.memberOf(this.sel) === id) return null; // inside the drilled-in object
      const ids = (this.set.length ? this.set : [this.memberOf(this.sel)]).filter((m) => m && this.el(m)); // drops members gone from the DOM
      const next = ids.includes(id) ? ids.filter((m) => m !== id) : this.withMember(ids, id);
      if (next === ids) return null;
      const primary = next.includes(id) ? id : next.includes(this.sel) ? this.sel : next.at(-1);
      return this.selectSet(next, primary);
    },

    /** (opts.build) Selects the objects (ids or addresses; the first is the primary). `silent` as for select. */
    selectMany(keys, { silent = false } = {}) {
      if (!this.on || !this.opts.build) return null;
      if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) throw new TypeError('selectMany: ids must be an array of strings');
      const members = keys.map((k) => this.memberOf(k)).filter(Boolean);
      const ids = members.reduce((acc, id) => this.withMember(acc, id), []);
      const primary = ids.find((m) => this.el(m).contains(this.el(members[0]))) ?? null; // the member covering the first
      return this.selectSet(ids, primary, { silent });
    },

    /** Selects the set ids with its primary; fewer than two is a plain selection. */
    selectSet(ids, primary, { silent = false } = {}) {
      if (ids.length < 2) return this.select(ids[0] ?? null, { silent });
      if (primary !== this.sel) { this.flushNudge(); if (this.editing) this.commitText(); }
      this.nodes = null; // node mode edits one part
      this.sel = primary;
      this.set = ids;
      this.redraw();
      const msg = { type: 'selection', id: primary, ids, items: this.items() };
      this.lastRect = this.rectKey(this.clientRect(this.el(primary)));
      this._lastInfo = '';
      if (!silent) this.post(msg);
      return msg;
    },

    // --- layers ----------------------------------------------------------------------------

    /**
     * A snapshot for the Layers panel: every [id] element under the stage's roots (the .scene
     * roots and the world and rig layers beside them), in document order, with whether it
     * shows at each of `times` ('1' or '0' per time in bits). The film is rendered at each time
     * with the render hooks silenced and then put back at T.t, so nothing paints and nothing is
     * posted. Plain JSON the host must validate, since it comes from the page. Null when the
     * film is missing or playing, text is being edited or dragged (a render would rewrite typed
     * text), or `times` is not a list of numbers. Snippets are read at the current playhead.
     */
    layers(times) {
      const T = window.T, stage = this.stage || document.querySelector('.stage');
      if (!T || typeof T.render !== 'function' || T.playing || !stage || this.editing || this.drag) return null;
      if (!Array.isArray(times) || times.length > PROBE_TIMES_MAX || !times.every(Number.isFinite)) return null;
      const roots = [...stage.children].filter((r) => r.id && r.id !== 'slideno' && !r.classList.contains('sage-canvas-overlay'));
      const els = roots.flatMap((r) => [r, ...r.querySelectorAll('[id]:not([id=""])')]).slice(0, LAYER_ROWS_MAX);
      const rows = els.map((el) => this.layerRow(el, stage));
      const bits = this.probe(T, times, els);
      return { times: [...times], rows: rows.map((row, i) => ({ ...row, bits: bits[i] })) };
    },

    /**
     * Renders each time with the hooks off (onRender, the film bar's ui and the presenter
     * BroadcastChannel sync) and reads visible() per element; restores T.t. The hooks come
     * back even when a render throws.
     */
    probe(T, times, els) {
      const t0 = T.t, hooks = { onRender: T.onRender, ui: T.ui, sync: T.sync };
      const seen = els.map(() => []);
      this._probing = true;
      Object.assign(T, { onRender: null, ui: null, sync: null });
      try {
        for (const t of times) {
          T.render(t);
          els.forEach((el, i) => seen[i].push(this.visible(el) ? '1' : '0'));
        }
      } finally {
        try { T.render(t0); } finally {
          Object.assign(T, hooks);
          this._probing = false;
        }
      }
      return seen.map((b) => b.join(''));
    },

    /** One element's layers row, without the bits. */
    layerRow(el, stage) {
      let up = el.parentElement;
      while (up && !up.id) up = up.parentElement;
      let root = el;
      while (root.parentElement && root.parentElement !== stage) root = root.parentElement;
      const made = el.getAttribute('data-made');
      const z = parseInt(getComputedStyle(el).zIndex, 10);
      return {
        id: el.id, parent: up && stage.contains(up) && up !== stage ? up.id : null,
        tag: el.tagName.toLowerCase(), kind: this.kindOf(el),
        name: el.hasAttribute('data-name') ? capText(el.getAttribute('data-name')) : null,
        snippet: capText(el.textContent || ''),
        made: MADE.has(made) ? made : null, locked: el.hasAttribute('data-locked'),
        z: Number.isFinite(z) ? z : null, root: root.id,
      };
    },

    /** The element's x-<kind> class (x-box, x-arrow, x-group), or what it is drawn as. */
    kindOf(el) {
      const x = [...el.classList].find((c) => c.startsWith('x-'));
      if (x) return x.slice(2);
      if (el instanceof SVGElement) return 'drawing';
      if (el.tagName === 'IMG') return 'image';
      return [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) ? 'text' : 'box';
    },

    /**
     * The host's edit gave an addressed element an id (talk.edit's `assigned`): the element
     * takes it now, without a reload, and the selection follows. True when it was found.
     */
    adopt(key, id) {
      const el = this.el(key);
      if (!el || !id) return false;
      if (!el.id) el.id = id;
      if (this.sel === key) { this.sel = id; this._lastInfo = ''; this.lastRect = ''; }
      if (this.nodes?.key === key) this.nodes = { ...this.nodes, key: id }; // node mode stays on the adopted part
      if (this.hover === key) this.hover = id;
      if (this.scope) this.scope = this.keyOf(this.scopeEl()); // its key may pass through the adopted element
      return true;
    },

    // --- group and ungroup plans (a live-DOM trial; core groupElements and ungroupElement write them) ---

    /**
     * Plans wrapping the objects (ids; by default the selected set) in an x-group div as core
     * groupElements writes it: the wrapper takes the last member's place at the members' union
     * box, and each member's left and top become offsets in it. {ok: true, ids, box, children}
     * (ids in document order), or {ok: false, reason, message}. Posts nothing.
     */
    planGroup(ids = this.set.length ? this.set : this.sel ? [this.sel] : []) {
      const found = this.groupMembers(ids);
      if (!found.ok) return found;
      const els = found.els, places = els.map((el) => this.placeOf(el));
      const left = r2(Math.min(...places.map((b) => b.left))), top = r2(Math.min(...places.map((b) => b.top)));
      const up = (v) => Math.ceil(v * 100 - 1e-6) / 100; // never narrower than the members: text would wrap
      const box = { left, top, width: up(Math.max(...places.map((b) => b.right)) - left), height: up(Math.max(...places.map((b) => b.bottom)) - top) };
      const children = Object.fromEntries(els.map((el, i) => [el.id, { left: r2(places[i].cssLeft - left), top: r2(places[i].cssTop - top) }]));
      const sibs = [...els[0].parentElement.children], end = sibs.indexOf(els[els.length - 1]);
      for (const m of els.slice(0, -1)) { // each earlier member moves above the siblings up to the last one
        const under = sibs.slice(sibs.indexOf(m) + 1, end).find((s) => !els.includes(s) && overlap(this.rectOf(m), this.rectOf(s)));
        if (under) return refusal('layout-changed', `#${m.id} would paint over ${nameOf(under)}`);
      }
      const w = document.createElement('div');
      let paint = null;
      const changed = this.trial(els[0].parentElement, () => this.wrapTrial(els, w, box, children), () => (paint = paintOf(w)));
      if (paint) return refusal('layout-changed', `the x-group wrapper would take ${paint}`);
      return changed ? refusal('layout-changed', changed) : { ok: true, ids: els.map((el) => el.id), box, children };
    },

    /** Plans removing the wrapper #id (by default the selection): each child's left and top in the wrapper's parent. */
    planUngroup(id = this.set.length ? null : this.sel) {
      const w = typeof id === 'string' ? this.el(id) : null;
      if (!w || w.id !== id || !this.stage.contains(w) || w === this.stage) return refusal('no-element', `no object #${id}`);
      const kids = [...w.children];
      if (!kids.length) return refusal('no-members', `#${id} has no child elements`);
      const bare = kids.find((k) => !k.id);
      if (bare) return refusal('child-no-id', `a <${bare.tagName.toLowerCase()}> child of #${id} has no id`);
      if ([...w.childNodes].some((n) => n.nodeType !== 1 && (n.nodeType !== 3 || /\S/.test(n.data)))) return refusal('group-text', `#${id} holds text or a comment`);
      const paint = paintOf(w);
      if (paint) return refusal('layout-changed', `#${id} paints ${paint}, which ungrouping would drop`);
      const wp = this.placeOf(w), dx = wp.left + (w.clientLeft || 0), dy = wp.top + (w.clientTop || 0);
      const children = Object.fromEntries(kids.map((k) => { const b = this.box(k); return [k.id, { left: r2(dx + b.left), top: r2(dy + b.top) }]; }));
      const changed = this.trial(w.parentElement, () => this.unwrapTrial(w, kids, children));
      return changed ? refusal('layout-changed', changed) : { ok: true, id, children };
    },

    /** The members as elements in document order, or a refusal: unknown ids, repeats, not siblings. */
    groupMembers(ids) {
      if (!Array.isArray(ids) || !ids.length) return refusal('no-members', 'nothing to group');
      const els = ids.map((id) => (typeof id === 'string' ? this.el(id) : null));
      const bad = ids.findIndex((id, i) => !els[i] || els[i].id !== id || !this.stage.contains(els[i]) || els[i] === this.stage);
      if (bad >= 0) return refusal('no-element', `no object #${ids[bad]}`);
      if (new Set(els).size !== els.length) return refusal('duplicate-member', 'a member is named twice');
      const parent = els[0].parentElement;
      if (els.some((el) => el.parentElement !== parent)) return refusal('not-siblings', `${ids.map((i) => `#${i}`).join(', ')} are not siblings`);
      return { ok: true, els: [...els].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)) };
    },

    /** The element's CSS left and top and its border box edges (unrounded), in its containing block's px. */
    placeOf(el) {
      const b = this.box(el), cs = getComputedStyle(el), r = this.rectOf(el), u = this.unit(el);
      const left = b.left + (parseFloat(cs.marginLeft) || 0), top = b.top + (parseFloat(cs.marginTop) || 0);
      return { cssLeft: b.left, cssTop: b.top, left, top, right: left + Math.max(b.width, r.w / u), bottom: top + Math.max(b.height, r.h / u) };
    },

    /** Wraps the members in a trial x-group div; returns the undo that puts every node back. */
    wrapTrial(els, w, box, children) {
      const parent = els[0].parentNode, nexts = els.map((el) => el.nextSibling);
      w.className = 'x-group';
      w.dataset.made = 'app';
      w.style.cssText = `position:absolute;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`;
      parent.insertBefore(w, els[els.length - 1]);
      for (const el of els) move(w, el, null);
      const unplace = this.trialPlace(els, children);
      return () => {
        unplace();
        for (let i = els.length - 1; i >= 0; i--) move(parent, els[i], nexts[i]);
        w.remove();
      };
    },

    /** Moves the wrapper's children out in its place and removes it; returns the undo. */
    unwrapTrial(w, kids, children) {
      const parent = w.parentNode, next = w.nextSibling, nodes = [...w.childNodes];
      for (const k of kids) move(parent, k, w);
      w.remove();
      const unplace = this.trialPlace(kids, children);
      return () => {
        unplace();
        parent.insertBefore(w, next);
        for (const n of nodes) move(w, n, null);
      };
    },

    /**
     * Sets each element's left and top; returns the undo that restores its style attribute exactly.
     * The attribute is written as text: after a CSSOM write Chromium can bring back style="".
     */
    trialPlace(els, children) {
      const saved = els.map((el) => el.getAttribute('style'));
      els.forEach((el, i) => el.setAttribute('style', `${saved[i] ? `${saved[i]};` : ''}left:${children[el.id].left}px;top:${children[el.id].top}px`));
      return () => els.forEach((el, i) => (saved[i] === null ? el.removeAttribute('style') : el.setAttribute('style', saved[i])));
    },

    /**
     * Applies a trial change under root, runs check while it stands, then undoes it (even when
     * measuring throws). Null when every element under root keeps its rect and computed style
     * within 0.5 px, else what changed. Scroll offsets and animation times are put back (WebKit
     * has no moveBefore); an iframe moved there still reloads.
     */
    trial(root, apply, check = () => null) {
      const els = [root, ...root.querySelectorAll('*')];
      const before = els.map((el) => this.looks(el)), state = this.keepState(els);
      const undo = apply();
      try {
        state();
        check();
        for (let i = 0; i < els.length; i++) {
          if (!els[i].isConnected) continue; // the removed wrapper, in an ungroup
          const diff = lookDiff(before[i], this.looks(els[i]));
          if (diff) return `${nameOf(els[i])} ${diff} would change`;
        }
        return null;
      } finally {
        undo();
        state();
      }
    },

    /** Records each element's scroll offsets and animation times; returns what puts them back. */
    keepState(els) {
      const saved = els.map((el) => ({ x: el.scrollLeft, y: el.scrollTop, times: el.getAnimations().map((a) => a.currentTime) }));
      return () => els.forEach((el, i) => {
        const { x, y, times } = saved[i];
        if (el.scrollLeft !== x || el.scrollTop !== y) el.scrollTo({ left: x, top: y, behavior: 'instant' });
        el.getAnimations().forEach((a, j) => { if (j < times.length && a.currentTime !== times[j]) a.currentTime = times[j]; });
      });
    },

    /** The element's stage box and computed style, less its left, top, right and bottom. */
    looks(el) {
      const cs = getComputedStyle(el), style = {}, r = this.rectOf(el);
      for (const name of cs) if (!PLACE_KEYS.test(name)) style[name] = cs.getPropertyValue(name);
      return { rect: `${r.x}px ${r.y}px ${r.w}px ${r.h}px`, style };
    },

    // --- overlay -------------------------------------------------------------------------

    buildOverlay() {
      const o = document.createElement('div');
      o.className = 'sage-canvas-overlay';
      o.setAttribute('aria-hidden', 'true');
      o.style.cssText = `position:absolute;left:50%;top:50%;width:${W}px;height:${H}px;transform-origin:50% 50%;pointer-events:none;z-index:2147483646;overflow:visible`;
      o.innerHTML = '<div class="sc-hover"></div><div class="sc-box"></div>' + HANDLES.map((h) => `<div class="sc-h" data-h="${h}"></div>`).join('') +
        '<div class="sc-end" data-h="end1"></div><div class="sc-end" data-h="end2"></div><div class="sc-nodes"></div><div class="sc-ctl" data-c="in"></div><div class="sc-ctl" data-c="out"></div>' +
        `<svg class="sc-prev" width="${W}" height="${H}"><line/></svg>` + END_HANDLES.map((h) => `<div class="sc-end" data-end="${h}"></div>`).join('') + '<div class="sc-rot"></div>' +
        '<div class="sc-gx"></div><div class="sc-gy"></div><div class="sc-draw"></div>' +
        `<svg class="sc-line" width="${W}" height="${H}"><line></line></svg><div class="sc-hud"></div>`;
      const css = document.createElement('style');
      // Sizes are screen px divided by the stage scale (--sc-px: one screen px in stage px).
      css.textContent = `
        .sage-canvas-overlay { --sc-accent: #0a84ff; }
        .sage-canvas-overlay .sc-box, .sage-canvas-overlay .sc-hover, .sage-canvas-overlay .sc-draw { position:absolute; display:none; box-sizing:border-box; }
        .sage-canvas-overlay .sc-draw { outline:var(--sc-px) solid var(--sc-accent); background:rgba(10,132,255,0.08); }
        .sage-canvas-overlay .sc-line { position:absolute; left:0; top:0; display:none; overflow:visible; }
        .sage-canvas-overlay .sc-line line { stroke:var(--sc-accent); stroke-width:calc(var(--sc-px) * 2); }
        .sage-canvas-overlay .sc-box { outline:var(--sc-px) solid var(--sc-accent); }
        .sage-canvas-overlay .sc-box.sc-editing { outline-style:dashed; outline-color:rgba(10,132,255,0.75); }
        .sage-canvas-overlay .sc-hover { outline:var(--sc-px) solid rgba(10,132,255,0.45); }
        .sage-canvas-overlay .sc-m { position:absolute; display:none; box-sizing:border-box; outline:var(--sc-px) solid rgba(10,132,255,0.75); }
        .sage-canvas-overlay .sc-h, .sage-canvas-overlay .sc-end, .sage-canvas-overlay .sc-node, .sage-canvas-overlay .sc-ctl { position:absolute; display:none; box-sizing:border-box; width:calc(var(--sc-px) * 14); height:calc(var(--sc-px) * 14); margin:calc(var(--sc-px) * -7) 0 0 calc(var(--sc-px) * -7); pointer-events:auto; }
        .sage-canvas-overlay .sc-h::after, .sage-canvas-overlay .sc-end::after, .sage-canvas-overlay .sc-node::after, .sage-canvas-overlay .sc-ctl::after { content:''; position:absolute; box-sizing:border-box; left:50%; top:50%; width:calc(var(--sc-px) * 7); height:calc(var(--sc-px) * 7); transform:translate(-50%, -50%); background:#fff; border:var(--sc-px) solid var(--sc-accent); border-radius:calc(var(--sc-px) * 1); box-shadow:0 0 calc(var(--sc-px) * 2) rgba(0,0,0,0.35); }
        .sage-canvas-overlay .sc-end, .sage-canvas-overlay .sc-node, .sage-canvas-overlay .sc-ctl { cursor:move; }
        .sage-canvas-overlay .sc-ctl::after { transform:translate(-50%, -50%) rotate(45deg); }
        .sage-canvas-overlay .sc-end::after, .sage-canvas-overlay .sc-node::after, .sage-canvas-overlay .sc-rot::after { border-radius:50%; }
        .sage-canvas-overlay .sc-node.sc-on::after { background:var(--sc-accent); }
        .sage-canvas-overlay .sc-end[data-end] { cursor:crosshair; }
        .sage-canvas-overlay .sc-rot { position:absolute; display:none; width:calc(var(--sc-px) * 16); height:calc(var(--sc-px) * 16); margin:calc(var(--sc-px) * -8) 0 0 calc(var(--sc-px) * -8); pointer-events:auto; cursor:grab; }
        .sage-canvas-overlay .sc-rot::after { content:''; position:absolute; box-sizing:border-box; inset:calc(var(--sc-px) * 4); background:var(--sc-accent); border:var(--sc-px) solid #fff; box-shadow:0 0 calc(var(--sc-px) * 2) rgba(0,0,0,0.35); }
        .sage-canvas-overlay .sc-prev { position:absolute; left:0; top:0; display:none; overflow:visible; }
        .sage-canvas-overlay .sc-prev line { stroke:var(--sc-accent); stroke-width:calc(var(--sc-px) * 1.5); stroke-dasharray:calc(var(--sc-px) * 6) calc(var(--sc-px) * 4); }
        .sage-canvas-overlay .sc-h[data-h=nw], .sage-canvas-overlay .sc-h[data-h=se] { cursor:nwse-resize; }
        .sage-canvas-overlay .sc-h[data-h=ne], .sage-canvas-overlay .sc-h[data-h=sw] { cursor:nesw-resize; }
        .sage-canvas-overlay .sc-h[data-h=n], .sage-canvas-overlay .sc-h[data-h=s] { cursor:ns-resize; }
        .sage-canvas-overlay .sc-h[data-h=e], .sage-canvas-overlay .sc-h[data-h=w] { cursor:ew-resize; }
        .sage-canvas-overlay .sc-gx, .sage-canvas-overlay .sc-gy { position:absolute; display:none; background:#ffb400; }
        .sage-canvas-overlay .sc-gx { top:0; height:${H}px; width:var(--sc-px); margin-left:calc(var(--sc-px) / -2); }
        .sage-canvas-overlay .sc-gy { left:0; width:${W}px; height:var(--sc-px); margin-top:calc(var(--sc-px) / -2); }
        .sage-canvas-overlay .sc-hud { position:absolute; display:none; white-space:pre; font:500 calc(var(--sc-px) * 11)/1.2 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif; font-variant-numeric:tabular-nums; color:#fff; background:rgba(28,28,30,0.86); padding:calc(var(--sc-px) * 3) calc(var(--sc-px) * 6); border-radius:calc(var(--sc-px) * 4); }
        .film.sage-canvas-on .stage [contenteditable] { outline: none; cursor: text; user-select: text; -webkit-user-select: text; caret-color: #0a84ff; }
        .film.sage-canvas-on .stage { cursor: default; }
        .film.sage-canvas-on.sc-tool .stage, .film.sage-canvas-on.sc-tool .stage * { cursor: crosshair; }`;
      o.appendChild(css);
      this.film.appendChild(o);
      this.overlay = o;
    },

    /** Draws a box over an element's bounding rect (stage px), or hides it. */
    place(node, el) {
      if (!el) { node.style.display = 'none'; return null; }
      return this.placeRect(node, this.rectOf(el));
    },

    /** Draws a box over an element (stage px), turned with it, or hides it. */
    placeFrame(node, el) {
      if (!el || !this.drawnTurned(el)) return this.place(node, el);
      const f = this.frameOf(el), r = this.placeRect(node, { x: f.cx - f.w / 2, y: f.cy - f.h / 2, w: f.w, h: f.h });
      node.style.transform = `rotate(${f.angle}deg)`;
      return r;
    },

    /** Draws an unturned box over a rect {x, y, w, h} in stage px. */
    placeRect(node, r) {
      Object.assign(node.style, { display: 'block', left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, transform: '' });
      return r;
    },

    /** Redraws the selection box and handles over the selected element, and the hover box. */
    update() {
      const o = this.overlay;
      if (!o) return;
      o.style.display = this.suspended || this.previewing ? 'none' : 'block';
      o.style.transform = this.stage.style.transform;
      const k = this.geom().k;
      o.style.setProperty('--sc-px', `${1 / k}px`);
      const el = this.el(this.sel), box = o.querySelector('.sc-box');
      const hs = o.querySelectorAll('.sc-h');
      const drawTarget = this.drag?.kind === 'connect'; // a connect draw outlines the head's target, even the selection
      const hv = this.hover && !this.editing && (drawTarget || (this.hover !== this.sel && !this.drag)) ? this.el(this.hover) : null;
      this.placeFrame(o.querySelector('.sc-hover'), hv);
      const members = this.set.map((m) => this.el(m)).filter((m) => m && this.visible(m)); // a hidden member has no box
      this.placeMembers(members);
      const ends = el instanceof SVGElement && !this.editing && this.svgLine(el) ? this.svgEnds(el) : [];
      o.querySelectorAll('.sc-end[data-h]').forEach((h, i) => Object.assign(h.style, ends[i] ? { display: 'block', left: `${ends[i].x}px`, top: `${ends[i].y}px` } : { display: 'none' }));
      this.placeNodes(o.querySelector('.sc-nodes'), this.nodes && el ? this.nodePoints(el) : []);
      if (this.opts?.reportNodes && !this.drag) this.reportNodes(el);
      const cs = this.nodes?.sel != null && el ? this.ctlPoints(el) : {};
      o.querySelectorAll('.sc-ctl').forEach((h) => Object.assign(h.style, cs[h.dataset.c] ? { display: 'block', left: `${cs[h.dataset.c].x}px`, top: `${cs[h.dataset.c].y}px` } : { display: 'none' }));
      if (!el) { box.style.display = 'none'; hs.forEach((h) => (h.style.display = 'none')); this.drawEnds(null); this.placeRot(null); this.reportRect(null); return; }
      // a set's box and handles go around the union of its members; they resize only if all move
      const r = members.length ? this.placeRect(box, this.unionRect(members)) : this.placeFrame(box, el);
      box.classList.toggle('sc-editing', !!this.editing);
      const svgEl = el instanceof SVGElement, cornersOnly = svgEl && el.tagName.toLowerCase() === 'circle';
      const wireEnds = members.length ? null : this.connectorEnds(el); // a connector shows its end handles, not box handles
      const lone = svgEl && !this.isArrow(el) ? this.svgResizable(el) || this.svgScalable(el) : this.movable(el);
      const show = !wireEnds && !this.editing && !this.nodes && (members.length ? members.every((m) => this.movable(m) && !this.tilted(m)) : lone);
      const arrow = show && !members.length && this.isArrow(el);
      const turned = !members.length && this.drawnTurned(el); // resizing a turned object is D8.8's
      this.drawEnds(wireEnds ?? (arrow ? (this.drag?.end && this.drag.result) || this.arrowEnds(el) : null));
      // an outermost svg is not movable (only an x-arrow is) but turns as a box
      const rot = this.opts.build && !this.editing && (members.length ? members.every((m) => this.movable(m) && this.rotatable(m))
        : this.rotatable(el) && (this.movable(el) || el instanceof SVGSVGElement));
      this.placeRot(rot ? (members.length ? this.setFrame(members) : this.frameOf(el)) : null);
      // a small object keeps only its corner handles, so the middle ones do not crowd it
      const small = r.w * k < 28 || r.h * k < 28;
      hs.forEach((h) => {
        const k2 = h.dataset.h;
        const x = k2.includes('w') ? r.x : k2.includes('e') ? r.x + r.w : r.x + r.w / 2;
        const y = k2.includes('n') ? r.y : k2.includes('s') ? r.y + r.h : r.y + r.h / 2;
        Object.assign(h.style, { display: show && !arrow && !turned && (k2.length === 2 || (!small && !cornersOnly)) ? 'block' : 'none', left: `${x}px`, top: `${y}px` });
      });
      if (!this.suspended && !this.previewing && !this._selecting) this.reportRect(el);
    },

    /** Puts the rotate handle ROT_GAP screen px above the top edge of frame f, turned with it (null hides it). */
    placeRot(f) {
      const n = this.overlay.querySelector('.sc-rot');
      if (!f) { n.style.display = 'none'; return; }
      const t = (f.angle * Math.PI) / 180, dist = f.h / 2 + ROT_GAP / this.geom().k;
      Object.assign(n.style, { display: 'block', left: `${f.cx + dist * Math.sin(t)}px`, top: `${f.cy - dist * Math.cos(t)}px` });
    },

    /** A set's rotate frame: its union box, or while it turns the start union turned by the delta. */
    setFrame(members) {
      const r = this.drag?.rot?.set;
      if (r) return { ...r.frame, angle: this.drag.result?.rotate ?? 0 };
      const u = this.unionRect(members);
      return { cx: u.x + u.w / 2, cy: u.y + u.h / 2, w: u.w, h: u.h, angle: 0 };
    },

    /** (opts.build) Outlines each member of the set from a pool of .sc-m boxes; the rest hide. */
    placeMembers(members) {
      const o = this.overlay, pool = [...o.querySelectorAll('.sc-m')];
      const added = members.slice(pool.length).map(() => {
        const n = document.createElement('div');
        n.className = 'sc-m';
        o.querySelector('.sc-box').before(n);
        return n;
      });
      [...pool, ...added].forEach((n, i) => this.placeFrame(n, members[i] ?? null));
    },

    /** True when the element has a non-zero computed CSS rotate. */
    rotated(el) {
      const r = getComputedStyle(el).rotate;
      return !!r && r !== 'none' && parseFloat(r.split(' ').pop()) !== 0;
    },

    /** True when the element or an ancestor up to the stage is rotated: it sits in a turned frame. */
    turned(el) {
      for (let n = el; n && n !== this.stage; n = n.parentElement) if (this.rotated(n)) return true;
      return false;
    },

    /** (opts.build) True when a union resize cannot map the element's box: it or a scaled child is turned. */
    tilted(el) {
      return this.turned(el) || this.groupKids(el).some((c) => this.rotated(c.el));
    },

    /**
     * (opts.build) An .x-group's positioned children with an id, which scale with it, and those of
     * the x-groups among them (each in its own px, by the same factor), to GROUP_DEPTH levels.
     */
    groupKids(el, depth = 0) {
      if (!this.opts.build || depth >= GROUP_DEPTH || !el.classList?.contains('x-group')) return [];
      return [...el.children].filter((c) => c.id && this.movable(c) && !this.inFlow(c))
        .flatMap((c) => [{ el: c, box: this.box(c), flow: false }, ...this.groupKids(c, depth + 1)]);
    },

    /** The stage px rect {x, y, w, h} around the elements' boxes. */
    unionRect(els) {
      const rs = els.map((el) => this.rectOf(el));
      const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y));
      return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y };
    },

    /** Draws an arrow's endpoint handles (null hides them), and the shaft preview while one is dragged. */
    drawEnds(ends) {
      const o = this.overlay, prev = o.querySelector('.sc-prev'), live = !!(ends && this.drag?.end && this.drag.result);
      o.querySelectorAll('.sc-end[data-end]').forEach((n) => {
        const p = ends?.[n.dataset.end];
        Object.assign(n.style, p ? { display: 'block', left: `${p.x}px`, top: `${p.y}px` } : { display: 'none' });
      });
      prev.style.display = live ? 'block' : 'none';
      if (live) Object.entries({ x1: ends.from.x, y1: ends.from.y, x2: ends.to.x, y2: ends.to.y }).forEach(([k, v]) => prev.firstChild.setAttribute(k, v));
    },

    /** The object a click at the pointer would select gets a light outline (paused only). */
    setHover(key) {
      if (key === this.hover) return;
      this.hover = key;
      this.update();
    },
    hoverAt(cx, cy) {
      cancelAnimationFrame(this._hv);
      this._hv = requestAnimationFrame(() => {
        if (!this.on || this.suspended || this.drag || this.editing || this.toolKind) return this.setHover(null);
        const p = this.toStage(cx, cy);
        if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) return this.setHover(null);
        this.setHover(this.keyOf(this.pick(this.chainFor(p)).el));
      });
    },

    /** The position or size readout beside the pointer while dragging (null hides it). */
    hud(text, cx, cy) {
      const n = this.overlay?.querySelector('.sc-hud');
      if (!n) return;
      if (text == null) { n.style.display = 'none'; return; }
      const p = this.toStage(cx, cy), k = this.geom().k;
      n.textContent = text;
      Object.assign(n.style, { display: 'block', left: `${p.x + 14 / k}px`, top: `${p.y + 18 / k}px` });
    },

    rectKey(rect) { return rect ? `${this.sel} ${rect.x} ${rect.y} ${rect.w} ${rect.h}` : ''; },

    /** Tells the host where the selected element is on screen, when that changed. */
    reportRect(el) {
      const rect = el ? this.clientRect(el) : null;
      const key = this.rectKey(rect);
      if (key === this.lastRect) return;
      this.lastRect = key;
      if (rect) this.post({ type: 'rect', id: this.sel, rect });
    },

    guides(gx, gy) {
      const x = this.overlay?.querySelector('.sc-gx'), y = this.overlay?.querySelector('.sc-gy');
      if (!x || !y) return;
      x.style.display = gx == null ? 'none' : 'block';
      y.style.display = gy == null ? 'none' : 'block';
      if (gx != null) x.style.left = `${gx}px`;
      if (gy != null) y.style.top = `${gy}px`;
    },

    // --- snapping --------------------------------------------------------------------------

    /** Snap lines (stage px) from the stage and every other visible object; exclude: an element or a Set of them. */
    targets(exclude) {
      const xs = [0, W / 2, W], ys = [0, H / 2, H];
      const ex = exclude instanceof Set ? [...exclude] : exclude ? [exclude] : [];
      for (const o of this.objects()) {
        if (ex.some((e) => o === e || o.contains(e) || e.contains(o))) continue;
        const r = this.rectOf(o);
        xs.push(r.x, r.x + r.w / 2, r.x + r.w);
        ys.push(r.y, r.y + r.h / 2, r.y + r.h);
      }
      return { xs, ys };
    },
    /** The snap distance in stage px (opts.snap is screen px). */
    snapDist() { return this.opts.snap / this.geom().k; },
    /** Best offset bringing any of `edges` onto any of `lines`, within the snap distance. */
    nearest(edges, lines) {
      let best = null;
      const lim = this.snapDist();
      for (const e of edges) for (const l of lines) {
        const d = l - e;
        if (Math.abs(d) <= lim && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, line: l };
      }
      return best;
    },

    // --- pointer ------------------------------------------------------------------------

    inStage(e) {
      const p = this.toStage(e.clientX, e.clientY);
      return p.x >= 0 && p.y >= 0 && p.x <= W && p.y <= H;
    },

    onDown(e) {
      this.stopPreview();
      if (e.button !== 0 || this.suspended) return;
      const handle = e.target?.closest?.('.sage-canvas-overlay .sc-h, .sage-canvas-overlay .sc-end[data-h], .sage-canvas-overlay .sc-node, .sage-canvas-overlay .sc-ctl'), end = e.target?.closest?.('.sage-canvas-overlay .sc-end[data-end]');
      const rot = e.target?.closest?.('.sage-canvas-overlay .sc-rot');
      if (this.editing) {
        if (this.overText(this.editing.el, e.clientX, e.clientY)) return this.startTextDrag(e);
        this.commitText();
      }
      if (!handle && !end && !rot && !this.inStage(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.flushNudge();
      this.setHover(null);
      if (this.toolKind) return this.startDraw(e);
      if (handle?.classList.contains('sc-ctl') && this.nodes) return this.startCtlDrag(e, handle.dataset.c);
      if (handle?.classList.contains('sc-node') && this.nodes) return this.startNodeDrag(e, +handle.dataset.n);
      // the union handles scale the set; a lone x-group's scale its children too (one with an id:
      // a batch cannot carry addresses; an upright one: a turned one resizes alone, as before)
      const sel = this.sel && this.el(this.sel);
      const lone = sel && !this.set.length && sel.id && this.groupKids(sel).length && !this.tilted(sel);
      if (handle && sel && (this.set.length || lone)) return this.startDrag(e, sel, handle.dataset.h, { was: true, group: true });
      if (handle && this.sel) return this.startDrag(e, this.el(this.sel), handle.dataset.h, { was: true });
      if (end && this.sel) return this.startEndDrag(e, this.el(this.sel), end.dataset.end);
      if (rot && this.sel) return this.set.length ? this.startSetRotDrag(e, this.el(this.sel)) : this.startRotDrag(e, this.el(this.sel));
      const p = this.toStage(e.clientX, e.clientY), locked = this.bodyLocked(e, p);
      const left = !locked && this.scope && !this.pointInScope(p) ? this.exitScope() : null;
      const hit = locked ? { el: this.connector(), deeper: null, was: true } : this.pick(this.chainAt(p.x, p.y));
      const key = this.keyOf(hit.el);
      // (opts.build) Shift or Ctrl: a click toggles the object in the set; a drag selects and moves it
      const toggle = this.opts.build && (e.shiftKey || e.ctrlKey);
      // a press on a member of the set drags the whole set; so does Ctrl when it is noSnapKey
      // too (a click still toggles)
      const inSet = !!key && this.set.includes(this.memberOf(key));
      const group = inSet && (!toggle || (e.ctrlKey && this.opts.noSnapKey === 'ctrlKey'));
      if ((key !== this.sel || left) && !toggle && !group) this.select(key);
      if (hit.el) this.startDrag(e, hit.el, null, { ...hit, locked, toggle, group });
    },

    /**
     * True when a press at a stage point lands on the entered drawing: the topmost element there
     * that is in the drawing or paints is in the drawing (so a label above it, or a corner of a
     * rotated drawing's box, is outside).
     */
    pointInScope(p) {
      const s = this.scopeEl();
      if (!s) return false;
      const g = this.geom();
      const e = document.elementsFromPoint(g.x + p.x * g.k, g.y + p.y * g.k)
        .find((n) => this.stage.contains(n) && n !== this.stage && this.visible(n) && (s.contains(n) || this.paints(n)));
      return !!e && s.contains(e);
    },
    /** The chain a press at a stage point picks from: outside the scope, as if none were entered. */
    chainFor(p) {
      if (!this.scope || this.pointInScope(p)) return this.chainAt(p.x, p.y);
      const scope = this.scope;
      this.scope = null;
      try { return this.chainAt(p.x, p.y); } finally { this.scope = scope; }
    },

    /** opts.menu: a right-click on the stage selects what is under it, then asks the host for a menu. */
    onMenu(e) {
      if (!this.opts.build || !this.opts.menu || this.suspended || !this.inStage(e)) return;
      if (this.editing && this.overText(this.editing.el, e.clientX, e.clientY)) return; // the text's own menu
      e.preventDefault();
      e.stopPropagation();
      if (this.editing) this.commitText();
      this.flushNudge();
      const p = this.toStage(e.clientX, e.clientY);
      const key = this.keyOf(this.pick(this.chainAt(p.x, p.y)).el);
      if (key !== this.sel) this.select(key);
      this.post({ type: 'menu', id: key, x: round(p.x), y: round(p.y) });
    },

    /** True when building takes file drops and the drag carries files. */
    takesDrop(e) {
      return !!(this.opts.build && this.opts.drop && !this.suspended && [...(e.dataTransfer?.types || [])].includes('Files'));
    },

    onDragOver(e) {
      if (!this.takesDrop(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },

    /** opts.drop: the first image dropped (at most 20 MB) goes to the host as base64 at the drop point. */
    onDrop(e) {
      if (!this.takesDrop(e)) return;
      e.preventDefault();
      e.stopPropagation();
      // A drop off the stage (the letterbox) is still taken, so the browser never opens the file, but not posted.
      if (!this.inStage(e)) return;
      const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('image/'));
      if (!file || file.size > MAX_DROP_BYTES) return;
      const p = this.toStage(e.clientX, e.clientY);
      const reader = new FileReader();
      reader.onload = () => {
        if (!this.on) return;
        const data = String(reader.result).replace(/^data:[^,]*,/, '');
        this.post({ type: 'drop', name: file.name, mime: file.type, data, x: round(p.x), y: round(p.y) });
      };
      reader.onerror = reader.onabort = () => console.warn('SageCanvas: could not read the dropped file', file.name, reader.error);
      reader.readAsDataURL(file);
    },

    /** True when a client point lies on the edited element's box (a few px of slack). */
    overText(el, x, y) {
      const b = el.getBoundingClientRect(), pad = 4;
      return x >= b.left - pad && x <= b.right + pad && y >= b.top - pad && y <= b.bottom + pad;
    },

    /**
     * A press on the text being edited: the caret goes to the point, a drag extends the
     * selection, Shift extends the current one, a triple-click selects all of it (a
     * double-click selects the word, onDblClick). Done by hand rather than left to the browser,
     * because a transparent layer above the text (a full-stage background) would take the
     * press, and the browser would neither place the caret nor select.
     */
    startTextDrag(e) {
      e.preventDefault();
      e.stopPropagation();
      const el = this.editing.el, s = getSelection();
      if (document.activeElement !== el) el.focus({ preventScroll: true });
      if (e.detail >= 3) {
        const all = document.createRange();
        all.selectNodeContents(el);
        s?.removeAllRanges();
        s?.addRange(all);
        return;
      }
      const r = this.caretAt(e.clientX, e.clientY);
      if (!r || !s) return;
      if (e.shiftKey && s.rangeCount && el.contains(s.anchorNode)) s.extend(r.startContainer, r.startOffset);
      else { s.removeAllRanges(); s.addRange(r); }
      this.textDrag = { node: s.anchorNode, offset: s.anchorOffset };
    },

    startDrag(e, el, handle, { was = false, deeper = null, locked = false, toggle = false, group = false } = {}) {
      // a set drag moves every member by the same stage delta, each in its own CSS px
      const members = group ? (this.set.length ? this.set : [this.sel]).filter((id) => this.el(id)).map((id) => {
        const m = this.el(id);
        return { id, el: m, box: this.box(m), unit: this.unit(m), flow: this.inFlow(m), rect: this.rectOf(m), kids: this.groupKids(m) };
      }) : null;
      this.drag = {
        el, handle, x0: e.clientX, y0: e.clientY, moved: false, pointerId: e.pointerId, wasSelected: was, deeper, locked, toggle, members,
        box: this.box(el), rect: members ? this.unionRect(members.map((m) => m.el)) : this.rectOf(el), unit: this.unit(el),
        canMove: members ? members.every((m) => this.movable(m.el)) : this.movable(el), flow: this.inFlow(el),
        end: END_HANDLES.includes(handle) && wires.model(el) ? handle : null,
        svg: END_HANDLES.includes(handle) || members ? null : this.svgDragFrom(el, handle),
      };
      if (handle && this.drag.svg && handle.startsWith('end')) this.drag.ends = this.svgEnds(el);
      // a part's handles size its stage box, whose edges map to its attributes
      if (handle && this.drag.svg) { const R = this.drag.rect; Object.assign(this.drag, { box: { left: R.x, top: R.y, width: R.w, height: R.h }, unit: 1 }); }
      try { e.target.setPointerCapture?.(e.pointerId); } catch (err) { /* synthetic events */ }
    },

    /** A press on an end handle (`end` is 'from' or 'to'): a connector's (C5.5) or a free arrow's. */
    startEndDrag(e, el, end) {
      if (wires.model(el)) return this.startDrag(e, el, end, { was: true });
      const ends = this.arrowEnds(el);
      if (!ends) return;
      this.startDrag(e, el, null, { was: true });
      this.drag = { ...this.drag, end, ends };
    },

    /**
     * A press on the rotate handle: keeps the frame centre, the offset between the element's turn
     * on the stage and its own rotate key, and its style attribute for Escape.
     */
    startRotDrag(e, el) {
      const f = this.frameOf(el), own = turnDeg(getComputedStyle(el).rotate);
      this.startDrag(e, el, null, { was: true });
      this.drag = { ...this.drag, canMove: true, rot: { cx: f.cx, cy: f.cy, offset: f.angle - own, own, styles: [{ el, style: el.getAttribute('style') }] } };
    },
    /**
     * A press on a set's union rotate handle: keeps the union centre and, per member, its frame
     * centre, box, unit, flow, own rotate and style attribute.
     */
    startSetRotDrag(e, el) {
      const members = this.set.map((id) => ({ id, el: this.el(id) })).filter((m) => m.el).map((m) => {
        const f = this.frameOf(m.el);
        return { ...m, cx: f.cx, cy: f.cy, box: this.box(m.el), unit: this.unit(m.el), flow: this.inFlow(m.el), own: turnDeg(getComputedStyle(m.el).rotate) };
      });
      const frame = this.setFrame(members.map((m) => m.el));
      this.startDrag(e, el, null, { was: true });
      const styles = members.map((m) => ({ el: m.el, style: m.el.getAttribute('style') }));
      this.drag = { ...this.drag, canMove: true, rot: { cx: frame.cx, cy: frame.cy, offset: 0, own: 0, styles, set: { frame, members } } };
    },
    /** A rotate drag step: the angle from the frame centre to the pointer, snapped, previewed in el.style.rotate. */
    dragRot(d, mods, e) {
      const p = this.toStage(e.clientX, e.clientY), r = d.rot;
      const rotate = snapRotate((Math.atan2(p.x - r.cx, r.cy - p.y) * 180) / Math.PI - r.offset, mods);
      d.result = r.set ? { rotate, items: this.turnSet(r, rotate) } : { rotate };
      if (!r.set) d.el.style.rotate = `${rotate}deg`;
      this.hud(`${rotate}°`, e.clientX, e.clientY);
      this.update();
    },
    /**
     * Turns each member `delta` degrees about the union centre, previewed inline, and gives its
     * left, top and rotate. The centre after the turn alone is measured (a transform-origin off
     * the centre moves it), and the shift to the target is mapped into the parent's turned frame.
     */
    turnSet(r, delta) {
      const t = (delta * Math.PI) / 180, cos = Math.cos(t), sin = Math.sin(t);
      return r.set.members.map((m) => {
        const rotate = r2(normDeg(m.own + delta)), vx = m.cx - r.cx, vy = m.cy - r.cy;
        this.placeAt(m.el, m.box.left, m.box.top, m.flow);
        m.el.style.rotate = `${rotate}deg`;
        const f = this.rectOf(m.el), dx = r.cx + vx * cos - vy * sin - (f.x + f.w / 2), dy = r.cy + vx * sin + vy * cos - (f.y + f.h / 2);
        const p = (-this.angleOf(m.el.parentElement) * Math.PI) / 180, pc = Math.cos(p), ps = Math.sin(p);
        const left = round(m.box.left + (dx * pc - dy * ps) / m.unit) || 0, top = round(m.box.top + (dx * ps + dy * pc) / m.unit) || 0; // no -0
        this.placeAt(m.el, left, top, m.flow);
        return { left, top, rotate };
      });
    },
    /** A rotate drag's elements get their style attributes back exactly as they were. */
    restoreStyle(d) {
      d.rot.styles.forEach(({ el, style }) => (style == null ? el.removeAttribute('style') : el.setAttribute('style', style)));
    },
    /** The rotate to post for el ending at `rotate`: null at 0, unless a stylesheet turn would then show (0, kept inline). */
    rotValue(el, rotate) {
      if (rotate !== 0) return rotate;
      el.style.rotate = '';
      const keep = turnDeg(getComputedStyle(el).rotate) !== 0;
      if (keep) el.style.rotate = '0deg';
      return keep ? 0 : null;
    },
    /** Rotate release: nothing at the start angle; a set posts one rotateMany. */
    releaseRot(d, rotate, id) {
      if (rotate === normDeg(d.rot.own)) return this.restoreStyle(d);
      if (!d.rot.set) return this.post({ type: 'rotate', id, rotate: this.rotValue(d.el, rotate) });
      const items = d.rot.set.members.map((m, i) => {
        const it = d.result.items[i];
        return { id: m.id, left: it.left, top: it.top, rotate: this.rotValue(m.el, it.rotate), ...(m.flow ? { position: 'relative' } : {}) };
      });
      this.post({ type: 'rotateMany', items });
    },
    /** Escape during a rotate drag: the style attribute goes back exactly as it was. */
    cancelRot() {
      this.restoreStyle(this.drag);
      this.drag = null;
      this.hud(null);
      this.update();
    },

    onMove(e) {
      if (this.textDrag) {
        e.preventDefault();
        e.stopPropagation();
        const r = this.editing && this.caretAt(e.clientX, e.clientY), a = this.textDrag;
        if (r) getSelection()?.setBaseAndExtent(a.node, a.offset, r.startContainer, r.startOffset);
        return;
      }
      const d = this.drag;
      if (!d) { if (!this.suspended) this.hoverAt(e.clientX, e.clientY); return; }
      e.preventDefault();
      e.stopPropagation();
      if (d.draw) return this.moveDraw(d, e);
      if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_START) return;
      if (d.locked) return this.refuseBody(d);
      if (!d.canMove && !d.end) return;
      d.moved = true;
      if (d.end && !d.ends) return this.dragWireEnd(d, e);
      if (d.toggle && !d.members && (this.keyOf(d.el) !== this.sel || this.set.length)) this.select(this.keyOf(d.el));
      const k = this.geom().k;
      const dx = (e.clientX - d.x0) / k, dy = (e.clientY - d.y0) / k; // stage px
      const mods = { snap: !e[this.opts.noSnapKey], shift: e.shiftKey, alt: e.altKey };
      if (d.rot) return this.dragRot(d, mods, e);
      if (d.end) return this.dragEnd(d, dx, dy, mods, e);
      if (d.ctl) return this.dragCtl(d, dx, dy, mods, e);
      if (d.node != null) return this.dragNode(d, dx, dy, mods, e);
      if (d.svg && !d.handle) return this.dragSvg(d, dx, dy, mods, e);
      if (d.svg && d.handle.startsWith('end')) return this.endSvg(d, dx, dy, mods, e);
      if (d.svg) return this.resizeSvg(d, dx, dy, mods, e);
      const r = d.handle ? (d.members ? this.resizeSet(d, dx, dy, mods) : this.resizeTo(d, dx, dy, mods)) : this.moveTo(d, dx, dy, mods);
      d.result = r;
      if (r.sized) {
        r.sized.forEach((it) => { this.placeAt(it.el, it.left, it.top, it.flow); it.el.style.width = `${it.width}px`; it.el.style.height = `${it.height}px`; });
        this.hud(`W ${r.width}   H ${r.height}`, e.clientX, e.clientY);
        this.update();
        return;
      }
      if (r.items) {
        r.items.forEach((it, i) => this.placeAt(d.members[i].el, it.left, it.top, d.members[i].flow));
        this.hud(`X ${r.x}   Y ${r.y}`, e.clientX, e.clientY);
        this.update();
        return;
      }
      this.placeAt(d.el, r.left, r.top, d.flow);
      if (d.handle) { d.el.style.width = `${r.width}px`; d.el.style.height = `${r.height}px`; }
      this.hud(d.handle ? `W ${r.width}   H ${r.height}` : `X ${r.left}   Y ${r.top}`, e.clientX, e.clientY);
      this.update();
    },

    /**
     * A drawing part's handle drag: its sizing attributes follow (a circle always keeps its aspect),
     * or, for a part placed by its transform, a scale merges into it.
     */
    resizeSvg(d, dx, dy, mods, e) {
      const r = this.resizeTo(d, dx, dy, { ...mods, shift: mods.shift || 'r' in d.svg, exact: true });
      d.attrs = 'transform' in d.svg ? this.svgScaleAttrs(d.el, d.svg.transform, d.rect, r) : this.svgResizeAttrs(d.el, d.svg, d.rect, r);
      this.applySvgAttrs(d.el, d.attrs, d.svg);
      this.hud(`W ${round(r.width)}   H ${round(r.height)}`, e.clientX, e.clientY);
      this.update();
    },

    /** A line end handle's drag: that end follows the pointer; Shift keeps the line to 45 degree steps. */
    endSvg(d, dx, dy, mods, e) {
      const n = d.handle === 'end1' ? 1 : 2, p = d.ends[n - 1], o = d.ends[2 - n];
      if (mods.shift) {
        const vx = p.x + dx - o.x, vy = p.y + dy - o.y, len = Math.hypot(vx, vy);
        const t = Math.round(Math.atan2(vy, vx) / (Math.PI / 4)) * (Math.PI / 4);
        dx = o.x + len * Math.cos(t) - p.x; dy = o.y + len * Math.sin(t) - p.y;
      }
      d.attrs = this.svgEndAttrs(d.el, n, dx, dy, d.svg);
      this.applySvgAttrs(d.el, d.attrs, d.svg);
      this.hud(Object.entries(d.attrs).map(([a, v]) => `${a} ${v}`).join('   ') || null, e.clientX, e.clientY);
      this.update();
    },
    /** An endpoint drag step: the new ends, shown as a preview over the arrow (it changes on reload). */
    dragEnd(d, dx, dy, mods, e) {
      d.result = this.endTo(d, dx, dy, mods);
      const p = d.result[d.end];
      this.hud(`X ${round(p.x)}   Y ${round(p.y)}`, e.clientX, e.clientY);
      this.update();
    },
    /** The ends with d.end moved by (dx, dy) stage px: Shift turns it to 45 degree steps about the other end, else smart guides snap it. */
    endTo(d, dx, dy, { snap = true, shift = false } = {}) {
      const p0 = d.ends[d.end];
      let p = { x: p0.x + dx, y: p0.y + dy }, gx = null, gy = null;
      if (shift) p = snapAngle(d.ends[d.end === 'from' ? 'to' : 'from'], p);
      else if (snap) {
        const t = this.targets(d.el), sx = this.nearest([p.x], t.xs), sy = this.nearest([p.y], t.ys);
        if (sx) { p = { ...p, x: p.x + sx.d }; gx = sx.line; }
        if (sy) { p = { ...p, y: p.y + sy.d }; gy = sy.line; }
      }
      this.guides(gx, gy);
      return { ...d.ends, [d.end]: p };
    },
    /**
     * An endpoint drag ended: with opts.diagram, an end dropped over an element (the attach hit test
     * and anchor of C5.5) posts convert; else the arrow's new ends in the CSS px of its left and top
     * (stage px when nothing above it is scaled).
     */
    releaseEnd(d) {
      const { from, to, origin } = d.result, at = this.opts.diagram && this.endTarget(d.el, d.result[d.end]);
      if (at) return this.post({ type: 'convert', id: this.keyOf(d.el), end: d.end === 'from' ? 'tail' : 'head', ...at });
      const css = (p) => ({ x: r2(origin.x + (p.x - origin.sx) / origin.u), y: r2(origin.y + (p.y - origin.sy) / origin.u) });
      if (r2(from.x) === r2(to.x) && r2(from.y) === r2(to.y)) return; // a zero-length arrow is refused
      this.post({ type: 'arrow', id: this.keyOf(d.el), from: css(from), to: css(to) });
    },

    // --- connector ends (C5.5) ------------------------------------------------------------

    /** The selected element when it is a connector path, else null. */
    connector() { const el = this.el(this.sel); return wires.model(el) ? el : null; },
    /** A connector's ends in stage px: its d's first and last points (null when not rendered). */
    endPoints(path) {
      const len = path.getTotalLength();
      return { from: fromUser(path, path.getPointAtLength(0)), to: fromUser(path, path.getPointAtLength(len)) };
    },
    /** A selected connector's ends for its handles (not while editing text), else null. */
    connectorEnds(el) { return el && !this.editing && wires.model(el) ? this.endPoints(el) : null; },
    /**
     * True when a press at stage point p lands on the selected connector's stroke while both its
     * ends are attached and no object sits on top there (the wires layer is below the objects).
     */
    bodyLocked(e, p) {
      const path = this.connector(), m = path && wires.model(path), ctm = path?.getScreenCTM();
      if (!m?.from || !m.to || !ctm || this.chainAt(p.x, p.y).some((n) => n !== path)) return false;
      return path.isPointInStroke(new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse()));
    },
    /** A drag on a locked connector body: refused once it passes DRAG_START (a click still selects). */
    refuseBody(d) {
      this.drag = null;
      this.post({ type: 'refused', id: this.keyOf(d.el), reason: 'connector-attached' });
    },
    /**
     * What an end dropped at stage point p attaches to: the innermost object with a usable id there
     * and its anchor, or null. It looks beneath path (a free arrow is a stage object) and never picks
     * path's own containers.
     */
    endTarget(path, p) {
      const el = this.chainAt(p.x, p.y, path).findLast((n) => !n.contains(path) && WIRE_ID.test(n.id));
      return el ? { target: el.id, anchor: this.anchorAt(el, p) } : null;
    },
    /**
     * The named anchor of el within `near` stage px of p (ANCHOR_SNAP screen px by default), else p's
     * fraction of el's rest box ("0.25,0.5") rounded by `round`.
     */
    anchorAt(el, p, tol = ANCHOR_SNAP / this.geom().k, round = r2) {
      const near = Object.keys(ANCHORS).map((name) => { const q = wires.anchorPoint(el, name); return { name, far: Math.hypot(q.x - p.x, q.y - p.y) }; })
        .reduce((a, b) => (b.far < a.far ? b : a));
      if (near.far <= tol) return near.name;
      const b = wires.restBox(el), t = b.m.inverse().transformPoint(p);
      const f = (v, len) => round(len ? Math.min(1, Math.max(0, v / len)) : 0.5);
      return `${f(t.x, b.w)},${f(t.y, b.h)}`;
    },
    /**
     * A connector end's drag: it attaches over an object or is free at the pointer; the d and the heads follow.
     * The last attached end stays where it was over empty stage, so the path stays a connector.
     */
    dragWireEnd(d, e) {
      const path = d.el, p = this.toStage(e.clientX, e.clientY), pts = this.endPoints(path);
      const [a, b] = (d.end === 'from' ? [p, pts.to] : [pts.from, p]).map((q) => q && wires.toLayer(path, q));
      if (!a || !b) return;
      d.home ??= { target: path.getAttribute(`data-${d.end}`), anchor: path.getAttribute(`data-${d.end}-anchor`) };
      const last = !path.hasAttribute(`data-${d.end === 'from' ? 'to' : 'from'}`);
      const at = this.endTarget(path, p) ?? (last ? d.home : null), ends = { [`data-${d.end}`]: at?.target ?? null, [`data-${d.end}-anchor`]: at?.anchor ?? null };
      for (const [n, v] of Object.entries(ends)) { if (v === null) path.removeAttribute(n); else path.setAttribute(n, v); }
      path.setAttribute('d', `M ${a.x} ${a.y} L ${b.x} ${b.y}`); // the free end where routeOf reads it
      const route = wires.routeOf(path) ?? path.getAttribute('d');
      path.setAttribute('d', route);
      d.wire = { attrs: { d: route, ...ends }, heads: this.followHeads(path, route) };
      this.hud(at ? `${at.target}  ${at.anchor ?? 'auto'}` : null, e.clientX, e.clientY);
      this.update();
    },
    /** Redraws the heads (paths with a usable id and data-head-of the connector's id, at most WIRE_MAX_HEADS) on route; their {id, d}. */
    followHeads(path, route) {
      const heads = path.id ? [...document.querySelectorAll('path[data-head-of][id]')]
        .filter((h) => h.getAttribute('data-head-of') === path.id && WIRE_ID.test(h.id)).slice(0, WIRE_MAX_HEADS) : [];
      return heads.flatMap((h) => {
        const hd = wires.headPath(route, h.getAttribute('data-head') === 'from' ? 'from' : 'to');
        if (!hd) return [];
        h.setAttribute('d', hd);
        return [{ id: h.id, d: hd }];
      });
    },
    /**
     * The connector attributes that attach plain path `key` (an id or address) where it is drawn: each
     * end over an object takes it and the anchor its point is on (a named one within 0.5 stage px, else
     * a fraction to 4 places), so its route keeps d. Null for a connector or when no end is over one.
     */
    attachGuess(key) {
      const path = this.el(key);
      if (!(path instanceof SVGPathElement) || wires.model(path) || path.hasAttribute('data-head-of') || !path.getClientRects().length) return null;
      const pts = this.endPoints(path), attrs = {};
      for (const end of END_HANDLES) {
        const el = pts[end] && this.objectAt(path, pts[end]);
        if (el) Object.assign(attrs, { [`data-${end}`]: el.id, [`data-${end}-anchor`]: this.anchorAt(el, pts[end], 0.5, r4) });
      }
      return Object.keys(attrs).length && this.routeKeeps(path, attrs) ? attrs : null;
    },
    /** Whether path's straight route with attrs set draws its d to within 0.5 (so a curve or elbow is refused). */
    routeKeeps(path, attrs) {
      const d = path.getAttribute('d'), shape = (s) => ({ cmds: s.replace(/[^MLCZ]/gi, ''), nums: s.match(/-?[\d.]+(?:e-?\d+)?/gi)?.map(Number) ?? [] });
      const was = Object.keys(attrs).map((n) => [n, path.getAttribute(n)]);
      for (const [n, v] of Object.entries(attrs)) path.setAttribute(n, v);
      let route;
      try { route = wires.routeOf(path); } finally { for (const [n, v] of was) { if (v === null) path.removeAttribute(n); else path.setAttribute(n, v); } }
      const a = shape(d ?? ''), b = shape(route ?? '');
      return !!route && a.cmds.toUpperCase() === b.cmds.toUpperCase() && a.nums.length === b.nums.length && a.nums.every((v, i) => Math.abs(v - b.nums[i]) <= 0.5);
    },
    /** The innermost object with a usable id drawn at stage point p, leaving out path, what holds it, heads and connectors. */
    objectAt(path, p) {
      const g = this.geom();
      for (const e of document.elementsFromPoint(g.x + p.x * g.k, g.y + p.y * g.k)) {
        for (let n = e; n && n !== this.stage && this.stage.contains(n); n = n.parentElement) {
          if (!n.contains(path) && !n.hasAttribute('data-head-of') && !wires.model(n) && WIRE_ID.test(n.id) && this.selectable(n)) return n;
        }
      }
      return null;
    },
    /** The id or address of connector #id's head at end (data-head-of the id; data-head 'from', else 'to'), or null. */
    headKey(id, end) {
      const h = [...document.querySelectorAll('path[data-head-of]')]
        .find((n) => n.getAttribute('data-head-of') === id && (n.getAttribute('data-head') === 'from' ? 'from' : 'to') === end);
      return h ? this.keyOf(h) : null;
    },
    /**
     * A new head for connector #id's end: {parent, attrs} for insertSvgElement, with a free id, the
     * line's stroke colour as its fill and the head d on its d; null for no connector or a d headPath cannot read.
     */
    headInsert(id, end) {
      const path = document.getElementById(id), parent = path && this.keyOf(path.parentElement);
      if (!wires.model(path) || !parent) return null;
      let d;
      try { d = wires.headPath(path.getAttribute('d'), end); } catch { return null; }
      if (!d) return null;
      const base = `${id}-${end === 'from' ? 'tail' : 'head'}`;
      let hid = base;
      for (let i = 2; document.getElementById(hid); i++) hid = `${base}-${i}`;
      return { parent, attrs: { id: hid, d, fill: this.headFill(path), 'data-head-of': id, 'data-head': end } };
    },
    /**
     * A head's fill: the line's stroke as written (on it or the nearest svg ancestor) when core takes it
     * as paint (a var(--token), hex or currentColor), so a token follows the theme; else the computed hex.
     */
    headFill(path) {
      let n = path, src = '';
      for (; !src && n instanceof SVGElement; n = n.parentElement) src = (n.style.getPropertyValue('stroke') || n.getAttribute('stroke') || '').trim();
      if (/^var\(--[\w-]+\)$|^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$|^currentColor$/.test(src)) return src;
      const c = toHex(getComputedStyle(path).stroke);
      return /^#[0-9a-f]{6}$/i.test(c) ? c : 'currentColor';
    },
    /** Posts a dragged end's attach or detach: the connector's attrs and its heads' d. */
    dropEnd(d) {
      if (d.moved && d.wire) this.post({ type: 'wire', id: this.keyOf(d.el), end: d.end, ...d.wire });
      this.update();
    },

    /** A drawing part's drag: its placing attributes follow the pointer (shown now, posted on release). */
    dragSvg(d, dx, dy, mods, e) {
      const m = this.snapMove(d, dx, dy, mods);
      d.attrs = this.svgMoveAttrs(d.el, m.dx, m.dy, d.svg);
      if (d.attrs) this.applySvgAttrs(d.el, d.attrs, d.svg);
      this.hud(d.attrs ? Object.entries(d.attrs).map(([n, v]) => `${n} ${v}`).join('   ') : null, e.clientX, e.clientY);
      this.update();
    },

    /** Puts the element at left/top (CSS px); an object in the page flow becomes position:relative. */
    placeAt(el, left, top, flow) {
      if (flow) el.style.position = 'relative';
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    },

    /**
     * New left/top for a move by (dx, dy) stage px: Shift keeps to one axis; smart guides snap.
     * A set drag gives {items: [{id, left, top}], x, y}: the members, and the union box's position.
     */
    moveTo(d, dx, dy, mods) {
      const s = this.snapMove(d, dx, dy, mods), R = d.rect;
      if (d.members) {
        const items = d.members.map((m) => ({ id: m.id, left: round(m.box.left + s.dx / m.unit), top: round(m.box.top + s.dy / m.unit) }));
        return { items, x: round(R.x + s.dx), y: round(R.y + s.dy) };
      }
      return { left: round(d.box.left + s.dx / d.unit), top: round(d.box.top + s.dy / d.unit), width: round(d.box.width), height: round(d.box.height) };
    },

    /** The drag delta (stage px) after Shift and the smart guides, which it shows. */
    snapMove(d, dx, dy, { snap = true, shift = false } = {}) {
      const R = d.rect;
      if (shift) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
      let gx = null, gy = null;
      if (snap) {
        const t = this.targets(d.members ? new Set(d.members.map((m) => m.el)) : d.el);
        const sx = shift && !dx ? null : this.nearest([R.x + dx, R.x + dx + R.w / 2, R.x + dx + R.w], t.xs);
        const sy = shift && !dy ? null : this.nearest([R.y + dy, R.y + dy + R.h / 2, R.y + dy + R.h], t.ys);
        if (sx) { dx += sx.d; gx = sx.line; }
        if (sy) { dy += sy.d; gy = sy.line; }
      }
      this.guides(gx, gy);
      return { dx, dy };
    },

    /**
     * New box for dragging handle d.handle by (dx, dy) stage px; the opposite edges stay put
     * (Option: the centre stays put). A corner keeps the aspect ratio with Shift, and always
     * for an image. The moving edges snap to smart guides. exact: the box is not rounded to whole px.
     */
    resizeTo(d, dx, dy, { snap = true, shift = false, alt = false, exact = false } = {}) {
      const u = d.unit, b = d.box, R = d.rect, h = d.handle;
      const t = snap ? this.targets(d.el) : null;
      let gx = null, gy = null;
      const sx = h.includes('w') ? -1 : h.includes('e') ? 1 : 0, sy = h.includes('n') ? -1 : h.includes('s') ? 1 : 0;
      // the moving edge's stage position, snapped: the delta to use
      const snapEdge = (delta, edge0, lines, set) => {
        if (!t) return delta;
        const s = this.nearest([edge0 + delta], lines);
        if (s) { set(s.line); return delta + s.d; }
        return delta;
      };
      if (sx) dx = snapEdge(dx, sx < 0 ? R.x : R.x + R.w, t?.xs, (l) => (gx = l));
      if (sy) dy = snapEdge(dy, sy < 0 ? R.y : R.y + R.h, t?.ys, (l) => (gy = l));
      const f = alt ? 2 : 1; // about the centre, both sides move
      let w = Math.max(1, b.width + (sx * dx * f) / u), hh = Math.max(1, b.height + (sy * dy * f) / u);
      const aspect = sx && sy && (shift || d.el.tagName === 'IMG') && b.width > 0 && b.height > 0;
      if (aspect) {
        const ratio = b.width / b.height;
        // the edge that moved further sets the size; the other follows (its guide no longer holds)
        if (Math.abs(w / b.width - 1) >= Math.abs(hh / b.height - 1)) { hh = w / ratio; gy = null; } else { w = hh * ratio; gx = null; }
      }
      let left, top;
      if (alt) { left = b.left + (b.width - w) / 2; top = b.top + (b.height - hh) / 2; } else {
        left = sx < 0 ? b.left + b.width - w : b.left;
        top = sy < 0 ? b.top + b.height - hh : b.top;
      }
      if (!sx) { w = b.width; left = b.left; }
      if (!sy) { hh = b.height; top = b.top; }
      this.guides(gx, gy);
      if (exact) return { left, top, width: w, height: hh };
      left = round(left); top = round(top);
      return { left, top, width: Math.max(1, round(left + w) - left), height: Math.max(1, round(top + hh) - top) };
    },

    /**
     * (opts.build) A union handle drag: the union box resizes as one box (resizeTo), and each
     * member's box scales with it about the anchor; an x-group's children scale in its own px.
     * Gives {sized: [{el, flow, left, top, width, height}], width, height} (the union's size).
     */
    resizeSet(d, dx, dy, mods) {
      const R = d.rect, els = new Set(d.members.map((m) => m.el));
      // the rounded union box: resizeTo rounds its result, so an untouched axis maps onto itself
      const B = { left: round(R.x), top: round(R.y), width: Math.max(1, round(R.x + R.w) - round(R.x)), height: Math.max(1, round(R.y + R.h) - round(R.y)) };
      // an image keeps its aspect alone, so a set or group holding one does too
      const img = d.members.some((m) => m.el.tagName === 'IMG' || m.kids.some((c) => c.el.tagName === 'IMG'));
      const u = this.resizeTo({ ...d, el: els, box: B, unit: 1 }, dx, dy, { ...mods, shift: mods.shift || img });
      const fx = u.width / B.width, fy = u.height / B.height;
      const scaled = (b, left, top) => ({ left: round(left), top: round(top), width: Math.max(1, round(b.width * fx)), height: Math.max(1, round(b.height * fy)) });
      const sized = d.members.flatMap((m) => {
        const x = u.left + (m.rect.x - B.left) * fx, y = u.top + (m.rect.y - B.top) * fy;
        const own = { el: m.el, flow: m.flow, ...scaled(m.box, m.box.left + (x - m.rect.x) / m.unit, m.box.top + (y - m.rect.y) / m.unit) };
        return [own, ...m.kids.map((c) => ({ el: c.el, flow: c.flow, ...scaled(c.box, c.box.left * fx, c.box.top * fy) }))];
      });
      return { sized, width: u.width, height: u.height };
    },

    onUp(e) {
      if (this.textDrag) {
        e.preventDefault();
        e.stopPropagation();
        this.textDrag = null;
        return;
      }
      const d = this.drag;
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      this.drag = null;
      this.guides(null, null);
      this.hud(null);
      if (d.draw) return this.endDraw(d);
      if (d.end && !d.ends) return this.dropEnd(d);
      if (d.svg && d.moved) {
        if (d.attrs && this.svgMoved(d.attrs)) this.postSvg(d.el, d.attrs);
        else this.applySvgAttrs(d.el, {}, d.svg); // a drag that could not move puts the part back
        this.update();
        return;
      }
      if (!d.moved || !d.result) {
        // A click on the selected object goes one level deeper toward the pointer; on the
        // deepest, a text object takes the caret there (Keynote).
        if (d.toggle) this.toggle(this.keyOf(d.el));
        else if (d.members && !d.handle) this.select(this.memberOf(this.keyOf(d.el))); // a click on a member selects just it
        else if (!d.handle && !d.end && !d.rot && d.wasSelected && !d.moved) {
          if (d.deeper) this.select(this.keyOf(d.deeper));
          else if (this.editable(d.el)) this.beginText(this.keyOf(d.el), { x: e.clientX, y: e.clientY });
        }
        this.update();
        return;
      }
      const r = d.result, id = this.keyOf(d.el), pos = d.flow ? { position: 'relative' } : {};
      if (d.rot) this.releaseRot(d, r.rotate, id);
      else if (d.end) this.releaseEnd(d);
      else if (r.items) this.postMoves(d.members, r.items, true);
      else if (r.sized) this.post({ type: 'resizeMany', items: r.sized.map((it) => ({ id: this.keyOf(it.el), left: it.left, top: it.top, width: it.width, height: it.height, ...(it.flow ? { position: 'relative' } : {}) })) });
      else if (d.handle) this.post({ type: 'resize', id, left: r.left, top: r.top, width: r.width, height: r.height, ...pos });
      else if (r.left !== round(d.box.left) || r.top !== round(d.box.top)) this.post({ type: 'move', id, left: r.left, top: r.top, ...pos });
      this.update();
    },

    onClick(e) {
      // The engine advances on a stage click; while paused a click only selects.
      if (this.suspended || this.editing?.el.contains(e.target)) return;
      if (this.inStage(e) || e.target?.closest?.('.sage-canvas-overlay')) { e.preventDefault(); e.stopPropagation(); }
    },

    /** A double-click goes straight to the deepest text under the pointer, with the word selected. */
    onDblClick(e) {
      if (this.suspended || !this.inStage(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.editing) { this.selectWordAt(e.clientX, e.clientY); return; }
      const p = this.toStage(e.clientX, e.clientY);
      if (this.nodes && (e.target?.closest?.('.sage-canvas-overlay .sc-node') || this.splitAt(p))) return;
      if (this.sel && this.chainAt(p.x, p.y).at(-1) === this.el(this.sel) && this.enterNodes()) return;
      if (this.diveAt(p)) return;
      const chain = this.chainAt(p.x, p.y);
      if (!chain.length) return;
      const el = [...chain].reverse().find((n) => this.editable(n)) || chain[chain.length - 1];
      const id = this.keyOf(el);
      if (id !== this.sel) this.select(id);
      if (this.beginText(id, { x: e.clientX, y: e.clientY })) this.selectWordAt(e.clientX, e.clientY);
    },

    /**
     * Under opts.diagram a double-click on a drawing enters it (or, inside one, stays) and selects
     * the deepest part under the pointer. True when it did.
     */
    diveAt(p) {
      if (!this.opts.diagram) return false;
      if (!this.scope || !this.pointInScope(p)) {
        const svg = this.drawingAt(p);
        if (!svg || !this.enterDiagram(this.keyOf(svg))) return false;
      }
      const chain = this.chainAt(p.x, p.y);
      this.select(chain.length ? this.keyOf(chain[chain.length - 1]) : null);
      return true;
    },

    /** The outermost svg of the topmost drawn element at a stage point, or null. */
    drawingAt(p) {
      const g = this.geom();
      const e = document.elementsFromPoint(g.x + p.x * g.k, g.y + p.y * g.k)
        .find((n) => this.stage.contains(n) && n !== this.stage && this.visible(n) && this.paints(n));
      let svg = e?.closest('svg') || null;
      while (svg?.parentElement?.closest('svg')) svg = svg.parentElement.closest('svg');
      return svg;
    },

    selectWordAt(x, y) {
      const s = getSelection(), r = this.caretAt(x, y);
      if (!s || !r) return;
      s.removeAllRanges();
      s.addRange(r);
      s.modify?.('move', 'backward', 'word');
      s.modify?.('extend', 'forward', 'word');
    },

    /** A collapsed range at a client point inside the edited element, or null. */
    caretAt(x, y) {
      const el = this.editing?.el;
      if (!el) return null;
      const r = document.caretRangeFromPoint?.(x, y);
      if (r && el.contains(r.startContainer)) return r;
      // Something transparent lies on top (a full-stage background, the overlay): find the
      // character under the point, or the nearest one, in the element's own text.
      let best = null;
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const probe = document.createRange();
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        for (let i = 0; i < t.data.length; i++) {
          probe.setStart(t, i); probe.setEnd(t, i + 1);
          const b = probe.getBoundingClientRect();
          if (!b.width && !b.height) continue;
          const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
          const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
          const d = dy * 1000 + dx; // same line first
          if (!best || d < best.d) best = { d, t, i: x > (b.left + b.right) / 2 ? i + 1 : i };
          if (!d) break;
        }
        if (best && !best.d) break;
      }
      if (!best) return null;
      const out = document.createRange();
      out.setStart(best.t, best.i);
      out.collapse(true);
      return out;
    },

    // --- draw-to-place tool -------------------------------------------------------------

    /** Arms a draw-to-place kind (text, box, ellipse, image, or arrow, which uses endpointDrag), or disarms with null. */
    setTool(kind) {
      if (kind != null && !TOOL_KINDS.has(kind)) throw new Error(`setTool: unknown kind ${kind}`);
      if (!this.on) return;
      if (kind) this.leaveText();
      if (this.drag?.draw) { this.drag = null; this.guides(null, null); this.hud(null); this.drawBox(null); this.drawLine(null); }
      this.toolKind = kind ?? null;
      this.film.classList.toggle('sc-tool', !!kind);
      this.setHover(null);
    },
    tool() { return this.toolKind; },

    /** The id of the topmost visible scene containing a stage point, else null. */
    rootAt(p) {
      const scenes = [...this.stage.querySelectorAll('.scene[id]')].reverse();
      const inside = (s) => { const r = this.rectOf(s); return p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h; };
      return scenes.find((s) => this.visible(s) && inside(s))?.id ?? null;
    },

    /** A stage point with each axis snapped to the nearest smart guide (unless `snap` is off). */
    snapPoint(p, snap) {
      const t = snap ? this.targets(null) : null;
      const sx = t && this.nearest([p.x], t.xs), sy = t && this.nearest([p.y], t.ys);
      return { x: sx ? sx.line : p.x, y: sy ? sy.line : p.y, gx: sx ? sx.line : null, gy: sy ? sy.line : null };
    },

    startDraw(e) {
      if (this.toolKind === 'connect') return this.endpointDrag(e, (d) => this.placeConnect(d));
      if (LINE_KINDS.has(this.toolKind)) return this.endpointDrag(e, (d) => this.placeLine(d));
      const d = this.pressDraw(e);
      this.drag = { ...d, result: { left: round(d.a.x), top: round(d.a.y), width: 0, height: 0 } };
    },

    /** The drag state a draw press starts (its snapped point a in stage px); captures the pointer. */
    pressDraw(e) {
      const p = this.toStage(e.clientX, e.clientY), a = this.snapPoint(p, !e[this.opts.noSnapKey]);
      try { e.target.setPointerCapture?.(e.pointerId); } catch (err) { /* synthetic events */ }
      return { draw: true, kind: this.toolKind, root: this.rootAt(p), a, x0: e.clientX, y0: e.clientY, moved: false };
    },

    /** The drawn box (stage px) from press corner a to pointer b: Shift squares it, Alt centres it on a. */
    drawRect(a, b, { shift = false, alt = false } = {}) {
      let dx = b.x - a.x, dy = b.y - a.y, gx = b.gx, gy = b.gy;
      if (shift) {
        const s = Math.max(Math.abs(dx), Math.abs(dy));
        if (Math.abs(dx) !== s) gx = null; else if (Math.abs(dy) !== s) gy = null;
        dx = Math.sign(dx || 1) * s; dy = Math.sign(dy || 1) * s;
      }
      const f = alt ? 2 : 1, w = Math.abs(dx) * f, h = Math.abs(dy) * f;
      const left = round(alt ? a.x - w / 2 : Math.min(a.x, a.x + dx)), top = round(alt ? a.y - h / 2 : Math.min(a.y, a.y + dy));
      return { box: { left, top, width: round(left + w) - left, height: round(top + h) - top }, gx, gy };
    },

    moveDraw(d, e) {
      if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_START) return;
      d.moved = true;
      if (d.done) return this.moveLine(d, e);
      const b = this.snapPoint(this.toStage(e.clientX, e.clientY), !e[this.opts.noSnapKey]);
      const r = this.drawRect(d.a, b, { shift: e.shiftKey, alt: e.altKey });
      d.result = r.box;
      this.guides(r.gx, r.gy);
      this.drawBox(r.box);
      this.hud(`W ${r.box.width}   H ${r.box.height}`, e.clientX, e.clientY);
    },

    /** Shows the box being drawn (stage px), or hides it. */
    drawBox(b) {
      const n = this.overlay?.querySelector('.sc-draw');
      if (!n) return;
      if (!b) { n.style.display = 'none'; return; }
      Object.assign(n.style, { display: 'block', left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
    },

    /**
     * Starts an endpoint drag: the press (snapped) is the tail a, the drag moves the head b, and
     * the release calls done(d) with d.root, d.a and d.b in stage px after disarming the tool.
     */
    endpointDrag(e, done) {
      const d = this.pressDraw(e);
      this.drag = { ...d, done, b: d.a };
    },

    /** Head b turned about tail a to the nearest LINE_ANGLE_STEP degree step, keeping its length. */
    stepHead(a, b) {
      const len = Math.hypot(b.x - a.x, b.y - a.y), step = (LINE_ANGLE_STEP * Math.PI) / 180;
      const t = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / step) * step;
      return { x: a.x + len * Math.cos(t), y: a.y + len * Math.sin(t), gx: null, gy: null };
    },

    moveLine(d, e) {
      const p = this.toStage(e.clientX, e.clientY);
      const b = e.shiftKey ? this.stepHead(d.a, p) : this.snapPoint(p, !e[this.opts.noSnapKey]);
      d.b = b;
      if (d.kind === 'connect') this.setHover(this.connectTarget(b)?.id ?? null); // the target under the drawn head
      this.guides(b.gx, b.gy);
      this.drawLine(d.a, b);
      const len = Math.hypot(b.x - d.a.x, b.y - d.a.y), deg = (Math.atan2(b.y - d.a.y, b.x - d.a.x) * 180) / Math.PI;
      this.hud(`L ${round(len)}   ${round(deg) || 0}\u00b0`, e.clientX, e.clientY);
    },

    /** Shows the line being drawn from a to b (stage px), or hides it with null. */
    drawLine(a, b) {
      const n = this.overlay?.querySelector('.sc-line');
      if (!n) return;
      n.style.display = a ? 'block' : 'none';
      if (!a) return;
      const l = n.querySelector('line');
      for (const [k, v] of Object.entries({ x1: a.x, y1: a.y, x2: b.x, y2: b.y })) l.setAttribute(k, String(v));
    },

    placeLine(d) {
      const { a, b } = d;
      this.post({ type: 'place', tool: d.kind, root: d.root, x1: r2(a.x), y1: r2(a.y), x2: r2(b.x), y2: r2(b.y) });
    },

    /** The element with an id a connector end at a stage point attaches to (the outermost under it), else null. */
    connectTarget(p) {
      return this.chainFor(p).find((n) => n.id) ?? null;
    },

    /** A connect draw ended: an end on an element posts connect (straight, head at the release); none posts the arrow's place. */
    placeConnect(d) {
      const [from, to] = [d.a, d.b].map((p) => this.connectTarget(p));
      if (!from && !to) return this.placeLine({ ...d, kind: 'arrow' });
      if (from === to) return this.post({ type: 'refused', id: from.id, reason: 'same-target' });
      const bad = [from, to].find((n) => n && !CONNECT_ID.test(n.id)); // the host drops ids it cannot resolve
      if (bad) return this.post({ type: 'refused', id: bad.id, reason: 'bad-id' });
      const free = (q) => ({ free: { x: r2(q.x), y: r2(q.y) } });
      const [a, b] = wires.endPoints([from ? { el: from } : free(d.a), to ? { el: to } : free(d.b)]);
      const ids = { ...(from ? { from: from.id } : {}), ...(to ? { to: to.id } : {}) };
      const anchors = Object.fromEntries(Object.keys(ids).map((k) => [k, 'auto']));
      this.post({ type: 'connect', root: d.root, ...ids, anchors, d: dOf(ROUTES.straight(a, b)), heads: ['to'] });
    },

    endDraw(d) {
      this.drawBox(null);
      this.drawLine(null);
      this.setTool(null);
      if (!d.root) return this.post({ type: 'refused', id: null, reason: 'no-scene' });
      if (d.done) return d.done(d);
      const b = d.result, flat = !b.width || !b.height;
      this.post({ type: 'place', tool: d.kind, root: d.root, box: flat ? { left: round(d.a.x), top: round(d.a.y), width: 0, height: 0 } : b });
    },

    // --- node mode (C2.12) -------------------------------------------------------------------

    /** The attribute (d or points) whose vertices a drawing part's node mode edits, or null. */
    nodeAttr(el) {
      const a = this.opts.diagram && el instanceof SVGElement && NODE_ATTR[el.tagName.toLowerCase()];
      const m = a && el.hasAttribute(a) && el.getScreenCTM?.();
      if (!m || !(m.a * m.d - m.b * m.c)) return null;
      try { return PATHD.nodes(el.getAttribute(a), a).length ? a : null; } catch (err) { return null; }
    },
    /** Enters node mode on the selected path, polyline or polygon. True when it is (or already was) on. */
    enterNodes() {
      const el = this.el(this.sel), attr = !this.editing && this.nodeAttr(el);
      if (!attr) return false;
      if (this.nodes?.key !== this.sel) this.nodes = { key: this.sel, attr, sel: null };
      this.update();
      return true;
    },
    /** (opts.reportNodes) Posts node mode's state when it changed since the last post. */
    reportNodes(el) {
      const n = el ? this.nodes : null;
      let vs = [];
      try { vs = n ? PATHD.nodes(el.getAttribute(n.attr), n.attr) : []; } catch (err) { /* a value the model cannot read: no vertices */ }
      const v = n?.sel != null ? vs[n.sel] : null;
      const m = n ? { type: 'nodes', id: this.keyOf(el), active: true, count: vs.length, selected: v ? { index: n.sel, x: r2(v.x), y: r2(v.y) } : null }
        : { type: 'nodes', active: false };
      const sig = JSON.stringify(m);
      if (sig === (this._nodesSig ?? JSON.stringify({ type: 'nodes', active: false }))) return;
      this._nodesSig = sig;
      this.post(m);
    },
    exitNodes() {
      this.flushNudge();
      this.nodes = null;
      this.update();
    },
    /** The selected part's vertices in stage px, through its screen matrix (so its transform counts). */
    nodePoints(el) {
      const m = el.getScreenCTM(), a = this.nodes.attr;
      if (!m || !el.hasAttribute(a)) return [];
      try {
        return PATHD.nodes(el.getAttribute(a), a).map((v) => this.userToStage(m, v));
      } catch (err) { return []; } // the host wrote a value the model cannot read
    },
    userToStage(m, v) { const c = new DOMPoint(v.x, v.y).matrixTransform(m); return this.toStage(c.x, c.y); },
    /** The pressed vertex's in and out handles ({in, out}, each a stage point or null), S and T ones too.
     *  One on top of its vertex is null (unless it is being dragged), so it does not catch the vertex's presses. */
    ctlPoints(el) {
      const m = el.getScreenCTM(), a = this.nodes.attr, lim = CTL_HIDE / this.geom().k;
      try {
        const v = m && PATHD.handles(el.getAttribute(a), a)[this.nodes.sel], at = v && this.userToStage(m, v);
        const show = (c, w) => {
          const q = c && this.userToStage(m, c);
          return q && (this.drag?.ctl === w || Math.hypot(q.x - at.x, q.y - at.y) >= lim) ? q : null;
        };
        return v ? { in: show(v.in, 'in'), out: show(v.out, 'out') } : {};
      } catch (err) { return {}; }
    },
    /** Shows a handle on each point, reusing the ones there (a dragged handle keeps its capture). */
    placeNodes(box, pts) {
      while (box.children.length > pts.length) box.lastChild.remove();
      while (box.children.length < pts.length) box.insertAdjacentHTML('beforeend', `<div class="sc-node" data-n="${box.children.length}"></div>`);
      pts.forEach((q, i) => {
        const h = box.children[i];
        Object.assign(h.style, { display: 'block', left: `${q.x}px`, top: `${q.y}px` });
        h.classList.toggle('sc-on', this.nodes.sel === i);
      });
    },
    /** The d or points text `from` with vertex n moved by (dx, dy) stage px, at the source precision. */
    nodeText(el, from, n, dx, dy, a) {
      const q = this.userMove(el, PATHD.nodes(from, a)[n], dx, dy);
      return PATHD.setNode(from, n, q.x, q.y, a);
    },
    /** User point v moved by (dx, dy) stage px through el's screen matrix, at the source precision. */
    userMove(el, v, dx, dy) {
      const inv = el.getScreenCTM().inverse(), k = this.geom().k, dp = this.svgDp(inv, k);
      const u = (x, y) => Number((x + Number(y.toFixed(dp))).toFixed(6));
      return { x: u(v.x, (inv.a * dx + inv.c * dy) * k), y: u(v.y, (inv.b * dx + inv.d * dy) * k) };
    },
    /** A press on vertex n's handle: it becomes the nudged vertex, and a drag moves it. */
    startNodeDrag(e, n) {
      const el = this.el(this.sel), a = this.nodes.attr, pts = this.nodePoints(el);
      if (!pts[n]) return;
      this.nodes = { ...this.nodes, sel: n };
      this.startDrag(e, el, null, { was: true });
      Object.assign(this.drag, { node: n, attr: a, pts, canMove: true, svg: { [a]: el.getAttribute(a) } });
      this.update();
    },
    /** A vertex drag: Shift keeps it on the shared angle step, else it snaps onto another vertex. */
    dragNode(d, dx, dy, mods, e) {
      const o = d.pts[d.node], p = { x: o.x + dx, y: o.y + dy }, lim = NODE_SNAP / this.geom().k;
      const near = mods.snap && !mods.shift && d.pts.filter((q, i) => i !== d.node && Math.hypot(q.x - p.x, q.y - p.y) <= lim)
        .sort((q, r) => Math.hypot(q.x - p.x, q.y - p.y) - Math.hypot(r.x - p.x, r.y - p.y))[0];
      const q = mods.shift ? this.stepHead(o, p) : near || p, a = d.attr, from = d.svg[a];
      this.guides(near ? near.x : null, near ? near.y : null);
      this.nodeSet(d, this.nodeText(d.el, from, d.node, q.x - o.x, q.y - o.y, a), q, e);
    },
    /** Writes a node drag's new d or points text, kept in d.attrs for the release. */
    nodeSet(d, text, q, e) {
      d.attrs = text === d.svg[d.attr] ? {} : { [d.attr]: text };
      d.el.setAttribute(d.attr, text);
      this.hud(`X ${round(q.x)}   Y ${round(q.y)}`, e.clientX, e.clientY);
      this.update();
    },
    /** Writes the d or points edit() gives as one svg message, with sel(text) the nudged vertex;
     *  an edit that throws a reason posts refused instead. */
    applyNodeEdit(el, a, edit, sel) {
      let text;
      try { text = edit(); } catch (err) { // a reason is a refusal; else the host rewrote the value under a stale vertex
        if (err.reason) this.post({ type: 'refused', id: this.keyOf(el), reason: err.reason });
        else { this.nodes = { ...this.nodes, sel: null }; this.update(); }
        return true;
      }
      el.setAttribute(a, text);
      this.nodes = { ...this.nodes, sel: sel(text) };
      this.postSvg(el, { [a]: text });
      this.update();
      return true;
    },
    /** A double-click near a segment of the part in node mode splits it there. True when it did or was refused. */
    splitAt(p) {
      const el = this.el(this.sel), a = this.nodes.attr, from = el.getAttribute(a), m = el.getScreenCTM();
      const closed = el.localName === 'polygon';
      if (this.drag || !m) return false;
      let sm;
      try { sm = PATHD.sampler(from, a, closed); } catch (err) { return false; } // the host wrote a value the model cannot read
      const k = this.geom().k, dist = (seg, t) => {
        const q = sm.at(seg, t), c = q && new DOMPoint(q.x, q.y).matrixTransform(m), s = c && this.toStage(c.x, c.y);
        return s ? Math.hypot(s.x - p.x, s.y - p.y) : Infinity;
      };
      if (Array.from({ length: sm.count }, (_, seg) => [dist(seg, 0), dist(seg, 1)]).flat().some((d) => d < NODE_SNAP / k)) return true; // on a vertex
      let best = { d: NODE_SNAP / k, seg: -1, t: 0 };
      for (let seg = 0; seg < sm.count; seg++) {
        for (let i = 1; i < SPLIT_STEPS; i++) { const d = dist(seg, i / SPLIT_STEPS); if (d < best.d) best = { d, seg, t: i / SPLIT_STEPS }; }
      }
      for (let h = 1 / SPLIT_STEPS; h > 1e-4; h /= 2) { // refine about the best sample
        for (const t of [best.t - h, best.t + h]) { const d = t > 0 && t < 1 ? dist(best.seg, t) : Infinity; if (d < best.d) best = { ...best, d, t }; }
      }
      if (best.seg < 0) return false;
      const dp = this.svgDp(m.inverse(), k);
      return this.applyNodeEdit(el, a, () => PATHD.split(from, a, best.seg, best.t, dp, closed),
        (text) => PATHD.nodes(text, a).findIndex((v) => v.seg === best.seg));
    },
    /** Delete or Backspace in node mode removes the selected vertex (else nothing); never the part. */
    removeNode() {
      const el = this.el(this.sel), { attr: a, sel: n } = this.nodes;
      if (this.drag || n == null) return true;
      this.flushNudge();
      const m = el.getScreenCTM(), dp = m ? this.svgDp(m.inverse(), this.geom().k) : undefined;
      return this.applyNodeEdit(el, a, () => PATHD.remove(el.getAttribute(a), a, n, dp), () => null);
    },
    /** A press on the pressed vertex's in or out handle (C2.13). */
    startCtlDrag(e, which) {
      const el = this.el(this.sel), a = this.nodes.attr, c = this.ctlPoints(el)[which];
      if (!c) return;
      this.startDrag(e, el, null, { was: true });
      Object.assign(this.drag, { ctl: which, node: this.nodes.sel, attr: a, c, canMove: true, svg: { [a]: el.getAttribute(a) } });
    },
    /** A handle drag: the opposite handle stays collinear with it unless Alt is held. */
    dragCtl(d, dx, dy, mods, e) {
      const from = d.svg[d.attr], u = this.userMove(d.el, PATHD.handles(from, d.attr)[d.node][d.ctl], dx, dy);
      const dp = this.svgDp(d.el.getScreenCTM().inverse(), this.geom().k);
      this.nodeSet(d, PATHD.setHandle(from, d.node, d.ctl, u.x, u.y, d.attr, !mods.alt, dp), { x: d.c.x + dx, y: d.c.y + dy }, e);
    },
    /** Moves the nudged vertex by (dx, dy) stage px now; one svg message once the keys settle. */
    nudgeNode(dx, dy) {
      const el = this.el(this.sel), a = this.nodes.attr, i = this.nodes.sel;
      const n = this.nudge?.el === el && this.nudge.node === i ? this.nudge : { el, node: i, svg: { [a]: el.getAttribute(a) }, dx: 0, dy: 0 };
      try { if (!PATHD.nodes(n.svg[a], a)[i]) throw new RangeError('no vertex'); } catch (err) { // the host rewrote the value
        this.nodes = { ...this.nodes, sel: null };
        return this.update();
      }
      n.dx += dx; n.dy += dy;
      const text = this.nodeText(el, n.svg[a], i, n.dx, n.dy, a);
      n.attrs = text === n.svg[a] ? {} : { [a]: text };
      el.setAttribute(a, text);
      clearTimeout(n.timer);
      n.timer = setTimeout(() => this.flushNudge(), this.opts.nudgeDelay);
      this.nudge = n;
      this.update();
    },

    // --- keyboard -------------------------------------------------------------------------

    onKey(e) {
      this.stopPreview();
      if (this.suspended) return;
      if (e.metaKey || e.ctrlKey) {
        // Cmd-B/I/U format the text (the selected range while editing, else the whole object).
        const cmd = !e.altKey && !e.shiftKey && { b: 'bold', i: 'italic', u: 'underline' }[e.key.toLowerCase()];
        if (cmd && this.sel && this.editable(this.el(this.sel))) { e.preventDefault(); e.stopImmediatePropagation(); this.format(cmd); }
        return; // other app shortcuts
      }
      if (e.repeat && this.opts.build && !this.editing && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); return; } // one delete per press
      if (this.key(e.key, { shift: e.shiftKey, alt: e.altKey })) { e.preventDefault(); e.stopImmediatePropagation(); return; }
      if (this.editing || e.key.length !== 1) return;
      // Typing with a text object selected starts editing it with that character (not Space: play).
      const el = this.el(this.sel);
      if (e.key !== ' ' && el && this.editable(el) && !e.altKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (this.beginText(this.sel, 'end')) document.execCommand('insertText', false, e.key);
        return;
      }
      // Keep the engine's letter keys (E, N, F, H, T, ...) off while editing is possible.
      if (e.key !== ' ') e.stopImmediatePropagation();
    },

    /** Handles a key (from the page, or forwarded by the host). Returns true when handled. */
    key(name, { shift = false } = {}) {
      this.stopPreview(); // a key forwarded by the host stops a preview too
      if (!this.on || this.suspended) return false;
      if (this.drag?.rot) { if (name === 'Escape') this.cancelRot(); return true; } // keys wait for the rotate drag
      if (this.toolKind && name === 'Escape') { this.setTool(null); this.post({ type: 'tool', tool: null }); return true; }
      if (this.editing) {
        if (name === 'Escape') { this.commitText(); return true; }
        if (name === 'Enter' && !shift) { this.commitText(); return true; }
        if (name === 'Enter' && shift) { document.execCommand('insertLineBreak'); return true; }
        if (name === 'Tab') { this.commitText(); return this.key('Tab', { shift }); }
        if (name === 'ArrowLeft' || name === 'ArrowRight') {
          getSelection()?.modify?.(shift ? 'extend' : 'move', name === 'ArrowLeft' ? 'backward' : 'forward', 'character');
          return true;
        }
        return false;
      }
      // node mode takes Escape and Enter before any scope handling does
      if (name === 'Escape' && this.nodes) { if (!this.drag) this.exitNodes(); return true; }
      if (name === 'Enter' && this.sel && this.enterNodes()) return true;
      // (opts.build) Escape clears a set, and Tab collapses it to its primary
      if (this.set.length && (name === 'Escape' || name === 'Tab')) { this.select(name === 'Tab' ? this.sel : null); return true; }
      if (this.diagramKey(name, shift)) return true;
      if (name === 'Tab') return this.cycle(this.objects(), shift);
      if (!this.sel) return false;
      if ((name === 'Delete' || name === 'Backspace') && this.nodes) return this.removeNode();
      if ((name === 'Delete' || name === 'Backspace') && this.opts.build) return this.deleteSelection();
      if (name === 'Escape') { this.select(this.keyOf(this.parentCandidate(this.el(this.sel)))); return true; }
      if (name === 'Enter') return this.beginText(this.sel, 'all') || true;
      const step = shift ? 10 : 1;
      const dir = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[name];
      if (dir && this.nodes?.sel != null) { this.nudgeNode(dir[0], dir[1]); return true; }
      if (!dir || !this.movers()) return false; // arrows drive the film then
      this.nudgeBy(dir[0], dir[1]);
      return true;
    },

    /** Selects the next (Shift: previous) element of a list after the selection; true. */
    cycle(list, shift) {
      if (!list.length) return true;
      const i = list.indexOf(this.el(this.sel));
      const n = i < 0 ? (shift ? list.length - 1 : 0) : (i + (shift ? -1 : 1) + list.length) % list.length;
      this.select(this.keyOf(list[n]));
      return true;
    },

    /**
     * Drawing keys (opts.diagram, not while editing text): Enter descends into the selected
     * drawing or g, Escape climbs one level and then leaves the scope, Tab cycles the scope's
     * parts. A selection outside the drawing (a host select, a text edit), or a drawing that is
     * gone, leaves the scope first and tells the host, so the object keys run. True when handled.
     */
    diagramKey(name, shift) {
      if (!this.opts.diagram) return false;
      if (this.scope && (!this.scopeEl() || this.strayed())) { this.leaveDiagram(); this.select(this.sel); }
      if (name === 'Enter') return this.descend();
      if (!this.scope) return false;
      if (name === 'Tab') return this.cycle(this.parts(), shift);
      if (name === 'Escape') return this.climb();
      return false;
    },
    /** True when the selection is neither the entered drawing nor a part of it. */
    strayed() {
      const el = this.el(this.sel);
      return !!el && el !== this.scopeEl() && !this.inScope(el);
    },
    /** The entered drawing's parts, in document order. */
    parts() { return [...this.scopeEl().querySelectorAll('*')].filter((n) => this.candidate(n)); },
    /** The drawing a selected object stands for: itself when an svg, or its only child svg. */
    drawingOf(el) {
      if (el instanceof SVGSVGElement) return el;
      const c = el.firstElementChild;
      return el.children.length === 1 && c instanceof SVGSVGElement ? c : null;
    },
    /** Enter: selects the first part of the selected part, entering the selected drawing first. */
    descend() {
      const el = this.el(this.sel);
      if (!el) return false;
      const inside = this.inScope(el);
      const svg = inside ? null : this.drawingOf(el);
      if (!inside && !(svg && this.enterDiagram(this.keyOf(svg)))) return false;
      const first = [...(svg || el).children].find((n) => this.candidate(n));
      if (first) this.select(this.keyOf(first));
      else if (svg) this.leaveDiagram(); // nothing to select in it
      return inside || !!first;
    },
    /**
     * Escape in a scope: the enclosing part, or else leave the scope with the drawing selected
     * (one select message). The drawing is selected even when a click would take the object
     * holding it, so Escape climbs one level at a time; the next Escape reaches that object.
     */
    climb() {
      const el = this.el(this.sel);
      const up = el && this.parentCandidate(el);
      if (up && this.inScope(up)) { this.select(this.keyOf(up)); return true; }
      const drawing = this.scopeEl();
      this.exitScope();
      this.select(el ? this.keyOf(drawing) : null);
      return true;
    },

    /** Posts delete for the selection (after any pending move) and clears it; ignored mid-drag. */
    deleteSelection() {
      if (this.drag) return true;
      const id = this.sel;
      this.flushNudge();
      this.post({ type: 'delete', id });
      this.select(null); // a second Delete needs a new selection, not a stale address
      return true;
    },

    /** The selected ids and elements (the set's members, else the one selection) when every one moves, else null. */
    movers() {
      const ids = this.set.length ? this.set : this.sel ? [this.sel] : [];
      const els = ids.map((id) => this.el(id));
      return ids.length && els.every((el) => el && this.movable(el)) ? ids.map((id, i) => ({ id, el: els[i] })) : null;
    },

    /**
     * Moves the selection by (dx, dy) now: CSS px for one object, stage px for a set (each
     * member's share divided by its unit, so the set moves rigidly). One move (a set:
     * moveMany) message once the keys settle.
     */
    nudgeBy(dx, dy) {
      const el = this.el(this.sel);
      if (!this.set.length && el && this.svgMovable(el)) return this.nudgeSvg(el, dx, dy);
      const ms = this.movers();
      if (!ms) return;
      const key = ms.map((m) => m.id).join(' ');
      if (this.nudge && this.nudge.key !== key) this.flushNudge();
      const many = this.set.length > 0;
      const n = this.nudge ?? { key, many, dx: 0, dy: 0, items: ms.map(({ el }) => ({ el, box: this.box(el), flow: this.inFlow(el), unit: many ? this.unit(el) : 1 })) };
      const sx = n.dx + dx, sy = n.dy + dy;
      const moved = n.items.map((it) => ({ ...it, left: round(it.box.left + sx / it.unit), top: round(it.box.top + sy / it.unit) }));
      moved.forEach((it) => this.placeAt(it.el, it.left, it.top, it.flow));
      clearTimeout(n.timer);
      this.nudge = { ...n, dx: sx, dy: sy, items: moved, timer: setTimeout(() => this.flushNudge(), this.opts.nudgeDelay) };
      this.update();
    },

    /** nudgeBy for a drawing part: the stage px add up, and one svg message follows once they settle. */
    nudgeSvg(el, dx, dy) {
      if (this.nudge && this.nudge.el !== el) this.flushNudge(); // a pending move of something else posts first
      const n = this.nudge && this.nudge.el === el ? this.nudge : { el, svg: this.svgPos(el), dx: 0, dy: 0 };
      n.dx += dx; n.dy += dy;
      n.attrs = this.svgMoveAttrs(el, n.dx, n.dy, n.svg);
      if (n.attrs) this.applySvgAttrs(el, n.attrs, n.svg);
      clearTimeout(n.timer);
      n.timer = setTimeout(() => this.flushNudge(), this.opts.nudgeDelay);
      this.nudge = n;
      this.update();
    },

    flushNudge() {
      const n = this.nudge;
      if (!n) return;
      clearTimeout(n.timer);
      this.nudge = null;
      if (n.svg) {
        if (n.attrs && this.svgMoved(n.attrs)) this.postSvg(n.el, n.attrs);
        return;
      }
      this.postMoves(n.items, n.items, n.many);
    },

    /**
     * Posts the members' new left/top (items, in the members' order) when any of them changed:
     * one moveMany for a set, else one move. Each member has its element, start box and flow.
     */
    postMoves(members, items, many) {
      if (!items.some((it, i) => it.left !== round(members[i].box.left) || it.top !== round(members[i].box.top))) return;
      const out = items.map((it, i) => ({ id: this.keyOf(members[i].el), left: it.left, top: it.top, ...(members[i].flow ? { position: 'relative' } : {}) }));
      this.post(many ? { type: 'moveMany', items: out } : { type: 'move', ...out[0] });
    },

    // --- preview ----------------------------------------------------------------------------

    /**
     * Plays LoweredCall anim calls on the element `key` names (opts.build only, while paused):
     * el.animate with fill backwards, so the film's time and the element's style are untouched.
     * A call's sub picks descendants, staggered. loop replays the whole set. True when started.
     */
    preview(key, calls, { loop = false } = {}) {
      // never while text is edited (committing it would write the talk files) or mid-drag
      if (!this.on || !this.opts.build || this.suspended || this.editing || this.drag) return false;
      this.stopPreview();
      const el = this.el(key);
      if (!el || !Array.isArray(calls)) return false;
      const anims = [];
      try {
        for (const c of calls) if (c?.fn === 'anim' && Array.isArray(c.kf)) anims.push(...this.previewCall(el, c));
      } catch { // a bad sub or easing: nothing of this preview may keep running
        for (const a of anims) a.cancel();
        return false;
      }
      if (!anims.length) return false;
      const p = { el, anims, loop: !!loop };
      this.previewing = p;
      this.setHover(null);
      this.update();
      this.post({ type: 'preview', state: 'playing' });
      this.whenDone(p);
      return true;
    },

    /** One call's animations: its targets, with rel applied against each target's inline style. */
    previewCall(el, call) {
      // as sel + sub at runtime: a sub with no leading combinator compounds on el itself
      const targets = call.sub ? [...el.parentElement.querySelectorAll(':scope > *' + call.sub)].filter((t) => el.contains(t)) : [el];
      // opacity is relative only for entrances and emphasis, as the runtime's isScaled
      const scaled = call.kind === 'entrance' || call.kind === 'emphasis';
      const rel = new Set((call.rel ?? []).filter((p) => p !== 'opacity' || scaled));
      return targets.map((t, i) => t.animate(call.kf.map((k) => this.relKeyframe(k, rel, t.style)), {
        duration: Math.max(1, (+call.dur || 0) * 1000),
        delay: ((+call.at || 0) + i * (+call.stagger || 0)) * 1000,
        fill: 'backwards',
        easing: Object.hasOwn(EASE, call.ease ?? 'out') ? EASE[call.ease ?? 'out'] : call.ease,
      }));
    },

    relKeyframe(k, rel, st) {
      return Object.fromEntries(Object.entries(k).map(([p, v]) => [p, rel.has(p) && REL[p] ? REL[p](v, st) : v]));
    },

    /** When every animation of preview p has finished: replay it (loop) or stop. */
    whenDone(p) {
      Promise.all(p.anims.map((a) => a.finished)).then(() => {
        if (this.previewing !== p) return;
        if (!p.loop) { this.stopPreview(); return; }
        for (const a of p.anims) { a.currentTime = 0; a.play(); }
        this.whenDone(p);
      }, () => { /* cancelled by stopPreview */ });
    },

    /** Ends the preview: the element shows its own style again. True when one was running. */
    stopPreview() {
      const p = this.previewing;
      if (!p) return false;
      this.previewing = null;
      for (const a of p.anims) a.cancel();
      this.update();
      this.revalidate();
      this.post({ type: 'preview', state: 'stopped' });
      return true;
    },

    // --- text -------------------------------------------------------------------------------

    /**
     * Puts the caret into #id's text: at a client point ({x, y}), at the 'end', or with 'all'
     * of it selected. Refuses (with a message) text that has block children.
     */
    beginText(id, at = 'all') {
      const el = this.el(id);
      if (!el || this.suspended) return false;
      if (this.editing) { if (this.editing.el === el) return true; this.commitText(); }
      if (!this.editable(el)) { this.post({ type: 'refused', id, reason: 'block-children' }); return false; }
      if (this.toolKind) { this.setTool(null); this.post({ type: 'tool', tool: null }); }
      if (id !== this.sel) this.select(id);
      if (id !== this.sel || this.set.length) this.select(id); // text is edited in a single selection
      this.flushNudge();
      const before = new Set(el.querySelectorAll('*'));
      const ed = {
        el, orig: el.innerHTML, range: null, old: (n) => before.has(n),
        words: !!el.querySelector('.w'), inner: this.animatedInside(el),
      };
      ed.onPaste = (e) => { e.preventDefault(); document.execCommand('insertText', false, (e.clipboardData?.getData('text/plain') ?? '').replace(/\s*\n\s*/g, ' ')); };
      ed.onDrop = (e) => e.preventDefault();
      ed.onInput = () => this.update();
      el.setAttribute('contenteditable', 'true');
      el.setAttribute('spellcheck', 'false');
      el.addEventListener('paste', ed.onPaste);
      el.addEventListener('drop', ed.onDrop);
      el.addEventListener('input', ed.onInput);
      this.editing = ed;
      el.focus();
      try { document.execCommand('styleWithCSS', false, false); } catch (e) { /* older engines */ }
      const s = getSelection();
      let r = at && typeof at === 'object' ? this.caretAt(at.x, at.y) : null;
      if (!r) {
        r = document.createRange();
        r.selectNodeContents(el);
        if (at !== 'all') r.collapse(false);
      }
      s?.removeAllRanges();
      s?.addRange(r);
      ed.range = r.cloneRange();
      this.update();
      this.post({ type: 'editing', id });
      this.postFormat();
      return true;
    },

    endText() {
      const ed = this.editing;
      this.editing = null;
      this.textDrag = null;
      ed.el.removeEventListener('paste', ed.onPaste);
      ed.el.removeEventListener('drop', ed.onDrop);
      ed.el.removeEventListener('input', ed.onInput);
      ed.el.removeAttribute('contenteditable');
      ed.el.removeAttribute('spellcheck');
      getSelection()?.removeAllRanges();
      if (document.activeElement === ed.el) ed.el.blur();
      this.update();
      this.post({ type: 'editing', id: null });
      return ed;
    },

    /**
     * Normalises what the browser's editing wrote: white-space styles the browser copied onto new
     * elements go, <font color> becomes a span with a color,
     * rgb() colours become hex, empty style attributes go, a trailing <br> the browser added
     * goes, and non-breaking spaces the browser used for typed spaces become spaces.
     */
    sanitize(el, { orig, old }) {
      for (const f of [...el.querySelectorAll('font')]) {
        const s = document.createElement('span');
        if (f.getAttribute('color')) s.style.color = f.getAttribute('color');
        s.append(...f.childNodes);
        f.replaceWith(s);
      }
      for (const n of [...el.querySelectorAll('[style]')]) {
        // Typing over styled words, WebKit wraps the new text in a span that copies their
        // white-space (nowrap, pre). Nobody chose it, and kept in the source it turns typed
        // line breaks into real ones: drop it from what the browser added.
        if (!old(n)) for (const prop of ['white-space', 'white-space-collapse', 'text-wrap', 'text-wrap-mode']) n.style.removeProperty(prop);
        const raw = n.getAttribute('style');
        if (!raw.trim()) { n.removeAttribute('style'); continue; }
        if (old(n) && !/rgba?\(/.test(raw)) continue; // as written in the source
        const css = raw.replace(/rgba?\([^)]*\)/g, (m) => toHex(m)).replace(/\s*:\s*/g, ':').replace(/\s*;\s*/g, ';').replace(/;$/, '').trim();
        if (!old(n) && n.tagName !== 'SPAN') {
          // a style the browser put on a new <b>/<i>/<u>: keep the tag, carry the style on a span inside
          const s = document.createElement('span');
          s.setAttribute('style', css);
          s.append(...n.childNodes);
          n.append(s);
          n.removeAttribute('style');
        } else n.setAttribute('style', css);
      }
      for (const n of [...el.querySelectorAll('span')]) if (!old(n) && !n.attributes.length) n.replaceWith(...n.childNodes);
      if (!/<br\s*\/?>\s*$/i.test(orig)) while (el.lastChild?.nodeName === 'BR') el.lastChild.remove();
      if (!orig.includes('&nbsp;') && el.innerHTML.includes('&nbsp;')) {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let t = walk.nextNode(); t; t = walk.nextNode()) t.data = t.data.replace(/\u00a0/g, ' ');
      }
    },

    /**
     * Ends editing. Returns the text message when the inner HTML changed and holds only inline
     * markup (posting it unless `post` is false), a refusal (posted), or null.
     */
    commitText({ post = true } = {}) {
      if (!this.editing) return null;
      const ed = this.endText(), el = ed.el;
      this.sanitize(el, ed);
      if (el.innerHTML === ed.orig) return null; // unchanged: the elements inside are the film's own
      if (ed.words) this.rewrapWords(el);
      const html = el.innerHTML;
      if (html === ed.orig) { if (ed.inner) this.post({ type: 'rebind' }); return null; }
      if ([...el.querySelectorAll('*')].some((c) => !INLINE.has(c.tagName))) {
        el.innerHTML = ed.orig;
        this.update();
        this.post({ type: 'refused', id: this.keyOf(el), reason: 'block-children' });
        return null;
      }
      // Parts inside the text that the film animates (a word-by-word reveal) are new elements
      // now: the host reloads the film so its animations attach to them.
      const msg = { type: 'text', id: this.keyOf(el), html, ...(ed.inner ? { rebind: true } : {}) };
      if (post) this.post(msg);
      this.update();
      return msg;
    },

    /** The host ends text editing before an edit of its own: the text message, or null. */
    takeText() { return this.commitText({ post: false }); },

    cancelText() {
      if (!this.editing) return;
      const ed = this.endText();
      // Put back what was there only when the typing changed it: rewriting the HTML replaces
      // the elements inside, and the film's animations of them would be lost.
      if (ed.el.innerHTML !== ed.orig) {
        ed.el.innerHTML = ed.orig;
        if (ed.inner) this.post({ type: 'rebind' });
      }
      this.update();
    },

    /** True when the film animates an element inside `el` (the words of a word-by-word reveal). */
    animatedInside(el) {
      return !!window.T?.anims?.some((a) => { const t = a.effect?.target; return t && t !== el && el.contains(t); });
    },

    /**
     * Text that B.words reveals is one <span class="w"> per word. Typing over it leaves plain
     * text (or a word span holding several words), and the reveal has nothing to animate. After
     * an edit the words are split again: every word, with the space after it, in its own span,
     * inside whatever formatting it has.
     */
    rewrapWords(el) {
      for (const w of [...el.querySelectorAll('.w')]) {
        w.classList.remove('w');
        if (!w.classList.length) w.removeAttribute('class');
        if (w.tagName === 'SPAN' && !w.attributes.length) w.replaceWith(...w.childNodes);
      }
      el.normalize();
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), texts = [];
      for (let t = walk.nextNode(); t; t = walk.nextNode()) texts.push(t);
      for (const t of texts) {
        if (!t.data.trim()) continue;
        const f = document.createDocumentFragment(), lead = /^\s*/.exec(t.data)[0];
        if (lead) f.append(lead);
        for (const word of t.data.slice(lead.length).match(/\S+\s*/g) || []) {
          const w = document.createElement('span');
          w.className = 'w';
          w.textContent = word;
          f.append(w);
        }
        t.replaceWith(f);
      }
    },

    onSelectionChange() {
      if (!this.editing) return;
      this.syncRange();
      cancelAnimationFrame(this._fmt);
      this._fmt = requestAnimationFrame(() => this.postFormat());
    },

    /**
     * Records the live text selection as the edit's range when it is inside the edited element.
     * Chromium delivers selectionchange asynchronously, so a shortcut pressed right after a
     * selection can arrive before the event: commands read the selection through here first.
     */
    syncRange() {
      const ed = this.editing;
      const s = getSelection();
      if (ed && s?.rangeCount && ed.el.contains(s.getRangeAt(0).commonAncestorContainer)) ed.range = s.getRangeAt(0).cloneRange();
    },

    /** The formatting at the text selection (while editing). */
    textState() {
      const ed = this.editing;
      if (!ed) return null;
      const q = (c) => { try { return document.queryCommandState(c); } catch (e) { return false; } };
      let color = '';
      try { color = toHex(document.queryCommandValue('foreColor')); } catch (e) { /* none */ }
      return { bold: q('bold'), italic: q('italic'), underline: q('underline'), color, range: !!ed.range && !ed.range.collapsed };
    },

    postFormat() {
      const st = this.textState();
      if (!st) return;
      const msg = Object.assign({ type: 'format', id: this.keyOf(this.editing.el) }, st), key = JSON.stringify(msg);
      if (key === this.editing.lastFormat) return; // unchanged
      this.editing.lastFormat = key;
      this.post(msg);
    },

    /** Puts the saved text selection back (a host control may have taken focus). */
    restoreRange() {
      const ed = this.editing;
      if (!ed?.range) return null;
      if (document.activeElement !== ed.el) ed.el.focus();
      const s = getSelection();
      s?.removeAllRanges();
      s?.addRange(ed.range);
      return ed.range;
    },

    /**
     * Formats the selected object's text: `cmd` is bold, italic, underline, color (value a
     * CSS colour), align (left/center/right/justify), fontSize (px) or fontFamily (CSS). While
     * editing with a range selected, bold/italic/underline/color apply to that range in place
     * (as <b>/<i>/<u> and a span with a color, committed with the text). Otherwise the whole
     * element changes: the style is applied at once and posted as {type: 'style'} for setStyle.
     * Returns 'inline', 'element', or null when nothing is selected.
     */
    format(cmd, value) {
      const el = this.el(this.sel);
      if (!el || this.suspended) return null;
      if (this.editing?.el === el && INLINE_CMDS[cmd]) {
        this.syncRange();
        const r = this.restoreRange();
        if (r && !r.collapsed) {
          try {
            document.execCommand('styleWithCSS', false, cmd === 'color');
            document.execCommand(INLINE_CMDS[cmd], false, cmd === 'color' ? value : null);
            document.execCommand('styleWithCSS', false, false);
          } catch (e) { return null; }
          const s = getSelection();
          if (s?.rangeCount) this.editing.range = s.getRangeAt(0).cloneRange();
          this.update();
          this.postFormat();
          return 'inline';
        }
      }
      const style = this.elementStyle(el, cmd, value);
      if (!style) return null;
      for (const [k, v] of Object.entries(style)) el.style[k] = v === null ? '' : typeof v === 'number' && k !== 'fontWeight' ? `${v}px` : String(v);
      this.update();
      this.post({ type: 'style', id: this.keyOf(el), style });
      return 'element';
    },

    /** The setStyle change for a whole-element format command (null: no change). */
    elementStyle(el, cmd, value) {
      const toggle = (prop, isOn, on, off) => {
        // Toggle against what the element shows; drop our own inline value when the stylesheet
        // alone gives the wanted state.
        const want = !isOn(getComputedStyle(el));
        const own = el.style[prop];
        el.style[prop] = '';
        const base = isOn(getComputedStyle(el));
        el.style[prop] = own;
        return { [prop]: base === want ? null : want ? on : off };
      };
      const weight = (cs) => { const w = parseInt(cs.fontWeight, 10); return (Number.isFinite(w) ? w : cs.fontWeight === 'bold' ? 700 : 400) >= 600; };
      switch (cmd) {
        case 'bold': return toggle('fontWeight', weight, '700', '400');
        case 'italic': return toggle('fontStyle', (cs) => cs.fontStyle !== 'normal', 'italic', 'normal');
        case 'underline': return toggle('textDecoration', (cs) => (cs.textDecorationLine || cs.textDecoration || '').includes('underline'), 'underline', 'none');
        case 'color': return value ? { color: String(value) } : null;
        case 'align': return value ? { textAlign: String(value) } : null;
        case 'fontSize': return Number.isFinite(+value) && +value > 0 ? { fontSize: +value } : null;
        case 'fontFamily': return value ? { fontFamily: String(value) } : null;
        default: return null;
      }
    },
  };

  window.SageCanvas = C;
})();
