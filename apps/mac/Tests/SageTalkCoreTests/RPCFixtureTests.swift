import Foundation
import Testing
@testable import SageTalkCore

/// The same tests/rpc/*.json fixtures the sidecar's vitest suite validates (PLAN 12.5): each one
/// must decode into RPCMessage and re-encode to the same JSON, and its payload must round-trip
/// through the typed struct for its method, so a field renamed or added on either side fails.
enum RPCFixtures {
    static let directory = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // SageTalkCoreTests
        .deletingLastPathComponent() // Tests
        .deletingLastPathComponent() // mac
        .deletingLastPathComponent() // apps
        .deletingLastPathComponent() // repo root
        .appendingPathComponent("tests/rpc")

    static let names: [String] = ((try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? [])
        .filter { $0.hasSuffix(".json") }
        .sorted()

    enum Kind: String { case request, response, notification, error }

    /// `talk.open.response.legacy.json` -> ("talk.open", .response); `error.not-a-talk.json` -> ("", .error)
    static func parse(_ name: String) -> (method: String, kind: Kind)? {
        let tokens = name.replacingOccurrences(of: ".json", with: "").split(separator: ".").map(String.init)
        guard let k = tokens.firstIndex(where: { Kind(rawValue: $0) != nil }) else { return nil }
        return (tokens[..<k].joined(separator: "."), Kind(rawValue: tokens[k])!)
    }

    static func data(_ name: String) throws -> Data {
        try Data(contentsOf: directory.appendingPathComponent(name))
    }
}

@Suite struct RPCFixtureTests {
    typealias P = SidecarProtocol

    @Test func fixturesArePresent() {
        #expect(RPCFixtures.names.count > 20, "expected tests/rpc fixtures at \(RPCFixtures.directory.path)")
    }

    @Test(arguments: RPCFixtures.names)
    func roundTripsThroughRPCMessage(_ name: String) throws {
        let raw = try RPCFixtures.data(name)
        let original = try JSONDecoder().decode(JSONValue.self, from: raw)
        let message = try JSONDecoder().decode(RPCMessage.self, from: raw)
        let line = try NDJSONFramer.encode(message)
        #expect(line.last == 0x0A)
        #expect(!line.dropLast().contains(0x0A), "one message per line")
        let reencoded = try JSONDecoder().decode(JSONValue.self, from: line)
        #expect(reencoded == original)

        let (method, kind) = try #require(RPCFixtures.parse(name))
        switch kind {
        case .request:
            #expect(message.id != nil && message.method == method)
        case .notification:
            #expect(message.id == nil && message.method == method)
        case .response:
            #expect(message.isResponse && message.result != nil && message.error == nil)
        case .error:
            #expect(message.method == nil && message.result == nil && message.error != nil)
        }
    }

