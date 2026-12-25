import Foundation

/// Sends a call's words to Nessie as each turn ends (`voice-stream-socket.ts`), so that a killed app loses at
/// most the turn being spoken. Batches are numbered and acknowledged; the unacknowledged ones are sent again
/// when the socket comes back. Nessie ends the record of a call whose socket closes, so it stays open until the
/// call ends. An OpenAI call also hands work to the agent and reports its seconds here, so for one `open()`
/// keeps the socket up from the start.
actor VoiceTranscriptStream {
    private struct Batch {
        let frame: String
        let end: Int
    }

    private let api: NessieVoiceApi
    private let voiceSessionId: String
    private let session: URLSession
    private var task: URLSessionWebSocketTask?
    private var ready = false
    private var opening = false
    private var number = 0
    private var sent = 0
    private var unacknowledged: [Int: Batch] = [:]
    private static let handOffLimit: UInt64 = 180_000_000_000
    private var keepsOpen = false
    private var closed = false
    private var handOffs: [String: CheckedContinuation<String, Error>] = [:]
    /// What waits for the socket besides the batches: requests to the agent, and the call's seconds so far.
    private var waiting: [String] = []
    private var usageSequence = 0

    /// How many of the call's lines Nessie has said it holds.
    private(set) var accepted = 0
    /// Nessie has said the record is whole.
    private(set) var complete = false
    var batched: Bool { number > 0 }

    init(api: NessieVoiceApi, voiceSessionId: String) {
        self.api = api
        self.voiceSessionId = voiceSessionId
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        session = URLSession(configuration: configuration)
    }

    /// Queues the lines finished since the last batch and sends what is waiting.
    func send(_ lines: [VoiceTranscriptLine]) async {
        queue(lines, final: false, durationMs: 0, endedFor: nil)
        await connect()
    }

    /// The last batch; waits briefly for Nessie to say the record is whole.
    func finish(_ lines: [VoiceTranscriptLine], durationMs: Int, endedFor: String?) async {
        guard batched else { return }
        queue(lines, final: true, durationMs: durationMs, endedFor: endedFor)
        await connect()
        for _ in 0..<30 where !complete {
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
    }

    // MARK: - An OpenAI call

    /// Opens the socket now and keeps it open; a lost one comes back after a second.
    func open() async {
        keepsOpen = true
        await connect()
    }

    /// Has the agent's own run answer what OpenAI handed over, and gives back its words.
    func handOff(_ id: String, offsetMs: Int) async throws -> String {
        guard !closed, handOffs[id] == nil else { throw CancellationError() }
        await connect()
        let timeout = Task { [weak self] in
            guard (try? await Task.sleep(nanoseconds: Self.handOffLimit)) != nil else { return }
            await self?.settle(id, with: .failure(VoiceHandOffError.timedOut))
        }
        defer { timeout.cancel() }
        return try await withCheckedThrowingContinuation { continuation in
            handOffs[id] = continuation
            post(["type": "delegation.request", "delegationId": id, "offsetMs": offsetMs])
        }
    }

    func report(seconds: Double?, standbySeconds: Double?, ledgerSessionId: String, model: String) {
        usageSequence += 1
        var frame: [String: Any] = ["type": "usage.report", "sequence": usageSequence,
                                    "ledgerSessionId": ledgerSessionId, "model": model]
        if let seconds { frame["seconds"] = seconds }
        if let standbySeconds { frame["standbySeconds"] = standbySeconds }
        post(frame)
    }

    /// The call is over: nothing more follows the last batch. Waits until the word is on its way.
    func end(durationMs: Int) async {
        keepsOpen = false
        guard ready, let task else { return }
        try? await task.send(.string("{\"type\":\"call.end\",\"durationMs\":\(durationMs)}"))
    }

    private func post(_ frame: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: frame),
              let text = String(data: data, encoding: .utf8) else { return }
        if ready { transmit(text) } else { waiting.append(text) }
    }

    private func settle(_ id: String, with result: Result<String, Error>) {
        handOffs.removeValue(forKey: id)?.resume(with: result)
    }

    func close() {
        closed = true
        keepsOpen = false
        for id in Array(handOffs.keys) { settle(id, with: .failure(CancellationError())) }
        task?.cancel(with: .normalClosure, reason: nil)
        task = nil
        ready = false
        session.finishTasksAndInvalidate()
    }

    private func queue(_ lines: [VoiceTranscriptLine], final: Bool, durationMs: Int, endedFor: String?) {
        while sent < lines.count || final {
            let end = min(lines.count, sent + 100)
            let fragments = lines[sent..<end].map { line -> [String: Any] in
                ["speaker": line.speaker, "text": line.text, "startMs": line.atMs, "endMs": line.atMs]
            }
            let last = final && end == lines.count
            number += 1
            var frame: [String: Any] = ["type": "transcript.batch", "batchNumber": number, "lines": fragments]
            if last {
                frame["final"] = true
                frame["durationMs"] = durationMs
                if let endedFor { frame["endedFor"] = endedFor }
            }
            sent = end
            guard let data = try? JSONSerialization.data(withJSONObject: frame),
                  let text = String(data: data, encoding: .utf8) else { return }
            unacknowledged[number] = Batch(frame: text, end: end)
            if ready { transmit(text) }
            if last { return }
        }
    }

    private func connect() async {
        guard task == nil, !opening, !closed, keepsOpen || !unacknowledged.isEmpty else { return }
        opening = true
        defer { opening = false }
        // A failure here is retried at the next turn; what is unsent is still in the call's own record.
        guard let request = try? await api.streamRequest(voiceSessionId) else { return reopen() }
        guard !closed else { return }
        let next = session.webSocketTask(with: request)
        task = next
        next.resume()
        Task { await self.listen(next) }
    }

    private func transmit(_ frame: String) {
        task?.send(.string(frame)) { _ in }
    }

    private func listen(_ socket: URLSessionWebSocketTask) async {
        while let message = try? await socket.receive() {
            guard case .string(let text) = message,
                  let frame = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any]
            else { continue }
            handle(frame)
        }
        guard task === socket else { return }
        task = nil
        ready = false
        reopen()
    }

    private func reopen() {
        guard keepsOpen else { return }
        Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            await self?.connect()
        }
    }

    private func handle(_ frame: [String: Any]) {
        switch frame["type"] as? String {
        case "ready":
            acknowledge(upTo: frame["lastTranscriptBatch"] as? Int ?? 0)
            ready = true
            for key in unacknowledged.keys.sorted() {
                if let batch = unacknowledged[key] { transmit(batch.frame) }
            }
            waiting.forEach(transmit)
            waiting = []
        case "transcript.ack":
            acknowledge(upTo: frame["batchNumber"] as? Int ?? 0)
            if frame["complete"] as? Bool == true { complete = true }
        case "delegation.result":
            guard let id = frame["delegationId"] as? String, let words = frame["content"] as? String else { return }
            settle(id, with: .success(words))
        case "delegation.status":
            guard frame["status"] as? String == "failed", let id = frame["delegationId"] as? String else { return }
            settle(id, with: .failure(VoiceHandOffError.refused(frame["detail"] as? String)))
        default:
            break
        }
    }

    private func acknowledge(upTo batch: Int) {
        for (key, held) in unacknowledged where key <= batch {
            accepted = max(accepted, held.end)
            unacknowledged[key] = nil
        }
    }
}

/// Why the agent's own run did not answer. The words go to the model, which tells the person in their language.
enum VoiceHandOffError: Error {
    case refused(String?)
    case timedOut

    static func words(for error: Error) -> String {
        switch error as? VoiceHandOffError {
        case .refused(let detail?): return detail
        case .timedOut: return "Delegation timed out waiting for Nessie."
        default: return "That request could not be completed."
        }
    }
}
