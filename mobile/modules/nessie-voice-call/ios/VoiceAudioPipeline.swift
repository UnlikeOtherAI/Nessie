import AVFoundation
import Foundation

/// The phone's half of a live voice call: the microphone at 16 kHz and the assistant at 24 kHz, both mono
/// PCM16. Every voice provider takes and gives exactly this, so a provider's client only moves the bytes.
final class VoiceAudioPipeline {
    /// Captured sound, off the render thread.
    var onAudio: ((Data) -> Void)?
    /// Whether the provider can take sound yet. Read on the audio thread.
    var isReady: () -> Bool = { false }
    var onStatus: ((String) -> Void)?
    var onFailure: ((Error) -> Void)?

    private let audioEngine = AVAudioEngine()
    private let playbackEngine = AVAudioEngine()
    private let playerNode = AVAudioPlayerNode()
    /// Both are ordinary linear-PCM descriptions `AVAudioFormat` always builds, but the lookup stays fallible so
    /// a typo becomes a nil format the pipeline refuses, not a launch-time crash.
    private static let playbackFormat = pcm16Format(sampleRate: 24_000)
    private static let captureFormat = pcm16Format(sampleRate: 16_000)

    private static func pcm16Format(sampleRate: Double) -> AVAudioFormat? {
        AVAudioFormat(
            commonFormat: .pcmFormatInt16, sampleRate: sampleRate, channels: 1, interleaved: true
        )
    }

    private var isActive = false
    private var isCapturing = false
    private var isInputMuted = false
    private var isHeld = false
    private var routeChangeObserver: NSObjectProtocol?
    private var engineConfigurationObserver: NSObjectProtocol?
    /// Where captured audio is encoded and written, off the render thread.
    private let sendQueue = DispatchQueue(label: "works.nessie.voice.audio-send")

