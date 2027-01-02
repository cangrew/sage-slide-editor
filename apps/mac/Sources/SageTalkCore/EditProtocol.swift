import Foundation

// Editing (Phase 3): talk.edit and talk.revert. Mirrors the "Editing" section of
// packages/sidecar/src/protocol.ts and docs/rpc.md. The app keeps the undo stack of inverses;
// the sidecar applies them and refuses one whose files changed since (EditConflict).

extension SidecarProtocol.Method {
    public static let edit = "talk.edit"
    public static let revert = "talk.revert"
}

extension SidecarProtocol.ErrorCode {
    public static let editFailed = -32010
    public static let editConflict = -32011
}

extension SidecarProtocol {
    /// A byte-range replacement ([start, end) UTF-16 offsets) in a talk file.
    public struct WirePatch: Codable, Equatable, Sendable {
        public var file: String
        public var range: [Int]
        public var newText: String
        public init(file: String, range: [Int], newText: String) { self.file = file; self.range = range; self.newText = newText }
    }

    /// Undoes one edit; `digests` are the sha256 of each touched file as the edit left it.
    public struct Inverse: Codable, Equatable, Sendable {
        public var patches: [WirePatch]
        public var digests: [String: String]
        public init(patches: [WirePatch] = [], digests: [String: String] = [:]) { self.patches = patches; self.digests = digests }
        public var isEmpty: Bool { patches.isEmpty }
    }

    public struct StretchSkip: Codable, Equatable, Sendable {
        public var file: String
        public var line: Int
        public var col: Int
        public var call: String
        public var reason: String
    }

    public struct StretchInfo: Codable, Equatable, Sendable {
        public var stretched: Int
        public var skipped: [StretchSkip]
    }

    public struct EditResult: Codable, Equatable, Sendable {
        public var inverse: Inverse
        public var changed: [String]
        public var ok: Bool
        public var diagnostics: [Diagnostic]
        public var holds: [WireHold]?
        public var stretch: StretchInfo?
        /// An element op on an address (`g1>div.t`, an element without an id): the id the edit gave it.
        public var assigned: String?
        public init(inverse: Inverse, changed: [String], ok: Bool = true, diagnostics: [Diagnostic] = [],
                    holds: [WireHold]? = nil, stretch: StretchInfo? = nil, assigned: String? = nil) {
            self.inverse = inverse; self.changed = changed; self.ok = ok; self.diagnostics = diagnostics
            self.holds = holds; self.stretch = stretch; self.assigned = assigned
        }
    }
}

/// A value that may be set, explicitly removed (JSON null), or left out (Swift nil).
public enum Settable<Value: Codable & Equatable & Sendable>: Codable, Equatable, Sendable {
    case set(Value)
    case remove

    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        self = c.decodeNil() ? .remove : .set(try c.decode(Value.self))
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .set(let v): try c.encode(v)
        case .remove: try c.encodeNil()
        }
    }
    public var value: Value? { if case .set(let v) = self { v } else { nil } }
}

/// A CSS value for setStyle: a px number or a raw CSS string.
public enum StyleValue: Codable, Equatable, Sendable {
    case px(Double)
    case css(String)
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let d = try? c.decode(Double.self) { self = .px(d) } else { self = .css(try c.decode(String.self)) }
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .px(let d): try c.encode(d)
        case .css(let s): try c.encode(s)
        }
    }
}

/// setAttr's value: a string, a bare attribute (true), or removal (null).
public enum AttrValue: Codable, Equatable, Sendable {
    case string(String)
    case bare
    case remove
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .remove }
        else if let b = try? c.decode(Bool.self), b { self = .bare }
        else { self = .string(try c.decode(String.self)) }
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .string(let s): try c.encode(s)
        case .bare: try c.encode(true)
        case .remove: try c.encodeNil()
        }
    }
}

/// reorderElement's target: a direction (a JSON string), or the sibling index to take (`{index}`).
public enum StackTo: Codable, Equatable, Sendable {
    case front
    case back
    case forward
    case backward
    case index(Int)

    private enum IndexKey: String, CodingKey { case index }
    public init(from decoder: Decoder) throws {
        guard let s = try? decoder.singleValueContainer().decode(String.self) else {
            self = .index(try decoder.container(keyedBy: IndexKey.self).decode(Int.self, forKey: .index))
            return
        }
        switch s {
        case "front": self = .front
        case "back": self = .back
        case "forward": self = .forward
        case "backward": self = .backward
        default: throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "unknown stacking direction \(s)"))
        }
    }
    public func encode(to encoder: Encoder) throws {
        let direction: String
        switch self {
        case .index(let i):
            var c = encoder.container(keyedBy: IndexKey.self)
            try c.encode(i, forKey: .index)
            return
        case .front: direction = "front"
        case .back: direction = "back"
        case .forward: direction = "forward"
        case .backward: direction = "backward"
        }
        var c = encoder.singleValueContainer()
        try c.encode(direction)
    }
}

