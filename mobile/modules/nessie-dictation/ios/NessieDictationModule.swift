import AVFoundation
import ExpoModulesCore
import UIKit

public class NessieDictationModule: Module {
    private var storage: NDStorage?
    private var engine: AVAudioEngine?
    private var pcm = Data()
    private let lock = NSLock()
    private var timer: DispatchWorkItem?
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
    public func definition() -> ModuleDefinition {
        Name("NessieDictation")
        Events("recordingInterrupted")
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
        AsyncFunction("stopRecording") { () -> String in
            self.captureGeneration &+= 1; self.starting = false
            self.stop()
            guard !self.interrupted else { throw NSError(domain: "dictation.interrupted", code: 1) }
            self.lock.lock(); defer { self.lock.unlock() }
            let value = self.pcm.base64EncodedString(); self.pcm.removeAll()
            return value
        }.runOnQueue(.main)
        AsyncFunction("cancelRecording") { self.cancel() }.runOnQueue(.main)
        OnCreate { self.observeAudio() }
        OnAppEntersBackground { self.cancelOnMain() }
        OnDestroy {
            self.cancelOnMain()
            self.observers.forEach { NotificationCenter.default.removeObserver($0) }; self.observers = []
        }
    }
    private func observeAudio() {
        let center = NotificationCenter.default
        for name in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
                     AVAudioSession.mediaServicesWereResetNotification] {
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
                self.interrupted = true; self.cancelOnMain()
                self.sendEvent("recordingInterrupted", [:])
            })
        }
    }
    private func requestStart(_ promise: Promise) {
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
                    do { try self.start(); promise.resolve(nil) } catch {
                        self.stop(); promise.reject("microphone", "Microphone unavailable")
                    }
                }
            }
    }
    private func cancelOnMain() {
        if Thread.isMainThread { cancel() } else { DispatchQueue.main.sync { self.cancel() } }
    }
    private func cancel() {
        if let id = keyboardSession { try? KeyboardHandoff.shared()?.cancel(id); keyboardSession = nil }
        captureGeneration &+= 1; starting = false
        stop(); lock.lock(); pcm.removeAll(); lock.unlock()
    }
    private func start() throws {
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
        lock.lock(); pcm.removeAll(); lock.unlock()
        input.installTap(onBus: 0, bufferSize: 4096, format: format) { buffer, _ in
            let capacity = AVAudioFrameCount(Double(buffer.frameLength) * 16000 / format.sampleRate + 32)
            guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
            var supplied = false
            var error: NSError?
            converter.convert(to: output, error: &error) { _, status in
                if supplied { status.pointee = .noDataNow; return nil }
                supplied = true; status.pointee = .haveData; return buffer
            }
            guard error == nil, let bytes = output.int16ChannelData?[0] else { return }
            self.lock.lock(); defer { self.lock.unlock() }
            let count = min(Int(output.frameLength) * 2, max(0, 55 * 16000 * 2 - self.pcm.count))
            self.pcm.append(UnsafeRawPointer(bytes).assumingMemoryBound(to: UInt8.self), count: count)
        }
        interrupted = false
        self.engine = engine
        try engine.start()
        let timer = DispatchWorkItem { [weak self] in self?.stop() }
        self.timer = timer
        DispatchQueue.main.asyncAfter(deadline: .now() + 55, execute: timer)
    }
    private func stop() {
        timer?.cancel(); timer = nil
        engine?.stop(); engine?.inputNode.removeTap(onBus: 0); engine = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
