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
//   {type: 'select', id, tag, left, top, width, height, fontSize, movable, editable, html, src,
//    rect, text[, scope]}         text: {bold, italic, underline, color, align, family} (computed);
//                                 scope (opts.diagram only): the entered drawing's key, or null
//   {type: 'move', id, left, top[, position]}                   drag ended, or nudges settled
//   {type: 'moveMany', items: [{id, left, top[, position]}]}    (opts.build) the same for a set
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
//                                                               'no-scene' (id null): a tool draw
//                                                               outside every visible .scene[id]
//   {type: 'delete', id}                                        (opts.build) Delete or Backspace with
//                                                               #id selected and no text being edited
//                                                               (once per press; then selects nothing)
//   {type: 'selection', id, ids, items}                         (opts.build) two or more objects are
//                                                               selected; id is the primary, items
//                                                               [{id, left, top, width, height, movable}]
//   Under opts.build a select message with an id also carries ids: [id].
//   A drag over empty stage (opts.build) draws a marquee; it selects the outermost objects it
//   fully contains (Shift or Ctrl adds them to the selection). selectAll() selects every object.
//   {type: 'arrow', id, from, to}                               (opts.build) an x-arrow endpoint drag ended;
//                                                               from and to are {x, y} in the CSS px of its left and top
//   {type: 'rotate', id, rotate}                                (opts.build) a rotate handle drag ended; rotate
//                                                               in degrees above -180 up to 180, null at 0
//   {type: 'rotateMany', items: [{id, left, top, rotate[, position]}]}  (opts.build) the union rotate
//                                                               handle drag ended; rotate as for rotate
//   {type: 'place', tool, root, box}                            a draw with the armed tool ended; root
//                                                               is the visible .scene under the press,
//                                                               box {left, top, width, height} in stage
//                                                               px (a click, or a side drawn to 0:
//                                                               width and height 0)
//   {type: 'place', tool: 'arrow', root, x1, y1, x2, y2}        an arrow draw ended: the tail (x1, y1)
//                                                               is the press, the head the release,
//                                                               in stage px
//   {type: 'tool', tool: null}                                  Escape or a text edit disarmed the tool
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
// A turned object resizes along its own axes, without snapping; one turned about a point other
// than its centre (its transform-origin) shows no resize handles.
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
// planGroup(ids) and planUngroup(id) plan core groupElements and ungroupElement by a trial
// wrap or unwrap in the live DOM that every rect and computed style must survive (0.5 px); the
// nodes are put back exactly, and nothing is posted.
// Tool mode: setTool(kind) (text, box, ellipse or image; null disarms) shows a crosshair, and a
// press on the stage draws a box instead of selecting: both corners snap like a move, a HUD shows
// W x H, Shift squares it and Alt draws it from the press outward. The release posts place and
// disarms, so one arming places one element. setTool('arrow') draws an endpoint drag instead: the
// press is the tail and the release the head, each snapped to target edges and centres, Shift keeps
// the angle on LINE_ANGLE_STEP (15) degree steps and the HUD shows length and angle. endpointDrag(e, done) is
// the reusable drag (C5.8 connectors).
(function () {
  'use strict';
  if (window.SageCanvas) return;

  const W = 1920, H = 1080;
  const INLINE = new Set(['SPAN', 'B', 'I', 'EM', 'STRONG', 'SMALL', 'CODE', 'BR', 'U', 'SUB', 'SUP', 'A', 'MARK', 'S']);
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const MIN_OPACITY = 0.05;
  const DRAG_START = 3; // screen px before a press becomes a drag
  const ANGLE_STEP = Math.PI / 4; // Shift on an arrow endpoint: 45 degree steps, as D5.4
  const ROT_STEP = 15; // Shift on the rotate handle: 15 degree steps
  const ROT_MAGNET = 4; // degrees within which the rotate handle snaps to a right angle
  const ROT_GAP = 24; // screen px from the top edge to the rotate handle
  const GROUP_DEPTH = 8; // x-group levels whose children scale with a group resize
  const ORIGIN_SLACK_PX = 0.3; // centred(): covers the whole px rounding of offsetWidth/Height
  const CURSORS = ['ew', 'nwse', 'ns', 'nesw']; // resize cursors by handle direction, 45 degree steps from east
  const HANDLE_DIRS = { e: 0, se: 1, s: 2, sw: 3, w: 4, nw: 5, n: 6, ne: 7 };
  const INLINE_CMDS = { bold: 'bold', italic: 'italic', underline: 'underline', color: 'foreColor' };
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
  const LINE_KINDS = new Set(['arrow']);
  const TOOL_KINDS = new Set(['text', 'box', 'ellipse', 'image', ...LINE_KINDS]);
  const LINE_ANGLE_STEP = 15; // degrees: Shift steps while the arrow tool draws a line (not the 45 degree endpoint handles)

  const round = (v) => Math.round(v);
  const r2 = (v) => Math.round(v * 100) / 100;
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
  /** Degrees in the range above -180 up to 180. */
  const normDeg = (a) => { const v = ((a % 360) + 360) % 360; return v > 180 ? v - 360 : v; };
  /** A rotate handle angle in whole degrees: Shift to ROT_STEP steps, else a right angle within ROT_MAGNET (when snapping). */
  const snapRotate = (a, { snap = true, shift = false } = {}) => {
    if (shift) return normDeg(Math.round(a / ROT_STEP) * ROT_STEP);
    const right = Math.round(a / 90) * 90;
    return normDeg(snap && Math.abs(a - right) <= ROT_MAGNET ? right : Math.round(a));
  };
  const hex2 = (n) => Math.max(0, Math.min(255, Math.round(+n))).toString(16).padStart(2, '0');
  /** rgb()/rgba() with full alpha to #rrggbb; anything else unchanged. */
  const toHex = (c) => {
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(String(c || '').trim());
    if (!m || (m[4] !== undefined && parseFloat(m[4]) < (m[4].endsWith('%') ? 100 : 1))) return c;
    return '#' + hex2(m[1]) + hex2(m[2]) + hex2(m[3]);
  };

  const C = {
    on: false,
    /** The film is playing: the overlay is hidden and every event goes to the engine. */
    suspended: false,
    sel: null,
    /** (opts.build) The ids of a set of two or more selected objects, else empty. */
    set: [],
    /** The object a click would select (its light outline), while paused. */
    hover: null,
    editing: null,
    /** A drag just ended: the click the browser sends after it is not a stage click. */
    swallowClick: false,
    /** The key of the drawing (an svg) whose parts a click selects, under opts.diagram; null outside one. */
    scope: null,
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

    // --- lifecycle ---------------------------------------------------------------------

    enable(opts = {}) {
      if (this.on) return;
      this.stage = document.querySelector('.stage');
      this.film = document.querySelector('.film');
      if (!this.stage || !this.film) return;
      // snap: the smart-guide distance in screen px. noSnapKey: the modifier held to drag without
      // snapping (Command on the Mac; the Linux app passes 'ctrlKey'). build: building is on.
      // diagram: a drawing's parts can be entered and selected (the drawing scope); off, a drawing is one object.
      this.opts = Object.assign({ snap: 5, nudgeDelay: 300, post: null, noSnapKey: 'metaKey', build: false, diagram: false }, opts);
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
      this.set = [];
      this.scope = null;
      this.hover = null;
      this.drag = null;
      this.toolKind = null;
      this.lastRect = '';
    },

    listeners() {
      if (!this._ls) {
        this._ls = [
          [window, 'pointerdown', (e) => this.onDown(e)], [window, 'pointermove', (e) => this.onMove(e)], [window, 'pointerup', (e) => this.onUp(e)],
          [window, 'click', (e) => this.onClick(e)], [window, 'dblclick', (e) => this.onDblClick(e)], [window, 'keydown', (e) => this.onKey(e)],
          [window, 'resize', () => this.update()], [document, 'selectionchange', () => this.onSelectionChange()],
          [document, 'mouseleave', () => this.setHover(null)],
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
        this.leaveText();
        if (this.drag?.rot) this.restoreStyle(this.drag);
        this.drag = null;
        this.guides(null, null);
        this.hud(null);
        this.showMarquee(null);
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
      if (!this.on || this.suspended || this.editing || this.drag) return;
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
      const r = this.stage.getBoundingClientRect();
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
     * transform-origin), its width and height (its own scale included), its angle, and kx, ky:
     * the stage px per CSS px of its width and height.
     */
    frameOf(el) {
      const r = this.rectOf(el), u = this.unit(el), cs = getComputedStyle(el), isSvg = el instanceof SVGSVGElement;
      const b = isSvg ? { width: parseFloat(cs.width), height: parseFloat(cs.height) } : this.box(el);
      const [sx, sy] = isSvg ? [1, 1] : ownScale(el, cs); // an svg's unit already holds its own scale
      const kx = u * sx, ky = u * sy;
      return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, w: b.width * kx, h: b.height * ky, angle: this.angleOf(el), kx, ky };
    },
    /** True when the element's transform-origin is its centre, so its own turn keeps the centre put. */
    centred(el) {
      const f = this.frameOf(el), [ox, oy] = getComputedStyle(el).transformOrigin.split(/\s+/).map(parseFloat);
      // The box size is offsetWidth/Height, rounded to whole px, so half of it is off by up to 0.25.
      const near = (o, half) => Math.abs(o - half) < ORIGIN_SLACK_PX;
      return near(ox, f.w / f.kx / 2) && near(oy, f.h / f.ky / 2);
    },
    /**
     * True when the element is drawn turned. An x-arrow never is (its endpoint handles stand in),
     * nor an SVG part, which keeps its bounding box.
     */
    drawnTurned(el) {
      if (this.isArrow(el) || (el instanceof SVGElement && !(el instanceof SVGSVGElement))) return false;
      return this.angleOf(el) % 360 !== 0;
    },
    /** True when the element or an ancestor up to the stage turns, even if the turns cancel: it resizes in a turned frame. */
    framed(el) {
      if (this.isArrow(el) || (el instanceof SVGElement && !(el instanceof SVGSVGElement))) return false;
      for (let n = el; n && n !== this.stage; n = n.parentElement) if (ownAngle(n, getComputedStyle(n)) % 360 !== 0) return true;
      return false;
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
      if (el instanceof SVGElement) return this.isArrow(el);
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
     * holds only the drawing's parts: it is cut at the scope.
     */
    chainAt(x, y) {
      const g = this.geom(), scope = this.scopeEl(), top = scope || this.stage;
      for (const e of document.elementsFromPoint(g.x + x * g.k, g.y + y * g.k)) {
        if (!top.contains(e) || e === top) continue;
        // invisible at this time, or an empty container whose content is hidden: look beneath it
        if (!this.visible(e) || !this.paints(e) || this.blockedAt(e)) continue;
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

    /**
     * True when clicks, the marquee and selectAll pass over the element (the host can still
     * select it). Nothing is blocked yet: locking (D6.6) and hiding (D6.8) fill this in.
     */
    hitBlocked(el) { return false; },

    /** True when `el` or any ancestor below the stage is hit-blocked (a locked group blocks its children). */
    blockedAt(el) {
      for (let n = el; n && n !== this.stage; n = n.parentElement) if (this.hitBlocked(n)) return true;
      return false;
    },

    /** The objects among `els` that no other one of them contains. */
    outermost(els) { return els.filter((el) => !els.some((o) => o !== el && o.contains(el))); },

    /** The outermost objects that show and are not hit-blocked, among them those whose box lies inside `r` (stage px; null: all). */
    objectsIn(r) {
      const inside = (b) => !r || (b.x >= r.x - 0.5 && b.y >= r.y - 0.5 && b.x + b.w <= r.x + r.w + 0.5 && b.y + b.h <= r.y + r.h + 0.5);
      // Outermost first: a marquee over part of a group does not pull a child out of it.
      return this.outermost(this.objects().filter((el) => !this.blockedAt(el))).filter((el) => inside(this.rectOf(el)));
    },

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
        fontSize: r2(parseFloat(cs.fontSize) || 0), movable: this.movable(el), editable,
        html: editable ? el.innerHTML : null, src: el.tagName === 'IMG' ? el.getAttribute('src') : null,
        rect: this.clientRect(el), text: this.textInfo(el), ...this.scopeField(),
        ...(this.opts.build ? this.buildInfo(el) : {}),
      };
    },
    /** The select message's scope field: only under opts.diagram, so messages are unchanged without it. */
    scopeField() { return this.opts?.diagram ? { scope: this.scope } : {}; },

    /** What building needs to know about an element: its class, who made it, its paint, scene and stage place. */
    buildInfo(el) {
      const cs = getComputedStyle(el), r = this.rectOf(el);
      return {
        cls: el.getAttribute('class') ?? '', made: el.getAttribute('data-made'),
        paint: {
          fill: toHex(cs.backgroundColor), borderWidth: r2(parseFloat(cs.borderTopWidth) || 0), borderStyle: cs.borderTopStyle,
          borderColor: toHex(cs.borderTopColor), radius: this.cornerRadius(el, cs), opacity: r2(parseFloat(cs.opacity)),
        },
        root: el.closest('.scene')?.id || null, rotate: r2(transformable(el, cs) ? turnDeg(cs.rotate) : 0),
        rotatable: this.rotatable(el),
        place: { stage: { x: r2(r.x), y: r2(r.y), w: r2(r.w), h: r2(r.h) }, unit: this.unit(el), flow: this.inFlow(el) },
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

    /** (opts.build) Selects every outermost object that shows; the first is the primary. */
    selectAll() {
      if (!this.on || !this.opts.build) return null;
      const ids = this.objectsIn(null).map((el) => el.id);
      return this.selectSet(ids, ids[0] ?? null);
    },

    /**
     * (opts.build) Selects the objects inside the stage rect r, or with `add` adds them to the
     * selection (the first new one becomes the primary). Null when nothing changes.
     */
    selectIn(r, add) {
      const base = (!add ? [] : this.set.length ? this.set : [this.memberOf(this.sel)]).filter((m) => m && this.el(m)); // drops members gone from the DOM
      const hits = this.objectsIn(r).map((el) => el.id);
      const ids = hits.reduce((acc, id) => this.withMember(acc, id), base);
      if (ids.length === base.length && ids.every((m, i) => m === base[i]) && (add || !this.sel)) return null;
      const primary = ids.find((m) => !base.includes(m)) ?? (ids.includes(this.sel) ? this.sel : ids[0] ?? null);
      return this.selectSet(ids, primary);
    },

    /** Selects the set ids with its primary; fewer than two is a plain selection. */
    selectSet(ids, primary, { silent = false } = {}) {
      if (ids.length < 2) return this.select(ids[0] ?? null, { silent });
      if (primary !== this.sel) { this.flushNudge(); if (this.editing) this.commitText(); }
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
        `<svg class="sc-prev" width="${W}" height="${H}"><line/></svg><div class="sc-end" data-end="from"></div><div class="sc-end" data-end="to"></div><div class="sc-rot"></div>` +
        '<div class="sc-mq"></div><div class="sc-gx"></div><div class="sc-gy"></div><div class="sc-draw"></div>' +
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
        .sage-canvas-overlay .sc-h, .sage-canvas-overlay .sc-end { position:absolute; display:none; box-sizing:border-box; width:calc(var(--sc-px) * 14); height:calc(var(--sc-px) * 14); margin:calc(var(--sc-px) * -7) 0 0 calc(var(--sc-px) * -7); pointer-events:auto; }
        .sage-canvas-overlay .sc-h::after, .sage-canvas-overlay .sc-end::after { content:''; position:absolute; box-sizing:border-box; left:50%; top:50%; width:calc(var(--sc-px) * 7); height:calc(var(--sc-px) * 7); transform:translate(-50%, -50%); background:#fff; border:var(--sc-px) solid var(--sc-accent); border-radius:calc(var(--sc-px) * 1); box-shadow:0 0 calc(var(--sc-px) * 2) rgba(0,0,0,0.35); }
        .sage-canvas-overlay .sc-end { cursor:crosshair; } .sage-canvas-overlay .sc-end::after, .sage-canvas-overlay .sc-rot::after { border-radius:50%; }
        .sage-canvas-overlay .sc-rot { position:absolute; display:none; width:calc(var(--sc-px) * 16); height:calc(var(--sc-px) * 16); margin:calc(var(--sc-px) * -8) 0 0 calc(var(--sc-px) * -8); pointer-events:auto; cursor:grab; }
        .sage-canvas-overlay .sc-rot::after { content:''; position:absolute; box-sizing:border-box; inset:calc(var(--sc-px) * 4); background:var(--sc-accent); border:var(--sc-px) solid #fff; box-shadow:0 0 calc(var(--sc-px) * 2) rgba(0,0,0,0.35); }
        .sage-canvas-overlay .sc-prev { position:absolute; left:0; top:0; display:none; overflow:visible; }
        .sage-canvas-overlay .sc-prev line { stroke:var(--sc-accent); stroke-width:calc(var(--sc-px) * 1.5); stroke-dasharray:calc(var(--sc-px) * 6) calc(var(--sc-px) * 4); }
        .sage-canvas-overlay .sc-h[data-h=nw], .sage-canvas-overlay .sc-h[data-h=se] { cursor:nwse-resize; }
        .sage-canvas-overlay .sc-h[data-h=ne], .sage-canvas-overlay .sc-h[data-h=sw] { cursor:nesw-resize; }
        .sage-canvas-overlay .sc-h[data-h=n], .sage-canvas-overlay .sc-h[data-h=s] { cursor:ns-resize; }
        .sage-canvas-overlay .sc-h[data-h=e], .sage-canvas-overlay .sc-h[data-h=w] { cursor:ew-resize; }
        .sage-canvas-overlay .sc-mq { position:absolute; display:none; box-sizing:border-box; outline:var(--sc-px) solid var(--sc-accent); background:rgba(10,132,255,0.08); }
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
      o.style.display = this.suspended ? 'none' : 'block';
      o.style.transform = this.stage.style.transform;
      const k = this.geom().k;
      o.style.setProperty('--sc-px', `${1 / k}px`);
      const el = this.el(this.sel), box = o.querySelector('.sc-box');
      const hs = o.querySelectorAll('.sc-h');
      const hv = this.hover && this.hover !== this.sel && !this.editing && !this.drag ? this.el(this.hover) : null;
      this.placeFrame(o.querySelector('.sc-hover'), hv);
      const members = this.set.map((m) => this.el(m)).filter((m) => m && this.visible(m)); // a hidden member has no box
      this.placeMembers(members);
      if (!el) { box.style.display = 'none'; hs.forEach((h) => (h.style.display = 'none')); this.drawEnds(null); this.placeRot(null); this.reportRect(null); return; }
      // a set's box and handles go around the union of its members; they resize only if all move
      const r = members.length ? this.placeRect(box, this.unionRect(members)) : this.placeFrame(box, el);
      box.classList.toggle('sc-editing', !!this.editing);
      const show = (members.length ? members.every((m) => this.movable(m) && !this.tilted(m)) : this.movable(el)) && !this.editing;
      const arrow = show && !members.length && this.isArrow(el);
      const turned = !members.length && this.drawnTurned(el);
      const fixed = turned && !this.centred(el); // a turn about another point moves the centre: no resize
      const t = turned ? (this.angleOf(el) * Math.PI) / 180 : 0, c = Math.cos(t), s = Math.sin(t);
      this.drawEnds(arrow ? (this.drag?.end && this.drag.result) || this.arrowEnds(el) : null);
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
        const ox = x - r.x - r.w / 2, oy = y - r.y - r.h / 2; // turned about the box centre
        const dir = (((HANDLE_DIRS[k2] + Math.round(t / ANGLE_STEP)) % 4) + 4) % 4; // the cursor turns with the handle
        Object.assign(h.style, { display: show && !arrow && !fixed && (k2.length === 2 || !small) ? 'block' : 'none',
          left: `${r.x + r.w / 2 + ox * c - oy * s}px`, top: `${r.y + r.h / 2 + ox * s + oy * c}px`, cursor: turned ? `${CURSORS[dir]}-resize` : '' });
      });
      if (!this.suspended && !this._selecting) this.reportRect(el);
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
      o.querySelectorAll('.sc-end').forEach((n) => {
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

    /** The marquee between two stage points (stage px), or null. */
    marqueeRect(d, cx, cy) {
      const a = this.toStage(d.x0, d.y0), b = this.toStage(cx, cy);
      return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    },
    /** Draws the marquee rect (stage px), or hides it (null). */
    showMarquee(r) {
      const n = this.overlay?.querySelector('.sc-mq');
      if (!n) return;
      if (!r) { n.style.display = 'none'; return; }
      Object.assign(n.style, { display: 'block', left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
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
      this.swallowClick = false; // a drag's click that never came does not eat the next one
      if (e.button !== 0 || this.suspended) return;
      const handle = e.target?.closest?.('.sage-canvas-overlay .sc-h'), end = e.target?.closest?.('.sage-canvas-overlay .sc-end');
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
      // the union handles scale the set; a lone x-group's scale its children too (one with an id:
      // a batch cannot carry addresses; an upright one: a turned one resizes alone, as before)
      const sel = this.sel && this.el(this.sel);
      const lone = sel && !this.set.length && sel.id && this.groupKids(sel).length && !this.tilted(sel);
      if (handle && sel && (this.set.length || lone)) return this.startDrag(e, sel, handle.dataset.h, { was: true, group: true });
      if (handle && this.sel) return this.startDrag(e, this.el(this.sel), handle.dataset.h, { was: true });
      if (end && this.sel) return this.startEndDrag(e, this.el(this.sel), end.dataset.end);
      if (rot && this.sel) return this.set.length ? this.startSetRotDrag(e, this.el(this.sel)) : this.startRotDrag(e, this.el(this.sel));
      const p = this.toStage(e.clientX, e.clientY);
      const left = this.scope && !this.pointInScope(p) ? this.exitScope() : null;
      const hit = this.pick(this.chainAt(p.x, p.y));
      const key = this.keyOf(hit.el);
      // (opts.build) Shift or Ctrl: a click toggles the object in the set; a drag selects and moves it
      const toggle = this.opts.build && (e.shiftKey || e.ctrlKey);
      // a press on a member of the set drags the whole set; so does Ctrl when it is noSnapKey
      // too (a click still toggles)
      const inSet = !!key && this.set.includes(this.memberOf(key));
      const group = inSet && (!toggle || (e.ctrlKey && this.opts.noSnapKey === 'ctrlKey'));
      if ((key !== this.sel || left) && !toggle && !group) this.select(key);
      if (hit.el) this.startDrag(e, hit.el, null, { ...hit, toggle, group });
      else if (this.opts.build) this.startMarquee(e, toggle);
    },

    /** (opts.build) A press on empty stage: a drag draws a marquee; `add` keeps the selection. */
    startMarquee(e, add) {
      this.drag = { marquee: true, add, x0: e.clientX, y0: e.clientY, moved: false, pointerId: e.pointerId };
      try { e.target.setPointerCapture?.(e.pointerId); } catch (err) { /* synthetic events */ }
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

    startDrag(e, el, handle, { was = false, deeper = null, toggle = false, group = false } = {}) {
      // a set drag moves every member by the same stage delta, each in its own CSS px
      const members = group ? (this.set.length ? this.set : [this.sel]).filter((id) => this.el(id)).map((id) => {
        const m = this.el(id);
        return { id, el: m, box: this.box(m), unit: this.unit(m), flow: this.inFlow(m), rect: this.rectOf(m), kids: this.groupKids(m) };
      }) : null;
      this.drag = {
        el, handle, x0: e.clientX, y0: e.clientY, moved: false, pointerId: e.pointerId, wasSelected: was, deeper, toggle, members,
        box: this.box(el), rect: members ? this.unionRect(members.map((m) => m.el)) : this.rectOf(el), unit: this.unit(el),
        canMove: members ? members.every((m) => this.movable(m.el)) : this.movable(el), flow: this.inFlow(el),
        frame: handle && !members && this.framed(el) ? this.turnedFrame(el) : null,
      };
      try { e.target.setPointerCapture?.(e.pointerId); } catch (err) { /* synthetic events */ }
    },

    /** A press on an arrow's endpoint handle: `end` is 'from' or 'to'. */
    startEndDrag(e, el, end) {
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
      if (!d.canMove && !d.marquee) return;
      if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_START) return;
      d.moved = true;
      if (d.marquee) { this.showMarquee(this.marqueeRect(d, e.clientX, e.clientY)); return; }
      if (d.toggle && !d.members && (this.keyOf(d.el) !== this.sel || this.set.length)) this.select(this.keyOf(d.el));
      const k = this.geom().k;
      const dx = (e.clientX - d.x0) / k, dy = (e.clientY - d.y0) / k; // stage px
      const mods = { snap: !e[this.opts.noSnapKey], shift: e.shiftKey, alt: e.altKey };
      if (d.rot) return this.dragRot(d, mods, e);
      if (d.end) return this.dragEnd(d, dx, dy, mods, e);
      const r = d.handle ? (d.members ? this.resizeSet(d, dx, dy, mods) : d.frame ? this.resizeTurned(d, dx, dy, mods) : this.resizeTo(d, dx, dy, mods)) : this.moveTo(d, dx, dy, mods);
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
     * An endpoint drag ended: posts the arrow's new ends in the CSS px of its left and top (stage px
     * when nothing above it is scaled).
     * One function, so connectors (C5.17a) can make a release over an element a convert instead.
     */
    releaseEnd(d) {
      const { from, to, origin } = d.result;
      const at = (p) => ({ x: r2(origin.x + (p.x - origin.sx) / origin.u), y: r2(origin.y + (p.y - origin.sy) / origin.u) });
      if (r2(from.x) === r2(to.x) && r2(from.y) === r2(to.y)) return; // a zero-length arrow is refused
      this.post({ type: 'arrow', id: this.keyOf(d.el), from: at(from), to: at(to) });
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
     * for an image. The moving edges snap to smart guides.
     */
    resizeTo(d, dx, dy, { snap = true, shift = false, alt = false } = {}) {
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
      left = round(left); top = round(top);
      return { left, top, width: Math.max(1, round(left + w) - left), height: Math.max(1, round(top + hh) - top) };
    },

    /** The frame a turned resize starts from (frameOf plus its parent's turn), or null for a zero own scale. */
    turnedFrame(el) {
      const f = this.frameOf(el);
      return f.kx && f.ky ? { ...f, parent: f.angle - ownAngle(el, getComputedStyle(el)) } : null;
    },
    /**
     * A handle drag on a turned object (d.frame): the delta is projected onto its own axes and the
     * opposite handle stays put in stage px (Option: the centre); Shift on a corner keeps the
     * aspect (an image always). Left and top follow the new centre in its parent's px (through
     * unit(), undoing the parent's turn), measured after sizing. The guides are upright, so it does not snap.
     */
    resizeTurned(d, dx, dy, { shift = false, alt = false } = {}) {
      const f = d.frame, b = d.box, h = d.handle, rad = Math.PI / 180;
      const c = Math.cos(f.angle * rad), s = Math.sin(f.angle * rad), pc = Math.cos(f.parent * rad), ps = Math.sin(f.parent * rad);
      const sx = h.includes('w') ? -1 : h.includes('e') ? 1 : 0, sy = h.includes('n') ? -1 : h.includes('s') ? 1 : 0;
      const m = alt ? 2 : 1, w0 = f.w / f.kx, h0 = f.h / f.ky;
      let w = Math.max(1, w0 + (sx * (dx * c + dy * s) * m) / f.kx), hh = Math.max(1, h0 + (sy * (dy * c - dx * s) * m) / f.ky);
      if (sx && sy && (shift || d.el.tagName === 'IMG') && w0 > 0 && h0 > 0) { if (Math.abs(w / w0 - 1) >= Math.abs(hh / h0 - 1)) hh = (w * h0) / w0; else w = (hh * w0) / h0; }
      w = sx ? Math.max(1, round(w)) : w0;
      hh = sy ? Math.max(1, round(hh)) : h0;
      // the centre's shift in stage px: along the box's axes, then turned onto the stage
      const ox = alt ? 0 : (sx * (w - w0) * f.kx) / 2, oy = alt ? 0 : (sy * (hh - h0) * f.ky) / 2;
      const ex = ox * c - oy * s, ey = ox * s + oy * c;
      this.guides(null, null);
      // Sized in place, the centre may move by more than half the change (a translate(-50%), a
      // centring flex): measure where it lands and shift left/top by the rest, in the parent's px.
      this.placeAt(d.el, b.left, b.top, d.flow);
      Object.assign(d.el.style, { width: `${w}px`, height: `${hh}px` });
      const r = this.rectOf(d.el), gx = f.cx + ex - r.x - r.w / 2, gy = f.cy + ey - r.y - r.h / 2;
      return { left: r2(b.left + (gx * pc + gy * ps) / d.unit), top: r2(b.top + (gy * pc - gx * ps) / d.unit), width: r2(w), height: r2(hh) };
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
      this.swallowClick = d.moved; // a drag released off the stage must not reach its click handler
      this.guides(null, null);
      this.hud(null);
      if (d.marquee) {
        this.showMarquee(null);
        if (d.moved) this.selectIn(this.marqueeRect(d, e.clientX, e.clientY), d.add);
        return;
      }
      if (d.draw) return this.endDraw(d);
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
      const ended = this.swallowClick;
      this.swallowClick = false;
      if (this.suspended || this.editing?.el.contains(e.target)) return;
      if (ended || this.inStage(e) || e.target?.closest?.('.sage-canvas-overlay')) { e.preventDefault(); e.stopPropagation(); }
    },

    /** A double-click goes straight to the deepest text under the pointer, with the word selected. */
    onDblClick(e) {
      if (this.suspended || !this.inStage(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.editing) { this.selectWordAt(e.clientX, e.clientY); return; }
      const p = this.toStage(e.clientX, e.clientY);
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

    /**
     * The id of the scene that holds what shows at a stage point (a talk may keep every scene
     * opaque and fade their contents), else of the topmost visible scene containing it, else null.
     */
    rootAt(p) {
      const g = this.geom(), hit = document.elementsFromPoint(g.x + p.x * g.k, g.y + p.y * g.k)
        .find((e) => this.stage.contains(e) && e !== this.stage && this.visible(e) && this.paints(e) && e.closest('.scene[id]'));
      const own = hit?.closest('.scene[id]');
      const scenes = [...this.stage.querySelectorAll('.scene[id]')].reverse();
      const inside = (s) => { const r = this.rectOf(s); return p.x >= r.x && p.y >= r.y && p.x <= r.x + r.w && p.y <= r.y + r.h; };
      // elementsFromPoint skips pointer-events:none, so a scene above may still paint over the hit.
      const covers = (s) => this.visible(s) && [s, ...s.querySelectorAll('*')].some((e) => this.visible(e) && this.paints(e) && inside(e));
      const above = own ? scenes.slice(0, scenes.indexOf(own)) : [];
      if (own && this.visible(own) && !above.some(covers)) return own.id;
      return scenes.find((s) => this.visible(s) && inside(s))?.id ?? null;
    },

    /** A stage point with each axis snapped to the nearest smart guide (unless `snap` is off). */
    snapPoint(p, snap) {
      const t = snap ? this.targets(null) : null;
      const sx = t && this.nearest([p.x], t.xs), sy = t && this.nearest([p.y], t.ys);
      return { x: sx ? sx.line : p.x, y: sy ? sy.line : p.y, gx: sx ? sx.line : null, gy: sy ? sy.line : null };
    },

    startDraw(e) {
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

    endDraw(d) {
      this.drawBox(null);
      this.drawLine(null);
      this.setTool(null);
      if (!d.root) return this.post({ type: 'refused', id: null, reason: 'no-scene' });
      if (d.done) return d.done(d);
      const b = d.result, flat = !b.width || !b.height;
      this.post({ type: 'place', tool: d.kind, root: d.root, box: flat ? { left: round(d.a.x), top: round(d.a.y), width: 0, height: 0 } : b });
    },

    // --- keyboard -------------------------------------------------------------------------

    onKey(e) {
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
      // (opts.build) Escape clears a set, and Tab collapses it to its primary
      if (this.set.length && (name === 'Escape' || name === 'Tab')) { this.select(name === 'Tab' ? this.sel : null); return true; }
      if (name === 'Tab') {
        const objs = this.objects();
        if (!objs.length) return true;
        const i = objs.indexOf(this.el(this.sel));
        const n = i < 0 ? (shift ? objs.length - 1 : 0) : (i + (shift ? -1 : 1) + objs.length) % objs.length;
        this.select(this.keyOf(objs[n]));
        return true;
      }
      if (!this.sel) return false;
      if ((name === 'Delete' || name === 'Backspace') && this.opts.build) return this.deleteSelection();
      if (name === 'Escape') { this.select(this.keyOf(this.parentCandidate(this.el(this.sel)))); return true; }
      if (name === 'Enter') return this.beginText(this.sel, 'all') || true;
      const step = shift ? 10 : 1;
      const dir = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[name];
      if (!dir || !this.movers()) return false; // arrows drive the film then
      this.nudgeBy(dir[0], dir[1]);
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

    flushNudge() {
      const n = this.nudge;
      if (!n) return;
      clearTimeout(n.timer);
      this.nudge = null;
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
