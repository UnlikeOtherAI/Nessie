import AVFoundation
import Foundation
import WebRTC

/// Why an OpenAI connection could not be made. WebRTC's own errors can quote the session description, so none
/// of them leaves this file.
enum OpenAiLiveError: Error {
    case unavailable
    case timedOut
}

/// The microphone and the connections of one call. CallKit owns the audio session: WebRTC touches the audio
/// unit only between `activate()` and `deactivate()`.
final class OpenAiMedia {
    let factory: RTCPeerConnectionFactory
    let microphone: RTCAudioTrack
    private let lock = NSLock()
    private var active = false

    private static let prepared: Void = {
        // WebRTC would otherwise write session descriptions and addresses to the device log.
        RTCSetMinDebugLogLevel(.none)
        RTCInitializeSSL()
        let configuration = RTCAudioSessionConfiguration.webRTC()
        configuration.category = AVAudioSession.Category.playAndRecord.rawValue
        configuration.mode = AVAudioSession.Mode.voiceChat.rawValue
        configuration.categoryOptions = VoiceAudioPipeline.sessionOptions
        RTCAudioSessionConfiguration.setWebRTC(configuration)
        let session = RTCAudioSession.sharedInstance()
        session.useManualAudio = true
        session.isAudioEnabled = false
    }()

    init() {
        _ = Self.prepared
        factory = RTCPeerConnectionFactory()
        let source = factory.audioSource(with: OpenAiPeer.constraints)
        microphone = factory.audioTrack(with: source, trackId: "nessie-microphone")
    }

    deinit { deactivate() }

    func activate() {
        guard lock.withLock({ () -> Bool in
            defer { active = true }
            return !active
        }) else { return }
        let session = RTCAudioSession.sharedInstance()
        session.audioSessionDidActivate(AVAudioSession.sharedInstance())
        session.isAudioEnabled = true
    }

    func deactivate() {
        guard lock.withLock({ () -> Bool in
            defer { active = false }
            return active
        }) else { return }
        let session = RTCAudioSession.sharedInstance()
        session.isAudioEnabled = false
        session.audioSessionDidDeactivate(AVAudioSession.sharedInstance())
    }
}

/// One WebRTC connection to OpenAI (`openai-webrtc-connection.ts`): sound both ways and the `oai-events` channel.
/// A call renews by opening the next one before it closes this one.
final class OpenAiPeer: NSObject {
    static let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
    private static let gatherTimeout: TimeInterval = 2
    private static let openTimeout: TimeInterval = 15
    private static let closeTimeout: TimeInterval = 2

    private struct State {
        var started = false
        var attached = false
        var sessionClosed = false
        var closed = false
        var lost = false
        var muted: Bool
        var held: Bool
    }

    private let connection: RTCPeerConnection
    private let channel: RTCDataChannel
    private let onEvent: (OpenAiPeer, OpenAiLiveEvent) -> Void
    private let onLost: (OpenAiPeer) -> Void
    private let lock = NSLock()
    private var state: State

    init(media: OpenAiMedia, muted: Bool, held: Bool,
         onEvent: @escaping (OpenAiPeer, OpenAiLiveEvent) -> Void,
         onLost: @escaping (OpenAiPeer) -> Void) throws {
        guard let connection = media.factory.peerConnection(
                with: RTCConfiguration(), constraints: OpenAiPeer.constraints, delegate: nil),
              let channel = connection.dataChannel(
                forLabel: "oai-events", configuration: RTCDataChannelConfiguration())
        else { throw OpenAiLiveError.unavailable }
        connection.add(media.microphone, streamIds: ["nessie"])
        self.connection = connection
        self.channel = channel
        self.onEvent = onEvent
        self.onLost = onLost
        state = State(muted: muted, held: held)
        super.init()
        connection.delegate = self
        channel.delegate = self
    }

    private var isClosed: Bool { lock.withLock { state.closed } }
    var isLost: Bool { lock.withLock { state.lost } }

