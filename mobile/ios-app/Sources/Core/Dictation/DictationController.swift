import Foundation
import NessieChat
@preconcurrency import NessieDictationCore

/// Pure-Swift local dictation controller wrapping `DictationNativeController` (mic + segmenter +
/// keyboard handoff + SQLite core) and `NDSherpaEngine` (lazy ONNX recognizer released after 90s
/// idle or on background). Also owns `ChatDictationBridge` commands from native chat composers.
@MainActor
public final class DictationController: ObservableObject {
  public enum Phase: String {
    case missing, downloading, checking, ready, unsupported, error
  }

  public struct HistoryItem: Identifiable, Equatable {
    public let id: String
    public let text: String
    public let createdAt: Int64
  }

  @Published public private(set) var phase: Phase = .missing
  @Published public private(set) var enabled = false
  @Published public private(set) var downloadedBytes: Int64 = 0
  @Published public private(set) var totalBytes: Int64 = 0
  @Published public private(set) var errorCode: String?
  @Published public private(set) var recording = false
  @Published public private(set) var transcribing = false
  @Published public private(set) var transcript = ""
  @Published public private(set) var history: [HistoryItem] = []
  @Published public private(set) var keyboardSessionActive = false
  @Published public var sheetPresented = false

  private let native = DictationNativeController()
  private let modelStore = DictationModelStore()
  private let sherpa = NDSherpaEngine()
  private let inferenceQueue = DispatchQueue(label: "works.nessie.dictation.sherpa", qos: .userInitiated)

  private var spec: DictationModelStore.ModelSpec?
  private var downloadTask: Task<Void, Never>?
  private var idleUnloadTask: Task<Void, Never>?
  private var foreground = true
  private var chatRecording = false
  private var chatGeneration = 0
  private var segmentTranscripts: [Int: String] = [:]
  private var segmentTasks: [Task<Void, Never>] = []

  public init() {
    let bundled = DictationModelStore.bundledModel()
    self.spec = bundled
    self.totalBytes = bundled?.totalBytes ?? 0
    let eligible = bundled.map { DictationModelStore.fitsMemory(minimumBytes: $0.minimumMemoryBytes) } ?? false
    self.phase = eligible ? .missing : .unsupported
    native.onEvent = { [weak self] name, payload in
      Task { @MainActor [weak self] in self?.handleNativeEvent(name: name, payload: payload) }
    }
    native.startObserving()
    NessieChatHost.dictationConnected(true)
    Task { [weak self] in await self?.initialize() }
  }

  public func openSheet() {
    sheetPresented = true
    refreshHistory()
  }

  public func setForeground(_ isFront: Bool) {
    foreground = isFront
    if isFront {
      native.onAppEntersForeground()
      if phase == .missing && modelStore.isRequested { startDownload() }
    } else {
      native.onAppEntersBackground()
      if !keyboardSessionActive { releaseEngineNow() }
    }
  }

  public func trimMemory(background: Bool) {
    if !recording && !transcribing && (!keyboardSessionActive || !background) {
      releaseEngineNow()
    }
  }

  // MARK: - Model Lifecycle

  public func initialize() async {
    guard phase != .unsupported else { return }
    if !modelStore.isInstalled && modelStore.isRequested {
      startDownload()
      return
    }
    guard modelStore.isInstalled else { return }
    let activeSpec = modelStore.loadSavedManifest() ?? spec
    guard let activeSpec else { fail("catalogue"); return }
    spec = activeSpec
    totalBytes = activeSpec.totalBytes
    phase = .checking
    let store = modelStore
    let verified = await Task.detached(priority: .utility) { store.verifyInstalledFiles(spec: activeSpec) }.value
    guard verified else { fail("integrity"); return }
    finishReady(spec: activeSpec)
  }

  public func startDownload() {
    guard downloadTask == nil else { return }
    phase = .downloading
    errorCode = nil
    modelStore.markRequested(true)
    downloadTask = Task { [weak self] in
      guard let self else { return }
      defer { self.downloadTask = nil }
      let remote = await DictationModelStore.fetchRemoteModel()
      let chosen = remote ?? self.spec ?? DictationModelStore.bundledModel()
      guard let chosen else { self.fail("catalogue"); return }
      guard DictationModelStore.fitsMemory(minimumBytes: chosen.minimumMemoryBytes) else {
        self.modelStore.markRequested(false)
        self.phase = .unsupported
        return
      }
      self.spec = chosen
      self.totalBytes = chosen.totalBytes
      do {
        try await self.modelStore.downloadAll(spec: chosen) { [weak self] bytes in
          Task { @MainActor [weak self] in self?.downloadedBytes = min(bytes, chosen.totalBytes) }
        }
        self.phase = .checking
        try self.modelStore.markInstalled(spec: chosen)
        self.finishReady(spec: chosen)
      } catch {
        self.fail(error.localizedDescription)
      }
    }
  }

