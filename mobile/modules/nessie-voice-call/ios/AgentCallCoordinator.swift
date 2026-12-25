import AVFoundation
import CallKit
import Foundation

/// Owns the single system call Nessie advertises. Gemini owns conversation
/// state; CallKit owns the call lifecycle and `AVAudioSession` activation.
///
/// Ported from Coder's coordinator, with one addition the reference did not
/// need: `CXSetHeldCallAction`. A cellular call arriving mid-call is the most
/// routine way a voice call dies, and without handling hold the agent call
/// keeps streaming into an audio session iOS has taken away.
@MainActor
final class AgentCallCoordinator: NSObject {
    enum CallState: String, Sendable {
        case idle
        case requesting
        case connecting
        case active
        case held
        case ending
    }

    enum CoordinatorError: LocalizedError {
        case callAlreadyActive
        case noActiveCall

        var errorDescription: String? {
            switch self {
            case .callAlreadyActive: return "A call is already in progress."
            case .noActiveCall: return "There is no call in progress."
            }
        }
    }

    private(set) var state: CallState = .idle
    private(set) var isMuted = false
    private(set) var lastError: String?
    private(set) var lastFault: VoiceCallFault?
    private(set) var lastRefusal: String?
    private(set) var displayName = "Personal Assistant"

    /// Fired on every state transition, so the controller can mirror it.
    var onChange: (() -> Void)?

    var hasCall: Bool { state != .idle }

    private let provider: CXProvider
    private let callController: CXCallController
    private let session: AgentCallSession
    private var activeCallID: UUID?

    init(session: AgentCallSession) {
        self.session = session

        let configuration = CXProviderConfiguration()
        configuration.supportsVideo = false
        configuration.maximumCallsPerCallGroup = 1
        configuration.maximumCallGroups = 1
        configuration.supportedHandleTypes = [.generic]
        // Redial from the system Recents list is one of Rule zero's doorways.
        configuration.includesCallsInRecents = true

        provider = CXProvider(configuration: configuration)
        callController = CXCallController()
        super.init()

        provider.setDelegate(self, queue: .main)
        session.onSessionEnded = { [weak self] reason in
            self?.endCurrentCall(reason: reason)
        }
    }

    func call(displayName: String) async throws {
        guard !hasCall else { throw CoordinatorError.callAlreadyActive }

        let callID = UUID()
        activeCallID = callID
        self.displayName = displayName
        isMuted = false
        lastError = nil
        lastFault = nil
        lastRefusal = nil
        publish(.requesting)

        let handle = CXHandle(type: .generic, value: displayName)
        let action = CXStartCallAction(call: callID, handle: handle)
        action.isVideo = false

        do {
            try await request(CXTransaction(action: action))
        } catch {
            clearCallState(error: Self.describe(error), fault: .unexpected(error, during: .controller),
                           refusal: Self.refusal(error))
            throw error
        }
    }

    /// Says what happened in a sentence, rather than handing over an NSError.
    ///
    /// A refused CallKit transaction otherwise surfaces as "The operation
    /// couldn't be completed. (com.apple.CallKit.error.requesttransaction
    /// error 1.)" — which is what the in-call surface would print at somebody
    /// who pressed a call button.
    private static func describe(_ error: Error) -> String {
        let nsError = error as NSError
        guard nsError.domain == CXErrorDomainRequestTransaction,
              let code = CXErrorCodeRequestTransactionError.Code(rawValue: nsError.code) else {
            return "The call could not be started."
        }
        switch code {
        case .unentitled, .unknownCallProvider:
            // Also what the iOS Simulator answers: it has no telephony stack,
            // so calling is a device-only capability.
            return "This device cannot place calls."
        case .callUUIDAlreadyExists, .maximumCallGroupsReached:
            return "A call is already in progress."
        case .unknownCallUUID:
            return "That call has already ended."
        default:
            return "The call could not be started."
        }
    }

    private static func refusal(_ error: Error) -> String? {
        let nsError = error as NSError
        guard nsError.domain == CXErrorDomainRequestTransaction,
              let code = CXErrorCodeRequestTransactionError.Code(rawValue: nsError.code) else { return nil }
        switch code {
        case .unentitled, .unknownCallProvider: return VoiceRefusalCode.deviceCannotCall
        case .callUUIDAlreadyExists, .maximumCallGroupsReached: return VoiceRefusalCode.callInProgress
        default: return nil
        }
    }

    func endCall() async throws {
        guard let activeCallID else { throw CoordinatorError.noActiveCall }
        let previous = state
        publish(.ending)
        do {
            try await request(CXTransaction(action: CXEndCallAction(call: activeCallID)))
        } catch {
            // A refused hang-up leaves a call that is still up. Parking the UI
            // in "Ending call…" would hide it behind a spinner with no way out.
            publish(previous)
            throw error
        }
    }

    /// The call's sign-in or team is over. iOS may refuse a hang-up; this call ends all the same.
    func retire() async {
        guard state != .ending else { return }
        do { try await endCall() } catch { endCurrentCall(reason: .remoteEnded) }
    }

    func setMuted(_ muted: Bool) async throws {
        guard let activeCallID else { throw CoordinatorError.noActiveCall }
        try await request(
            CXTransaction(action: CXSetMutedCallAction(call: activeCallID, muted: muted))
        )
    }

