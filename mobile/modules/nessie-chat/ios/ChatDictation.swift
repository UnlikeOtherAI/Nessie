import AVFoundation
import Foundation
import Observation

/// Speech to text for the composer, the same contract the web composer uses: 16 kHz mono PCM is cut into short
/// segments while the person talks, each segment is recognised by `POST /api/voice/transcriptions`, and Stop
/// hands back the joined transcript once. Only the open segment is held in memory; no audio is stored.
private enum ChatDictationFormat {
  static let sampleRate = 16_000.0
  static let minimumSegment = 15 * 16_000
  static let maximumSegment = 30 * 16_000
  static let silenceToCut = 8_000
  static let silentLevel: Int16 = 328
  static let cap = 3_600 * 16_000
}

@MainActor @Observable final class ChatDictation {
  enum State: Equatable { case idle, starting, recording, transcribing }

  var state = State.idle
  var seconds = 0
  var error: String?

  @ObservationIgnored private let api: ChatAPI
  @ObservationIgnored private var engine: AVAudioEngine?
  @ObservationIgnored private var segment = Data()
  @ObservationIgnored private var segmentSamples = 0
  @ObservationIgnored private var silentSamples = 0
  @ObservationIgnored private var totalSamples = 0
  @ObservationIgnored private var jobs: [Task<String, Error>] = []
  @ObservationIgnored private var onTranscript: ((String) -> Void)?

  init(api: ChatAPI) { self.api = api }

  var active: Bool { state != .idle }

  func toggle(onTranscript: @escaping (String) -> Void) async {
    switch state {
    case .idle:
      self.onTranscript = onTranscript
      await start()
    case .recording:
      await finish()
    default:
      break
    }
  }

  private func start() async {
    state = .starting
    error = nil
    guard (try? await api.get("/api/voice/capability")["available"].yes) == true else {
      fail(L("Voice dictation is not set up for this team yet."))
      return
    }
    guard await AVAudioApplication.requestRecordPermission() else {
      fail(L("Microphone access is required to record."))
      return
    }
    do {
      try begin()
      state = .recording
    } catch {
      teardown()
      fail(L("Recording could not start."))
    }
  }

  private func begin() throws {
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
    try session.setActive(true)
    let engine = AVAudioEngine()
    let input = engine.inputNode
    let source = input.outputFormat(forBus: 0)
    guard let target = AVAudioFormat(
      commonFormat: .pcmFormatInt16, sampleRate: ChatDictationFormat.sampleRate, channels: 1, interleaved: true),
      let converter = AVAudioConverter(from: source, to: target)
    else { throw ChatFailure(message: L("Recording could not start.")) }
    input.installTap(onBus: 0, bufferSize: 4096, format: source) { [weak self] buffer, _ in
      let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ChatDictationFormat.sampleRate / source.sampleRate) + 32
      guard let converted = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
      var supplied = false
      var conversion: NSError?
      converter.convert(to: converted, error: &conversion) { _, status in
        if supplied {
          status.pointee = .noDataNow
          return nil
        }
        supplied = true
        status.pointee = .haveData
        return buffer
      }
      guard conversion == nil, let channel = converted.int16ChannelData else { return }
      let chunk = Data(buffer: UnsafeBufferPointer(start: channel[0], count: Int(converted.frameLength)))
      Task { @MainActor in self?.append(chunk) }
    }
    segment = Data()
    segmentSamples = 0
    silentSamples = 0
    totalSamples = 0
    seconds = 0
    jobs = []
    try engine.start()
    self.engine = engine
  }

  private func append(_ chunk: Data) {
    guard state == .recording else { return }
    let count = chunk.count / MemoryLayout<Int16>.size
    let quiet = chunk.withUnsafeBytes { raw in
      raw.bindMemory(to: Int16.self).allSatisfy { abs(Int($0)) < Int(ChatDictationFormat.silentLevel) }
    }
    segment.append(chunk)
    segmentSamples += count
    totalSamples += count
    silentSamples = quiet ? silentSamples + count : 0
    seconds = totalSamples / Int(ChatDictationFormat.sampleRate)
    let pause = segmentSamples >= ChatDictationFormat.minimumSegment && silentSamples >= ChatDictationFormat.silenceToCut
    if pause || segmentSamples >= ChatDictationFormat.maximumSegment { cutSegment() }
    if totalSamples >= ChatDictationFormat.cap { Task { await finish() } }
  }

  private func cutSegment() {
    let audio = segment
    segment = Data()
    segmentSamples = 0
    silentSamples = 0
    jobs.append(Task { [api] in try await Self.recognise(audio, api: api) })
  }

  nonisolated private static func recognise(_ audio: Data, api: ChatAPI) async throws -> String {
    let result = try await api.get(
      "/api/voice/transcriptions", "POST",
      ["audioBase64": audio.base64EncodedString(), "idempotencyKey": UUID().uuidString,
       "locale": Locale.current.identifier(.bcp47)])
    return result["transcript"].text
  }

  private func finish() async {
    guard state == .recording else { return }
    state = .transcribing
    stopEngine()
    if segmentSamples > ChatDictationFormat.silenceToCut { cutSegment() }
    let captured = totalSamples
    let pending = jobs
    jobs = []
    guard captured > 0, !pending.isEmpty else {
      fail(L("No audio was captured. Check microphone permission and try again."))
      return
    }
    do {
      var parts: [String] = []
      for job in pending { parts.append(try await job.value) }
      let text = parts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        .joined(separator: " ")
      state = .idle
      if text.isEmpty {
        error = L("No speech was recognized. Your draft is unchanged.")
      } else {
        onTranscript?(text)
      }
    } catch {
      pending.forEach { $0.cancel() }
      fail((error as? ChatFailure)?.message ?? L("Voice transcription failed. Your draft is unchanged."))
    }
  }

  /// Stops without a transcript: the screen left, the app went to the background, or the person cancelled.
  func cancel() {
    jobs.forEach { $0.cancel() }
    jobs = []
    teardown()
    state = .idle
  }

  private func stopEngine() {
    engine?.inputNode.removeTap(onBus: 0)
    engine?.stop()
    engine = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func teardown() {
    stopEngine()
    segment = Data()
    segmentSamples = 0
    totalSamples = 0
    seconds = 0
  }

  private func fail(_ message: String) {
    teardown()
    error = message
    state = .idle
  }
}
