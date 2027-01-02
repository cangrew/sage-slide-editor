import Foundation

/// Names one motion cue site in a beat's JS: the method, its selector, the selector's ordinal
/// among same-method calls, and the call's source text (core staticCues' CueKey).
/// `sel` is nil for tween sites and non-literal selectors, and is always sent (as null).
public struct CueKey: Codable, Equatable, Sendable {
    public var method: String
    public var sel: String?
    public var nth: Int
    public var text: String
    public init(method: String, sel: String?, nth: Int, text: String) {
        self.method = method; self.sel = sel; self.nth = nth; self.text = text
    }
    private enum CodingKeys: String, CodingKey { case method, sel, nth, text }
    /// Writes `sel` explicitly, so a nil selector goes out as null rather than being omitted.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(method, forKey: .method)
        try c.encode(sel, forKey: .sel)
        try c.encode(nth, forKey: .nth)
        try c.encode(text, forKey: .text)
    }
}

/// One cue option value: a number, a string, a bool, or removal (null).
public enum CueOptValue: Codable, Equatable, Sendable {
    case number(Double)
    case string(String)
    case bool(Bool)
    case remove
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        // Bool first: a JSON true must not become the number 1.
        if c.decodeNil() { self = .remove }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let d = try? c.decode(Double.self) { self = .number(d) }
        else { self = .string(try c.decode(String.self)) }
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .number(let d): try c.encode(d)
        case .string(let s): try c.encode(s)
        case .bool(let b): try c.encode(b)
        case .remove: try c.encodeNil()
        }
    }
}

/// setCue's changes: absent fields are left alone; an opts key set to `.remove` deletes it.
public struct CueSet: Codable, Equatable, Sendable {
    public var t: Double?
    public var dur: Double?
    public var method: String?
    public var opts: [String: CueOptValue]?
    public init(t: Double? = nil, dur: Double? = nil, method: String? = nil, opts: [String: CueOptValue]? = nil) {
        self.t = t; self.dur = dur; self.method = method; self.opts = opts
    }
    private enum CodingKeys: String, CodingKey { case t, dur, method, opts }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(t: try c.decodeNonNull(Double.self, forKey: .t), dur: try c.decodeNonNull(Double.self, forKey: .dur),
                  method: try c.decodeNonNull(String.self, forKey: .method),
                  opts: try c.decodeNonNull([String: CueOptValue].self, forKey: .opts))
    }
    /// Absent fields stay off the wire; `.remove` inside opts encodes as an explicit null.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(t, forKey: .t)
        try c.encodeIfPresent(dur, forKey: .dur)
        try c.encodeIfPresent(method, forKey: .method)
        try c.encodeIfPresent(opts, forKey: .opts)
    }
}

/// insertCue's new call: a CUE_OPTIONS method, its selector (always sent, nil as null), time,
/// and optional duration and literal options. Decoding refuses a `.remove` option value, as the sidecar does.
public struct NewCue: Codable, Equatable, Sendable {
    public var method: String
    public var sel: String?
    public var t: Double
    public var dur: Double?
    public var opts: [String: CueOptValue]?
    public init(method: String, sel: String?, t: Double, dur: Double? = nil, opts: [String: CueOptValue]? = nil) {
        self.method = method; self.sel = sel; self.t = t; self.dur = dur; self.opts = opts
    }
    private enum CodingKeys: String, CodingKey { case method, sel, t, dur, opts }
    /// Refuses what the sidecar and app-core refuse: a missing `sel` and a null option value.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard c.contains(.sel) else {
            throw DecodingError.keyNotFound(CodingKeys.sel, .init(codingPath: c.codingPath, debugDescription: "sel must be sent, as null for none"))
        }
        var sel: String? = nil
        if try !c.decodeNil(forKey: .sel) { sel = try c.decode(String.self, forKey: .sel) }
        let opts = try c.decodeNonNull([String: CueOptValue].self, forKey: .opts)
        if opts?.values.contains(.remove) == true {
            throw DecodingError.dataCorruptedError(forKey: .opts, in: c, debugDescription: "an insertCue option value cannot be null")
        }
        self.init(method: try c.decode(String.self, forKey: .method), sel: sel,
                  t: try c.decode(Double.self, forKey: .t), dur: try c.decodeNonNull(Double.self, forKey: .dur), opts: opts)
    }
    /// `sel` goes out explicitly (null when nil); absent `dur` and `opts` stay off the wire.
    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(method, forKey: .method)
        try c.encode(sel, forKey: .sel)
        try c.encode(t, forKey: .t)
        try c.encodeIfPresent(dur, forKey: .dur)
        try c.encodeIfPresent(opts, forKey: .opts)
    }
}

// decodeIfPresent reads an explicit null as absent; setCue's top-level fields reject it instead.
extension KeyedDecodingContainer {
    func decodeNonNull<V: Decodable>(_ type: V.Type, forKey key: Key) throws -> V? {
        guard contains(key) else { return nil }
        if try decodeNil(forKey: key) {
            throw DecodingError.valueNotFound(V.self, .init(codingPath: codingPath + [key as any CodingKey],
                                                             debugDescription: "\(key.stringValue) may be absent but not null"))
        }
        return try decode(V.self, forKey: key)
    }
}