    @Test(arguments: RPCFixtures.names)
    func payloadRoundTripsThroughTypedStruct(_ name: String) throws {
        let message = try JSONDecoder().decode(RPCMessage.self, from: RPCFixtures.data(name))
        let (method, kind) = try #require(RPCFixtures.parse(name))
        switch kind {
        case .request:
            try Self.checkParams(method, message.params)
        case .response:
            try Self.checkResult(method, try #require(message.result))
        case .notification:
            switch method {
            case P.Notification.changed: try Self.roundTrip(message.params, as: P.ChangedParams.self)
            case P.Notification.built: try Self.roundTrip(message.params, as: P.BuiltParams.self)
            default: Issue.record("no typed struct for notification \(method)")
            }
        case .error:
            let e = try #require(message.error)
            let known = [P.ErrorCode.parseError, P.ErrorCode.invalidRequest, P.ErrorCode.methodNotFound, P.ErrorCode.invalidParams,
                         P.ErrorCode.internalError, P.ErrorCode.notATalk, P.ErrorCode.noTalkOpen, P.ErrorCode.unsupportedForKind,
                         P.ErrorCode.shuttingDown, P.ErrorCode.timeout, P.ErrorCode.editFailed, P.ErrorCode.editConflict]
            #expect(known.contains(e.code), "unknown error code \(e.code)")
        }
    }

    @Test func coversEveryMethodAndNotification() {
        let parsed = RPCFixtures.names.compactMap(RPCFixtures.parse)
        let methods = [P.Method.ping, P.Method.shutdown, P.Method.open, P.Method.close, P.Method.build, P.Method.layout, P.Method.watch,
                       P.Method.edit, P.Method.revert]
        for m in methods {
            #expect(parsed.contains { $0 == (m, .request) }, "\(m) request fixture")
            #expect(parsed.contains { $0 == (m, .response) }, "\(m) response fixture")
        }
        for n in [P.Notification.changed, P.Notification.built] {
            #expect(parsed.contains { $0 == (n, .notification) }, "\(n) fixture")
        }
    }

    @Test func everyEditOpHasARequestFixture() throws {
        var seen: Set<String> = []
        for name in RPCFixtures.names where name.hasPrefix("talk.edit.request.") {
            let msg = try JSONDecoder().decode(RPCMessage.self, from: RPCFixtures.data(name))
            seen.insert(try #require(msg.params).decode(as: EditOp.self).name)
        }
        #expect(seen == Set(EditOp.allNames))
    }

    @Test func batchDecodeRefusesABlankTitle() throws {
        let hold = #"{"op":"setHold","args":{"ref":"a.b","hold":1}}"#
        let batch = { (title: String) in Data(#"{"op":"batch","args":{"title":"\#(title)","ops":[\#(hold)]}}"#.utf8) }
        #expect(try JSONDecoder().decode(EditOp.self, from: batch("Group")) == .batch(title: "Group", ops: [.setHold(ref: "a.b", hold: 1)]))
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(EditOp.self, from: batch("")) }
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(EditOp.self, from: batch("  ")) }
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(EditOp.self, from: batch("\\uFEFF")) }
        #expect(try JSONDecoder().decode(EditOp.self, from: batch("\\u0085")) == .batch(title: "\u{0085}", ops: [.setHold(ref: "a.b", hold: 1)]))
    }

    @Test func batchDecodeRefusesAnEmptyOrOversizedOpList() throws {
        let hold = #"{"op":"setHold","args":{"ref":"a.b","hold":1}}"#
        let batch = { (count: Int) in
            Data(#"{"op":"batch","args":{"title":"G","ops":[\#(Array(repeating: hold, count: count).joined(separator: ","))]}}"#.utf8)
        }
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(EditOp.self, from: batch(0)) }
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(EditOp.self, from: batch(EditOp.maxBatchOps + 1)) }
        let full = try JSONDecoder().decode(EditOp.self, from: batch(EditOp.maxBatchOps))
        #expect(full == .batch(title: "G", ops: Array(repeating: .setHold(ref: "a.b", hold: 1), count: EditOp.maxBatchOps)))
    }

    @Test func pasteDecodeRefusesAnUnknownMaker() throws {
        let paste = { (made: String) in
            Data(#"{"op":"pasteElement","args":{"id":"pz","root":"c5","html":"<div></div>","dx":0,"dy":0,"made":"\#(made)"}}"#.utf8)
        }
        #expect(try JSONDecoder().decode(EditOp.self, from: paste("claude")) == .pasteElement(id: "pz", root: "c5", html: "<div></div>", dx: 0, dy: 0, made: .claude))
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(EditOp.self, from: paste("robot")) }
    }