    /// The offer, with the addresses found in the first two seconds.
    func offer() async throws -> String {
        let created: RTCSessionDescription = try await withCheckedThrowingContinuation { continuation in
            connection.offer(for: Self.constraints) { description, _ in
                if let description {
                    continuation.resume(returning: description)
                } else {
                    continuation.resume(throwing: OpenAiLiveError.unavailable)
                }
            }
        }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            connection.setLocalDescription(created) { Self.finish(continuation, error: $0) }
        }
        let deadline = Date().addingTimeInterval(Self.gatherTimeout)
        while connection.iceGatheringState != .complete, !isClosed, Date() < deadline {
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        let text = connection.localDescription?.sdp ?? created.sdp
        guard !text.isEmpty, !isClosed else { throw OpenAiLiveError.unavailable }
        return text
    }

    /// Takes OpenAI's answer and waits until the channel is open.
    func attach(answer: String) async throws {
        let description = RTCSessionDescription(type: .answer, sdp: answer)
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            connection.setRemoteDescription(description) { Self.finish(continuation, error: $0) }
        }
        hear(!lock.withLock { state.held })
        let deadline = Date().addingTimeInterval(Self.openTimeout)
        while channel.readyState == .connecting, !lock.withLock({ state.closed || state.lost }), Date() < deadline {
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        // WebRTC is never asked anything under the lock: its own thread takes the lock to report.
        let open = channel.readyState == .open
        let live = lock.withLock { () -> Bool in
            guard open, !state.closed, !state.lost else { return false }
            state.attached = true
            return true
        }
        guard live else { throw OpenAiLiveError.timedOut }
    }

    private static func finish(_ continuation: CheckedContinuation<Void, Error>, error: Error?) {
        if error == nil {
            continuation.resume()
        } else {
            continuation.resume(throwing: OpenAiLiveError.unavailable)
        }
    }

    func say(_ text: String, delegation: String? = nil) {
        send(OpenAiLiveFrame.commentary(text, delegation: delegation))
    }

    /// OpenAI is told as well, so silence is not taken for the end of a sentence.
    func setInput(muted: Bool, held: Bool) {
        let (before, after) = lock.withLock { () -> (Bool, Bool) in
            let before = state.muted || state.held
            state.muted = muted
            state.held = held
            return (before, muted || held)
        }
        hear(!held)
        if before != after { send(OpenAiLiveFrame.mute(after)) }
    }

    private func hear(_ audible: Bool) {
        for receiver in connection.receivers { receiver.track?.isEnabled = audible }
    }

    private func send(_ frame: Data?) {
        guard let frame, lock.withLock({ state.started && !state.closed }), channel.readyState == .open else { return }
        channel.sendData(RTCDataBuffer(data: frame, isBinary: false))
    }

    /// Tells OpenAI the call is over, waits briefly for it to agree, then closes.
    func finish() async {
        if lock.withLock({ state.started && !state.closed }), channel.readyState == .open {
            send(OpenAiLiveFrame.close)
            let deadline = Date().addingTimeInterval(Self.closeTimeout)
            while !lock.withLock({ state.sessionClosed || state.closed || state.lost }), Date() < deadline {
                try? await Task.sleep(nanoseconds: 50_000_000)
            }
        }
        close()
    }

    func close() {
        guard lock.withLock({ () -> Bool in
            defer { state.closed = true }
            return !state.closed
        }) else { return }
        channel.delegate = nil
        connection.delegate = nil
        channel.close()
        connection.close()
    }

    private func lose() {
        let report = lock.withLock { () -> Bool in
            defer { state.lost = true }
            return state.attached && !state.closed && !state.lost
        }
        if report { onLost(self) }
    }
}

extension OpenAiPeer: RTCDataChannelDelegate {
    func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        if dataChannel.readyState == .closed { lose() }
    }

    func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !buffer.isBinary, !isClosed, let event = OpenAiLiveEvent.parse(buffer.data) else { return }
        switch event {
        case .started:
            let silent = lock.withLock { () -> Bool in
                defer { state.started = true }
                return !state.started && (state.muted || state.held)
            }
            if silent { send(OpenAiLiveFrame.mute(true)) }
        case .closed:
            lock.withLock { state.sessionClosed = true }
        default:
            break
        }
        onEvent(self, event)
    }
}

extension OpenAiPeer: RTCPeerConnectionDelegate {
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCPeerConnectionState) {
        if newState == .failed || newState == .closed { lose() }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
}