/// An SVG attribute value for setSvgAttrs and insertSvgElement: a number, a string, or removal (null; refused by core on insert).
public enum SvgAttrValue: Codable, Equatable, Sendable {
    case number(Double)
    case string(String)
    case remove
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .remove }
        else if let d = try? c.decode(Double.self) { self = .number(d) }
        else { self = .string(try c.decode(String.self)) }
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .number(let d): try c.encode(d)
        case .string(let s): try c.encode(s)
        case .remove: try c.encodeNil()
        }
    }
}

/// The undo menu's name for an SVG attribute change. It looks only at key names (TS: svgAttrsTitle), so a
/// merged `transform` reads Move and a `d` or `points` rewrite reads Edit Shape.
func svgAttrsTitle(_ attrs: [String: SvgAttrValue]) -> String {
    if ["width", "height", "r", "rx", "ry"].contains(where: { attrs[$0] != nil }) { return "Resize" }
    if ["x", "y", "cx", "cy", "x1", "y1", "x2", "y2", "transform"].contains(where: { attrs[$0] != nil }) { return "Move" }
    return "Edit Shape"
}

public struct StyleArgs: Codable, Equatable, Sendable {
    public var left: Settable<StyleValue>?
    public var top: Settable<StyleValue>?
    public var width: Settable<StyleValue>?
    public var height: Settable<StyleValue>?
    public var fontSize: Settable<StyleValue>?
    // Text formatting (format bar, inspector): CSS strings; fontWeight may also be a number.
    public var color: Settable<StyleValue>?
    public var textAlign: Settable<StyleValue>?
    public var fontWeight: Settable<StyleValue>?
    public var fontStyle: Settable<StyleValue>?
    public var fontFamily: Settable<StyleValue>?
    public var textDecoration: Settable<StyleValue>?
    /// "relative" when the canvas moves an object that sat in the page flow.
    public var position: Settable<StyleValue>?
    // Fill and border (inspector). borderStyle: solid, dashed, dotted or none. Like color, background and
    // borderColor decode loosely (a number becomes .px); the sidecar and core refuse anything but a string.
    public var background: Settable<StyleValue>?
    public var borderColor: Settable<StyleValue>?
    public var borderWidth: Settable<StyleValue>?
    public var borderStyle: Settable<StyleValue>?
    public var borderRadius: Settable<StyleValue>?
    // Written without a unit: opacity 0 to 1, zIndex an integer of 0 or more.
    public var opacity: Settable<StyleValue>?
    public var zIndex: Settable<StyleValue>?
    /// Degrees from -360 to 360: a number (written with a deg unit) or a plain deg string.
    public var rotate: Settable<StyleValue>?
    public init(left: Settable<StyleValue>? = nil, top: Settable<StyleValue>? = nil, width: Settable<StyleValue>? = nil,
                height: Settable<StyleValue>? = nil, fontSize: Settable<StyleValue>? = nil,
                color: Settable<StyleValue>? = nil, textAlign: Settable<StyleValue>? = nil, fontWeight: Settable<StyleValue>? = nil,
                fontStyle: Settable<StyleValue>? = nil, fontFamily: Settable<StyleValue>? = nil, textDecoration: Settable<StyleValue>? = nil,
                position: Settable<StyleValue>? = nil,
                background: Settable<StyleValue>? = nil, borderColor: Settable<StyleValue>? = nil, borderWidth: Settable<StyleValue>? = nil,
                borderStyle: Settable<StyleValue>? = nil, borderRadius: Settable<StyleValue>? = nil,
                opacity: Settable<StyleValue>? = nil, zIndex: Settable<StyleValue>? = nil, rotate: Settable<StyleValue>? = nil) {
        self.left = left; self.top = top; self.width = width; self.height = height; self.fontSize = fontSize
        self.color = color; self.textAlign = textAlign; self.fontWeight = fontWeight
        self.fontStyle = fontStyle; self.fontFamily = fontFamily; self.textDecoration = textDecoration
        self.position = position
        self.background = background; self.borderColor = borderColor; self.borderWidth = borderWidth
        self.borderStyle = borderStyle; self.borderRadius = borderRadius; self.opacity = opacity; self.zIndex = zIndex
        self.rotate = rotate
    }
    private enum CodingKeys: String, CodingKey { case left, top, width, height, fontSize, color, textAlign, fontWeight, fontStyle, fontFamily, textDecoration, position,
                                             background, borderColor, borderWidth, borderStyle, borderRadius, opacity, zIndex, rotate }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func v(_ k: CodingKeys) throws -> Settable<StyleValue>? { try c.decodeSettable(StyleValue.self, forKey: k) }
        self.init(left: try v(.left), top: try v(.top), width: try v(.width), height: try v(.height), fontSize: try v(.fontSize),
                  color: try v(.color), textAlign: try v(.textAlign), fontWeight: try v(.fontWeight),
                  fontStyle: try v(.fontStyle), fontFamily: try v(.fontFamily), textDecoration: try v(.textDecoration),
                  position: try v(.position),
                  background: try v(.background), borderColor: try v(.borderColor), borderWidth: try v(.borderWidth),
                  borderStyle: try v(.borderStyle), borderRadius: try v(.borderRadius),
                  opacity: try v(.opacity), zIndex: try v(.zIndex), rotate: try v(.rotate))
    }
    /// True when only text-formatting keys are set.
    public var isTextFormat: Bool {
        left == nil && top == nil && width == nil && height == nil && fontSize == nil && position == nil &&
            (color != nil || textAlign != nil || fontWeight != nil || fontStyle != nil || fontFamily != nil || textDecoration != nil)
    }
    /// The undo menu's name for this style change.
    public var title: String {
        if width != nil || height != nil { return "Resize" }
        if fontSize != nil { return "Font Size" }
        if left != nil || top != nil { return "Move" }
        if fontFamily != nil { return "Font" }
        if color != nil { return "Text Color" }
        if textAlign != nil { return "Alignment" }
        if fontWeight != nil { return "Bold" }
        if fontStyle != nil { return "Italic" }
        if textDecoration != nil { return "Underline" }
        if background != nil { return "Fill" }
        if borderColor != nil || borderWidth != nil || borderStyle != nil { return "Border" }
        if borderRadius != nil { return "Corner Radius" }
        if opacity != nil { return "Opacity" }
        if zIndex != nil { return "Arrange" }
        if rotate != nil { return "Rotate" }
        return "Style"
    }
    /// Pixel values; nil leaves a property alone.
    /// `position`: a CSS position value to set with them (nil leaves it alone).
    public static func px(left: Double? = nil, top: Double? = nil, width: Double? = nil, height: Double? = nil, fontSize: Double? = nil,
                          position: String? = nil) -> StyleArgs {
        func v(_ d: Double?) -> Settable<StyleValue>? { d.map { .set(.px($0)) } }
        return StyleArgs(left: v(left), top: v(top), width: v(width), height: v(height), fontSize: v(fontSize),
                         position: position.map { .set(.css($0)) })
    }
}

