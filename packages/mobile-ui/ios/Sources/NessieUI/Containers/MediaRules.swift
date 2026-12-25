import Foundation

/// The speeds a person can choose, slowest first.
let mediaSpeeds: [Double] = [0.5, 0.75, 1, 1.25, 1.5, 2]

/// A length or a position as a clock: `0:07`, `12:05`, `1:02:03`.
func mediaTime(_ seconds: Double) -> String {
  let whole = seconds.isFinite ? max(Int(seconds), 0) : 0
  let clock = String(format: "%d:%02d", whole / 60 % 60, whole % 60)
  return whole < 3600 ? clock : String(format: "%d:%02d:%02d", whole / 3600, whole / 60 % 60, whole % 60)
}

/// A position kept inside a recording. A length that is not known yet holds it at the start.
func mediaPosition(_ seconds: Double, length: Double) -> Double {
  guard seconds.isFinite, length.isFinite, length > 0 else { return 0 }
  return min(max(seconds, 0), length)
}

/// The share of a recording already played, from 0 to 1.
func mediaFraction(_ position: Double, length: Double) -> Double {
  length > 0 ? mediaPosition(position, length: length) / length : 0
}

/// The position under a finger on a track of this width.
func mediaPosition(at across: Double, width: Double, length: Double) -> Double {
  width > 0 ? mediaPosition(across / width * length, length: length) : 0
}

/// How far one step of a screen reader or a key moves: five seconds, or a twentieth of a long recording.
func mediaStep(length: Double) -> Double {
  length.isFinite ? max(5, (length / 20).rounded()) : 5
}

/// `1.25×`, with the decimal mark of the person's language.
func mediaSpeedText(_ speed: Double, locale: Locale) -> String {
  speed.formatted(.number.precision(.fractionLength(0...2)).locale(locale)) + "×"
}

/// A clock in words, for a screen reader: `1 minute, 5 seconds`.
func mediaSpokenTime(_ seconds: Double, locale: Locale) -> String {
  Duration.seconds(seconds.isFinite ? max(seconds, 0).rounded(.down) : 0)
    .formatted(.units(allowed: [.hours, .minutes, .seconds], width: .wide).locale(locale))
}
