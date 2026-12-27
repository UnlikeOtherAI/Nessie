import AVFoundation
import ExpoModulesCore
import UIKit

public class NessieDictationModule: Module {
    private var storage: NDStorage?
    private var audioOwner: KeyboardAudioOwner?
    private var collecting = true
    private var engine: AVAudioEngine?
    /// Keyboard sessions: raw capture the owner drains every tick. In-app: unused.
    private var pcm = Data()
    /// In-app recording: the open segment, closed segments awaiting emission, and the hour cap.
    private var segmenter = DictationSegmenter()
    private var closed: [Data] = []
    /// Segments emitted for the current recording; `stopRecording` reports it so JavaScript can wait for the last one.
    private var emitted = 0
    private var recorded = 0
    private var limited = false
    private let lock = NSLock()
    private var captureGeneration: UInt64 = 0
    private var starting = false
    private var interrupted = false
    private var keyboardSession: String?
    private var observers: [NSObjectProtocol] = []

    private func database() throws -> NDStorage {
        if let storage { return storage }
        let group = Bundle.main.object(forInfoDictionaryKey: "NessieDictationAppGroup") as? String
        let root: URL
        if let group {
            guard let shared = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else {
                throw NSError(domain: "dictation.app-group", code: 1)
            }
            root = shared
        } else {
            root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        }
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        guard let value = NDStorage(path: root.appendingPathComponent("dictation.sqlite3").path, readOnly: false) else {
            throw NSError(domain: "dictation.storage", code: 1)
        }
        storage = value
        return value
    }
    // Expo exports only flat definitions; this declarative registration must stay together.
    // swiftlint:disable:next function_body_length
    public func definition() -> ModuleDefinition {
        Name("NessieDictation")
        Events("recordingInterrupted", "recordingSegment", "recordingLimit", "keyboardAudio", "keyboardAudioCancelled",
               "keyboardSessionEnded")
        AsyncFunction("keyboardSessionStart") { (promise: Promise) in
            self.requestStart(promise, keyboard: true)
        }.runOnQueue(.main)
        AsyncFunction("keyboardSessionStop") {
            if self.audioOwner?.active == true { self.audioOwner?.end() } else { self.cancel() }
        }.runOnQueue(.main)
        AsyncFunction("keyboardSessionStatus") { () -> String in
            guard let value = try KeyboardHandoff.shared()?.audioSession() else { return "null" }
            return String(data: try JSONEncoder().encode(value), encoding: .utf8) ?? "null"
        }.runOnQueue(.main)
        AsyncFunction("keyboardTranscribed") { (id: String, text: String, failed: Bool) in
            do { try self.audioOwner?.complete(id, text: text, failed: failed) } catch {
                self.audioOwner?.end(); throw error
            }
        }.runOnQueue(.main)
        AsyncFunction("keyboardPending") { () -> String? in
            try KeyboardHandoff.shared()?.current()?.id
        }.runOnQueue(.main)
        AsyncFunction("keyboardClaim") { (id: String) -> Bool in
            let claimed = try KeyboardHandoff.shared()?.claim(id) ?? false
            if claimed { self.keyboardSession = id }
            return claimed
        }.runOnQueue(.main)
        AsyncFunction("keyboardFinish") { (id: String, text: String) -> Bool in
            let delivered = try KeyboardHandoff.shared()?.finish(id, text: text) ?? false
            if self.keyboardSession == id { self.keyboardSession = nil }
            return delivered
        }.runOnQueue(.main)
        AsyncFunction("keyboardRetry") { (id: String) in
            try KeyboardHandoff.shared()?.retry(id)
            if self.keyboardSession == id { self.keyboardSession = nil }
        }.runOnQueue(.main)
        AsyncFunction("keyboardCancel") { (id: String) in
            try KeyboardHandoff.shared()?.cancel(id)
            if self.keyboardSession == id { self.keyboardSession = nil }
        }.runOnQueue(.main)
        AsyncFunction("request") { (action: String, value: String, session: String) -> String in
            guard let result = try self.database().request(action, value: value, session: session) else {
                throw NSError(domain: "dictation.core", code: 1)
            }
            return result
        }.runOnQueue(.main)
        AsyncFunction("copy") { (text: String) in UIPasteboard.general.string = text }.runOnQueue(.main)
        AsyncFunction("startRecording") { (promise: Promise) in
            self.requestStart(promise)
        }.runOnQueue(.main)
        AsyncFunction("stopRecording") { () -> [String: Any] in
            guard self.audioOwner?.active != true else { throw NSError(domain: "dictation.busy", code: 1) }
            self.captureGeneration &+= 1; self.starting = false
            self.stop()
            guard !self.interrupted else { throw NSError(domain: "dictation.interrupted", code: 1) }
            // The tap is gone: emit closed segments before resolving, so JavaScript sees them before the tail.
            self.flush(limit: false)
            self.lock.lock(); defer { self.lock.unlock() }
            self.collecting = false; self.limited = false
            return ["tail": self.segmenter.take().base64EncodedString(), "segments": self.emitted]
        }.runOnQueue(.main)
        AsyncFunction("cancelRecording") { self.cancel() }.runOnQueue(.main)
        OnCreate { KeyboardHandoff.shared()?.sweep(); self.observeAudio(); self.observeMemoryReclaim() }
        OnAppEntersForeground { KeyboardHandoff.shared()?.sweep() }
        OnAppEntersBackground {
            KeyboardHandoff.shared()?.sweep()
            if self.audioOwner?.active != true { self.cancelOnMain() }
        }
        OnDestroy {
            self.destroyOnMain()
        }
    }
    private func destroyOnMain() {
        guard Thread.isMainThread else { DispatchQueue.main.sync { self.destroyOnMain() }; return }
        audioOwner?.end(); cancel()
        observers.forEach { NotificationCenter.default.removeObserver($0) }; observers = []
    }
    private func observeMemoryReclaim() {
        observers.append(NotificationCenter.default.addObserver(
            forName: Notification.Name("NessieReclaimJSHeap"), object: nil, queue: .main
        ) { [weak self] note in
            guard let runtime = self?.appContext?._runtime else { return }
            let reason = (note.userInfo?["reason"] as? String) ?? "background"
            runtime.schedule(priority: .normal) {
                NDHermesMemory.collectGarbage(onRuntime: runtime, reason: reason)
            }
        })
    }
    private func observeAudio() {
        let center = NotificationCenter.default
        for name in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
                     AVAudioSession.mediaServicesWereResetNotification,
                     UIApplication.protectedDataWillBecomeUnavailableNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                guard let self, self.engine != nil || self.starting else { return }
                if name == AVAudioSession.routeChangeNotification {
                    let reason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
                    let changes = [AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue,
                                   AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue,
                                   AVAudioSession.RouteChangeReason.noSuitableRouteForCategory.rawValue]
                    guard let reason, changes.contains(reason) else { return }
                }
                if name == AVAudioSession.interruptionNotification {
                    let kind = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                    guard kind == AVAudioSession.InterruptionType.began.rawValue else { return }
                }
                self.interrupted = true; self.audioOwner?.end(); self.cancelOnMain()
                self.sendEvent("recordingInterrupted", [:])
            })
        }
    }
    private func requestStart(_ promise: Promise, keyboard: Bool = false) {
            guard !self.starting, self.engine == nil, UIApplication.shared.applicationState == .active else {
                promise.reject("microphone", "Recording is unavailable"); return
            }
            self.captureGeneration &+= 1
            let generation = self.captureGeneration
            self.starting = true
            AVAudioSession.sharedInstance().requestRecordPermission { granted in
                DispatchQueue.main.async {
                    guard generation == self.captureGeneration else {
                        promise.reject("cancelled", "Recording was cancelled"); return
                    }
                    self.starting = false
                    guard UIApplication.shared.applicationState == .active else {
                        promise.reject("cancelled", "Return to the app to record"); return
                    }
                    guard granted else { promise.reject("microphone", "Microphone permission required"); return }
                    do {
                        try self.start(keyboard: keyboard)
                        if keyboard { try self.startKeyboardOwner() }
                        promise.resolve(nil)
                    } catch {
                        self.stop(); promise.reject("microphone", "Microphone unavailable")
                    }
                }
            }
    }
    private func cancelOnMain() {
        if Thread.isMainThread { cancel() } else { DispatchQueue.main.sync { self.cancel() } }
    }
    private func cancel() {
        guard audioOwner?.active != true else { return }
        if let id = keyboardSession { try? KeyboardHandoff.shared()?.cancel(id); keyboardSession = nil }
        captureGeneration &+= 1; starting = false
        stop(); lock.lock(); resetCapture(collecting: false); lock.unlock()
    }
    /// Caller holds `lock`.
    private func resetCapture(collecting: Bool) {
        pcm.removeAll(); segmenter = DictationSegmenter(); closed.removeAll()
        recorded = 0; limited = false; emitted = 0; self.collecting = collecting
    }
    /// Caller holds `lock`. Bounded by `ND_DICTATION_SECONDS`; reaching it stops capture, never drops it silently.
    private func record(_ bytes: Data) -> Bool {
        let room = max(0, Self.limitSamples - recorded)
        let accepted = bytes.prefix(min(bytes.count / 2, room) * 2)
        recorded += accepted.count / 2
        closed.append(contentsOf: segmenter.push(accepted))
        if recorded >= Self.limitSamples { collecting = false; limited = true }
        return !closed.isEmpty || limited
    }
    /// Main thread: the only path that emits in-app segments, so their order is the capture order.
    private func flush(limit: Bool = true) {
        lock.lock()
        let segments = closed; closed.removeAll()
        let reached = limit && limited; if reached { limited = false }
        lock.unlock()
        for segment in segments {
            sendEvent("recordingSegment", ["audioBase64": segment.base64EncodedString(), "index": emitted])
            emitted += 1
        }
        if reached { sendEvent("recordingLimit", [:]) }
    }
    private static let limitSamples = 3600 * DictationSegmenter.rate
    private func start(keyboard: Bool = false) throws {
        guard engine == nil else { throw NSError(domain: "dictation.busy", code: 1) }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.record, mode: .measurement)
        try session.setActive(true)
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000,
                                         channels: 1, interleaved: true),
              let converter = AVAudioConverter(from: format, to: target) else {
            throw NSError(domain: "dictation.audio", code: 1)
        }
        lock.lock(); resetCapture(collecting: !keyboard); lock.unlock()
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 16000 / format.sampleRate + 32)
            guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
            var supplied = false
            var error: NSError?
            converter.convert(to: output, error: &error) { _, status in
                if supplied { status.pointee = .noDataNow; return nil }
                supplied = true; status.pointee = .haveData; return buffer
            }
            guard error == nil, let bytes = output.int16ChannelData?[0] else { return }
            let audio = Data(bytes: bytes, count: Int(output.frameLength) * 2)
            self.lock.lock()
            // A keyboard dictation is bounded by its five-minute session and drained every 200 ms.
            var emit = false
            if self.collecting { if keyboard { self.pcm.append(audio) } else { emit = self.record(audio) } }
            self.lock.unlock()
            if emit { DispatchQueue.main.async { [weak self] in self?.flush() } }
        }
        interrupted = false
        self.engine = engine
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            engine.stop()
            self.engine = nil
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            throw error
        }
    }
    private func startKeyboardOwner() throws {
        guard let store = KeyboardHandoff.shared() else { throw NSError(domain: "dictation.app-group", code: 1) }
        let owner = KeyboardAudioOwner(store: store, core: { [unowned self] action, value, session in
            guard let response = try self.database().request(action, value: value, session: session) else {
                throw NSError(domain: "dictation.core", code: 1)
            }
            return response
        }, capture: { [unowned self] collecting in
            self.lock.lock(); defer { self.lock.unlock() }
            let audio = self.pcm; self.pcm.removeAll(); self.collecting = collecting
            return audio
        }, release: { [unowned self] in self.stop() }, emit: { [unowned self] in self.sendEvent($0, $1) })
        try owner.start(); audioOwner = owner
    }
    private func stop() {
        engine?.stop(); engine?.inputNode.removeTap(onBus: 0); engine = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
