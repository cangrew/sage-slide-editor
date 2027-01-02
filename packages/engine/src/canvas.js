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
//    [, svg]                      svg (opts.diagram, SVG elements only): {kind, attrs, paint:
//                                 {fill, stroke, strokeWidth, dash, cap}, truncated (attrs partial),
//                                 axisAligned, textEditable, connector}; connector: a path with
//                                 data-from or data-to gives {from, to, fromAnchor, toAnchor, route}, else null
//   {type: 'move', id, left, top[, position]}                   drag ended, or nudges settled
//   {type: 'svg', id, attrs}                                    a drawing part's drag or nudges
//                                                               settled (opts.diagram): setSvgAttrs
//                                                               attrs in its user units ({x, y}, ...)
//   {type: 'wire', id, end, attrs, heads}                       a connector end dropped (C5.5): attrs {d, data-<end>,
//                                                               data-<end>-anchor} (null: detached); heads [{id, d}]
//   {type: 'resize', id, left, top, width, height[, position]}  handle drag ended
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
//                                                               'connector-attached': a body drag, both ends attached
//   {type: 'delete', id}                                        (opts.build) Delete or Backspace with
//                                                               #id selected and no text being edited
//                                                               (once per press; then selects nothing)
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
// Drawings (opts.diagram): a double-click on an svg drawing enters it (the scope) and selects the
// part under the pointer; inside, clicks select its parts by address, and a press outside it leaves.
// Connectors (SageCanvas.wires, usable without enable()): a <path data-from data-to [data-from-anchor
// data-to-anchor data-route data-gap]> whose ends name element or drawing part ids (route straight, elbow or
// curve; gap pulls attached ends back, in the path's units); anchors follow the rest transforms
// (scales, turns) of the element and its ancestors, not an entrance's (an opacity fade changes nothing).
// opts.build (off by default; the Mac leaves it off) turns on building: Delete and Backspace ask
// the host to delete the selected object, and select messages also carry cls, made (data-made or
// null), paint ({fill, borderWidth, borderStyle, borderColor, radius, opacity}, computed) and root
// (the id of the enclosing .scene, or null). activeRoot() and stack(id) answer the host's queries.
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
  /** A plain user-unit number (no unit, percentage or list), the only kind a move rewrites. */
  const SVG_NUMBER = /^\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?\s*$/;
  const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  /** A selected connector's end handles (C5.5), at its d's first and last points. */
  const END_HANDLES = ['from', 'to'];
  const ANCHOR_SNAP = 10; // screen px within which a dropped end takes a named anchor
  const WIRE_ID = /^[A-Za-z_][\w-]*$/; // the ids core's setSvgAttrs takes for data-from and data-to
  const WIRE_MAX_HEADS = 4; // app-core's bound on a wire message's heads
  const MIN_OPACITY = 0.05;
  const DRAG_START = 3; // screen px before a press becomes a drag
  const INLINE_CMDS = { bold: 'bold', italic: 'italic', underline: 'underline', color: 'foreColor' };

  const round = (v) => Math.round(v);
  const r2 = (v) => Math.round(v * 100) / 100;
  const r4 = (v) => Math.round(v * 1e4) / 1e4;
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
        if (el) return { el, anchor, auto: !['named', 'fraction'].includes(wires.parseAnchor(anchor)?.kind) };
        const q = path.getTotalLength() > 0 && fromUser(path, path.getPointAtLength(last ? path.getTotalLength() : 0));
        return q ? { free: q } : null;
      });
      if (ends.includes(null) || ends.every((e) => e.free)) return null; // a free end needs a drawn d
      const ref = (e) => e.free ?? wires.anchorPoint(e.el, e.auto ? 'center' : e.anchor);
      const [a, b] = ends.map((e, i) => (e.auto ? wires.anchorPoint(e.el, 'auto', ref(ends[1 - i])) : ref(e)));
      const [p, q] = [a, b].map((e) => wires.toLayer(path, e));
      const gap = gapOf(path);
      const axes = ends.map((e) => (e.el && !e.auto ? legAxis(path, e.el, wires.parseAnchor(e.anchor)) : null));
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
  };

  const C = {
    on: false,
    /** The film is playing: the overlay is hidden and every event goes to the engine. */
    suspended: false,
    sel: null,
    /** The object a click would select (its light outline), while paused. */
    hover: null,
    editing: null,
    /** The key of the drawing (an svg) whose parts a click selects, under opts.diagram; null outside one. */
    scope: null,
    /** Connector geometry (C5b). */
    wires,
    opts: null,
    stage: null,
    film: null,
    overlay: null,
    drag: null,
    nudge: null,
    prev: null,
    lastRect: '',

    // --- lifecycle ---------------------------------------------------------------------

    enable(opts = {}) {
      if (this.on) return;
      this.stage = document.querySelector('.stage');
      this.film = document.querySelector('.film');
      if (!this.stage || !this.film) return;
      // snap: the smart-guide distance in screen px. noSnapKey: the modifier held to drag without
      // snapping (Command on the Mac; the Linux app passes 'ctrlKey'). diagram: a drawing's parts
      // can be entered and selected (the drawing scope); off, a drawing is one object. build: building is on.
      this.opts = Object.assign({ snap: 5, nudgeDelay: 300, post: null, noSnapKey: 'metaKey', diagram: false, build: false }, opts);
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
      this.film.classList.remove('sage-canvas-on');
      this.on = false;
      this.suspended = false;
      this.sel = null;
      this.scope = null;
      this.hover = null;
      this.drag = null;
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
        if (this.drag?.svg) this.applySvgAttrs(this.drag.el, {}, this.drag.svg);
        this.drag = null;
        this.guides(null, null);
        this.hud(null);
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
      const el = this.el(this.sel);
      if (!el || !this.visible(el)) { this.select(null); return; }
      const msg = this.info(this.sel);
      const key = JSON.stringify(msg);
      if (key !== this._lastInfo) { this._lastInfo = key; this.post(msg); }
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
      const p = el.offsetParent;
      if (!p || p === this.stage || !this.stage.contains(p) || !p.offsetWidth) return 1;
      return this.rectOf(p).w / p.offsetWidth || 1;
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
      if (el instanceof SVGElement) return this.svgMovable(el);
      const cs = getComputedStyle(el);
      return cs.position !== 'static' || cs.display !== 'inline';
    },
    /**
     * True when a drawing part (opts.diagram) is placed by plain-number attributes (rect, image,
     * use and text by x/y, circle and ellipse by cx/cy, line by both ends) and its screen matrix
     * inverts, so a stage delta maps to its user units. A text whose tspans or textPath place it,
     * or a shape whose CSS x, y, cx or cy overrides the attribute, does not follow its own
     * attributes, so it is left to a transform.
     */
    svgMovable(el) {
      const pairs = this.opts?.diagram && el instanceof SVGElement && SVG_MOVE[el.tagName.toLowerCase()];
      const m = pairs && el.getScreenCTM?.(), det = m ? m.a * m.d - m.b * m.c : 0;
      const plain = (n) => !el.hasAttribute(n) || SVG_NUMBER.test(el.getAttribute(n));
      const text = el.tagName.toLowerCase() === 'text', cs = !text && pairs && getComputedStyle(el);
      const tspansPlaced = text && !!el.querySelector('[x],[y],[dx],[dy],textPath');
      const css = (n) => cs && /^c?[xy]$/.test(n) && cs.getPropertyValue(n);
      const cssKept = (n, v = css(n), a = parseFloat(el.getAttribute(n)) || 0) => !v || (/px$/.test(v) && Math.abs(parseFloat(v) - a) <= 1e-4 * (1 + Math.abs(a)));
      return Number.isFinite(det) && det !== 0 && pairs.flat().every((n) => plain(n) && cssKept(n)) && !tspansPlaced;
    },
    /** A movable part's placing attributes as numbers (an absent one is 0). */
    svgPos(el) {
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
      const inv = el.getScreenCTM().inverse(), k = this.geom().k, base = from ?? this.svgPos(el);
      const ux = (inv.a * dx + inv.c * dy) * k, uy = (inv.b * dx + inv.d * dy) * k;
      const dp = Math.min(6, Math.max(2, Math.ceil(2 - Math.log10(Math.hypot(inv.a, inv.b) * k))));
      const add = (n, u) => (u === 0 ? [] : [[n, Number((base[n] + u).toFixed(6))]]);
      const q = (u) => Number(u.toFixed(dp));
      return Object.fromEntries(SVG_MOVE[el.tagName.toLowerCase()].flatMap(([x, y]) => [...add(x, q(ux)), ...add(y, q(uy))]));
    },
    /**
     * Shows a move from svgPos `from` now (the host writes the source from the svg message); an
     * axis left out of attrs goes back to `from`, in case an earlier step of the gesture moved it.
     */
    applySvgAttrs(el, attrs, from) {
      for (const [n, v] of Object.entries(from)) {
        if (n in attrs) el.setAttribute(n, String(attrs[n]));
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
        root: el.closest('.scene')?.id || null,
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
      this._selecting = true; // the select message carries the rect: no separate rect message
      this.update();
      this._selecting = false;
      const msg = id ? this.info(id) : { type: 'select', id: null, ...this.scopeField() };
      this.lastRect = id ? this.rectKey(msg.rect) : '';
      this._lastInfo = JSON.stringify(msg);
      if (!silent) this.post(msg);
      return msg;
    },

    selection() { return this.sel; },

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

    // --- overlay -------------------------------------------------------------------------

    buildOverlay() {
      const o = document.createElement('div');
      o.className = 'sage-canvas-overlay';
      o.setAttribute('aria-hidden', 'true');
      o.style.cssText = `position:absolute;left:50%;top:50%;width:${W}px;height:${H}px;transform-origin:50% 50%;pointer-events:none;z-index:2147483646;overflow:visible`;
      o.innerHTML = '<div class="sc-hover"></div><div class="sc-box"></div>' + HANDLES.map((h) => `<div class="sc-h" data-h="${h}"></div>`).join('') +
        END_HANDLES.map((h) => `<div class="sc-h sc-end" data-h="${h}"></div>`).join('') +
        '<div class="sc-gx"></div><div class="sc-gy"></div><div class="sc-hud"></div>';
      const css = document.createElement('style');
      // Sizes are screen px divided by the stage scale (--sc-px: one screen px in stage px).
      css.textContent = `
        .sage-canvas-overlay { --sc-accent: #0a84ff; }
        .sage-canvas-overlay .sc-box, .sage-canvas-overlay .sc-hover { position:absolute; display:none; box-sizing:border-box; }
        .sage-canvas-overlay .sc-box { outline:var(--sc-px) solid var(--sc-accent); }
        .sage-canvas-overlay .sc-box.sc-editing { outline-style:dashed; outline-color:rgba(10,132,255,0.75); }
        .sage-canvas-overlay .sc-hover { outline:var(--sc-px) solid rgba(10,132,255,0.45); }
        .sage-canvas-overlay .sc-h { position:absolute; display:none; box-sizing:border-box; width:calc(var(--sc-px) * 14); height:calc(var(--sc-px) * 14); margin:calc(var(--sc-px) * -7) 0 0 calc(var(--sc-px) * -7); pointer-events:auto; }
        .sage-canvas-overlay .sc-h::after { content:''; position:absolute; box-sizing:border-box; left:50%; top:50%; width:calc(var(--sc-px) * 7); height:calc(var(--sc-px) * 7); transform:translate(-50%, -50%); background:#fff; border:var(--sc-px) solid var(--sc-accent); border-radius:calc(var(--sc-px) * 1); box-shadow:0 0 calc(var(--sc-px) * 2) rgba(0,0,0,0.35); }
        .sage-canvas-overlay .sc-h[data-h=nw], .sage-canvas-overlay .sc-h[data-h=se] { cursor:nwse-resize; }
        .sage-canvas-overlay .sc-h[data-h=ne], .sage-canvas-overlay .sc-h[data-h=sw] { cursor:nesw-resize; }
        .sage-canvas-overlay .sc-h[data-h=n], .sage-canvas-overlay .sc-h[data-h=s] { cursor:ns-resize; }
        .sage-canvas-overlay .sc-h[data-h=e], .sage-canvas-overlay .sc-h[data-h=w] { cursor:ew-resize; }
        .sage-canvas-overlay .sc-end { cursor:move; }
        .sage-canvas-overlay .sc-gx, .sage-canvas-overlay .sc-gy { position:absolute; display:none; background:#ffb400; }
        .sage-canvas-overlay .sc-gx { top:0; height:${H}px; width:var(--sc-px); margin-left:calc(var(--sc-px) / -2); }
        .sage-canvas-overlay .sc-gy { left:0; width:${W}px; height:var(--sc-px); margin-top:calc(var(--sc-px) / -2); }
        .sage-canvas-overlay .sc-hud { position:absolute; display:none; white-space:pre; font:500 calc(var(--sc-px) * 11)/1.2 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif; font-variant-numeric:tabular-nums; color:#fff; background:rgba(28,28,30,0.86); padding:calc(var(--sc-px) * 3) calc(var(--sc-px) * 6); border-radius:calc(var(--sc-px) * 4); }
        .film.sage-canvas-on .stage [contenteditable] { outline: none; cursor: text; user-select: text; -webkit-user-select: text; caret-color: #0a84ff; }
        .film.sage-canvas-on .stage { cursor: default; }`;
      o.appendChild(css);
      this.film.appendChild(o);
      this.overlay = o;
    },

    /** Draws a box over an element (stage px), or hides it. */
    place(node, el) {
      if (!el) { node.style.display = 'none'; return null; }
      const r = this.rectOf(el);
      Object.assign(node.style, { display: 'block', left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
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
      const hs = o.querySelectorAll('.sc-h:not(.sc-end)');
      this.placeEnds(el);
      const hv = this.hover && this.hover !== this.sel && !this.editing && !this.drag ? this.el(this.hover) : null;
      this.place(o.querySelector('.sc-hover'), hv);
      if (!el) { box.style.display = 'none'; hs.forEach((h) => (h.style.display = 'none')); this.reportRect(null); return; }
      const r = this.place(box, el);
      box.classList.toggle('sc-editing', !!this.editing);
      const show = this.movable(el) && !(el instanceof SVGElement) && !this.editing;
      // a small object keeps only its corner handles, so the middle ones do not crowd it
      const small = r.w * k < 28 || r.h * k < 28;
      hs.forEach((h) => {
        const k2 = h.dataset.h;
        const x = k2.includes('w') ? r.x : k2.includes('e') ? r.x + r.w : r.x + r.w / 2;
        const y = k2.includes('n') ? r.y : k2.includes('s') ? r.y + r.h : r.y + r.h / 2;
        Object.assign(h.style, { display: show && (k2.length === 2 || !small) ? 'block' : 'none', left: `${x}px`, top: `${y}px` });
      });
      if (!this.suspended && !this._selecting) this.reportRect(el);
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
        if (!this.on || this.suspended || this.drag || this.editing) return this.setHover(null);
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

    /** Snap lines (stage px) from the stage and every other visible object. */
    targets(exclude) {
      const xs = [0, W / 2, W], ys = [0, H / 2, H];
      for (const o of this.objects()) {
        if (o === exclude || o.contains(exclude) || exclude.contains(o)) continue;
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
      if (e.button !== 0 || this.suspended) return;
      const handle = e.target?.closest?.('.sage-canvas-overlay .sc-h');
      if (this.editing) {
        if (this.overText(this.editing.el, e.clientX, e.clientY)) return this.startTextDrag(e);
        this.commitText();
      }
      if (!handle && !this.inStage(e)) return;
      e.preventDefault();
      e.stopPropagation();
      this.flushNudge();
      this.setHover(null);
      if (handle && this.sel) return this.startDrag(e, this.el(this.sel), handle.dataset.h, { was: true });
      const p = this.toStage(e.clientX, e.clientY), locked = this.bodyLocked(e, p);
      const left = !locked && this.scope && !this.pointInScope(p) ? this.exitScope() : null;
      const hit = locked ? { el: this.connector(), deeper: null, was: true } : this.pick(this.chainAt(p.x, p.y));
      const key = this.keyOf(hit.el);
      if (key !== this.sel || left) this.select(key);
      if (hit.el) this.startDrag(e, hit.el, null, { ...hit, locked });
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

    startDrag(e, el, handle, { was = false, deeper = null, locked = false } = {}) {
      this.drag = {
        el, handle, x0: e.clientX, y0: e.clientY, moved: false, pointerId: e.pointerId, wasSelected: was, deeper, locked,
        box: this.box(el), rect: this.rectOf(el), unit: this.unit(el), canMove: this.movable(el), flow: this.inFlow(el),
        svg: this.svgMovable(el) ? this.svgPos(el) : null, end: END_HANDLES.includes(handle) && wires.model(el) ? handle : null,
      };
      try { e.target.setPointerCapture?.(e.pointerId); } catch (err) { /* synthetic events */ }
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
      if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < DRAG_START) return;
      if (d.locked) return this.refuseBody(d);
      if (!d.canMove && !d.end) return;
      d.moved = true;
      if (d.end) return this.dragEnd(d, e);
      const k = this.geom().k;
      const dx = (e.clientX - d.x0) / k, dy = (e.clientY - d.y0) / k; // stage px
      const mods = { snap: !e[this.opts.noSnapKey], shift: e.shiftKey, alt: e.altKey };
      if (d.svg && !d.handle) return this.dragSvg(d, dx, dy, mods, e);
      const r = d.handle ? this.resizeTo(d, dx, dy, mods) : this.moveTo(d, dx, dy, mods);
      d.result = r;
      const s = d.el.style;
      if (d.flow) s.position = 'relative';
      s.left = `${r.left}px`; s.top = `${r.top}px`;
      if (d.handle) { s.width = `${r.width}px`; s.height = `${r.height}px`; }
      this.hud(d.handle ? `W ${r.width}   H ${r.height}` : `X ${r.left}   Y ${r.top}`, e.clientX, e.clientY);
      this.update();
    },

    // --- connector ends (C5.5) ------------------------------------------------------------

    /** The selected element when it is a connector path, else null. */
    connector() { const el = this.el(this.sel); return wires.model(el) ? el : null; },
    /** A connector's ends in stage px: its d's first and last points (null when not rendered). */
    endPoints(path) {
      const len = path.getTotalLength();
      return { from: fromUser(path, path.getPointAtLength(0)), to: fromUser(path, path.getPointAtLength(len)) };
    },
    /** Shows the end handles on a selected connector (not while editing text), else hides them. */
    placeEnds(el) {
      const pts = el && !this.editing && wires.model(el) ? this.endPoints(el) : null;
      this.overlay.querySelectorAll('.sc-end').forEach((h) => {
        const q = pts?.[h.dataset.h];
        Object.assign(h.style, q ? { display: 'block', left: `${q.x}px`, top: `${q.y}px` } : { display: 'none' });
      });
    },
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
    /** What an end dropped at stage point p attaches to: the innermost object with a usable id there and its anchor, or null. */
    endTarget(path, p) {
      const el = this.chainAt(p.x, p.y).findLast((n) => n !== path && WIRE_ID.test(n.id));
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
    dragEnd(d, e) {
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
      const m = this.moveDelta(d, dx, dy, mods);
      d.attrs = this.svgMoveAttrs(d.el, m.dx, m.dy, d.svg);
      if (d.attrs) this.applySvgAttrs(d.el, d.attrs, d.svg);
      this.hud(d.attrs ? Object.entries(d.attrs).map(([n, v]) => `${n} ${v}`).join('   ') : null, e.clientX, e.clientY);
      this.update();
    },

    /** New left/top for a move by (dx, dy) stage px: Shift keeps to one axis; smart guides snap. */
    moveTo(d, dx, dy, mods = {}) {
      const m = this.moveDelta(d, dx, dy, mods), u = d.unit;
      return { left: round(d.box.left + m.dx / u), top: round(d.box.top + m.dy / u), width: round(d.box.width), height: round(d.box.height) };
    },
    /** A move's (dx, dy) stage px after Shift (one axis) and the smart guides; shows the guides. */
    moveDelta(d, dx, dy, { snap = true, shift = false } = {}) {
      const R = d.rect;
      if (shift) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
      let gx = null, gy = null;
      if (snap) {
        const t = this.targets(d.el);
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
      if (d.end) return this.dropEnd(d);
      if (d.svg && d.moved && !d.handle) {
        if (d.attrs && this.svgMoved(d.attrs)) this.post({ type: 'svg', id: this.keyOf(d.el), attrs: d.attrs });
        else this.applySvgAttrs(d.el, {}, d.svg); // a drag that could not move puts the part back
        this.update();
        return;
      }
      if (!d.moved || !d.result) {
        // A click on the selected object goes one level deeper toward the pointer; on the
        // deepest, a text object takes the caret there (Keynote).
        if (!d.handle && d.wasSelected && !d.moved) {
          if (d.deeper) this.select(this.keyOf(d.deeper));
          else if (this.editable(d.el)) this.beginText(this.keyOf(d.el), { x: e.clientX, y: e.clientY });
        }
        this.update();
        return;
      }
      const r = d.result, id = this.keyOf(d.el), pos = d.flow ? { position: 'relative' } : {};
      if (d.handle) this.post({ type: 'resize', id, left: r.left, top: r.top, width: r.width, height: r.height, ...pos });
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
      if (!dir || !this.movable(this.el(this.sel))) return false; // arrows drive the film then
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

    /** Moves the selection by (dx, dy) CSS px now; one move message once the keys settle. */
    nudgeBy(dx, dy) {
      const el = this.el(this.sel);
      if (!el || !this.movable(el)) return;
      if (this.svgMovable(el)) return this.nudgeSvg(el, dx, dy);
      const n = this.nudge && this.nudge.el === el ? this.nudge : { el, from: this.box(el), flow: this.inFlow(el) };
      n.left = (n.left ?? round(n.from.left)) + dx;
      n.top = (n.top ?? round(n.from.top)) + dy;
      if (n.flow) el.style.position = 'relative';
      el.style.left = `${n.left}px`;
      el.style.top = `${n.top}px`;
      clearTimeout(n.timer);
      n.timer = setTimeout(() => this.flushNudge(), this.opts.nudgeDelay);
      this.nudge = n;
      this.update();
    },

    /** nudgeBy for a drawing part: the stage px add up, and one svg message follows once they settle. */
    nudgeSvg(el, dx, dy) {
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
        if (n.attrs && this.svgMoved(n.attrs)) this.post({ type: 'svg', id: this.keyOf(n.el), attrs: n.attrs });
        return;
      }
      if (n.left !== round(n.from.left) || n.top !== round(n.from.top)) {
        this.post({ type: 'move', id: this.keyOf(n.el), left: n.left, top: n.top, ...(n.flow ? { position: 'relative' } : {}) });
      }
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
      if (id !== this.sel) this.select(id);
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
