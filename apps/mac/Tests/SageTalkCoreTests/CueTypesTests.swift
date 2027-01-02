import Foundation
import Testing
@testable import SageTalkCore

/// The setCue argument types: absent fields stay off the wire, explicit nulls in opts stay on it.
@Suite struct CueTypesTests {
    func json<T: Encodable>(_ v: T) throws -> [String: Any] {
        let data = try JSONEncoder().encode(v)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func roundTrip<T: Codable & Equatable>(_ v: T) throws -> T {
        try JSONDecoder().decode(T.self, from: JSONEncoder().encode(v))
    }

    @Test func removedOptEncodesAsNullAndDecodesBack() throws {
        let set = CueSet(opts: ["ease": .remove])
        let opts = try #require(try json(set)["opts"] as? [String: Any])
        #expect(opts["ease"] is NSNull)
        #expect(try roundTrip(set) == set)
        let wire = Data(#"{"opts":{"ease":null,"stagger":0.1}}"#.utf8)
        #expect(try JSONDecoder().decode(CueSet.self, from: wire) == CueSet(opts: ["ease": .remove, "stagger": .number(0.1)]))
    }

    @Test func absentFieldsAreOmitted() throws {
        let o = try json(CueSet(method: "in"))
        #expect(o["t"] == nil && o["dur"] == nil && o["opts"] == nil)
        #expect(o["method"] as? String == "in")
        #expect(try json(CueSet()).isEmpty)
        let timed = try json(CueSet(t: 1.5, dur: 0.4))
        #expect(timed["t"] as? Double == 1.5 && timed["dur"] as? Double == 0.4)
    }

    @Test func topLevelNullIsRejected() throws {
        for wire in [#"{"t":null}"#, #"{"dur":null}"#, #"{"method":null}"#, #"{"opts":null}"#] {
            #expect(throws: DecodingError.self) { try JSONDecoder().decode(CueSet.self, from: Data(wire.utf8)) }
        }
        #expect(try JSONDecoder().decode(CueSet.self, from: Data("{}".utf8)) == CueSet())
    }

    @Test func numberStringAndBoolRoundTrip() throws {
        let set = CueSet(t: 2, dur: 0.5, method: "anim",
                         opts: ["stagger": .number(0.08), "ease": .string("power2.out"), "fade": .bool(false), "y": .number(12)])
        #expect(try roundTrip(set) == set)
        let opts = try #require(try json(set)["opts"] as? [String: Any])
        #expect(opts["fade"] as? Bool == false && opts["ease"] as? String == "power2.out")
        let wire = Data(#"{"opts":{"a":true,"b":3,"c":"x"}}"#.utf8)
        #expect(try JSONDecoder().decode(CueSet.self, from: wire).opts == ["a": .bool(true), "b": .number(3), "c": .string("x")])
    }

    @Test func cueKeyRoundTrips() throws {
        let key = CueKey(method: "in", sel: "#c5-eye", nth: 0, text: "B.in('#c5-eye', 0.4)")
        #expect(try roundTrip(key) == key)
        #expect(try json(key)["nth"] as? Int == 0)
    }

    @Test func nullSelCueKeyKeepsExplicitNull() throws {
        let wire = Data(#"{"method":"tween","sel":null,"nth":0,"text":"B.tween(x, 1)"}"#.utf8)
        let key = try JSONDecoder().decode(CueKey.self, from: wire)
        #expect(key == CueKey(method: "tween", sel: nil, nth: 0, text: "B.tween(x, 1)"))
        let o = try json(key)
        #expect(o["sel"] is NSNull)
        #expect(try roundTrip(key) == key)
    }

    @Test func setCueDecodesTitlesAndKeepsExplicitNulls() throws {
        let wire = ##"{"op":"setCue","args":{"ref":"tools.rr","key":{"method":"in","sel":"#c5-eye","nth":0,"text":"B.in('#c5-eye', 0.4)"},"set":{"t":0.6,"opts":{"ease":"inOut","y":null}}}}"##
        let op = try JSONDecoder().decode(EditOp.self, from: Data(wire.utf8))
        let key = CueKey(method: "in", sel: "#c5-eye", nth: 0, text: "B.in('#c5-eye', 0.4)")
        #expect(op == .setCue(ref: "tools.rr", key: key, set: CueSet(t: 0.6, opts: ["ease": .string("inOut"), "y": .remove])))
        #expect(op.name == "setCue" && op.elementId == nil && op.title == "Animation Options")
        #expect(try roundTrip(op) == op)
        let args = try #require(try json(op)["args"] as? [String: Any])
        let opts = try #require((args["set"] as? [String: Any])?["opts"] as? [String: Any])
        #expect(opts["y"] is NSNull)
        #expect(EditOp.setCue(ref: "a.b", key: key, set: CueSet(t: 1, dur: 0.5)).title == "Retime Animation")
        #expect(EditOp.setCue(ref: "a.b", key: key, set: CueSet(dur: 0.5, method: "out")).title == "Animation Options")
    }

    @Test func deleteCueDecodesTitleAndKeepsNullSel() throws {
        let wire = ##"{"op":"deleteCue","args":{"ref":"tools.rr","key":{"method":"in","sel":null,"nth":0,"text":"B.in(d, 0)"}}}"##
        let op = try JSONDecoder().decode(EditOp.self, from: Data(wire.utf8))
        let key = CueKey(method: "in", sel: nil, nth: 0, text: "B.in(d, 0)")
        #expect(op == .deleteCue(ref: "tools.rr", key: key))
        #expect(op.name == "deleteCue" && op.elementId == nil && op.title == "Delete Animation")
        #expect(try roundTrip(op) == op)
        let args = try #require(try json(op)["args"] as? [String: Any])
        #expect(args["ref"] as? String == "tools.rr")
        #expect((args["key"] as? [String: Any])?["sel"] is NSNull)
    }

    @Test func insertCueDecodesTitleAndRoundTrips() throws {
        let wire = ##"{"op":"insertCue","args":{"ref":"tools.oh","cue":{"method":"in","sel":null,"t":1,"dur":0.5,"opts":{"ease":"inOut","fade":false}}}}"##
        let op = try JSONDecoder().decode(EditOp.self, from: Data(wire.utf8))
        let cue = NewCue(method: "in", sel: nil, t: 1, dur: 0.5, opts: ["ease": .string("inOut"), "fade": .bool(false)])
        #expect(op == .insertCue(ref: "tools.oh", cue: cue))
        #expect(op.name == "insertCue" && op.elementId == nil && op.title == "Add Animation")
        #expect(try roundTrip(op) == op)
        let args = try #require(try json(op)["args"] as? [String: Any])
        let c = try #require(args["cue"] as? [String: Any])
        #expect(c["sel"] is NSNull && c["method"] as? String == "in")
        let bare = try json(NewCue(method: "show", sel: "#p", t: 0))
        #expect(bare["dur"] == nil && bare["opts"] == nil)
    }

    @Test func newCueRefusesMissingSelAndNullOption() {
        for wire in [##"{"method":"in","t":1}"##, ##"{"method":"in","sel":"#a","t":1,"opts":{"y":null}}"##] {
            #expect(throws: DecodingError.self) { try JSONDecoder().decode(NewCue.self, from: Data(wire.utf8)) }
        }
    }
}