    @Test func editOpsKeepExplicitNulls() throws {
        let op = EditOp.setStyle(id: "a", style: StyleArgs(left: .set(.px(10)), fontSize: .remove))
        let json = String(decoding: try JSONEncoder().encode(op), as: UTF8.self)
        #expect(json.contains(#""fontSize":null"#) && !json.contains("width"))
        #expect(try JSONDecoder().decode(EditOp.self, from: Data(json.utf8)) == op)
        let hold = String(decoding: try JSONEncoder().encode(EditOp.setHold(ref: "a.b", hold: nil)), as: UTF8.self)
        #expect(hold.contains(#""hold":null"#))
        let clear = EditOp.setBuilds(ref: "a.b", builds: nil)
        let builds = String(decoding: try JSONEncoder().encode(clear), as: UTF8.self)
        #expect(builds.contains(#""builds":null"#))
        #expect(try JSONDecoder().decode(EditOp.self, from: Data(builds.utf8)) == clear)
        #expect(clear.title == "Timing")
        let removal = EditOp.setPreset(id: "fly-in", preset: nil)
        let preset = String(decoding: try JSONEncoder().encode(removal), as: UTF8.self)
        #expect(preset.contains(#""preset":null"#))
        #expect(try JSONDecoder().decode(EditOp.self, from: Data(preset.utf8)) == removal)
        let fixture = try JSONDecoder().decode(RPCMessage.self, from: RPCFixtures.data("talk.edit.request.setPreset-remove.json"))
        #expect(try #require(fixture.params).decode(as: EditOp.self) == removal)
        #expect(removal.title == "Animation Preset" && removal.elementId == nil)
        let notObject = #"{"op":"setPreset","args":{"id":"fly-in","preset":[1]}}"#
        #expect(throws: DecodingError.self) { try JSONDecoder().decode(EditOp.self, from: Data(notObject.utf8)) }
    }