    private func request(_ transaction: CXTransaction) async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            callController.request(transaction) { error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume()
                }
            }
        }
    }

    private func endCurrentCall(reason: AgentCallEndReason) {
        guard state != .ending, let callID = activeCallID else { return }
        let cxReason: CXCallEndedReason
        switch reason {
        case .remoteEnded: cxReason = .remoteEnded
        case .refused: cxReason = .failed
        case .failed: cxReason = .failed
        }
        provider.reportCall(with: callID, endedAt: Date(), reason: cxReason)
        publish(.ending)
        session.deactivateAudio()
        Task { [weak self] in
            guard let self else { return }
            await self.session.disconnectCall()
            self.clearCallState(error: reason.message, fault: reason.fault, refusal: reason.refusal)
        }
    }

    private func clearCallState(error: String? = nil, fault: VoiceCallFault? = nil, refusal: String? = nil) {
        activeCallID = nil
        isMuted = false
        lastError = error
        lastFault = fault
        lastRefusal = refusal
        publish(.idle)
    }

    func invalidate() {
        provider.setDelegate(nil, queue: nil)
        provider.invalidate()
    }

    private func publish(_ next: CallState) {
        state = next
        onChange?()
    }
}

extension AgentCallCoordinator: CXProviderDelegate {
    nonisolated func providerDidReset(_ provider: CXProvider) {
        Task { @MainActor [weak self] in
            guard let self, self.hasCall, self.state != .ending else { return }
            self.publish(.ending)
            self.session.deactivateAudio()
            await self.session.disconnectCall()
            self.clearCallState(error: "The system ended the call.", fault: .controller)
        }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
        Task { @MainActor [weak self] in
            guard let self, action.callUUID == self.activeCallID else {
                action.fail()
                return
            }

            self.publish(.connecting)
            provider.reportOutgoingCall(with: action.callUUID, startedConnectingAt: Date())

            do {
                try await self.session.connect()
                guard action.callUUID == self.activeCallID, self.state != .ending else {
                    action.fail()
                    await self.session.disconnectCall()
                    return
                }
                provider.reportOutgoingCall(with: action.callUUID, connectedAt: Date())
                self.publish(.active)
                action.fulfill()
            } catch {
                guard action.callUUID == self.activeCallID, self.state != .ending else {
                    action.fail()
                    return
                }
                let fault = VoiceCallFault.unexpected(error, during: self.session.connectionFault)
                self.publish(.ending)
                action.fail()
                provider.reportCall(with: action.callUUID, endedAt: Date(), reason: .failed)
                await self.session.disconnectCall()
                let message = (error as? VoiceCallError)?.errorDescription ?? "The call could not connect."
                self.clearCallState(error: message, fault: fault, refusal: VoiceRefusalCode.of(error))
            }
        }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        Task { @MainActor [weak self] in
            guard let self, action.callUUID == self.activeCallID else {
                action.fail()
                return
            }
            self.publish(.ending)
            self.session.deactivateAudio()
            action.fulfill()
            await self.session.disconnectCall()
            self.clearCallState()
        }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        Task { @MainActor [weak self] in
            guard let self, action.callUUID == self.activeCallID else {
                action.fail()
                return
            }
            self.session.setInputMuted(action.isMuted)
            self.isMuted = action.isMuted
            self.onChange?()
            action.fulfill()
        }
    }

    /// A cellular call arrived and the person answered it, or they put us on
    /// hold from the system UI. iOS takes the audio session either way; what it
    /// does not do is stop our socket, so without this the call would keep
    /// streaming captured silence into billed turns and answer aloud into an
    /// output nobody can hear.
    nonisolated func provider(_ provider: CXProvider, perform action: CXSetHeldCallAction) {
        Task { @MainActor [weak self] in
            guard let self, action.callUUID == self.activeCallID else {
                action.fail()
                return
            }
            self.session.setHeld(action.isOnHold)
            if action.isOnHold {
                self.publish(.held)
            } else if self.state == .held {
                self.publish(.active)
            }
            action.fulfill()
        }
    }

    nonisolated func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        Task { @MainActor [weak self] in
            guard let self, self.hasCall, self.state != .ending else { return }
            do {
                try self.session.activateAudio()
                // A mute request can arrive before CallKit activates audio.
                // Reapply the current state so activation never unmutes input.
                self.session.setInputMuted(self.isMuted)
                // Coming back from a held call: audio is ours again.
                self.session.setHeld(false)
                if self.state == .held { self.publish(.active) }
            } catch {
                self.endCurrentCall(reason: .failed(
                    "The call audio could not start.", fault: .unexpected(error, during: .audio)
                ))
            }
        }
    }

    nonisolated func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        Task { @MainActor [weak self] in
            guard let self, self.hasCall, self.state != .ending else { return }
            // Deactivation that is not part of a hang-up means something took
            // the audio. Stop I/O, keep the socket, and stop sending: the hold
            // action may or may not follow, and either way no captured audio
            // should reach a turn we would be billed for. The phase is
            // published because otherwise the surface reads "live" on a call
            // that can neither hear nor speak.
            self.session.setHeld(true)
            self.session.deactivateAudio()
            self.publish(.held)
        }
    }
}
