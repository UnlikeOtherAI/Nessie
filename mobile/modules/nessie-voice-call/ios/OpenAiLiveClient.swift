import Foundation

/// OpenAI's half of a call: the first connection, and the ones that take over when Nessie renews the call
/// (`voice-call-client.ts`). Voice, instructions and history are set by Nessie when it creates the session.
final class OpenAiLiveClient: VoiceLiveClient {
    enum Event {
        case live(OpenAiLiveEvent)
        /// No credits for another session; the call goes on until `expiry`.
        case creditsExhausted(Date)
        case renewed
        case ended(VoiceCallFault?)
    }

    /// What Nessie answers to an offer.
    struct Lease {
        let answer: String
        let expiresAt: Date
    }

    private static let renewLead: TimeInterval = 60
    private static let renewRetry: TimeInterval = 5
    /// How long a call without a connection keeps trying before it ends.
    private static let lostLimit: TimeInterval = 30

    private let media = OpenAiMedia()
    private let renewLease: (String) async throws -> Lease
    private let onEvent: (Event) -> Void
    private let lock = NSLock()
    private var peer: OpenAiPeer?
    private var expiresAt = Date()
    private var renewal: Task<Void, Never>?
    private var renewing = false
    private var lostAt: Date?
    private var endingForCredits = false
    private var stopped = false
    private var muted = false
    private var held = false

    init(renewLease: @escaping (String) async throws -> Lease, onEvent: @escaping (Event) -> Void) {
        self.renewLease = renewLease
        self.onEvent = onEvent
    }

    deinit { peer?.close() }

    // MARK: - Connecting

    /// The offer the call is started with. Nessie may pick another provider, and then `discard()` drops it.
    func prepare() async throws -> String {
        let first = try makePeer()
        lock.withLock { peer = first }
        return try await first.offer()
    }

    func discard() {
        lock.withLock { () -> OpenAiPeer? in
            stopped = true
            defer { peer = nil }
            return peer
        }?.close()
    }

    func connect(_ lease: Lease) async throws {
        guard let first = lock.withLock({ stopped ? nil : peer }) else { throw OpenAiLiveError.unavailable }
        try await first.attach(answer: lease.answer)
        adopt(lease)
    }

    private func makePeer() throws -> OpenAiPeer {
        let (muted, held) = lock.withLock { (self.muted, self.held) }
        return try OpenAiPeer(
            media: media, muted: muted, held: held,
            onEvent: { [weak self] source, event in
                guard let self, self.isCurrent(source) else { return }
                self.onEvent(.live(event))
            },
            onLost: { [weak self] source in
                guard let self, self.isCurrent(source) else { return }
                self.lock.withLock { self.lostAt = Date() }
                Task { await self.renew() }
            })
    }

    private func isCurrent(_ source: OpenAiPeer) -> Bool { lock.withLock { !stopped && peer === source } }

    // MARK: - Renewing

    private func adopt(_ lease: Lease) {
        lock.withLock { expiresAt = lease.expiresAt }
        schedule(after: max(Self.renewRetry, lease.expiresAt.timeIntervalSinceNow - Self.renewLead))
    }

    private func schedule(after delay: TimeInterval) {
        let next = Task { [weak self] in
            do {
                try await Task.sleep(nanoseconds: UInt64(max(0, delay) * 1_000_000_000))
            } catch {
                return
            }
            await self?.renew()
        }
        lock.withLock {
            renewal?.cancel()
            renewal = stopped ? nil : next
            if stopped { next.cancel() }
        }
    }

    /// Opens the next connection beside this one, and only then closes this one.
    func renew() async {
        guard lock.withLock({ () -> Bool in
            guard !stopped, !renewing else { return false }
            renewing = true
            return true
        }) else { return }
        // The renewal runs on by itself, so scheduling the next one does not cancel it half way.
        let result = await Task { try await self.replace() }.result
        lock.withLock { renewing = false }
        guard !lock.withLock({ stopped }) else { return }
        switch result {
        case .success(let lease):
            adopt(lease)
            let resumed = lock.withLock { () -> Bool in
                defer { endingForCredits = false }
                return endingForCredits
            }
            if resumed { onEvent(.renewed) }
        case .failure(let error):
            refused(error)
        }
    }

    private func replace() async throws -> Lease {
        let next = try makePeer()
        do {
            let lease = try await renewLease(try await next.offer())
            try await next.attach(answer: lease.answer)
            let previous = try lock.withLock { () throws -> OpenAiPeer? in
                guard !stopped else { throw CancellationError() }
                guard !next.isLost else { throw OpenAiLiveError.unavailable }
                defer { peer = next }
                lostAt = nil
                return peer
            }
            // The person may have muted the call while this connection was being made.
            let (muted, held) = lock.withLock { (self.muted, self.held) }
            next.setInput(muted: muted, held: held)
            previous?.close()
            return lease
        } catch {
            next.close()
            throw error
        }
    }

    private func refused(_ error: Error) {
        let (expiry, lostAt) = lock.withLock { (expiresAt, self.lostAt) }
        let ending = lock.withLock { endingForCredits }
        if VoiceCreditEnding.refused(error), !ending {
            lock.withLock { endingForCredits = true }
            onEvent(.creditsExhausted(expiry))
        }
        let retries = Self.passing(error) && !ending && expiry.timeIntervalSinceNow > Self.renewRetry * 2
        // A renewal that failed leaves the call on the connection it has; one without a connection ends soon.
        if let lostAt, !retries || Date().timeIntervalSince(lostAt) > Self.lostLimit {
            onEvent(.ended(.unexpected(error, during: .connection)))
        } else if retries {
            schedule(after: Self.renewRetry)
        }
    }

    /// A refusal that may pass on its own: the network, Nessie or OpenAI was briefly unavailable.
    static func passing(_ error: Error) -> Bool {
        guard case .http(let status, _, _)? = error as? NessieVoiceApiError else { return true }
        return status >= 500 || status == 429 || status == 408
    }

    // MARK: - VoiceLiveClient

    func activateAudio() throws { media.activate() }

    func deactivateAudio() { media.deactivate() }

    func setInputMuted(_ isMuted: Bool) { applyInput { muted = isMuted } }

    func setHeld(_ isHeld: Bool) { applyInput { held = isHeld } }

    private func applyInput(_ change: () -> Void) {
        lock.withLock(change)
        let (muted, held) = lock.withLock { (self.muted, self.held) }
        media.microphone.isEnabled = !muted && !held
        lock.withLock { peer }?.setInput(muted: muted, held: held)
    }

    func speak(_ text: String) { speak(text, delegation: nil) }

    /// `delegation` is the request of OpenAI's that this answers.
    func speak(_ text: String, delegation: String?) {
        lock.withLock { stopped ? nil : peer }?.say(text, delegation: delegation)
    }

    func stop() async {
        let closing = lock.withLock { () -> OpenAiPeer? in
            stopped = true
            renewal?.cancel()
            renewal = nil
            defer { peer = nil }
            return peer
        }
        media.microphone.isEnabled = false
        await closing?.finish()
        media.deactivate()
    }
}
