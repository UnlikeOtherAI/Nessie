import Foundation
import Darwin

/// A single, expiring delivery envelope, independent of retained history.
/// Both processes serialize read/modify/write with flock; no text enters defaults or pasteboard.
struct KeyboardDelivery: Codable {
    let id: String
    var phase: String
    var expires: TimeInterval
    var text: String?
    var audioSession: String?
}

struct KeyboardAudioSession: Codable {
    let id: String
    let expires: TimeInterval
    var heartbeat: TimeInterval
    var phase: String
    var command: String?
    var request: String?
}

final class KeyboardHandoff {
    private let root: URL
    private let now: () -> TimeInterval
    init(root: URL, now: @escaping () -> TimeInterval = { Date().timeIntervalSince1970 }) {
        self.root = root; self.now = now
    }
    static func shared() -> KeyboardHandoff? {
        guard let group = Bundle.main.object(forInfoDictionaryKey: "NessieDictationAppGroup") as? String,
              let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
            return nil
        }
        return KeyboardHandoff(root: root)
    }
    private func locked<T>(_ work: () throws -> T) throws -> T {
        let descriptor = open(root.appendingPathComponent("keyboard-delivery.lock").path, O_CREAT | O_RDWR, 0o600)
        guard descriptor >= 0 else { throw failure() }
        defer { close(descriptor) }
        guard flock(descriptor, LOCK_EX) == 0 else { throw failure() }
        defer { flock(descriptor, LOCK_UN) }
        return try work()
    }
    private var file: URL { root.appendingPathComponent("keyboard-delivery.json") }
    private func failure() -> NSError { NSError(domain: "dictation.keyboard", code: 1) }
    private func read() throws -> KeyboardDelivery? {
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        let data = try Data(contentsOf: file)
        guard data.count <= 64_000,
              let value = try? JSONDecoder().decode(KeyboardDelivery.self, from: data),
              UUID(uuidString: value.id) != nil, value.expires > now(), value.expires <= now() + 300 else {
            try FileManager.default.removeItem(at: file); return nil
        }
        if let session = value.audioSession, value.phase == "recording", try readSession()?.id != session {
            try FileManager.default.removeItem(at: file); return nil
        }
        return value
    }
    private func write<T: Encodable>(_ value: T, to destination: URL? = nil) throws {
        let file = destination ?? self.file
        let data = try JSONEncoder().encode(value)
        guard data.count <= 64_000 else { throw failure() }
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        var url = file
        var attributes = URLResourceValues(); attributes.isExcludedFromBackup = true
        try url.setResourceValues(attributes)
    }
    func current() throws -> KeyboardDelivery? { try locked { try read() } }
    /// Reading removes expired files; run it on a schedule so an unclaimed transcript
    /// does not outlive its expiry just because the keyboard was dismissed.
    func sweep() { _ = try? locked { _ = try read(); _ = try readSession() } }
    func begin() throws -> KeyboardDelivery {
        try locked {
            let value = KeyboardDelivery(id: UUID().uuidString, phase: "requested", expires: now() + 300)
            try write(value); return value
        }
    }
    func claim(_ id: String) throws -> Bool {
        try locked {
            guard var value = try read(), value.id == id, value.phase == "requested" else { return false }
            value.phase = "recording"; try write(value); return true
        }
    }
    func finish(_ id: String, text: String) throws -> Bool {
        try locked {
            guard var value = try read(), value.id == id, value.phase == "recording" else { return false }
            value.phase = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "empty" : "ready"
            value.text = value.phase == "ready" ? text : nil
            value.expires = now() + 120
            try write(value); return true
        }
    }
    func retry(_ id: String) throws {
        try locked {
            guard var value = try read(), value.id == id, value.phase == "recording" else { return }
            value.phase = "requested"; value.text = nil
            try write(value)
        }
    }
    func cancel(_ id: String) throws {
        try locked {
            guard let value = try read(), value.id == id else { return }
            try FileManager.default.removeItem(at: file)
        }
    }
    func consume(_ id: String) throws -> String? {
        try locked {
            guard let value = try read(), value.id == id, value.phase == "ready" else { return nil }
            // Consume before calling the text proxy: an extension reload must never repeat insertion.
            try FileManager.default.removeItem(at: file)
            return value.text
        }
    }
    private var sessionFile: URL { root.appendingPathComponent("keyboard-session.json") }
    private func readSession() throws -> KeyboardAudioSession? {
        guard FileManager.default.fileExists(atPath: sessionFile.path) else { return nil }
        let data = try Data(contentsOf: sessionFile)
        guard data.count < 4096, let value = try? JSONDecoder().decode(KeyboardAudioSession.self, from: data),
              UUID(uuidString: value.id) != nil, value.expires > now(), value.expires <= now() + 300,
              value.heartbeat > now() - 3, value.heartbeat <= now() + 1 else {
            try FileManager.default.removeItem(at: sessionFile); return nil
        }
        return value
    }
    func audioSession() throws -> KeyboardAudioSession? { try locked { try readSession() } }
    func startAudioSession() throws -> KeyboardAudioSession {
        try locked {
            let value = KeyboardAudioSession(id: UUID().uuidString, expires: now() + 300,
                                             heartbeat: now(), phase: "idle")
            if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            try write(value, to: sessionFile); return value
        }
    }
    /// A keyboard command cannot create or extend microphone authority.
    func command(_ action: String) throws {
        try locked {
            guard var value = try readSession() else { throw failure() }
            guard value.command == nil || action == "end" || action == "cancel" else { return }
            switch action {
            case "start":
                guard ["idle", "failed"].contains(value.phase) else { return }
                let delivery = KeyboardDelivery(id: UUID().uuidString, phase: "recording",
                                                expires: now() + 300, audioSession: value.id)
                value.request = delivery.id
                try write(delivery)
            case "stop": guard value.phase == "recording" else { return }
            case "cancel", "end":
                if let delivery = try read(), delivery.id == value.request {
                    try FileManager.default.removeItem(at: file)
                }
            default: throw failure()
            }
            value.command = action
            try write(value, to: sessionFile)
        }
    }
    /// Host-only heartbeat/command acknowledgement; expiry is immutable.
    func pollAudioSession(_ id: String) throws -> KeyboardAudioSession? {
        try locked {
            guard var value = try readSession(), value.id == id else { return nil }
            let command = value.command
            value.heartbeat = now(); value.command = nil
            try write(value, to: sessionFile)
            value.command = command; return value
        }
    }
    func audioPhase(_ id: String, phase: String) throws {
        try locked {
            guard var value = try readSession(), value.id == id else { throw failure() }
            value.phase = phase
            try write(value, to: sessionFile)
        }
    }
    /// Linearize cancel against core completion/history admission across processes.
    func completeAudio(_ session: String, request: String, complete: () throws -> String) throws -> Bool {
        try locked {
            guard let state = try readSession(), state.id == session,
                  state.command != "cancel", state.command != "end",
                  var delivery = try read(), delivery.id == request,
                  delivery.phase == "recording" else { return false }
            let text = try complete()
            delivery.phase = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "empty" : "ready"
            delivery.text = delivery.phase == "ready" ? text : nil
            delivery.expires = now() + 120
            try write(delivery); return true
        }
    }
    func endAudioSession(_ id: String) throws {
        try locked {
            // Remove even an expired session, but never a replacement session.
            guard let data = try? Data(contentsOf: sessionFile),
                  let value = try? JSONDecoder().decode(KeyboardAudioSession.self, from: data),
                  value.id == id else { return }
            try FileManager.default.removeItem(at: sessionFile)
        }
    }

}
