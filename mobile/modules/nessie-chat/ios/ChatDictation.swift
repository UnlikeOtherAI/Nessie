import AVFoundation
import Foundation
import Observation

/// Speech to text for the composer, with the same choices the web composer makes. When this iPhone's own Local
/// English dictation is ready and turned on, the whole dictation runs there through `ChatDictationBridge`: nothing
/// is uploaded, it works offline, and Stop hands back the joined text once. Otherwise, and only when the person
/// chose it (or turned local dictation off), 16 kHz mono PCM is cut into short segments while they talk, each
/// recognised by the team's voice model (`POST /api/v1/messaging/voice/transcriptions`). Only the open segment is held in memory;
/// no audio is stored. The text goes into the composer that asked, never into a send.
@MainActor @Observable final class ChatDictation {
  enum State: Equatable { case idle, starting, recording, transcribing }
  fileprivate enum Route { case device, team }
  /// What this iPhone says about its own dictation.
  fileprivate struct Device {
    let phase: String
    let enabled: Bool
    var ready: Bool { phase == "ready" }
  }
  fileprivate enum Capability { case available, unavailable, offline }
  private enum Outcome {
    case route(Route)
    case fail(String)
    case ask(Question)
  }

  /// Dictation could not start on this iPhone, and the person decides what happens next.
  struct Question: Equatable {
    enum Reason: Equatable {
      case missing, downloading, off, unsupported, failed

      init(phase: String) {
        switch phase {
        case "missing": self = .missing
        case "downloading", "checking": self = .downloading
        case "unsupported": self = .unsupported
        case "ready": self = .off
        default: self = .failed
        }
      }
    }
    let reason: Reason
    let canSetUp: Bool
    let canUseTeam: Bool
  }

  var state = State.idle
  var seconds = 0
  var error: String?
  var question: Question?
  /// The microphone is off for Nessie: the notice offers the system Settings.
  var needsSettings = false

  @ObservationIgnored var api: ChatAPI
  @ObservationIgnored fileprivate var route = Route.team
  /// The person chose the team's voice model in this composer, as the web composer remembers while it is mounted.
  @ObservationIgnored private var teamChosen = false
  @ObservationIgnored fileprivate var generation = 0
  @ObservationIgnored private var clock: Task<Void, Never>?
  @ObservationIgnored fileprivate var engine: AVAudioEngine?
  @ObservationIgnored fileprivate var interruption: NSObjectProtocol?
  @ObservationIgnored fileprivate var segment = Data()
  @ObservationIgnored fileprivate var segmentSamples = 0
  @ObservationIgnored fileprivate var silentSamples = 0
  @ObservationIgnored fileprivate var totalSamples = 0
  @ObservationIgnored fileprivate var jobs: [Task<String, Error>] = []
  @ObservationIgnored private var onTranscript: ((String) -> Void)?

  init(api: ChatAPI) { self.api = api }

  var active: Bool { state != .idle }

  func toggle(onTranscript: @escaping (String) -> Void) async {
    switch state {
    case .idle:
      self.onTranscript = onTranscript
      await start()
    case .recording:
      switch route {
      case .device: await finishDevice()
      case .team: await finishTeam()
      }
    default:
      break
    }
  }

  // MARK: Starting

  private func start() async {
    generation += 1
    let attempt = generation
    state = .starting
    error = nil
    question = nil
    needsSettings = false
    guard AVAudioApplication.shared.recordPermission != .denied else {
      fail(permission: true)
      return
    }
    let outcome = await choose()
    guard attempt == generation else { return }
    switch outcome {
    case .route(let chosen):
      route = chosen
      if chosen == .device { await startDevice(attempt) } else { await startTeam(attempt) }
    case .fail(let message):
      fail(message)
    case .ask(let asked):
      state = .idle
      question = asked
    }
  }

  /// The person's saved choice decides: ready and on means this iPhone; anything else needs the team's voice model,
  /// which is never used silently in place of a model the person set up and turned on.
  private func choose() async -> Outcome {
    var device: Device?
    if !teamChosen && ChatDictationBridge.hasConnected {
      guard let status = await deviceStatus() else {
        return .fail(L("Dictation on this iPhone is not available right now. Your draft is unchanged."))
      }
      device = status
    }
    if let device, device.ready, device.enabled { return .route(.device) }
    let team = await capability()
    let offline = L("You’re offline. Voice dictation needs a connection here. Your draft is unchanged.")
    guard let device else {
      switch team {
      case .available: return .route(.team)
      case .offline: return .fail(offline)
      case .unavailable: return .fail(L("Voice dictation is not set up for this team yet."))
      }
    }
    // Local dictation is set up but turned off in the app's own settings: that is a choice for the team's model.
    if device.ready, team == .available { return .route(.team) }
    let asked = Question(
      reason: Question.Reason(phase: device.phase), canSetUp: device.phase != "unsupported",
      canUseTeam: team == .available)
    guard asked.canSetUp || asked.canUseTeam else {
      let unsupported = L("This iPhone can’t run Local English dictation and your team has no voice model.")
      return .fail(team == .offline ? offline : unsupported)
    }
    return .ask(asked)
  }

