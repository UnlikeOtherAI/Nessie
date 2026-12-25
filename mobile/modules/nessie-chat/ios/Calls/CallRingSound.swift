import AVFoundation
import UIKit
#if canImport(NessieVoiceCall)
// The probe apps (mobile/test) share this file without the voice call module.
import NessieVoiceCall
#endif

/// The sound of a call ringing while the app is open: a steady tone and one haptic. It stays silent in
/// Focus mode and in the person's quiet hours, and never interrupts a voice call they are already in.
@MainActor
final class CallRingSound {
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private(set) var playing = false
  /// Why the tone could not start or stop. The screen tells the person; this only explains it.
  private(set) var problem: String?

  func setPlaying(_ on: Bool) {
    guard on != playing else { return }
    if on { start() } else { stop() }
  }

  /// A voice call with an agent owns the device's audio until it ends.
  static var agentCallLive: Bool {
#if canImport(NessieVoiceCall)
    return ["connecting", "live", "held", "ending"].contains(VoiceCallController.shared.snapshot().phase)
#else
    return false
#endif
  }

  private func start() {
    playing = true
    UINotificationFeedbackGenerator().notificationOccurred(.warning)
    guard !Self.agentCallLive else { return }
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.ambient, mode: .default, options: [.mixWithOthers])
      try session.setActive(true)
      guard let format = AVAudioFormat(standardFormatWithSampleRate: 22_050, channels: 1),
            let buffer = Self.tone(format: format) else { throw CallRingSoundError.noTone }
      let engine = AVAudioEngine()
      let player = AVAudioPlayerNode()
      engine.attach(player)
      engine.connect(player, to: engine.mainMixerNode, format: format)
      try engine.start()
      player.scheduleBuffer(buffer, at: nil, options: .loops)
      player.play()
      self.engine = engine
      self.player = player
      problem = nil
    } catch {
      problem = error.localizedDescription
      release()
    }
  }

  private func stop() {
    playing = false
    guard engine != nil else { return }
    player?.stop()
    release()
    do {
      try AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
      problem = nil
    } catch {
      problem = error.localizedDescription
    }
  }

  private func release() {
    if let player, let engine {
      player.stop()
      engine.detach(player)
      engine.stop()
    }
    engine = nil
    player = nil
  }

  /// Two seconds of one pitch: a whole number of cycles, so the loop joins without a click.
  private static func tone(format: AVAudioFormat) -> AVAudioPCMBuffer? {
    let frames = AVAudioFrameCount(format.sampleRate * 2)
    guard frames > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
          let samples = buffer.floatChannelData?[0]
    else { return nil }
    buffer.frameLength = frames
    for frame in 0..<frames {
      samples[Int(frame)] = Float(sin(Double(frame) / format.sampleRate * 2 * .pi * 440) * 0.25)
    }
    return buffer
  }
}

private enum CallRingSoundError: Error {
  case noTone
}
