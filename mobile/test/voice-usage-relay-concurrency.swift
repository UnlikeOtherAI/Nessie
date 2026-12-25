import Foundation

struct VoiceTranscriptLine: Codable { let speaker: String; let text: String; let atMs: Int }

enum NessieVoiceApiError: Error {
    case http(status: Int, code: String?, message: String?)
}

enum VoiceLog {
    static func failure(_ message: String) { fputs("\(message)\n", stderr) }
}

actor NessieVoiceApi {
    struct Sent {
        let voiceSessionId: String
        let ledgerSessionId: String
        let sequence: Int
        let complete: Bool
    }
    private var sent: [Sent] = []
    private var firstEntered: CheckedContinuation<Void, Never>?
    private var firstReleased: CheckedContinuation<Void, Never>?
    private var holdFirst: Bool
    private let rejectedSession: String?

    init(rejectedSession: String? = nil, holdFirst: Bool = true) {
        self.rejectedSession = rejectedSession
        self.holdFirst = holdFirst
    }

    func waitForFirst() async {
        if !sent.isEmpty { return }
        await withCheckedContinuation { firstEntered = $0 }
    }
    func releaseFirst() { firstReleased?.resume(); firstReleased = nil }
    func reports() -> [Sent] { sent }

    private var recordIds: [String] = []
    private var recordEndings: [String?] = []
    func submitTranscript(voiceSessionId: String, lines: [VoiceTranscriptLine], durationMs: Int,
                          endedFor: String?) async throws {
        recordIds.append(voiceSessionId)
        recordEndings.append(endedFor)
    }
    func records() -> [String] { recordIds }
    func endings() -> [String?] { recordEndings }

    func reportUsage(_ report: VoiceUsageEnvelope) async throws {
        if report.voiceSessionId == rejectedSession {
            throw NessieVoiceApiError.http(status: 403, code: nil, message: nil)
        }
        sent.append(Sent(voiceSessionId: report.voiceSessionId, ledgerSessionId: report.ledgerSessionId,
                         sequence: report.sequence, complete: report.complete))
        if holdFirst {
            holdFirst = false
            firstEntered?.resume()
            firstEntered = nil
            await withCheckedContinuation { firstReleased = $0 }
        }
    }
}

@main struct Proof {
    static func main() async throws {
        let installation = UUID().uuidString
        let file = FileManager.default.urls(for: .applicationSupportDirectory,
                                            in: .userDomainMask)[0]
            .appendingPathComponent("nessie-voice-usage-\(installation).json")
        defer { try? FileManager.default.removeItem(at: file) }
        let api = NessieVoiceApi()
        let relay = VoiceUsageRelay(api: api, installationId: installation,
                                    voiceSessionId: "call-a", ledgerSessionId: "ledger-a", model: "voice")
        await relay.record(["promptTokenCount": 1])
        let first = Task { await relay.record(["promptTokenCount": 2]) }
        await api.waitForFirst()
        let second = Task { await relay.record(["promptTokenCount": 3]) }
        await second.value
        await api.releaseFirst()
        await first.value
        await relay.finish()
        let sent = await api.reports()
        precondition(sent.map(\.sequence) == [1, 2, 3, 4], "concurrent drain lost or duplicated an envelope")
        precondition(sent.last?.complete == true)

        // The acknowledged reports are gone, but the next sequence survives
        // actor recreation under the same call identity.
        let reopened = VoiceUsageRelay(api: api, installationId: installation,
                                       voiceSessionId: "call-a", ledgerSessionId: "ledger-a", model: "voice")
        await reopened.record(["promptTokenCount": 4])
        await reopened.finish()
        let afterReopen = await api.reports()
        precondition(afterReopen.suffix(2).map(\.sequence) == [5, 6], "relaunch reused a sequence")
        let deniedApi = NessieVoiceApi(rejectedSession: "old-call", holdFirst: false)
        let old = VoiceUsageRelay(api: deniedApi, installationId: installation,
                                  voiceSessionId: "old-call", ledgerSessionId: "old-ledger", model: "voice")
        await old.record(["promptTokenCount": 5])
        let lines = [VoiceTranscriptLine(speaker: "user", text: "Hello", atMs: 0)]
        await old.finish(lines: lines, durationMs: 1000)
        let newer = VoiceUsageRelay(api: deniedApi, installationId: installation,
                                    voiceSessionId: "new-call", ledgerSessionId: "new-ledger", model: "voice")
        await newer.retryPending()
        await newer.record(["promptTokenCount": 6])
        await newer.finish(lines: lines, durationMs: 1000, endedFor: "credits_exhausted")
        let recorded = await deniedApi.records()
        precondition(recorded == ["new-call"], "a blocked call submitted its transcript")
        let endings = await deniedApi.endings()
        precondition(endings == ["credits_exhausted"], "the record lost why the call ended")
        let later = await deniedApi.reports()
        precondition(later.map(\.voiceSessionId) == ["new-call", "new-call"],
                     "old denial blocked a new call")
        let held = String(data: try Data(contentsOf: file), encoding: .utf8) ?? ""
        precondition(held.contains("old-call") && held.contains("403"), "denied evidence was discarded")
        let corruptInstallation = UUID().uuidString
        let corruptFile = FileManager.default.urls(for: .applicationSupportDirectory,
                                                    in: .userDomainMask)[0]
            .appendingPathComponent("nessie-voice-usage-\(corruptInstallation).json")
        try Data("{corrupt".utf8).write(to: corruptFile, options: .atomic)
        defer { try? FileManager.default.removeItem(at: corruptFile) }
        let blocked = VoiceUsageRelay(api: api, installationId: corruptInstallation,
                                      voiceSessionId: "blocked", ledgerSessionId: "blocked-ledger", model: "voice")
        await blocked.retryPending()
        let blockedOnCorruption = await blocked.hasPersistenceFailure()
        precondition(blockedOnCorruption, "corrupt existing outbox did not block a new call")
        await blocked.record(["promptTokenCount": 8])
        let preservedCorruption = try Data(contentsOf: corruptFile)
        precondition(preservedCorruption == Data("{corrupt".utf8),
                     "new usage overwrote unreadable prior evidence")
        print("voice usage relay concurrent drain, relaunch, and per-call failure isolation passed")
    }
}