  private func deviceStatus() async -> Device? {
    guard let reply = try? await ChatDictationBridge.request("status"), reply["error"] == .null,
      !reply["phase"].text.isEmpty, case .flag(let enabled) = reply["enabled"]
    else { return nil }
    return Device(phase: reply["phase"].text, enabled: enabled)
  }

  private func capability() async -> Capability {
    do {
      return try await api.get("/api/v1/messaging/voice/capability")["available"].yes ? .available : .unavailable
    } catch {
      return Self.offline(error) ? .offline : .unavailable
    }
  }

  /// Answers the question with the iPhone's own setup; nothing records until the microphone is tapped again.
  func setUpDevice() async {
    question = nil
    _ = try? await ChatDictationBridge.request("setup")
  }

  /// Answers the question with the team's voice model for this composer, and starts.
  func useTeamModel() async {
    guard state == .idle, let onTranscript else { return }
    question = nil
    teamChosen = true
    await toggle(onTranscript: onTranscript)
  }

  // MARK: Finishing

  /// The joined text, handed to the composer once. An empty one leaves the draft as it was.
  fileprivate func complete(_ text: String) {
    let transcript = text.trimmingCharacters(in: .whitespacesAndNewlines)
    reset()
    if transcript.isEmpty {
      error = L("No speech was recognized. Your draft is unchanged.")
    } else {
      onTranscript?(transcript)
    }
  }

  /// Stops without a transcript: the screen left, the app went to the background, or the person cancelled.
  func cancel() {
    generation += 1
    let wasDevice = route == .device && active
    jobs.forEach { $0.cancel() }
    jobs = []
    teardown()
    reset()
    question = nil
    if wasDevice { Task { _ = try? await ChatDictationBridge.request("cancel") } }
  }

  fileprivate func reset() {
    stopClock()
    if ChatDictationBridge.owner === self { ChatDictationBridge.owner = nil }
    seconds = 0
    state = .idle
  }

  fileprivate func runClock() {
    seconds = 0
    clock?.cancel()
    clock = Task { [weak self] in
      while !Task.isCancelled {
        do { try await Task.sleep(for: .seconds(1)) } catch { return }
        guard let self, self.state == .recording else { return }
        self.seconds += 1
      }
    }
  }

  fileprivate func stopClock() {
    clock?.cancel()
    clock = nil
  }

  fileprivate func teardown() {
    stopEngine()
    segment = Data()
    segmentSamples = 0
    totalSamples = 0
  }

  fileprivate func fail(_ message: String) {
    teardown()
    reset()
    error = message
  }

  fileprivate func fail(permission: Bool) {
    needsSettings = permission
    fail(L("Microphone access is off for Nessie. Turn it on in Settings to dictate."))
  }

  fileprivate static func offline(_ error: Error) -> Bool {
    guard let failure = error as? URLError else { return false }
    return [.notConnectedToInternet, .networkConnectionLost, .timedOut, .cannotConnectToHost, .cannotFindHost,
      .dataNotAllowed, .internationalRoamingOff].contains(failure.code)
  }
}

// MARK: On this iPhone

extension ChatDictation {
  fileprivate func startDevice(_ attempt: Int) async {
    ChatDictationBridge.owner = self
    do {
      // A first use waits for the system's microphone question, so this reply has no short limit.
      let reply = try await ChatDictationBridge.request("start", timeout: .seconds(180))
      guard attempt == generation else {
        if reply["error"].text.isEmpty { _ = try? await ChatDictationBridge.request("cancel") }
        return
      }
      guard reply["error"].text.isEmpty else {
        fail(device: reply["error"].text)
        return
      }
      state = .recording
      runClock()
    } catch {
      _ = try? await ChatDictationBridge.request("cancel")
      guard attempt == generation else { return }
      fail(L("Dictation on this iPhone is not available right now. Your draft is unchanged."))
    }
  }

  fileprivate func finishDevice() async {
    state = .transcribing
    stopClock()
    // The transcript comes back as an event, so a Stop that is answered cannot also finish twice.
    do {
      let reply = try await ChatDictationBridge.request("stop", timeout: nil)
      guard state == .transcribing, route == .device, !reply["error"].text.isEmpty else { return }
      fail(device: reply["error"].text)
    } catch {
      guard state == .transcribing, route == .device else { return }
      fail(L("Dictation on this iPhone is not available right now. Your draft is unchanged."))
    }
  }