    @Test func textStyleKeysRoundTripTheFixture() throws {
        let msg = try JSONDecoder().decode(RPCMessage.self, from: RPCFixtures.data("talk.edit.request.setStyle-text.json"))
        let op = try #require(msg.params).decode(as: EditOp.self)
        let style = StyleArgs(color: .set(.css("#ff2d78")), textAlign: .set(.css("center")), fontWeight: .set(.px(700)),
                              fontStyle: .set(.css("italic")), fontFamily: .set(.css("\"Inter Tight\", sans-serif")), textDecoration: .remove)
        #expect(op == .setStyle(id: "t-g", style: style))
        #expect(style.isTextFormat && !StyleArgs.px(left: 1).isTextFormat)
        let json = String(decoding: try JSONEncoder().encode(op), as: UTF8.self)
        #expect(json.contains(#""textDecoration":null"#) && json.contains(#""fontWeight":700"#))
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(fontWeight: .set(.css("700")))).title == "Bold")
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(color: .set(.css("red")))).title == "Text Color")
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(textAlign: .set(.css("left")))).title == "Alignment")
        #expect(EditOp.setStyle(id: "a", style: .px(left: 1, top: 2)).title == "Move")
        #expect(EditOp.setArrow(id: "a", from: ArrowPoint(x: 0, y: 0), to: ArrowPoint(x: 9, y: 9)).title == "Edit Arrow")
    }

    @Test func insertElementArrowDecodesTheFixture() throws {
        let msg = try JSONDecoder().decode(RPCMessage.self, from: RPCFixtures.data("talk.edit.request.insertElement-arrow.json"))
        let op = try #require(msg.params).decode(as: EditOp.self)
        let arrow = InsertElementArgs.Arrow(from: ArrowPoint(x: 200, y: 300), to: ArrowPoint(x: 600, y: 300), head: "both", width: 4)
        #expect(op == .insertElement(InsertElementArgs(kind: .arrow, root: "c5", id: "c5-arrow", arrow: arrow, made: .claude)))
        let json = String(decoding: try JSONEncoder().encode(op), as: UTF8.self)
        #expect(json.contains(#""arrow":"#) && !json.contains(#""box""#))
    }

    @Test func fillBorderStyleKeysRoundTripTheFixture() throws {
        let msg = try JSONDecoder().decode(RPCMessage.self, from: RPCFixtures.data("talk.edit.request.setStyle-fill.json"))
        let op = try #require(msg.params).decode(as: EditOp.self)
        let style = StyleArgs(background: .set(.css("var(--a1)")), borderColor: .set(.css("#000")), borderWidth: .set(.px(2)),
                              borderStyle: .set(.css("solid")), borderRadius: .set(.px(8)), opacity: .set(.px(0.5)), zIndex: .set(.px(3)))
        #expect(op == .setStyle(id: "c5-eye", style: style))
        let json = String(decoding: try JSONEncoder().encode(op), as: UTF8.self)
        #expect(json.contains(#""zIndex":3"#) && json.contains(#""opacity":0.5"#))
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(background: .set(.css("red")))).title == "Fill")
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(borderWidth: .set(.px(1)))).title == "Border")
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(borderRadius: .set(.px(1)))).title == "Corner Radius")
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(opacity: .set(.px(1)))).title == "Opacity")
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(zIndex: .set(.px(1)))).title == "Arrange")
    }

    @Test func rotateStyleKeyRoundTripsTheFixture() throws {
        let msg = try JSONDecoder().decode(RPCMessage.self, from: RPCFixtures.data("talk.edit.request.setStyle-rotate.json"))
        let op = try #require(msg.params).decode(as: EditOp.self)
        #expect(op == .setStyle(id: "need3", style: StyleArgs(rotate: .set(.px(45)))))
        let json = String(decoding: try JSONEncoder().encode(op), as: UTF8.self)
        #expect(json.contains(#""rotate":45"#))
        #expect(EditOp.setStyle(id: "a", style: StyleArgs(rotate: .set(.px(30)))).title == "Rotate")
    }

    @Test func parseErrorKeepsNullId() throws {
        let message = try JSONDecoder().decode(RPCMessage.self, from: RPCFixtures.data("error.parse-error.json"))
        #expect(message.id == nil)
        let text = String(decoding: try NDJSONFramer.encode(message), as: UTF8.self)
        #expect(text.contains(#""id":null"#))
    }

    // MARK: helpers

    static func checkParams(_ method: String, _ params: JSONValue?) throws {
        switch method {
        case P.Method.open: try roundTrip(params, as: P.OpenParams.self)
        case P.Method.watch: try roundTrip(params, as: P.WatchParams.self)
        case P.Method.edit: try roundTrip(params, as: EditOp.self)
        case P.Method.revert: try roundTrip(params, as: P.Inverse.self)
        default:
            // Parameterless methods: absent, or an empty object.
            #expect(params == nil || params == .object([:]), "\(method) takes no params")
        }
    }

    static func checkResult(_ method: String, _ result: JSONValue) throws {
        switch method {
        case P.Method.ping: try roundTrip(result, as: P.PingResult.self)
        case P.Method.shutdown, P.Method.close: try roundTrip(result, as: P.Empty.self)
        case P.Method.open: try roundTrip(result, as: P.OpenResult.self)
        case P.Method.build: try roundTrip(result, as: P.BuildResult.self)
        case P.Method.layout: try roundTrip(result, as: P.LayoutResult.self)
        case P.Method.watch: try roundTrip(result, as: P.WatchResult.self)
        case P.Method.edit, P.Method.revert: try roundTrip(result, as: P.EditResult.self)
        default: Issue.record("no typed struct for \(method) result")
        }
    }

    /// Decodes into `T` and re-encodes; equality catches fields Swift does not know about
    /// (Codable ignores them on decode) as well as fields it requires but the fixture lacks.
    static func roundTrip<T: Codable>(_ value: JSONValue?, as type: T.Type) throws {
        let v = try #require(value)
        let typed = try v.decode(as: T.self)
        #expect(try JSONValue.encoding(typed) == v, "\(T.self) does not round-trip")
    }
}
