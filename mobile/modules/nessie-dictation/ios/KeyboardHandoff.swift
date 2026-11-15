import Foundation
import Darwin

/// A single, expiring delivery envelope, independent of retained history.
/// Both processes serialize read/modify/write with flock; no text enters defaults or pasteboard.
struct KeyboardDelivery: Codable {
    let id: String
    var phase: String
    var expires: TimeInterval
    var text: String?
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
        return value
    }
    private func write(_ value: KeyboardDelivery) throws {
        let data = try JSONEncoder().encode(value)
        guard data.count <= 64_000 else { throw failure() }
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        var url = file
        var attributes = URLResourceValues(); attributes.isExcludedFromBackup = true
        try url.setResourceValues(attributes)
    }
    func current() throws -> KeyboardDelivery? { try locked { try read() } }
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
}
