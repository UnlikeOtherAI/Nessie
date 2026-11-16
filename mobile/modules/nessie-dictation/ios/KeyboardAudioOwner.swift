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
    private var recording = false
    private var processingDeadline: TimeInterval?
    private var request: String?
    private var token: String?
    /// One continuous dictation: closed segments wait here for the single recognizer, in order.
    private var segmenter = DictationSegmenter()
    private var queued: [Data] = []
    private var texts: [String] = []
    private var samples = 0
    private var tail: Data?
    private var recognizing: Recognizing?
    private enum Recognizing { case segment, tail }
    /// Recognition is far faster than speech; a backlog this deep means it stalled, so the dictation fails visibly.
    private let backlog = 2
    /// Recording stops itself this long before the session expires, leaving time to recognize the tail.
    private let finishMargin: TimeInterval = 60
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
        _ = capture(false); recording = false; processingDeadline = nil
        segmenter = DictationSegmenter(); queued = []; texts = []; samples = 0; tail = nil; recognizing = nil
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
                recording = true
                try phase("recording")
            case "stop": try finishAudio()
            default: break
            }
            if recording {
                if uptime() >= deadline - finishMargin { try finishAudio() } else { try segment(capture(true)) }
            }
            if let deadline = processingDeadline, uptime() >= deadline {
                cancelSegment(timedOut: true); end()
            }
        } catch { end() }
    }
    /// Closes segments by Notes' rule while recording continues; nothing is dropped.
    private func segment(_ audio: Data) throws {
        samples += audio.count / 2
        queued += segmenter.push(audio)
        guard queued.count + (recognizing == nil ? 0 : 1) <= backlog else {
            cancelSegment(); try phase("failed"); return
        }
        try recognizeNext()
    }
    private func finishAudio() throws {
        guard request != nil, recording else { return }
        recording = false
        try segment(capture(false))
        guard request != nil else { return }
        tail = segmenter.take()
        guard samples > 0 else { try deliver(""); return }
        let response = try core("begin", String(samples), "")
        let admitted = try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any]
        guard let token = admitted?["session"] as? String else { throw failure() }
        self.token = token
        try phase("processing")
        try recognizeNext()
    }
    /// One recognition at a time: segments in capture order, then the tail once recording has finished.
    private func recognizeNext() throws {
        guard recognizing == nil, let request else { return }
        let audio: Data
        if !queued.isEmpty {
            audio = queued.removeFirst(); recognizing = .segment
        } else if let tail, token != nil {
            self.tail = nil
            guard !tail.isEmpty else { try deliver(nil); return }
            audio = tail; recognizing = .tail
        } else { return }
        processingDeadline = uptime() + 60
        emit("keyboardAudio", ["id": request, "audioBase64": audio.base64EncodedString()])
    }
    /// Cancellation/expiry is checked natively before the core can write history.
    func complete(_ id: String, text: String?, failed: Bool) throws {
        guard request == id, let kind = recognizing, let session,
              let current = try store.audioSession(), current.id == session.id,
              current.command != "cancel", current.command != "end",
              try store.current()?.id == id else { return }
        if failed {
            cancelSegment(); try phase("failed"); return
        }
        guard uptime() < deadline, let limit = processingDeadline, uptime() < limit else { end(); return }
        recognizing = nil; processingDeadline = nil
        switch kind {
        case .segment: texts.append(text ?? ""); try recognizeNext()
        case .tail: try deliver(text ?? "")
        }
    }
    /// Completes the one core session with every segment's text and the tail (nil: the tail was silent).
    private func deliver(_ last: String?) throws {
        guard let request, let session else { return }
        let whole = (texts + [last ?? ""]).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }.joined(separator: " ")
        guard let token else {
            _ = try store.finish(request, text: ""); try finished(); return
        }
        let delivered = try store.completeAudio(session.id, request: request) {
            let response = try self.core("complete", whole, token)
            let completed = try JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any]
            guard let corrected = completed?["transcript"] as? String else { throw self.failure() }
            return corrected
        }
        guard delivered else { return }
        try finished()
    }
    private func finished() throws {
        token = nil; processingDeadline = nil; request = nil
        segmenter = DictationSegmenter(); queued = []; texts = []; samples = 0; tail = nil; recognizing = nil
        try phase("idle")
    }
    private func failure() -> NSError { NSError(domain: "dictation.keyboard-audio", code: 1) }
}