/// A stage point in CSS px: an arrow endpoint.
public struct ArrowPoint: Codable, Equatable, Sendable {
    public var x: Double
    public var y: Double
    public init(x: Double, y: Double) { self.x = x; self.y = y }
}

public struct NewBeat: Codable, Equatable, Sendable {
    public var id: String
    public var label: String
    public var notes: String?
    public var hold: Double?
    public init(id: String, label: String, notes: String? = nil, hold: Double? = nil) {
        self.id = id; self.label = label; self.notes = notes; self.hold = hold
    }
}

public struct BeatProps: Codable, Equatable, Sendable {
    public var label: String?
    public var backup: Settable<Bool>?
    public var dark: Settable<Bool>?
    public init(label: String? = nil, backup: Settable<Bool>? = nil, dark: Settable<Bool>? = nil) {
        self.label = label; self.backup = backup; self.dark = dark
    }
    private enum CodingKeys: String, CodingKey { case label, backup, dark }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(label: try c.decodeIfPresent(String.self, forKey: .label), backup: try c.decodeSettable(Bool.self, forKey: .backup),
                  dark: try c.decodeSettable(Bool.self, forKey: .dark))
    }
}

public struct ChapterProps: Codable, Equatable, Sendable {
    public var label: String?
    public var dark: Settable<Bool>?
    public var `private`: Settable<Bool>?
    public var backup: Settable<Bool>?
    public init(label: String? = nil, dark: Settable<Bool>? = nil, private: Settable<Bool>? = nil, backup: Settable<Bool>? = nil) {
        self.label = label; self.dark = dark; self.private = `private`; self.backup = backup
    }
    private enum CodingKeys: String, CodingKey { case label, dark, `private`, backup }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(label: try c.decodeIfPresent(String.self, forKey: .label), dark: try c.decodeSettable(Bool.self, forKey: .dark),
                  private: try c.decodeSettable(Bool.self, forKey: .private), backup: try c.decodeSettable(Bool.self, forKey: .backup))
    }
}

// Synthesized decoding turns an explicit null into nil (absent); this keeps it as `.remove`.
extension KeyedDecodingContainer {
    func decodeSettable<V>(_ type: V.Type, forKey key: Key) throws -> Settable<V>? {
        guard contains(key) else { return nil }
        return try decodeNil(forKey: key) ? .remove : .set(decode(V.self, forKey: key))
    }
}

/// Who made an inserted or pasted element, its `data-made`: the sidecar accepts only these two.
public enum MadeBy: String, Codable, Sendable { case app, claude }