  /// The text after a Stop, or the reason a recording ended on its own (an interruption, the one-hour limit).
  func deviceEvent(_ event: ChatValue) {
    guard route == .device, state == .recording || state == .transcribing else { return }
    switch event["type"].text {
    case "finished": complete(event["text"].text)
    case "failed": fail(device: event["code"].text)
    default: break
    }
  }

  /// JavaScript went away while this phone was dictating.
  func deviceLost() {
    guard route == .device, active else { return }
    fail(L("Dictation on this iPhone is not available right now. Your draft is unchanged."))
  }

  fileprivate func fail(device code: String) {
    switch code {
    case "permission": fail(permission: true)
    case "interrupted": fail(L("Recording was interrupted. Your draft is unchanged."))
    case "busy": fail(L("Dictation is busy. Try again in a moment."))
    case "cancelled", "background": reset()
    default: fail(L("Voice transcription failed. Your draft is unchanged."))
    }
  }
}

// MARK: Through the team's voice model

extension ChatDictation {
  fileprivate func startTeam(_ attempt: Int) async {
    guard await AVAudioApplication.requestRecordPermission() else {
      guard attempt == generation else { return }
      fail(permission: true)
      return
    }
    guard attempt == generation else { return }
    do {
      try begin()
      state = .recording
    } catch {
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
    do {
      try engine.start()
    } catch {
      input.removeTap(onBus: 0)
      engine.stop()
      try? session.setActive(false, options: .notifyOthersOnDeactivation)
      throw error
    }
    self.engine = engine
    // A call or another app taking the microphone leaves a recording with nothing in it: end it and say so.
    interruption = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
    ) { [weak self] note in
      let began = AVAudioSession.InterruptionType.began.rawValue
      guard note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == began else { return }
      Task { @MainActor in self?.interrupted() }
    }
  }

  private func interrupted() {
    guard route == .team, state == .recording else { return }
    jobs.forEach { $0.cancel() }
    jobs = []
    fail(L("Recording was interrupted. Your draft is unchanged."))
  }

  private func append(_ chunk: Data) {
    guard state == .recording, route == .team else { return }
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
    if pause {
      cutSegment()
    } else if segmentSamples >= ChatDictationFormat.maximumSegment {
      splitSegment()
    }
    if totalSamples >= ChatDictationFormat.cap { Task { await finishTeam() } }
  }

  /// A full segment without a pause: the part after the quietest moment opens the next one.
  private func splitSegment() {
    let full = segment.prefix(ChatDictationFormat.maximumSegment * MemoryLayout<Int16>.size)
    let bytes = ChatDictationFormat.quietestSplit(Data(full)) * MemoryLayout<Int16>.size
    let rest = Data(segment.dropFirst(bytes))
    segment = Data(segment.prefix(bytes))
    let silent = silentSamples
    cutSegment()
    segment = rest
    segmentSamples = rest.count / MemoryLayout<Int16>.size
    silentSamples = min(silent, segmentSamples)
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
      "/api/v1/messaging/voice/transcriptions", "POST",
      ["audioBase64": audio.base64EncodedString(), "idempotencyKey": UUID().uuidString,
       "locale": Locale.current.identifier(.bcp47)])
    return result["transcript"].text
  }

  fileprivate func finishTeam() async {
    guard state == .recording else { return }
    state = .transcribing
    stopEngine()
    if segmentSamples > ChatDictationFormat.silenceToCut { cutSegment() }
    let captured = totalSamples
    let attempt = generation
    let pending = jobs
    guard captured > 0, !pending.isEmpty else {
      fail(L("No audio was captured. Check microphone permission and try again."))
      return
    }
    do {
      var parts: [String] = []
      for job in pending { parts.append(try await job.value) }
      guard generation == attempt, state == .transcribing, route == .team else { return }
      jobs = []
      complete(
        parts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: " "))
    } catch {
      pending.forEach { $0.cancel() }
      guard generation == attempt, state == .transcribing, route == .team else { return }
      jobs = []
      fail(
        Self.offline(error)
          ? L("You’re offline. Voice dictation needs a connection here. Your draft is unchanged.")
          : (error as? ChatFailure)?.message ?? L("Voice transcription failed. Your draft is unchanged."))
    }
  }

  fileprivate func stopEngine() {
    if let interruption { NotificationCenter.default.removeObserver(interruption) }
    interruption = nil
    guard let engine else { return }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    self.engine = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }
}
