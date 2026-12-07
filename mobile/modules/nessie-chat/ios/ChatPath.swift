import Foundation

/// A conversation, inbox, alerts, info, or tool address handled natively.
enum ChatPath {
  static let validTabs: Set<String> = [
    "conversations", "messages", "files", "to-dos", "triggers", "automations", "agents",
  ]
  static let validInfoSections: Set<String> = [
    "general", "agents", "notifications", "responses", "automations", "webhooks",
  ]
  static let validAlertsQueryKeys: Set<String> = ["unread", "cursor", "page", "direction", "limit"]

  static func pathname(_ path: String) -> String {
    String(path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
  }

  static func parts(_ path: String) -> [String] {
    pathname(path).split(separator: "/").map(String.init)
  }

  static func query(_ path: String, _ name: String) -> String? {
    URLComponents(string: path)?.queryItems?.first { $0.name == name }?.value
  }

  /// The message a link asks to open at (`?message=` or `?messageId=`), when it is a UUID.
  static func message(_ path: String) -> String? {
    let raw = query(path, "message") ?? query(path, "messageId")
    return raw.flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }

  static func tab(_ path: String) -> String? {
    query(path, "tab").flatMap { validTabs.contains($0) ? $0 : nil }
  }

  static func infoSection(_ path: String) -> String? {
    query(path, "section").flatMap { validInfoSections.contains($0) ? $0 : nil }
  }

  static func research(_ path: String) -> String? {
    guard let value = query(path, "research") else { return nil }
    return (value == "new" || UUID(uuidString: value) != nil) ? value : nil
  }

  static func channelFilter(_ path: String) -> String? {
    query(path, "channelId").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }

  private static func isUUID(_ text: String) -> Bool { UUID(uuidString: text) != nil }

  private static func isResearchValue(_ value: String?) -> Bool {
    guard let value else { return false }
    return value == "new" || isUUID(value)
  }

  private static func hasOnlyQuery(_ url: URLComponents, allowed: (String, String?) -> Bool) -> Bool {
    guard url.query != nil else { return true }
    guard let items = url.queryItems, !items.isEmpty else { return false }
    return items.allSatisfy { allowed($0.name, $0.value) }
  }

  /// Keep a route in the native stack whenever ChatPage handles its complete path and query.
  static func canOpenFromChannels(_ path: String) -> Bool {
    guard path.hasPrefix("/"), !path.hasPrefix("//"), let url = URLComponents(string: path),
      url.fragment == nil else { return false }
    let parts = url.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
    if parts == ["threads"] {
      return hasOnlyQuery(url) { name, value in name == "research" && isResearchValue(value) }
    }
    if parts == ["unread-messages"] {
      return hasOnlyQuery(url) { name, value in name == "channelId" && value.map(isUUID) == true }
    }
    if parts == ["alerts"] {
      return hasOnlyQuery(url) { name, _ in validAlertsQueryKeys.contains(name) }
    }
    guard parts.count >= 2, parts[0] == "channels", isUUID(parts[1]) else { return false }
    if parts.count == 3 {
      if parts[2] == "info" {
        return hasOnlyQuery(url) { name, value in
          guard let value else { return false }
          return (name == "section" && validInfoSections.contains(value))
            || (name == "tab" && validTabs.contains(value))
        }
      }
      return url.query == nil && ["files", "search"].contains(parts[2])
    }
    if parts.count == 4 && parts[2] == "tools" && parts[3] == "conversations" {
      return url.query == nil
    }
    if parts.count >= 4 && parts[2] == "info" {
      let rest = Array(parts.dropFirst(3))
      guard rest == ["members"] || rest == ["members", "add"] else { return false }
      return hasOnlyQuery(url) { name, value in
        guard let value else { return false }
        return (name == "section" && validInfoSections.contains(value))
          || (name == "tab" && validTabs.contains(value))
      }
    }
    if parts.count >= 5 && parts[2] == "threads" && isUUID(parts[3]) && parts[4] == "info" {
      let rest = Array(parts.dropFirst(5))
      guard rest.isEmpty || rest == ["members"] || rest == ["members", "add"] else { return false }
      return hasOnlyQuery(url) { name, value in
        guard let value else { return false }
        return (name == "section" && validInfoSections.contains(value))
          || (name == "tab" && validTabs.contains(value))
      }
    }
    let isRoom = parts.count == 2
    let isThread = parts.count == 4 && parts[2] == "threads" && isUUID(parts[3])
    let isReply = parts.count == 6 && parts[2] == "threads" && isUUID(parts[3])
      && parts[4] == "replies" && isUUID(parts[5])
    guard isRoom || isThread || isReply else { return false }
    return hasOnlyQuery(url) { name, value in
      guard let value else { return false }
      if name == "message" || name == "messageId" { return isUUID(value) }
      if name == "research" { return isResearchValue(value) }
      if name == "tab" && !isReply { return validTabs.contains(value) }
      return false
    }
  }
}
