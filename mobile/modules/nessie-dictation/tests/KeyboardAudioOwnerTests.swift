import Foundation

@main
struct KeyboardAudioOwnerTests {
    // One sequential lifecycle verifies state retained across multiple dictations.
    // swiftlint:disable:next function_body_length
    static func main() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let store = KeyboardHandoff(root: root)
        var time: TimeInterval = 10
        var collecting = false
        var audio = Data()
        var released = 0
        var completed = 0
        var cancelled = 0
        var emitted: [String] = []
        var events: [[String: Any]] = []
        var request = ""
        var admitted = ""
        var whole = ""
        let owner = KeyboardAudioOwner(store: store, core: { action, value, _ in
            if action == "begin" { admitted = value; return "{\"session\":\"token\"}" }
            if action == "cancel" { cancelled += 1; return "{}" }
            completed += 1; whole = value
            return "{\"transcript\":\"Corrected by the shared core\"}"
        }, capture: { enabled in
            collecting = enabled; let result = audio; audio.removeAll(); return result
        }, release: { released += 1 }, emit: { event, data in
            emitted.append(event)
            events.append(["event": event, "data": data])
            if let value = data["id"] as? String { request = value }
        }, uptime: { time })
        func check(_ value: Bool, _ message: String) {
            precondition(value, message); print("PASS \(message)")
        }
        try owner.start()
        check(owner.active && !collecting, "explicit session starts with idle samples discarded")
        let first = try store.audioSession()
        try store.command("start"); owner.tick()
        check(try collecting && store.audioSession()?.phase == "recording", "keyboard starts a native segment")
        audio = Data([0, 1, 2, 3])
        try store.command("stop"); owner.tick()
        check(!collecting && emitted.contains("keyboardAudio"), "keyboard stop hands audio to the local recognizer")
        try owner.complete(request, text: "raw words", failed: false)
        check(try store.consume(request) == "Corrected by the shared core", "insertion receives corrected core text")
        check(try store.consume(request) == nil, "result is single use")
        try owner.complete(request, text: "duplicate", failed: false)
        check(completed == 1, "duplicate completion cannot write history")
        try store.command("start"); owner.tick(); audio = Data([1, 2])
        try store.command("stop"); owner.tick()
        try store.command("cancel")
        try owner.complete(request, text: "late", failed: false)
        check(completed == 1, "queued cancellation blocks history before native acknowledgement")
        owner.tick()
        check(try cancelled == 1 && store.current() == nil, "cancel invalidates token and removes delivery")
        let speech = Data(repeating: 0x40, count: 31 * 32000)
        try store.command("start"); owner.tick(); audio = speech; owner.tick()
        let segments = emitted.filter { $0 == "keyboardAudio" }.count
        check(try store.audioSession()?.phase == "recording" && collecting, "a closed segment leaves recording running")
        try owner.complete(request, text: " first part ", failed: false)
        check(try completed == 1 && store.current()?.phase == "recording", "a segment result writes no history")
        time += 55; audio = speech; owner.tick()
        check(try store.audioSession()?.phase == "recording", "recording continues past 55 seconds")
        try owner.complete(request, text: "second part", failed: false)
        try store.command("stop"); owner.tick()
        check(try store.audioSession()?.phase == "processing" && admitted == String(62 * 16000),
              "stop admits one core session for every sample")
        check(emitted.filter { $0 == "keyboardAudio" }.count == segments + 2,
              "segments then the tail reach recognition")
        try owner.complete(request, text: "tail", failed: false)
        check(try whole == "first part second part tail" && completed == 2 && store.consume(request) != nil,
              "one corrected transcript and one history row for the whole dictation")
        try store.command("start"); owner.tick(); audio = speech + speech + speech; owner.tick()
        check(try store.audioSession()?.phase == "failed" && store.current() == nil && !collecting,
              "a stalled recognizer fails the dictation visibly instead of dropping audio")
        try store.command("start"); owner.tick(); audio = Data([1, 2])
        try store.command("stop"); owner.tick()
        try owner.complete(request, text: "", failed: true)
        check((try store.audioSession())?.phase == "failed", "recognizer failure enables new recording")
        try store.command("start"); owner.tick(); audio = Data([1, 2])
        try store.command("stop"); owner.tick(); time += 61; owner.tick()
        check(try !owner.active && store.audioSession() == nil, "timeout ends microphone session")
        check(events.contains { ($0["event"] as? String) == "keyboardAudioCancelled"
            && ($0["data"] as? [String: Any])?["timedOut"] as? Bool == true }, "timeout reaches JavaScript owner")
        try owner.start()
        try store.command("start"); owner.tick(); try store.command("stop"); owner.tick()
        check((try store.current())?.phase == "empty", "empty audio never reaches recognition")
        try store.command("start"); owner.tick(); audio = Data([1, 2]); time += 240; owner.tick()
        check(try store.audioSession()?.phase == "processing" && !collecting,
              "recording finishes itself with time left to recognize before the session expires")
        try owner.complete(request, text: "near expiry", failed: false)
        check(try store.consume(request) != nil, "the self-finished dictation is still delivered")
        time += 61
        owner.tick()
        check(try !owner.active && released == 2 && store.audioSession() == nil, "monotonic expiry releases microphone")
        try owner.start()
        try store.endAudioSession(first?.id ?? "")
        check(try store.audioSession() != nil, "old owner cannot remove replacement session")
        try store.command("start"); owner.tick(); audio = Data([1, 2])
        try store.command("stop"); owner.tick()
        owner.end() // Same native path as interruption, screen lock and host stop.
        try owner.complete(request, text: "late after interruption", failed: false)
        check(!owner.active && completed == 3 && !collecting, "interruption invalidates late result without resuming")
        try owner.start(); try store.command("end"); owner.tick()
        check(!owner.active && released == 4, "keyboard can turn microphone off")
        var wall: TimeInterval = 1000
        let stale = KeyboardHandoff(root: root, now: { wall })
        _ = try stale.startAudioSession(); try stale.command("start"); wall += 4
        check(try stale.audioSession() == nil, "host death heartbeat fails closed")
        check(try stale.current() == nil, "host loss removes orphaned recording for immediate retry")
        if CommandLine.arguments.count > 1 {
            try JSONSerialization.data(withJSONObject: events).write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
        }
        print("All native session checks passed")
    }
}