/// insertElement args: a new x-<kind> element in the .scene #root. `made` (default app) becomes data-made.
/// Kind arrow takes `arrow` and no box; every other kind takes `box` and no arrow.
public struct InsertElementArgs: Codable, Equatable, Sendable {
    public enum Kind: String, Codable, Sendable { case text, box, ellipse, image, arrow }
    public enum MadeBy: String, Codable, Sendable { case app, claude }
    public struct Box: Codable, Equatable, Sendable {
        public var x: Double
        public var y: Double
        public var w: Double
        public var h: Double
        public init(x: Double, y: Double, w: Double, h: Double) { self.x = x; self.y = y; self.w = w; self.h = h }
    }
    /// An arrow's endpoints (stage px), head (end, both or none; default end) and width (1 to 24; default 2).
    public struct Arrow: Codable, Equatable, Sendable {
        public var from: ArrowPoint
        public var to: ArrowPoint
        public var head: String?
        public var width: Double?
        public init(from: ArrowPoint, to: ArrowPoint, head: String? = nil, width: Double? = nil) {
            self.from = from; self.to = to; self.head = head; self.width = width
        }
    }
    public var kind: Kind
    public var root: String
    public var id: String
    public var box: Box?
    public var arrow: Arrow?
    public var text: String?
    public var src: String?
    public var alt: String?
    public var made: MadeBy?
    public init(kind: Kind, root: String, id: String, box: Box? = nil, arrow: Arrow? = nil, text: String? = nil, src: String? = nil,
                alt: String? = nil, made: MadeBy? = nil) {
        self.kind = kind; self.root = root; self.id = id; self.box = box; self.arrow = arrow
        self.text = text; self.src = src; self.alt = alt; self.made = made
    }
}

/// groupElements: the members, the wrapper's id and box, each member's place inside it, and
/// who made it ("app" or "claude"; nil means app).
public struct GroupArgs: Equatable, Sendable {
    public var ids: [String]
    public var id: String
    public var box: Box
    public var children: [String: Point]
    public var made: String?
    public var scene: String?
    public init(ids: [String], id: String, box: Box, children: [String: Point], made: String? = nil, scene: String? = nil) {
        self.ids = ids; self.id = id; self.box = box; self.children = children; self.made = made; self.scene = scene
    }

    /// Nested so the names never clash with SwiftUI's GroupBox in files importing both modules.
    public struct Box: Codable, Equatable, Sendable {
        public var left: Double
        public var top: Double
        public var width: Double
        public var height: Double
        public init(left: Double, top: Double, width: Double, height: Double) {
            self.left = left; self.top = top; self.width = width; self.height = height
        }
    }

    public struct Point: Codable, Equatable, Sendable {
        public var left: Double
        public var top: Double
        public init(left: Double, top: Double) { self.left = left; self.top = top }
    }
}

/// ungroupElement: the wrapper's id and each child's place in the wrapper's parent.
public struct UngroupArgs: Equatable, Sendable {
    public var id: String
    public var children: [String: GroupArgs.Point]
    public var scene: String?
    public init(id: String, children: [String: GroupArgs.Point], scene: String? = nil) {
        self.id = id; self.children = children; self.scene = scene
    }
}

/// One talk.edit operation (`{op, args}` on the wire).
public enum EditOp: Codable, Equatable, Sendable {
    case setText(id: String, html: String, scene: String? = nil)
    case setStyle(id: String, style: StyleArgs, scene: String? = nil)
    case setAttr(id: String, name: String, value: AttrValue, scene: String? = nil)
    case deleteElement(id: String, scene: String? = nil)
    /// Restacks #id among its element siblings.
    case reorderElement(id: String, to: StackTo, scene: String? = nil)
    /// Moves the endpoints of the x-arrow #id; `head` ("end", "both" or "none") and `width` (1 to 24) change only when given.
    case setArrow(id: String, from: ArrowPoint, to: ArrowPoint, head: String? = nil, width: Double? = nil, scene: String? = nil)
    case setSvgAttrs(id: String, attrs: [String: SvgAttrValue], scene: String? = nil)
    /// One SVG part inside the svg or g `parent` (an id or an address).
    case insertSvgElement(parent: String, tag: String, attrs: [String: SvgAttrValue]? = nil, text: String? = nil, index: Int? = nil, scene: String? = nil)
    /// Removes SVG parts or x-wires layers (ids or addresses) of one scene in one edit.
    case deleteSvgParts(keys: [String], scene: String? = nil)
    case insertBeat(chapter: String, index: Int, beat: NewBeat)
    case deleteBeat(ref: String)
    case duplicateBeat(ref: String, newId: String, label: String? = nil)
    case moveBeat(ref: String, chapter: String, index: Int)
    case setHold(ref: String, hold: Double?)
    case setNotes(ref: String, notes: String?)
    /// Replaces the beat's builds array (steps as JSON objects); nil removes it, sent as an explicit null.
    case setBuilds(ref: String, builds: [JSONValue]?)
    /// Adds or replaces the talk-local preset `id` (a sage-preset/1 document, always a JSON object); nil removes it, sent as an explicit null.
    case setPreset(id: String, preset: [String: JSONValue]?)
    case stretchBeat(ref: String, factor: Double)
    case setBeat(ref: String, props: BeatProps)
    case setChapter(chapter: String, props: ChapterProps)
    /// A copy of one element as the last child of the .scene element #root, moved by dx, dy; its
    /// id becomes `id` and each descendant id d becomes `id-d`. `made` is "app" (default) or "claude".
    case pasteElement(id: String, root: String, html: String, dx: Double, dy: Double, made: MadeBy? = nil)
    /// Rewrites one literal motion cue in beat `ref`: its time, duration, method or options.
    case setCue(ref: String, key: CueKey, set: CueSet)
    /// Removes one motion cue from beat `ref`: its whole statement, or an expression body that is exactly the call.
    case deleteCue(ref: String, key: CueKey)
    /// Appends one literal motion cue to beat `ref`, adding its registration when the beat has none.
    case insertCue(ref: String, cue: NewCue)
    case insertElement(InsertElementArgs)
    case groupElements(GroupArgs)
    case ungroupElement(UngroupArgs)
    /// Leaf ops applied in order across files as one edit: one undo, titled `title`. Steps cannot be batches.
    indirect case batch(title: String, ops: [EditOp])

