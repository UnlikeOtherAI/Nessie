import Foundation

/// Lives with the native module, never the host screen. All control/core calls run on main.
final class KeyboardAudioOwner {
    private let store: KeyboardHandoff
    private let core: (String, String, String) throws -> String
    private let capture: (Bool) -> Data
    private let releaseMicrophone: () -> Void
    private let emit: (String, [String: Any]) -> Void
    private let uptime: () -> TimeInterval
    private var deadline: TimeInterval = 0
    private var session: KeyboardAudioSession?
    private var timer: Timer?
    private var nextSweep: TimeInterval = 0
    private var segmentDeadline: TimeInterval?
    private var processingDeadline: TimeInterval?
    private var request: String?
    private var token: String?
    var active: Bool { session != nil }

    init(store: KeyboardHandoff, core: @escaping (String, String, String) throws -> String,
         capture: @escaping (Bool) -> Data, release: @escaping () -> Void,
         emit: @escaping (String, [String: Any]) -> Void,
         uptime: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.uptime = uptime
        self.store = store; self.core = core; self.capture = capture
        self.releaseMicrophone = release; self.emit = emit
    }
    func start() throws {
        session = try store.startAudioSession()
        deadline = uptime() + 300
        _ = capture(false)
        let timer = Timer(timeInterval: 0.2, repeats: true) { [weak self] _ in self?.tick() }
        self.timer = timer
        RunLoop.main.add(timer, forMode: .common)
    }
    func end() {
        timer?.invalidate(); timer = nil
        cancelSegment()
        if let id = session?.id { try? store.endAudioSession(id) }
        session = nil
        releaseMicrophone()
        emit("keyboardSessionEnded", [:])
    }
    private func cancelSegment(timedOut: Bool = false) {
        _ = capture(false); segmentDeadline = nil; processingDeadline = nil
        if let token { _ = try? core("cancel", "", token) }
        if let request {
            try? store.cancel(request)
            emit("keyboardAudioCancelled", ["id": request, "timedOut": timedOut])
        }
        token = nil; request = nil
    }
    private func phase(_ phase: String) throws {
        guard let id = session?.id else { return }
        try store.audioPhase(id, phase: phase)
    }
    func tick() {
        // The tick runs five times a second; expired handoffs only need a sweep every few seconds.
        if uptime() >= nextSweep { nextSweep = uptime() + 5; store.sweep() }
        do {
            guard uptime() < deadline, let id = session?.id,
                  let state = try store.pollAudioSession(id) else { end(); return }
            switch state.command {
            case "end": end(); return
            case "cancel": cancelSegment(); try phase("idle")
            case "start":
                guard request == nil else { break }
                request = state.request
                _ = capture(true)
                segmentDeadline = uptime() + 55
                try phase("recording")
            case "stop": try finishAudio()
            default: break
            }
            if let deadline = segmentDeadline, uptime() >= deadline { try finishAudio() }
            if let deadline = processingDeadline, uptime() >= deadline {
                cancelSegment(timedOut: true); end()
            }
        } catch { end() }
    }
    private func finishAudio() throws {
        guard let request, segmentDeadline != nil else { return }
        segmentDeadline = nil
        let audio = capture(false)
        if audio.isEmpty {
            _ = try store.finish(request, text: ""); self.request = nil; try phase("idle"); return
        }
        let response = try core("begin", String(audio.count / 2), "")
        let admitted = try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any]
        guard let token = admitted?["session"] as? String else { throw failure() }
        self.token = token
        processingDeadline = uptime() + 60
        try phase("processing")
        emit("keyboardAudio", ["id": request, "audioBase64": audio.base64EncodedString()])
    }
    /// Cancellation/expiry is checked natively before the core can write history.
    func complete(_ id: String, text: String?, failed: Bool) throws {
        guard request == id, let token, let session,
              let current = try store.audioSession(), current.id == session.id,
              current.command != "cancel", current.command != "end",
              try store.current()?.id == id else { return }
        if failed {
            cancelSegment(); try phase("failed"); return
        }
        guard uptime() < deadline, let limit = processingDeadline, uptime() < limit else { end(); return }
        let delivered = try store.completeAudio(session.id, request: id) {
            let response = try self.core("complete", text ?? "", token)
            let completed = try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any]
            guard let corrected = completed?["transcript"] as? String else { throw self.failure() }
            return corrected
        }
        guard delivered else { return }
        self.token = nil; processingDeadline = nil
        request = nil; try phase("idle")
    }
    private func failure() -> NSError { NSError(domain: "dictation.keyboard-audio", code: 1) }
}
