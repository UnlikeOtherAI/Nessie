import Foundation

struct VoiceUsageEnvelope: Codable {
    let voiceSessionId: String
    let ledgerSessionId: String
    let sequence: Int
    let model: String
    let usage: Data?
    let complete: Bool
    var failedStatus: Int?
}

private struct PendingVoiceUsage: Codable {
    let voiceSessionId: String
    let ledgerSessionId: String
    let model: String
    let metadata: Data
}

private struct PendingCallRecord: Codable {
    let lines: [VoiceTranscriptLine]
    let durationMs: Int
    var endedFor: String?
}

private struct VoiceUsageStore: Codable {
    var records: [String: PendingCallRecord]?
    var reports: [VoiceUsageEnvelope]
    var pending: PendingVoiceUsage?
    var sequences: [String: Int]
}

/// What one installation's calls still have to send: their usage, and the words of a call that has ended.
public enum VoiceCallRecords {
    private static let lock = NSLock()
    private static var forgotten: Set<String> = []

    static func file(_ installation: String) -> URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("nessie-voice-usage-\(installation).json")
    }

    /// The person has left this device. A call that ends after them keeps nothing.
    public static func forget(installation: String) throws {
        lock.lock()
        forgotten.insert(installation)
        lock.unlock()
        let kept = file(installation)
        if FileManager.default.fileExists(atPath: kept.path) { try FileManager.default.removeItem(at: kept) }
    }

    static func isForgotten(_ installation: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return forgotten.contains(installation)
    }
}

