import Foundation

/// The one conversation or reply thread the reader is on the way to in order to write: its composer
/// takes the keyboard once, on arrival.
@MainActor enum ChatComposerArrival {
  private static var expected: String?

  static func expect(_ destination: String) { expected = destination }

  static func take(_ destination: String) -> Bool {
    guard expected == destination else { return false }
    expected = nil
    return true
  }
}
