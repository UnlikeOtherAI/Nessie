import Foundation

/// A conversation address: `/channels/<room>/threads/<thread>/replies/<root>`, optionally followed by
/// `?message=<id>` to open at one message. The query is never part of an address segment.
enum ChatPath {
  static func parts(_ path: String) -> [String] {
    let address = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
    return address.split(separator: "/").map(String.init)
  }

  static func query(_ path: String, _ name: String) -> String? {
    URLComponents(string: path)?.queryItems?.first { $0.name == name }?.value
  }

  /// The message a link asks to open at, when it is one.
  static func message(_ path: String) -> String? {
    query(path, "message").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }

  /// Keep a route in the Channels stack only when ChatPage can consume its complete address.
  static func canOpenFromChannels(_ path: String) -> Bool {
    if path == "/threads" || path == "/unread-messages" { return true }
    guard path.hasPrefix("/channels/"), let url = URLComponents(string: path),
      url.fragment == nil else { return false }
    let parts = url.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
    guard parts.count >= 2, parts[0] == "channels", UUID(uuidString: parts[1]) != nil else { return false }
    if parts.count == 3 {
      return url.query == nil && ["files", "info", "search"].contains(parts[2])
    }
    if url.query != nil {
      guard let items = url.queryItems, items.count == 1, items[0].name == "message",
        let id = items[0].value, UUID(uuidString: id) != nil else { return false }
    }
    if parts.count == 2 { return true }
    guard (parts.count == 4 || parts.count == 6), parts[2] == "threads",
      UUID(uuidString: parts[3]) != nil else { return false }
    return parts.count == 4 || (parts[4] == "replies" && UUID(uuidString: parts[5]) != nil)
  }
}
