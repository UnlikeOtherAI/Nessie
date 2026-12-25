import Foundation

/// The voice-scoped device credential, as the phone holds it.
///
/// In memory only, for the length of one call. It is deliberately not
/// persisted: the screen that starts a call mints a fresh one, so a stored
/// copy would be a credential nothing ever reads.
struct VoiceDeviceCredential {
    let token: String
    let expiresAt: Date
    let refreshAfter: Date
    let installationId: String
    let apiBaseUrl: String
    let agentId: String?
    let threadId: String?

    init(
        token: String,
        expiresAt: Date,
        refreshAfter: Date,
        installationId: String,
        apiBaseUrl: String,
        agentId: String? = nil,
        threadId: String? = nil
    ) {
        self.token = token
        self.expiresAt = expiresAt
        self.refreshAfter = refreshAfter
        self.installationId = installationId
        self.apiBaseUrl = apiBaseUrl
        self.agentId = agentId
        self.threadId = threadId
    }
}

enum NessieVoiceApiError: LocalizedError {
    case notProvisioned
    case http(status: Int, code: String?, message: String?)
    case malformedResponse

    var errorDescription: String? {
        switch self {
        case .notProvisioned:
            return "Sign in to Nessie on this phone before calling your assistant."
        case .http(let status, let code, let message):
            if let message, !message.isEmpty { return message }
            return "The call service refused the request (\(code ?? "HTTP \(status)"))."
        case .malformedResponse:
            return "The call service answered in a shape this app does not understand."
        }
    }

    /// A credential this device can never fix by retrying.
    var isCredentialDead: Bool {
        if case .http(let status, let code, _) = self {
            return status == 401 || code == "VOICE_CREDENTIAL_OUT_OF_SCOPE"
        }
        return false
    }
}

