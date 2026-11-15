import Foundation

@main enum KeyboardHandoffTests {
    static func main() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        var time: TimeInterval = 1000
        let keyboard = KeyboardHandoff(root: root, now: { time })
        let app = KeyboardHandoff(root: root, now: { time })
        func check(_ value: Bool, _ message: String) { precondition(value, message) }
        check(try app.current() == nil, "fresh install")
        let first = try keyboard.begin()
        check(try !app.claim(UUID().uuidString), "foreign id")
        check(try app.claim(first.id), "app claims request")
        check(try !app.claim(first.id), "duplicate start")
        try app.retry(first.id)
        check(try app.current()?.phase == "requested", "permission failure preserves the request for retry")
        check(try app.claim(first.id), "retry can claim again")
        let second = try keyboard.begin()
        check(try !app.finish(first.id, text: "stale"), "late completion cannot replace next request")
        try app.retry(first.id)
        try app.cancel(first.id)
        check(try keyboard.current()?.id == second.id, "late cancellation cannot delete next request")
        check(try app.claim(second.id), "next request")
        check(try app.finish(second.id, text: "Hello from Nessie."), "finish without history database")
        check(try keyboard.consume(second.id) == "Hello from Nessie.", "consume exact text")
        check(try keyboard.consume(second.id) == nil, "reload cannot insert twice")
        let expired = try keyboard.begin()
        time += 301
        check(try !app.claim(expired.id), "request expires")
        let ready = try keyboard.begin()
        check(try app.claim(ready.id), "claim expiry case")
        check(try app.finish(ready.id, text: "private"), "finish expiry case")
        time += 121
        check(try keyboard.consume(ready.id) == nil, "result expires")
        let silent = try keyboard.begin()
        check(try app.claim(silent.id), "claim silent case")
        check(try app.finish(silent.id, text: " \n"), "silence completes")
        check(try keyboard.current()?.phase == "empty", "silence distinct from ready")
        check(try keyboard.consume(silent.id) == nil, "silence inserts nothing")
        try keyboard.cancel(silent.id)
        check(try app.current() == nil, "cancel removes result")
        try Data("broken".utf8).write(to: root.appendingPathComponent("keyboard-delivery.json"))
        check(try app.current() == nil, "corrupt state recovers")
        print("Keyboard handoff: 21 lifecycle/privacy assertions passed")
    }
}
