import Foundation

/// Every Keychain service this app has written to.
enum KeychainService: String, CaseIterable, Sendable {
  case credentials = "works.nessie.session"
  case secrets = "works.nessie.secret-keep"
  /// Builds that signed in through the web page kept their session here.
  case webSession = "works.nessie.native-session"
}

/// Keychain items outlive the app. Without this, a person who deletes the app and installs it again, or
/// the next owner of the phone, would find the old account signed in. Android forgets on its own.
struct EarlierInstall {
  /// A file, because its presence can be seen before the first unlock after a restart, when the user
  /// defaults still look empty.
  let mark: URL
  let removeAll: (KeychainService) throws -> Void

  /// Does nothing once this install has done it. The mark is left only after every service is empty.
  func forget() throws {
    guard !FileManager.default.fileExists(atPath: mark.path) else { return }
    try KeychainService.allCases.forEach(removeAll)
    try Data().write(to: mark, options: .noFileProtection)
  }

  static func markOfThisApp() throws -> URL {
    try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
    ).appendingPathComponent("nessie-session-installed")
  }
}
