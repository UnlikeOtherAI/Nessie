import AVFoundation
import Foundation
import Observation

/// A recorded voice message that is attached to the draft as a file. This is not dictation: nothing is
/// transcribed, and the recording is removed from the device as soon as it is uploaded or abandoned.
@MainActor @Observable final class ChatVoiceNote {
  var recording = false
  var error: String?
  @ObservationIgnored private var recorder: AVAudioRecorder?

  func start() async {
    guard !recording else { return }
    error = nil
    guard await AVAudioApplication.requestRecordPermission() else {
      error = L("Microphone access is required to record.")
      return
    }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
      try session.setActive(true)
      let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".m4a")
      let next = try AVAudioRecorder(
        url: url,
        settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1])
      guard next.record() else { throw ChatFailure(message: L("Recording could not start.")) }
      recorder = next
      recording = true
    } catch {
      self.error = L("Recording could not start.")
    }
  }

  /// Stops and hands back the file as something to upload; the file is deleted once it has been read.
  func finish() -> ChatIncomingFile? {
    guard let recorder else { return nil }
    recorder.stop()
    self.recorder = nil
    recording = false
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    let url = recorder.url
    return ChatIncomingFile(name: "voice.m4a") {
      defer { try? FileManager.default.removeItem(at: url) }
      return (try Data(contentsOf: url), "audio/mp4")
    }
  }

  func discard() {
    guard let recorder else { return }
    recorder.stop()
    try? FileManager.default.removeItem(at: recorder.url)
    self.recorder = nil
    recording = false
    try? AVAudioSession.sharedInstance().setActive(false)
  }
}