    /// Configures the category before anything is minted.
    ///
    /// Proving the local audio path first is deliberate: the voice credential
    /// is one-use and holds a daily budget reservation, so an audio failure
    /// after minting burns one until it expires. CallKit *activates* the
    /// session; the category is still ours to declare.
    static func configureAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: sessionOptions)
        try session.setPreferredSampleRate(16_000)
        try session.setPreferredIOBufferDuration(0.01)
    }

    /// The speaker, or the headset the person wears, for every provider.
    static var sessionOptions: AVAudioSession.CategoryOptions {
        if #available(iOS 26.0, *) { return [.defaultToSpeaker, .allowBluetoothHFP] }
        return [.defaultToSpeaker, .allowBluetooth]
    }

    /// Asks for the microphone, in the foreground, before the call is placed.
    ///
    /// It has to happen here rather than at first capture. CallKit activates the
    /// audio session itself, potentially with the screen locked, and iOS will
    /// not put a permission prompt in front of a locked phone — the engine would
    /// simply record silence and the assistant would sit there hearing nothing.
    /// Asking while the person is looking at the button they just pressed is
    /// also when the request makes sense to them.
    static func requestMicrophoneAccess() async -> Bool {
        if #available(iOS 17.0, *) {
            return await AVAudioApplication.requestRecordPermission()
        }
        return await withCheckedContinuation { continuation in
            AVAudioSession.sharedInstance().requestRecordPermission { granted in
                continuation.resume(returning: granted)
            }
        }
    }

    /// Starts I/O after CallKit activates its `AVAudioSession`.
    func activate() throws {
        guard !isActive else { return }
        isActive = true
        do {
            try startPlayback()
            if isReady() {
                try startCapture()
            }
        } catch {
            deactivate()
            throw error
        }
    }

    /// Stops I/O; a later activation continues the same call.
    func deactivate() {
        if isCapturing || audioEngine.isRunning {
            audioEngine.stop()
        }
        if isCapturing {
            audioEngine.inputNode.removeTap(onBus: 0)
        }
        isCapturing = false
        playerNode.stop()
        playbackEngine.stop()
        isActive = false
    }

    /// The call is over.
    func shutDown() {
        stopObservingRouteChanges()
        deactivate()
    }

    /// Forgets what an earlier connection left behind.
    func reset() {
        isActive = false
        isCapturing = false
        isHeld = false
    }

    func setInputMuted(_ muted: Bool) {
        isInputMuted = muted
    }

    /// The platform took the call. Input stops entirely — see `send(buffer:)`
    /// for why this is not the same as muting.
    func setHeld(_ held: Bool) {
        isHeld = held
        if held { flush() }
    }

    /// Drops what is scheduled, so an interrupted answer stops at once.
    func flush() {
        guard isActive else { return }
        playerNode.stop()
        playerNode.play()
    }

    func play(_ data: Data) {
        guard isActive, !isHeld, let playerFormat = Self.playbackFormat else { return }
        let bytesPerFrame = Int(playerFormat.streamDescription.pointee.mBytesPerFrame)
        guard bytesPerFrame > 0 else { return }
        let frameCapacity = UInt32(data.count / bytesPerFrame)
        guard frameCapacity > 0,
              let buffer = AVAudioPCMBuffer(pcmFormat: playerFormat, frameCapacity: frameCapacity),
              let channel = buffer.int16ChannelData else {
            return
        }
        buffer.frameLength = frameCapacity
        data.copyBytes(
            to: UnsafeMutableRawBufferPointer(start: channel[0], count: Int(frameCapacity) * bytesPerFrame)
        )
        playerNode.scheduleBuffer(buffer, completionHandler: nil)
    }

    private func startPlayback() throws {
        guard let playerFormat = Self.playbackFormat else { throw VoiceAudioError.audioFormatUnavailable }
        if playerNode.engine == nil {
            playbackEngine.attach(playerNode)
        }
        // Reconnected on every start, not only the first: a route change breaks
        // the graph's connections, and a silent playback engine is exactly how
        // audio "dies for no reason" after AirPods are pulled out.
        playbackEngine.connect(playerNode, to: playbackEngine.mainMixerNode, format: playerFormat)
        try playbackEngine.start()
        playerNode.play()
    }

    /// Opens the microphone once the call's audio is active and the provider is ready.
    func startCapture() throws {
        guard isActive, !isCapturing else { return }
        let inputNode = audioEngine.inputNode
        let inputFormat = inputNode.inputFormat(forBus: 0)
        guard inputFormat.sampleRate > 0 else { throw VoiceAudioError.noMicrophoneInput }
        guard let captureFormat = Self.captureFormat else {
            throw VoiceAudioError.audioFormatUnavailable
        }

        // Built here rather than once at init: the hardware input format is not
        // known until the session is configured and a route is chosen, and it
        // changes again on every route change. A converter left pointing at the
        // old rate produces garbage the model hears as noise.
        // Captured into the tap closure rather than read from the instance on
        // every callback: the tap runs on the realtime audio thread, and
        // `startCapture` can be re-entered from the main actor (CallKit
        // activating audio) or the socket's delegate queue (setup complete).
        // An unsynchronised read of a class reference another thread is
        // reassigning is an over-release, not a stale value.
        guard let converter = AVAudioConverter(from: inputFormat, to: captureFormat) else {
            throw VoiceAudioError.audioFormatUnavailable
        }

        inputNode.removeTap(onBus: 0)
        inputNode.installTap(onBus: 0, bufferSize: 1024, format: inputFormat) { [weak self] buffer, _ in
            self?.send(buffer: buffer, using: converter)
        }

        do {
            try audioEngine.start()
            isCapturing = true
        } catch {
            inputNode.removeTap(onBus: 0)
            audioEngine.stop()
            throw error
        }
    }

    /// Called on the realtime audio thread.
    ///
    /// Input streams unconditionally while the call is live, exactly as the
    /// browser client does. It deliberately does **not** stop while the model
    /// is speaking: that is what interruption needs in order to hear somebody
    /// talk over the answer, and a client that goes quiet there can never be
    /// interrupted — it also leaves the microphone dead for the rest of a call
    /// if a socket drop swallows the end of the turn that would have re-opened it.
    private func send(buffer: AVAudioPCMBuffer, using converter: AVAudioConverter) {
        guard isReady() else { return }
        // Held is not muted. Muting keeps a silent stream flowing so the
        // provider can still hear the end of an utterance; holding stops
        // sending altogether, because a call the system took away must not keep
        // feeding a turn that will be billed and answered into nowhere.
        guard !isHeld else { return }
        guard let converted = convertToPCM16(buffer: buffer, using: converter),
              let channelData = converted.int16ChannelData else { return }

        let byteCount = Int(converted.frameLength) * MemoryLayout<Int16>.size
        let data = isInputMuted
            ? Data(count: byteCount)
            : Data(bytes: channelData[0], count: byteCount)
        // Encoding and a socket write are all allocation, and allocation on
        // the render thread is what a caller hears as periodic dropouts. The
        // samples are already copied into `data`, so the rest is somebody
        // else's work.
        sendQueue.async { [weak self] in
            self?.onAudio?(data)
        }
    }

    private func convertToPCM16(
        buffer: AVAudioPCMBuffer,
        using inputConverter: AVAudioConverter
    ) -> AVAudioPCMBuffer? {
        let outputFormat = inputConverter.outputFormat
        let ratio = 16_000.0 / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 64)
        guard let outputBuffer = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else {
            return nil
        }

        var error: NSError?
        var didProvideInput = false
        let status = inputConverter.convert(to: outputBuffer, error: &error) { _, outStatus in
            if didProvideInput {
                outStatus.pointee = .noDataNow
                return nil
            }
            didProvideInput = true
            outStatus.pointee = .haveData
            return buffer
        }
        return status == .error ? nil : outputBuffer
    }

    // MARK: - Route changes

    /// AirPods pulled out, a car head unit taking over, the speaker toggled.
    ///
    /// The platform picks the route; the *engine* does not follow it. Its input
    /// node reports a new hardware format, the installed tap and the sample-rate
    /// converter are both stale, and the playback graph's connections are
    /// broken — all of which present as audio dying mid-call with no error
    /// anywhere. Rebuilding the pipeline on both notifications is the fix.
    func observeRouteChanges() {
        stopObservingRouteChanges()
        routeChangeObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main
        ) { [weak self] notification in
            self?.handleRouteChange(notification)
        }
        engineConfigurationObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.reconfigure(reason: "the audio engine reconfigured")
        }
    }

    private func stopObservingRouteChanges() {
        if let routeChangeObserver {
            NotificationCenter.default.removeObserver(routeChangeObserver)
            self.routeChangeObserver = nil
        }
        if let engineConfigurationObserver {
            NotificationCenter.default.removeObserver(engineConfigurationObserver)
            self.engineConfigurationObserver = nil
        }
    }

    private func handleRouteChange(_ notification: Notification) {
        guard let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else {
            return
        }
        switch reason {
        case .newDeviceAvailable, .oldDeviceUnavailable, .override,
             .routeConfigurationChange, .categoryChange:
            reconfigure(reason: "the audio route changed")
        default:
            break
        }
    }

    private func reconfigure(reason: String) {
        guard isActive else { return }
        onStatus?(reason)
        let shouldCapture = isCapturing || isReady()
        deactivate()
        isActive = true
        do {
            try startPlayback()
            if shouldCapture { try startCapture() }
        } catch {
            deactivate()
            onFailure?(error)
        }
    }
}

enum VoiceAudioError: LocalizedError {
    case noMicrophoneInput
    case audioFormatUnavailable

    var errorDescription: String? {
        switch self {
        case .noMicrophoneInput:
            return "No microphone input is available."
        case .audioFormatUnavailable:
            return "This device could not open the call's audio format."
        }
    }
}
