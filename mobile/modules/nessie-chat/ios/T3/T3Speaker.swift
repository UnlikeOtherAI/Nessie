import AVFoundation
import NaturalLanguage

/// One voice for every reply: starting another stops the first.
@MainActor @Observable final class T3Speaker: NSObject, AVSpeechSynthesizerDelegate {
  static let shared = T3Speaker()
  private(set) var speaking: String?
  @ObservationIgnored private let voice = AVSpeechSynthesizer()

  override private init() {
    super.init()
    voice.delegate = self
  }

  func toggle(_ text: String) {
    let same = speaking == text
    voice.stopSpeaking(at: .immediate)
    speaking = nil
    guard !same else { return }
    let plain = (try? AttributedString(markdown: text)).map { String($0.characters) } ?? text
    let speech = AVSpeechUtterance(string: plain)
    if let language = NLLanguageRecognizer.dominantLanguage(for: plain)?.rawValue {
      speech.voice = AVSpeechSynthesisVoice(language: language)
    }
    speaking = text
    voice.speak(speech)
  }

  func stop() {
    voice.stopSpeaking(at: .immediate)
    speaking = nil
  }

  nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    Task { @MainActor in if !voice.isSpeaking { speaking = nil } }
  }
}
