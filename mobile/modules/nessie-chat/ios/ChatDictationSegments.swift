import Foundation

/// The web composer's segment rule (`voice-dictation-segmenter.ts`), at 16 kHz mono PCM16.
enum ChatDictationFormat {
  static let sampleRate = 16_000.0
  static let minimumSegment = 15 * 16_000
  static let maximumSegment = 30 * 16_000
  static let silenceToCut = 8_000
  static let silentLevel: Int16 = 328
  static let cap = 3_600 * 16_000
  private static let splitWindow = 320
  private static let splitSearch = 5 * 16_000

  /// Where a full segment splits: the middle of the quietest 20 ms in its last 5 s, the latest of equals, so a
  /// word is not cut where the speaker is loudest. Returns a count of samples.
  static func quietestSplit(_ audio: Data) -> Int {
    audio.withUnsafeBytes { raw in
      let samples = raw.bindMemory(to: Int16.self)
      guard samples.count > splitWindow else { return samples.count }
      let from = max(0, samples.count - splitSearch)
      var sum = (from..<from + splitWindow).reduce(0) { $0 + abs(Int(samples[$1])) }
      var best = sum
      var bestStart = from
      for start in stride(from: from + 1, through: samples.count - splitWindow, by: 1) {
        sum += abs(Int(samples[start + splitWindow - 1])) - abs(Int(samples[start - 1]))
        if sum <= best {
          best = sum
          bestStart = start
        }
      }
      return bestStart + splitWindow / 2
    }
  }
}