  public func setEnabled(_ value: Bool) {
    enabled = value
    _ = try? native.request("enable", value: value ? "true" : "false")
  }

  public func removeModel() {
    downloadTask?.cancel()
    downloadTask = nil
    releaseEngineNow()
    modelStore.removeModel()
    _ = try? native.request("ready", value: "false")
    enabled = false
    downloadedBytes = 0
    phase = .missing
  }

  public func refreshHistory() {
    guard let raw = try? native.request("history") else { return }
    let items = JSONValue.decode(raw)["items"].arrayValue
    history = items.compactMap { row in
      let id = row["id"].text
      let text = row["text"].text
      guard !id.isEmpty, !text.isEmpty else { return nil }
      return HistoryItem(id: id, text: text, createdAt: Int64(row["createdAt"].intValue))
    }
  }

  public func copyHistory(_ text: String) { native.copy(text) }

  public func clearHistory() {
    _ = try? native.request("clearHistory")
    history = []
  }

  // MARK: - In-App Sheet Recording

  public func startSheetRecording() {
    guard phase == .ready, !recording, !transcribing else { return }
    segmentTranscripts.removeAll()
    segmentTasks.forEach { $0.cancel() }
    segmentTasks.removeAll()
    chatRecording = false
    native.startRecording { [weak self] result in
      Task { @MainActor [weak self] in
        guard let self else { return }
        switch result {
        case .success: self.recording = true; self.errorCode = nil
        case .failure(let err): self.errorCode = err.localizedDescription
        }
      }
    }
  }

  public func stopSheetRecording() {
    guard recording else { return }
    recording = false
    transcribing = true
    Task { [weak self] in
      guard let self else { return }
      defer { self.transcribing = false }
      do {
        let output = try self.native.stopRecording()
        let text = try await self.finishTranscript(tail: output.tail, count: output.segments)
        self.transcript = text
        if !text.isEmpty {
          _ = try? self.native.request("record", value: text)
          self.refreshHistory()
        }
      } catch {
        self.errorCode = error.localizedDescription
      }
    }
  }

  public func cancelSheetRecording() {
    native.cancelRecording()
    segmentTasks.forEach { $0.cancel() }
    segmentTasks.removeAll()
    segmentTranscripts.removeAll()
    recording = false
    transcribing = false
  }

  public func startKeyboardSession() {
    native.keyboardSessionStart { [weak self] result in
      Task { @MainActor [weak self] in
        if case .success = result { self?.keyboardSessionActive = true }
      }
    }
  }

  public func stopKeyboardSession() {
    native.keyboardSessionStop()
    keyboardSessionActive = false
  }

}

extension DictationController {
  // MARK: - Chat Composer Bridge (`NessieChatHost.onDictation`)

  public func handleChatCommand(_ payload: [String: Any]) {
    guard let id = payload["id"] as? String, let command = payload["command"] as? String else { return }
    Task { [weak self] in
      guard let self else { return }
      let reply = await self.runChatCommand(command)
      NessieChatHost.dictationReply(id, JSONStringify.object(reply))
    }
  }

  private func runChatCommand(_ command: String) async -> [String: Any] {
    switch command {
    case "status":
      return ["phase": phase.rawValue, "enabled": enabled]
    case "setup":
      openSheet()
      return [:]
    case "cancel":
      cancelChatRecording()
      return [:]
    case "stop":
      guard chatRecording else { return ["error": "cancelled"] }
      Task { [weak self] in await self?.finishChatRecording() }
      return [:]
    case "start":
      guard phase == .ready, enabled else { return ["error": "not_ready"] }
      guard foreground else { return ["error": "background"] }
      guard !recording, !transcribing else { return ["error": "busy"] }
      return await startChatRecording()
    default:
      return ["error": "unavailable"]
    }
  }

  private func startChatRecording() async -> [String: Any] {
    chatGeneration += 1
    segmentTranscripts.removeAll()
    segmentTasks.forEach { $0.cancel() }
    segmentTasks.removeAll()
    return await withCheckedContinuation { continuation in
      native.startRecording { [weak self] result in
        Task { @MainActor [weak self] in
          switch result {
          case .success:
            self?.recording = true
            self?.chatRecording = true
            continuation.resume(returning: [:])
          case .failure(let err):
            let msg = err.localizedDescription.lowercased()
            let code = msg.contains("permission") ? "permission" : "unavailable"
            continuation.resume(returning: ["error": code])
          }
        }
      }
    }
  }

