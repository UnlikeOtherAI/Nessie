import Foundation

enum ChatDestination {
  // The native router accepts precisely the channel views it owns. Settings,
  // tools and installation flows are handed to the existing application shell.
  static func owns(_ path: String) -> Bool {
    if ["/threads", "/unread-messages"].contains(path) { return true }
    // The web conversation owns message jumps, section queries and fragments.
    guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("?"), !path.contains("#") else { return false }
    let parts = path.split(separator: "/")
    guard parts.count >= 2, parts[0] == "channels", UUID(uuidString: String(parts[1])) != nil else {
      return false
    }
    if parts.count == 2 { return true }
    if parts.count == 3 { return parts[2] == "info" }
    guard parts.count >= 4, parts[2] == "threads", UUID(uuidString: String(parts[3])) != nil else {
      return false
    }
    return parts.count == 4
      || (parts.count == 6 && parts[4] == "replies" && UUID(uuidString: String(parts[5])) != nil)
  }
}