/// The Nessie half of a native call: everything except the audio, which goes
/// straight to the voice provider.
///
/// Every request carries the voice-scoped device credential as a bearer token.
/// That credential is accepted on the enumerated voice routes and refused with
/// `403 VOICE_CREDENTIAL_OUT_OF_SCOPE` anywhere else, so this file is also the
/// complete list of what a phone on a locked screen can reach.
actor NessieVoiceApi {
    private var credential: VoiceDeviceCredential
    private let session: URLSession
    private var refreshTask: Task<VoiceDeviceCredential, Error>?

    init(credential: VoiceDeviceCredential) {
        self.credential = credential
        let configuration = URLSessionConfiguration.ephemeral
        configuration.waitsForConnectivity = true
        configuration.timeoutIntervalForRequest = 20
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        session = URLSession(configuration: configuration)
    }

    deinit { session.invalidateAndCancel() }

    var installationId: String { credential.installationId }

    // MARK: - Calls

    /// The server picks the provider from the agent's voice. `offer` is this app's WebRTC offer, which only an
    /// OpenAI call uses; it and the answer never go into a log.
    func startSession(offer: String?) async throws -> VoiceSessionCredential {
        var body: [String: Any] = [
            "installationId": credential.installationId,
            "supportsFish": true
        ]
        if let offer { body["sdp"] = offer }
        if let agentId = credential.agentId, !agentId.isEmpty,
           let threadId = credential.threadId, !threadId.isEmpty {
            body["agentId"] = agentId
            body["threadId"] = threadId
        }
        return try await post(path: "/api/v1/messaging/voice/sessions", body: body)
    }

    func rotateSession(_ voiceSessionId: String, offer: String? = nil) async throws -> VoiceSessionRotation {
        try await post(path: "/api/v1/messaging/voice/sessions/\(voiceSessionId)/rotate",
                       body: offer.map { ["sdp": $0] } ?? [:])
    }

    func reportUsage(_ report: VoiceUsageEnvelope) async throws {
        var body: [String: Any] = ["sequence": report.sequence, "model": report.model,
                                   "ledgerSessionId": report.ledgerSessionId]
        if let data = report.usage { body["usage"] = try JSONSerialization.jsonObject(with: data) }
        if report.complete { body["complete"] = true }
        struct Acknowledgement: Decodable { let acceptedSequence: Int; let complete: Bool }
        let ack: Acknowledgement = try await post(
            path: "/api/v1/messaging/voice/sessions/\(report.voiceSessionId)/usage", body: body)
        guard ack.acceptedSequence == report.sequence, !report.complete || ack.complete else {
            throw NessieVoiceApiError.malformedResponse
        }
    }

    func runTool(
        voiceSessionId: String,
        providerCallId: String,
        name: String,
        args: [String: Any]
    ) async throws -> VoiceToolCallResult {
        try await post(
            path: "/api/v1/messaging/voice/sessions/\(voiceSessionId)/tool-call",
            body: ["providerCallId": providerCallId, "name": name, "args": args]
        )
    }

    /// Hands a request to the assistant's own longer-running self.
    ///
    /// A voice-scoped route rather than the generic message route: the device
    /// credential is deliberately not accepted there, and widening that route's
    /// auth would bolt a second mode onto every general route in the API.
    func sendToAssistant(
        voiceSessionId: String,
        providerCallId: String,
        text: String
    ) async throws -> VoiceSendToAssistantResponse {
        // Gemini retries a tool call it did not see answered. Its own call id
        // travels as the idempotency key so a retry is one message, one run and
        // one unit of the call's tool budget — not three.
        try await post(
            path: "/api/v1/messaging/voice/sessions/\(voiceSessionId)/pa-send",
            body: ["text": text],
            idempotencyKey: providerCallId
        )
    }

    func repliesAfter(
        voiceSessionId: String,
        messageId: String
    ) async throws -> VoiceAssistantRepliesResponse {
        let escaped = messageId.addingPercentEncoding(
            withAllowedCharacters: .urlQueryAllowed
        ) ?? messageId
        return try await get(
            path: "/api/v1/messaging/voice/sessions/\(voiceSessionId)/replies?after=\(escaped)"
        )
    }

    func submitTranscript(
        voiceSessionId: String,
        lines: [VoiceTranscriptLine],
        durationMs: Int,
        endedFor: String?
    ) async throws {
        let encoded = try JSONEncoder().encode(lines)
        let payload = try JSONSerialization.jsonObject(with: encoded)
        var body: [String: Any] = ["lines": payload, "durationMs": durationMs]
        if let endedFor { body["endedFor"] = endedFor }
        _ = try await postRaw(path: "/api/v1/messaging/voice/sessions/\(voiceSessionId)/transcript", body: body)
    }

    func endSession(_ voiceSessionId: String) async throws {
        _ = try await postRaw(path: "/api/v1/messaging/voice/sessions/\(voiceSessionId)/end", body: [:])
    }

    /// The call's control socket. The credential goes in the header, never in the address.
    func streamRequest(_ voiceSessionId: String) async throws -> URLRequest {
        await refreshIfDue()
        var upgrade = try request(
            method: "GET", path: "/api/v1/messaging/voice/sessions/\(voiceSessionId)/stream", body: nil)
        if let url = upgrade.url, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            parts.scheme = parts.scheme == "http" ? "ws" : "wss"
            upgrade.url = parts.url
        }
        return upgrade
    }

    // MARK: - The device credential

    /// Renews the credential if it is due, coalescing concurrent callers.
    ///
    /// A locked-phone call outlives any screen, and rotation, usage and the
    /// transcript all need a live credential mid-call.
    func refreshIfDue() async {
        guard Date() >= credential.refreshAfter else { return }
        _ = try? await refreshCredential()
    }

    @discardableResult
    private func refreshCredential() async throws -> VoiceDeviceCredential {
        if let refreshTask { return try await refreshTask.value }
        let task = Task { () throws -> VoiceDeviceCredential in
            let response: VoiceDeviceTokenResponse = try await send(
                request: try request(method: "POST", path: "/api/v1/messaging/voice/device-token/refresh", body: [:])
            )
            let renewed = VoiceDeviceCredential(
                token: response.token,
                expiresAt: VoiceDate.parse(response.expiresAt) ?? Date().addingTimeInterval(3_600),
                refreshAfter: VoiceDate.parse(response.refreshAfter) ?? Date().addingTimeInterval(1_800),
                installationId: response.installationId,
                apiBaseUrl: credential.apiBaseUrl
            )
            // The predecessor is revoked server-side under a conditional
            // update, so from here the old token is dead and only this one
            // works.
            credential = renewed
            return renewed
        }
        refreshTask = task
        defer { refreshTask = nil }
        return try await task.value
    }

    // MARK: - Transport

    private func get<T: Decodable>(path: String) async throws -> T {
        await refreshIfDue()
        return try await sendRetrying(method: "GET", path: path, body: nil)
    }

    private func post<T: Decodable>(
        path: String,
        body: [String: Any],
        idempotencyKey: String? = nil
    ) async throws -> T {
        await refreshIfDue()
        return try await sendRetrying(
            method: "POST",
            path: path,
            body: body,
            idempotencyKey: idempotencyKey
        )
    }

    @discardableResult
    private func postRaw(path: String, body: [String: Any]) async throws -> Data {
        await refreshIfDue()
        do {
            return try await sendData(request: try request(method: "POST", path: path, body: body))
        } catch let error as NessieVoiceApiError where error.isCredentialDead {
            _ = try await refreshCredential()
            return try await sendData(request: try request(method: "POST", path: path, body: body))
        }
    }

    /// One retry behind a credential refresh.
    ///
    /// A 401 mid-call is nearly always a credential that aged out between the
    /// `refreshAfter` check and the request; anything else it could be (the
    /// session signed out, the member deactivated, the device revoked) fails
    /// the retry too and ends the call with a real reason.
    private func sendRetrying<T: Decodable>(
        method: String,
        path: String,
        body: [String: Any]?,
        idempotencyKey: String? = nil
    ) async throws -> T {
        func build() throws -> URLRequest {
            try request(method: method, path: path, body: body, idempotencyKey: idempotencyKey)
        }
        do {
            return try await send(request: try build())
        } catch let error as NessieVoiceApiError where error.isCredentialDead {
            _ = try await refreshCredential()
            return try await send(request: try build())
        }
    }

    private func request(
        method: String,
        path: String,
        body: [String: Any]?,
        idempotencyKey: String? = nil
    ) throws -> URLRequest {
        guard let url = URL(string: credential.apiBaseUrl + path) else {
            throw NessieVoiceApiError.notProvisioned
        }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let idempotencyKey, !idempotencyKey.isEmpty {
            request.setValue(idempotencyKey, forHTTPHeaderField: "Idempotency-Key")
        }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        return request
    }

    private func send<T: Decodable>(request: URLRequest) async throws -> T {
        let data = try await sendData(request: request)
        guard let envelope = try? JSONDecoder().decode(ApiEnvelope<T>.self, from: data) else {
            throw NessieVoiceApiError.malformedResponse
        }
        return envelope.data
    }

    private func sendData(request: URLRequest) async throws -> Data {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw NessieVoiceApiError.malformedResponse
        }
        guard (200..<300).contains(http.statusCode) else {
            let error = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let detail = error?["error"] as? [String: Any]
            throw NessieVoiceApiError.http(
                status: http.statusCode,
                code: detail?["code"] as? String,
                message: detail?["message"] as? String
            )
        }
        return data
    }
}

/// One ISO-8601 parser, tolerating both of the shapes the API emits.
enum VoiceDate {
    static func parse(_ value: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: value) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: value)
    }

    static func iso(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