  private func finishChatRecording() async {
    let gen = chatGeneration
    recording = false
    chatRecording = false
    transcribing = true
    defer { transcribing = false }
    do {
      let result = try native.stopRecording()
      let text = try await finishTranscript(tail: result.tail, count: result.segments)
      guard gen == chatGeneration else { return }
      NessieChatHost.dictationEvent(JSONStringify.object(["type": "finished", "text": text]))
    } catch {
      guard gen == chatGeneration else { return }
      NessieChatHost.dictationEvent(JSONStringify.object(["type": "failed", "code": "failed"]))
    }
  }

  private func cancelChatRecording() {
    chatGeneration += 1
    chatRecording = false
    cancelSheetRecording()
  }

  // MARK: - Native Events & Sherpa Transcription

  private func handleNativeEvent(name: String, payload: [String: Any]) {
    switch name {
    case "recordingSegment":
      guard let b64 = payload["audioBase64"] as? String,
            let index = payload["index"] as? Int,
            let pcm = Data(base64Encoded: b64) else { return }
      let task = Task { [weak self] in
        guard let self else { return }
        if let text = try? await self.transcribePCM16(pcm) {
          self.segmentTranscripts[index] = text
        }
      }
      segmentTasks.append(task)
    case "recordingLimit":
      if chatRecording { Task { await finishChatRecording() } } else if recording { stopSheetRecording() }
    case "recordingInterrupted":
      let wasChat = chatRecording
      cancelChatRecording()
      if wasChat {
        NessieChatHost.dictationEvent(JSONStringify.object(["type": "failed", "code": "interrupted"]))
      }
    case "keyboardAudio":
      guard let id = payload["id"] as? String,
            let b64 = payload["audioBase64"] as? String,
            let pcm = Data(base64Encoded: b64) else { return }
      Task { [weak self] in
        guard let self else { return }
        do {
          let text = try await self.transcribePCM16(pcm)
          try? self.native.keyboardTranscribed(id, text: text, failed: false)
        } catch {
          try? self.native.keyboardTranscribed(id, text: "", failed: true)
        }
      }
    case "keyboardSessionEnded":
      keyboardSessionActive = false
      if !foreground { releaseEngineNow() }
    default:
      break
    }
  }

  private func finishTranscript(tail: Data, count: Int) async throws -> String {
    for task in segmentTasks { await task.value }
    segmentTasks.removeAll()
    var parts: [String] = []
    for idx in 0..<count {
      if let text = segmentTranscripts[idx], !text.isEmpty { parts.append(text) }
    }
    segmentTranscripts.removeAll()
    if !tail.isEmpty {
      let tailText = try await transcribePCM16(tail)
      if !tailText.isEmpty { parts.append(tailText) }
    }
    return parts.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private func transcribePCM16(_ pcm: Data) async throws -> String {
    idleUnloadTask?.cancel()
    let dir = modelStore.directory.path
    let engine = sherpa
    let text: String = try await withCheckedThrowingContinuation { continuation in
      inferenceQueue.async {
        do {
          if !engine.isLoaded { try engine.loadModel(atDirectory: dir) }
          let result = try engine.transcribePCM16(pcm, sampleRate: 16000)
          continuation.resume(returning: result)
        } catch {
          continuation.resume(throwing: error)
        }
      }
    }
    scheduleIdleUnload()
    return text
  }

  private func scheduleIdleUnload() {
    idleUnloadTask?.cancel()
    idleUnloadTask = Task { [weak self] in
      try? await Task.sleep(for: .seconds(90))
      guard let self, !Task.isCancelled else { return }
      self.releaseEngineNow()
    }
  }

  private func releaseEngineNow() {
    idleUnloadTask?.cancel()
    idleUnloadTask = nil
    let engine = sherpa
    inferenceQueue.async { engine.releaseEngine() }
  }

  private func finishReady(spec: DictationModelStore.ModelSpec) {
    _ = try? native.request("ready", value: "true")
    let rawSettings = (try? native.request("settings")) ?? "{}"
    enabled = JSONValue.decode(rawSettings)["enabled"].boolValue == true
    downloadedBytes = spec.totalBytes
    totalBytes = spec.totalBytes
    errorCode = nil
    phase = .ready
  }

  private func fail(_ code: String) {
    phase = .error
    enabled = false
    errorCode = code
  }
}