    /// The element an element op (setText, setStyle, setAttr, setSvgAttrs, setArrow, deleteElement, reorderElement) edits, an id or an address; pasteElement's new id.
    public var elementId: String? {
        switch self {
        case .setText(let id, _, _), .setStyle(let id, _, _), .setAttr(let id, _, _, _), .setSvgAttrs(let id, _, _), .setArrow(let id, _, _, _, _, _), .deleteElement(let id, _), .reorderElement(let id, _, _), .pasteElement(let id, _, _, _, _, _): id
        case .insertElement(let args): args.id
        default: nil
        }
    }

    public var name: String {
        switch self {
        case .setText: "setText"
        case .setStyle: "setStyle"
        case .setAttr: "setAttr"
        case .deleteElement: "deleteElement"
        case .reorderElement: "reorderElement"
        case .setArrow: "setArrow"
        case .setSvgAttrs: "setSvgAttrs"
        case .insertSvgElement: "insertSvgElement"
        case .deleteSvgParts: "deleteSvgParts"
        case .insertBeat: "insertBeat"
        case .deleteBeat: "deleteBeat"
        case .duplicateBeat: "duplicateBeat"
        case .moveBeat: "moveBeat"
        case .setHold: "setHold"
        case .setNotes: "setNotes"
        case .setBuilds: "setBuilds"
        case .setPreset: "setPreset"
        case .stretchBeat: "stretchBeat"
        case .setBeat: "setBeat"
        case .setChapter: "setChapter"
        case .pasteElement: "pasteElement"
        case .setCue: "setCue"
        case .deleteCue: "deleteCue"
        case .insertCue: "insertCue"
        case .insertElement: "insertElement"
        case .groupElements: "groupElements"
        case .ungroupElement: "ungroupElement"
        case .batch: "batch"
        }
    }

    public static let allNames = ["setText", "setStyle", "setAttr", "setSvgAttrs", "insertSvgElement", "deleteSvgParts", "setArrow", "deleteElement", "reorderElement", "insertBeat", "deleteBeat", "duplicateBeat", "moveBeat",
                                  "setHold", "setNotes", "setBuilds", "setPreset", "stretchBeat", "setBeat", "setChapter", "setCue", "deleteCue",
                                  "insertCue", "pasteElement", "insertElement", "groupElements", "ungroupElement", "batch"]

    /// The most steps one batch may hold; the sidecar's `MAX_BATCH_OPS`.
    public static let maxBatchOps = 200
    /// The characters JS `String.prototype.trim` strips, so a blank title means the same on every side.
    private static let jsTrimmed = CharacterSet.whitespacesAndNewlines
        .subtracting(CharacterSet(charactersIn: "\u{0085}"))
        .union(CharacterSet(charactersIn: "\u{FEFF}"))