/// Persists each observed usage event and delivers reports under their original
/// Ledger session identity. Google metadata is telemetry, not a paid receipt.
actor VoiceUsageRelay {
    private let api: NessieVoiceApi
    private let voiceSessionId: String
    private var ledgerSessionId: String
    private var model: String
    private let outboxURL: URL
    private let installationId: String
    /// Fish calls report no model tokens, and Nessie refuses a report for one.
    private let reportsUsage: Bool
    private var store: VoiceUsageStore
    private var finished = false
    private var draining = false
    private var persistenceFailed = false

    init(api: NessieVoiceApi, installationId: String, voiceSessionId: String,
         ledgerSessionId: String, model: String, reportsUsage: Bool = true) {
        self.api = api
        self.reportsUsage = reportsUsage
        self.voiceSessionId = voiceSessionId
        self.ledgerSessionId = ledgerSessionId
        self.model = model
        self.installationId = installationId
        outboxURL = VoiceCallRecords.file(installationId)
        if FileManager.default.fileExists(atPath: outboxURL.path) {
            if let data = try? Data(contentsOf: outboxURL),
               let saved = try? JSONDecoder().decode(VoiceUsageStore.self, from: data) {
                store = saved
            } else if let data = try? Data(contentsOf: outboxURL),
                      let legacy = try? JSONDecoder().decode([VoiceUsageEnvelope].self, from: data) {
                store = VoiceUsageStore(reports: legacy, pending: nil, sequences: [:])
            } else {
                store = VoiceUsageStore(reports: [], pending: nil, sequences: [:])
                persistenceFailed = true
                VoiceLog.failure("existing usage outbox could not be read; preserving it")
            }
        } else {
            store = VoiceUsageStore(reports: [], pending: nil, sequences: [:])
        }
        // Earlier versions classified every 409 as permanent.
        for index in store.reports.indices where store.reports[index].failedStatus == 409 {
            store.reports[index].failedStatus = nil
        }
        for report in store.reports {
            store.sequences[report.voiceSessionId] = max(
                store.sequences[report.voiceSessionId] ?? 0, report.sequence)
        }
    }

    func hasPersistenceFailure() -> Bool { persistenceFailed }

    func rotate(ledgerSessionId: String, model: String) {
        self.ledgerSessionId = ledgerSessionId
        self.model = model
    }

    func retryPending() async {
        guard !persistenceFailed else { return }
        // A previous process may have died before the next metadata event or
        // finish. Close that earlier stream without attaching it to this call.
        if let pending = store.pending, pending.voiceSessionId != voiceSessionId {
            append(pending: pending)
            append(voiceSessionId: pending.voiceSessionId,
                   ledgerSessionId: pending.ledgerSessionId,
                   model: pending.model, usage: nil, complete: true)
            store.pending = nil
            guard persist() else { return }
        }
        await drain()
    }

    func record(_ metadata: [String: Any]) async {
        guard !finished && !persistenceFailed else { return }
        guard let encoded = try? JSONSerialization.data(withJSONObject: metadata) else {
            VoiceLog.failure("usage metadata could not be encoded")
            return
        }
        if let previous = store.pending { append(pending: previous) }
        store.pending = PendingVoiceUsage(voiceSessionId: voiceSessionId,
                                          ledgerSessionId: ledgerSessionId,
                                          model: model, metadata: encoded)
        guard persist() else { return }
        await drain()
    }

    /// `unfinished` is a record Nessie holds in part and has not been told is whole.
    func finish(lines: [VoiceTranscriptLine] = [], durationMs: Int = 0, endedFor: String? = nil,
                unfinished: Bool = false) async {
        guard !finished && !persistenceFailed else { return }
        finished = true
        if !lines.isEmpty || unfinished {
            if store.records == nil { store.records = [:] }
            store.records?[voiceSessionId] = PendingCallRecord(lines: lines, durationMs: durationMs,
                                                               endedFor: endedFor)
        }
        if let last = store.pending {
            append(pending: last)
            store.pending = nil
        }
        if reportsUsage {
            append(voiceSessionId: voiceSessionId, ledgerSessionId: ledgerSessionId,
                   model: model, usage: nil, complete: true)
        }
        guard persist() else { return }
        await drain()
    }

    private func append(pending: PendingVoiceUsage) {
        let metadata = (try? JSONSerialization.jsonObject(with: pending.metadata)) as? [String: Any]
        guard let metadata,
              let usage = try? JSONSerialization.data(withJSONObject: normalise(metadata)) else {
            VoiceLog.failure("persisted usage metadata could not be decoded")
            return
        }
        append(voiceSessionId: pending.voiceSessionId,
               ledgerSessionId: pending.ledgerSessionId,
               model: pending.model, usage: usage, complete: false)
    }

    private func append(voiceSessionId: String, ledgerSessionId: String,
                        model: String, usage: Data?, complete: Bool) {
        let sequence = (store.sequences[voiceSessionId] ?? 0) + 1
        store.sequences[voiceSessionId] = sequence
        store.reports.append(VoiceUsageEnvelope(voiceSessionId: voiceSessionId,
                                                ledgerSessionId: ledgerSessionId,
                                                sequence: sequence, model: model,
                                                usage: usage, complete: complete,
                                                failedStatus: nil))
    }

    @discardableResult private func persist() -> Bool {
        guard !VoiceCallRecords.isForgotten(installationId) else { return false }
        do {
            try FileManager.default.createDirectory(at: outboxURL.deletingLastPathComponent(),
                                                    withIntermediateDirectories: true)
            try JSONEncoder().encode(store).write(
                to: outboxURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            persistenceFailed = false
            return true
        } catch {
            persistenceFailed = true
            VoiceLog.failure("usage outbox could not be persisted")
            return false
        }
    }

    private func drain() async {
        guard !draining && !persistenceFailed else { return }
        draining = true
        defer { draining = false }
        var blockedSessions = Set(store.reports.compactMap {
            $0.failedStatus == nil ? nil : $0.voiceSessionId
        })
        while let report = store.reports.first(where: {
            !blockedSessions.contains($0.voiceSessionId)
              && $0.failedStatus == nil
        }) {
            do {
                try await api.reportUsage(report)
                // Actor methods reenter during await. Remove exactly the
                // acknowledged report; another record may have arrived.
                if let index = store.reports.firstIndex(where: {
                    $0.voiceSessionId == report.voiceSessionId
                      && $0.ledgerSessionId == report.ledgerSessionId
                      && $0.sequence == report.sequence
                }) {
                    store.reports.remove(at: index)
                    guard persist() else { return }
                }
            } catch {
                if case let NessieVoiceApiError.http(status, _, _) = error,
                   (400..<500).contains(status), status != 408, status != 409, status != 429,
                   let index = store.reports.firstIndex(where: {
                       $0.voiceSessionId == report.voiceSessionId
                         && $0.ledgerSessionId == report.ledgerSessionId
                         && $0.sequence == report.sequence
                   }) {
                    store.reports[index].failedStatus = status
                    guard persist() else { return }
                }
                VoiceLog.failure("usage report \(report.sequence) pending delivery")
                blockedSessions.insert(report.voiceSessionId)
            }
        }
        for (id, record) in store.records ?? [:] where !store.reports.contains(where: { $0.voiceSessionId == id }) {
            do {
                try await api.submitTranscript(voiceSessionId: id, lines: record.lines,
                                               durationMs: record.durationMs, endedFor: record.endedFor)
            } catch NessieVoiceApiError.http(let status, let code, _) {
                if code != "VOICE_TRANSCRIPT_ALREADY_RECORDED" &&
                    (!(400..<500).contains(status) || [408, 409, 429].contains(status)) { continue }
            } catch { continue }
            store.records?.removeValue(forKey: id)
            guard persist() else { return }
        }
    }

    /// Google's usage metadata, in the shape the relay stores.
    private func normalise(_ metadata: [String: Any]) -> [String: Any] {
        func count(_ key: String) -> Int {
            max(0, (metadata[key] as? NSNumber)?.intValue ?? 0)
        }
        func modalities(_ key: String) -> [String: Int] {
            guard let details = metadata[key] as? [[String: Any]] else { return [:] }
            var totals: [String: Int] = [:]
            for detail in details {
                // Keys pass through as Google wrote them: the wire contract
                // says the field names mirror `usageMetadata`, and normalising
                // the case here would be this client reinterpreting a dimension
                // the browser client forwards untouched.
                guard let modality = detail["modality"] as? String else { continue }
                let tokens = max(0, (detail["tokenCount"] as? NSNumber)?.intValue ?? 0)
                totals[modality] = (totals[modality] ?? 0) + tokens
            }
            return totals
        }

        return [
            "promptTokens": count("promptTokenCount"),
            "cachedPromptTokens": count("cachedContentTokenCount"),
            "responseTokens": count("responseTokenCount"),
            "toolUsePromptTokens": count("toolUsePromptTokenCount"),
            "thoughtTokens": count("thoughtsTokenCount"),
            "totalTokens": count("totalTokenCount"),
            "inputModalities": modalities("promptTokensDetails"),
            "cachedModalities": modalities("cacheTokensDetails"),
            "outputModalities": modalities("responseTokensDetails"),
            "toolUsePromptModalities": modalities("toolUsePromptTokensDetails")
        ]
    }
}
