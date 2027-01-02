# Presets (`sage-preset/1`)

A preset is a named, declarative animation (Fly In, Pulse, Fade Out, an arc path) that a build
step in `talk.json` plays on one element. It is data only: params plus keyframed calls, never
code. The GUI's gallery, the preview, the film and Claude all expand it through the same core
expander, so a preset that validates plays the same everywhere.

Use a preset when an element needs a standard entrance, emphasis, exit or path and Kevin may
retime or restyle it in the Timing and Animation tabs. Keep hand-written `B.*` calls in
`beats/<chapter>.js` for choreography a preset cannot express.

## In the SAGE app

- `talk_preset_list`: the built-ins, the talk's own presets and Kevin's library, with ids,
  names and categories.
- `talk_preset_get {id}`: one preset document, to read or to copy as a starting point.
- `talk_preset_save {preset, replace?}`: validates the document, runs a dry-run expand, stamps
  `made: "claude"` and writes it to the talk's `presets` member. Problems come back as
  `path: message` lines; fix and call again. Replacing an id that build steps already use needs
  `replace: true`.

Saves are **talk only**. Claude never writes to Kevin's library; only Kevin saves a preset to
My library. A saved preset is part of the turn, so Revert on the turn review card removes it.
In the gallery it shows under This talk as New from Claude. Then put it on an element with
`talk_builds` (add a step with `preset: "<id>"`), not by hand-editing `talk.json`.

## The document

```json
{
  "format": "sage-preset/1",
  "id": "swing-in",
  "name": "Swing In",
  "category": "entrance",
  "description": "Swings into place from a small tilt while fading in.",
  "dur": 0.9,
  "params": {
    "angle": { "type": "number", "label": "Tilt (deg)", "default": 12, "min": 0, "max": 45, "step": 1 },
    "distance": { "type": "number", "label": "Drop (px)", "default": 24, "min": 0, "max": 200, "step": 1 }
  },
  "calls": [{
    "fn": "anim", "dur": "dur", "ease": "out",
    "kf": [
      { "offset": 0, "opacity": 0, "rotate": "{-angle}deg", "translate": "0px {-distance}px" },
      { "offset": 0.7, "opacity": 1, "rotate": "{angle * 0.25}deg", "translate": "0px 0px" },
      { "offset": 1, "opacity": 1, "rotate": "0deg", "translate": "0px 0px" }
    ]
  }]
}
```

- `id` is a lowercase slug and equals its key in the talk's `presets` member. A talk preset with
  a built-in's id shadows the built-in once it validates (an invalid one is ignored and the
  built-in plays); pick a new id instead.
- `category`: `entrance`, `emphasis`, `exit` or `path`. An entrance that touches opacity ends at
  opacity 1.
- `dur` is the default length in seconds (at most 60); a step's `dur` overrides it.
- `params` (at most 16): `number` (`default`, optional `min`, `max`, `step`; values are clamped),
  `enum` (`values` maps a slug to an object of numbers, read as `direction.x`) and `color`
  (hex, `rgb()`, `hsl()`, a colour keyword or `var(--token)`; not `oklch` or `color-mix`). Name
  params with lowercase letters and digits only (`distance`, `angle2`): a hyphenated name such as
  `drop-px` reads as `drop - px` in an expression. A bad step param falls back to its default
  with a warning.
- `calls` (1 to 8): `fn` is `anim`, `draw` (a stroke, `draw` 0 to 1) or `type` (text, `type`
  0 to 1); `at`, `dur` and `stagger` are seconds or expressions; `ease` is `out`, `in`, `inOut`,
  `spring`, `linear` or a CSS easing; `sub` is a class suffix such as `" .w"` for per-word calls;
  `stagger` is for `anim` only; `path: true` samples the motion path. Each call has 1 to 32
  keyframes, with `offset` in 0..1 and never decreasing.
- `made` is stamped by the app (`app`) or by `talk_preset_save` (`claude`); do not set it.
- Unknown properties are errors. `code` and `lib` members are refused: presets are declarative.

## Expressions

Keyframe and CSS strings may hold `{expr}` slots: numbers, params, `enum.field`, `+ - * / %`,
unary minus and parentheses, as in `"{direction.x * distance}px 0px"`. `dur` is always in scope.
The time fields `at`, `dur` and `stagger` take a number or a bare expression with no braces
(`"dur * 0.5"`, never `"{dur * 0.5}"`). There are no functions, no strings and no other names;
division by zero and non-finite results are errors.

## Whitelist

Keyframe properties: `offset`, `opacity`, `translate`, `rotate`, `scale`, `filter`, `clipPath`,
`draw`, `type`. Never `transform`. CSS values may call only `var(--token)`, `calc`, `min`,
`max`, `clamp`, the filter functions, the shape functions (`inset`, `circle`, `ellipse`,
`polygon`, `rect`, `xywh`), colour functions and easing functions. No `url()`, quotes,
semicolons, backslashes, `<`, `>`, line breaks or braces outside `{expr}` slots.

## Composition

Presets animate the individual `opacity`, `rotate` and `scale` properties, and these are
relative (`rel`) to the element's own inline values: opacity is multiplied by the inline
opacity, rotate is added to the inline rotate, scale multiplies the inline scale. So Spin on a
box rotated 30deg starts at 30deg, and Fade on a box at opacity 0.5 ends at 0.5. `translate` is
absolute. Only hand-written JS in `beats/<chapter>.js` animates `transform`; a preset never
does, so it never fights the element's position, rotation or size set in the inspector. In beats
JS, animate `transform` for rotation or scale, never the `rotate` or `scale` property, which
would replace the inspector's static value.

## Build steps and start modes

```json
{ "sel": "#s3-box", "preset": "swing-in", "params": { "angle": 8 }, "dur": 0.8, "start": "after", "t": 0.2 }
```

A step names exactly one of `effect` or `preset`. Steps play after the beat's JS, in order, and
count toward the beat's automatic hold. `start`:

- `beat` (the default): `t` seconds after the beat starts.
- `with`: at the previous step's start, plus `t`.
- `after`: at the previous step's end, plus `t`; a first step waits for the beat's JS to end.

Path presets read `points` (a list of `[x, y]`), `d` (an SVG path) and `return: true` from the
step's `params`.

## Built-ins

Entrance: `appear`, `fade`, `rise`, `fly-in`, `zoom-in`, `blur-in`, `wipe`, `pop`, `drop`,
`words-rise` (needs `.w` word spans), `typewriter`, `draw-line` (a stroke).
Emphasis: `pulse`, `shake`, `teeter`, `spin`, `grow`, `dim`, `glow`.
Exit: `disappear`, `fade-out`, `sink`, `fly-out`, `zoom-out`, `blur-out`, `wipe-out`.
Path: `path-line`, `path-arc`, `path-loop`, `path-zigzag`, `path-custom` (the step's own path).

Read one with `talk_preset_get` before writing a similar preset; prefer a built-in with params
over a new preset that only changes a number.

## Example: a gentle nudge

```json
{
  "format": "sage-preset/1",
  "id": "nudge",
  "name": "Nudge",
  "category": "emphasis",
  "description": "Grows slightly and settles, to point at a number.",
  "dur": 0.5,
  "params": { "to": { "type": "number", "label": "Scale", "default": 1.08, "min": 1, "max": 2, "step": 0.01 } },
  "calls": [{ "fn": "anim", "dur": "dur", "ease": "inOut", "kf": [{ "scale": 1 }, { "scale": "{to}" }, { "scale": 1 }] }]
}
```