    private enum K: String, CodingKey { case op, args }
    private enum A: String, CodingKey {
        case id, html, scene, style, name, value, attrs, chapter, index, beat, ref, newId, label, hold, notes, builds, preset, factor, props, title, ops, key, set, cue
        case from, to, head, width
        case kind, root, box, arrow, text, src, alt, made, dx, dy
        case ids, children
        case parent, tag, keys
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: K.self)
        let op = try c.decode(String.self, forKey: .op)
        let a = try c.nestedContainer(keyedBy: A.self, forKey: .args)
        switch op {
        case "setText": self = .setText(id: try a.decode(String.self, forKey: .id), html: try a.decode(String.self, forKey: .html), scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "setStyle": self = .setStyle(id: try a.decode(String.self, forKey: .id), style: try a.decode(StyleArgs.self, forKey: .style), scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "setAttr": self = .setAttr(id: try a.decode(String.self, forKey: .id), name: try a.decode(String.self, forKey: .name), value: try a.decode(AttrValue.self, forKey: .value), scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "deleteElement": self = .deleteElement(id: try a.decode(String.self, forKey: .id), scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "reorderElement": self = .reorderElement(id: try a.decode(String.self, forKey: .id), to: try a.decode(StackTo.self, forKey: .to), scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "setArrow":
            self = .setArrow(id: try a.decode(String.self, forKey: .id), from: try a.decode(ArrowPoint.self, forKey: .from), to: try a.decode(ArrowPoint.self, forKey: .to),
                             head: try a.decodeIfPresent(String.self, forKey: .head), width: try a.decodeIfPresent(Double.self, forKey: .width),
                             scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "setSvgAttrs":
            let attrs = try a.decode([String: SvgAttrValue].self, forKey: .attrs)
            if attrs.isEmpty { throw DecodingError.dataCorruptedError(forKey: .attrs, in: a, debugDescription: "setSvgAttrs attrs is empty") }
            self = .setSvgAttrs(id: try a.decode(String.self, forKey: .id), attrs: attrs, scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "insertSvgElement": self = .insertSvgElement(parent: try a.decode(String.self, forKey: .parent), tag: try a.decode(String.self, forKey: .tag), attrs: try a.decodeIfPresent([String: SvgAttrValue].self, forKey: .attrs), text: try a.decodeIfPresent(String.self, forKey: .text), index: try a.decodeIfPresent(Int.self, forKey: .index), scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "deleteSvgParts": self = .deleteSvgParts(keys: try a.decode([String].self, forKey: .keys), scene: try a.decodeIfPresent(String.self, forKey: .scene))
        case "insertBeat": self = .insertBeat(chapter: try a.decode(String.self, forKey: .chapter), index: try a.decode(Int.self, forKey: .index), beat: try a.decode(NewBeat.self, forKey: .beat))
        case "deleteBeat": self = .deleteBeat(ref: try a.decode(String.self, forKey: .ref))
        case "duplicateBeat": self = .duplicateBeat(ref: try a.decode(String.self, forKey: .ref), newId: try a.decode(String.self, forKey: .newId), label: try a.decodeIfPresent(String.self, forKey: .label))
        case "moveBeat": self = .moveBeat(ref: try a.decode(String.self, forKey: .ref), chapter: try a.decode(String.self, forKey: .chapter), index: try a.decode(Int.self, forKey: .index))
        case "setHold": self = .setHold(ref: try a.decode(String.self, forKey: .ref), hold: try a.decode(Double?.self, forKey: .hold))
        case "setNotes": self = .setNotes(ref: try a.decode(String.self, forKey: .ref), notes: try a.decode(String?.self, forKey: .notes))
        case "setBuilds": self = .setBuilds(ref: try a.decode(String.self, forKey: .ref), builds: try a.decode([JSONValue]?.self, forKey: .builds))
        case "setPreset": self = .setPreset(id: try a.decode(String.self, forKey: .id), preset: try a.decode([String: JSONValue]?.self, forKey: .preset))
        case "stretchBeat": self = .stretchBeat(ref: try a.decode(String.self, forKey: .ref), factor: try a.decode(Double.self, forKey: .factor))
        case "setBeat": self = .setBeat(ref: try a.decode(String.self, forKey: .ref), props: try a.decode(BeatProps.self, forKey: .props))
        case "setChapter": self = .setChapter(chapter: try a.decode(String.self, forKey: .chapter), props: try a.decode(ChapterProps.self, forKey: .props))
        case "pasteElement": self = .pasteElement(id: try a.decode(String.self, forKey: .id), root: try a.decode(String.self, forKey: .root), html: try a.decode(String.self, forKey: .html),
                                                  dx: try a.decode(Double.self, forKey: .dx), dy: try a.decode(Double.self, forKey: .dy), made: try a.decodeIfPresent(MadeBy.self, forKey: .made))
        case "setCue": self = .setCue(ref: try a.decode(String.self, forKey: .ref), key: try a.decode(CueKey.self, forKey: .key), set: try a.decode(CueSet.self, forKey: .set))
        case "deleteCue": self = .deleteCue(ref: try a.decode(String.self, forKey: .ref), key: try a.decode(CueKey.self, forKey: .key))
        case "insertCue": self = .insertCue(ref: try a.decode(String.self, forKey: .ref), cue: try a.decode(NewCue.self, forKey: .cue))
        case "insertElement":
            self = .insertElement(InsertElementArgs(
                kind: try a.decode(InsertElementArgs.Kind.self, forKey: .kind), root: try a.decode(String.self, forKey: .root),
                id: try a.decode(String.self, forKey: .id), box: try a.decodeIfPresent(InsertElementArgs.Box.self, forKey: .box),
                arrow: try a.decodeIfPresent(InsertElementArgs.Arrow.self, forKey: .arrow),
                text: try a.decodeIfPresent(String.self, forKey: .text), src: try a.decodeIfPresent(String.self, forKey: .src),
                alt: try a.decodeIfPresent(String.self, forKey: .alt), made: try a.decodeIfPresent(InsertElementArgs.MadeBy.self, forKey: .made)))
        case "groupElements":
            self = .groupElements(GroupArgs(ids: try a.decode([String].self, forKey: .ids), id: try a.decode(String.self, forKey: .id),
                                            box: try a.decode(GroupArgs.Box.self, forKey: .box), children: try a.decode([String: GroupArgs.Point].self, forKey: .children),
                                            made: try a.decodeIfPresent(String.self, forKey: .made), scene: try a.decodeIfPresent(String.self, forKey: .scene)))
        case "ungroupElement":
            self = .ungroupElement(UngroupArgs(id: try a.decode(String.self, forKey: .id), children: try a.decode([String: GroupArgs.Point].self, forKey: .children),
                                               scene: try a.decodeIfPresent(String.self, forKey: .scene)))
        case "batch":
            let ops = try a.decode([EditOp].self, forKey: .ops)
            if ops.contains(where: { $0.name == "batch" }) {
                throw DecodingError.dataCorruptedError(forKey: .ops, in: a, debugDescription: "a batch cannot contain a batch")
            }
            if !(1...EditOp.maxBatchOps).contains(ops.count) {
                throw DecodingError.dataCorruptedError(forKey: .ops, in: a, debugDescription: "a batch holds 1 to \(EditOp.maxBatchOps) ops")
            }
            let title = try a.decode(String.self, forKey: .title)
            if title.trimmingCharacters(in: EditOp.jsTrimmed).isEmpty {
                throw DecodingError.dataCorruptedError(forKey: .title, in: a, debugDescription: "a batch needs a non-empty title")
            }
            self = .batch(title: title, ops: ops)
        default: throw DecodingError.dataCorruptedError(forKey: .op, in: c, debugDescription: "unknown edit op \(op)")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: K.self)
        try c.encode(name, forKey: .op)
        var a = c.nestedContainer(keyedBy: A.self, forKey: .args)
        switch self {
        case .setText(let id, let html, let scene):
            try a.encode(id, forKey: .id); try a.encode(html, forKey: .html); try a.encodeIfPresent(scene, forKey: .scene)
        case .setStyle(let id, let style, let scene):
            try a.encode(id, forKey: .id); try a.encode(style, forKey: .style); try a.encodeIfPresent(scene, forKey: .scene)
        case .setAttr(let id, let name, let value, let scene):
            try a.encode(id, forKey: .id); try a.encode(name, forKey: .name); try a.encode(value, forKey: .value)
            try a.encodeIfPresent(scene, forKey: .scene)
        case .deleteElement(let id, let scene):
            try a.encode(id, forKey: .id); try a.encodeIfPresent(scene, forKey: .scene)
        case .reorderElement(let id, let to, let scene):
            try a.encode(id, forKey: .id); try a.encode(to, forKey: .to); try a.encodeIfPresent(scene, forKey: .scene)
        case .setArrow(let id, let from, let to, let head, let width, let scene):
            try a.encode(id, forKey: .id); try a.encode(from, forKey: .from); try a.encode(to, forKey: .to)
            try a.encodeIfPresent(head, forKey: .head); try a.encodeIfPresent(width, forKey: .width); try a.encodeIfPresent(scene, forKey: .scene)
        case .setSvgAttrs(let id, let attrs, let scene):
            try a.encode(id, forKey: .id); try a.encode(attrs, forKey: .attrs); try a.encodeIfPresent(scene, forKey: .scene)
        case .insertSvgElement(let parent, let tag, let attrs, let text, let index, let scene):
            try a.encode(parent, forKey: .parent); try a.encode(tag, forKey: .tag); try a.encodeIfPresent(attrs, forKey: .attrs)
            try a.encodeIfPresent(text, forKey: .text); try a.encodeIfPresent(index, forKey: .index); try a.encodeIfPresent(scene, forKey: .scene)
        case .deleteSvgParts(let keys, let scene):
            try a.encode(keys, forKey: .keys); try a.encodeIfPresent(scene, forKey: .scene)
        case .insertBeat(let chapter, let index, let beat):
            try a.encode(chapter, forKey: .chapter); try a.encode(index, forKey: .index); try a.encode(beat, forKey: .beat)
        case .deleteBeat(let ref):
            try a.encode(ref, forKey: .ref)
        case .duplicateBeat(let ref, let newId, let label):
            try a.encode(ref, forKey: .ref); try a.encode(newId, forKey: .newId); try a.encodeIfPresent(label, forKey: .label)
        case .moveBeat(let ref, let chapter, let index):
            try a.encode(ref, forKey: .ref); try a.encode(chapter, forKey: .chapter); try a.encode(index, forKey: .index)
        case .setHold(let ref, let hold):
            try a.encode(ref, forKey: .ref); try a.encode(hold, forKey: .hold)
        case .setNotes(let ref, let notes):
            try a.encode(ref, forKey: .ref); try a.encode(notes, forKey: .notes)
        case .setBuilds(let ref, let builds):
            try a.encode(ref, forKey: .ref); try a.encode(builds, forKey: .builds)
        case .setPreset(let id, let preset):
            try a.encode(id, forKey: .id); try a.encode(preset, forKey: .preset)
        case .stretchBeat(let ref, let factor):
            try a.encode(ref, forKey: .ref); try a.encode(factor, forKey: .factor)
        case .setBeat(let ref, let props):
            try a.encode(ref, forKey: .ref); try a.encode(props, forKey: .props)
        case .setChapter(let chapter, let props):
            try a.encode(chapter, forKey: .chapter); try a.encode(props, forKey: .props)
        case .pasteElement(let id, let root, let html, let dx, let dy, let made):
            try a.encode(id, forKey: .id); try a.encode(root, forKey: .root); try a.encode(html, forKey: .html)
            try a.encode(dx, forKey: .dx); try a.encode(dy, forKey: .dy); try a.encodeIfPresent(made, forKey: .made)
        case .setCue(let ref, let key, let set):
            try a.encode(ref, forKey: .ref); try a.encode(key, forKey: .key); try a.encode(set, forKey: .set)
        case .deleteCue(let ref, let key):
            try a.encode(ref, forKey: .ref); try a.encode(key, forKey: .key)
        case .insertCue(let ref, let cue):
            try a.encode(ref, forKey: .ref); try a.encode(cue, forKey: .cue)
        case .insertElement(let e):
            try a.encode(e.kind, forKey: .kind); try a.encode(e.root, forKey: .root); try a.encode(e.id, forKey: .id)
            try a.encodeIfPresent(e.box, forKey: .box); try a.encodeIfPresent(e.arrow, forKey: .arrow)
            try a.encodeIfPresent(e.text, forKey: .text); try a.encodeIfPresent(e.src, forKey: .src)
            try a.encodeIfPresent(e.alt, forKey: .alt); try a.encodeIfPresent(e.made, forKey: .made)
        case .groupElements(let g):
            try a.encode(g.ids, forKey: .ids); try a.encode(g.id, forKey: .id); try a.encode(g.box, forKey: .box)
            try a.encode(g.children, forKey: .children); try a.encodeIfPresent(g.made, forKey: .made); try a.encodeIfPresent(g.scene, forKey: .scene)
        case .ungroupElement(let u):
            try a.encode(u.id, forKey: .id); try a.encode(u.children, forKey: .children); try a.encodeIfPresent(u.scene, forKey: .scene)
        case .batch(let title, let ops):
            try a.encode(title, forKey: .title); try a.encode(ops, forKey: .ops)
        }
    }

    /// The undo menu's name for this edit ("Undo Move", "Undo Set Hold").
    public var title: String {
        switch self {
        case .setText: "Edit Text"
        case .setStyle(_, let s, _): s.title
        case .setAttr(_, let name, _, _): name == "src" ? "Replace Image" : "Set Attribute"
        case .deleteElement: "Delete"
        case .reorderElement: "Arrange"
        case .setArrow: "Edit Arrow"
        case .setSvgAttrs(_, let attrs, _): svgAttrsTitle(attrs)
        case .insertSvgElement: "Insert Shape"
        case .deleteSvgParts: "Delete Shapes"
        case .insertBeat: "Insert Beat"
        case .deleteBeat: "Delete Beat"
        case .duplicateBeat: "Duplicate Beat"
        case .moveBeat: "Move Beat"
        case .setHold: "Set Hold"
        case .setNotes: "Edit Notes"
        case .setBuilds: "Timing"
        case .setPreset: "Animation Preset"
        case .stretchBeat: "Stretch Beat"
        case .setBeat: "Beat Settings"
        case .setChapter: "Chapter Settings"
        case .pasteElement: "Paste"
        case .setCue(_, _, let set): set.method == nil && set.opts == nil && (set.t != nil || set.dur != nil) ? "Retime Animation" : "Animation Options"
        case .deleteCue: "Delete Animation"
        case .insertCue: "Add Animation"
        case .insertElement: "Insert"
        case .groupElements: "Group"
        case .ungroupElement: "Ungroup"
        case .batch(let title, _): title
        }
    }
}

extension SidecarClient {
    /// talk.edit: applies one edit and rebuilds (the build can take a while on a large talk).
    public func edit(_ op: EditOp) async throws -> SidecarProtocol.EditResult {
        try await call(SidecarProtocol.Method.edit, op, timeout: .seconds(120))
    }

    /// talk.revert: applies an inverse; throws `.remote` with `editConflict` if a file changed since.
    public func revert(_ inverse: SidecarProtocol.Inverse) async throws -> SidecarProtocol.EditResult {
        try await call(SidecarProtocol.Method.revert, inverse, timeout: .seconds(120))
    }
}
