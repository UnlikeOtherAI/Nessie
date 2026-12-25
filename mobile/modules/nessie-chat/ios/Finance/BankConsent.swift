import Foundation

enum BankConsent {
  static func link(_ text: String) -> URL? {
    guard let url = URL(string: text), url.scheme == "https", url.user == nil, url.password == nil,
      url.fragment == nil, url.port == nil || url.port == 443,
      ["webform-sandbox.finapi.io", "webform-live.finapi.io"].contains(url.host ?? ""),
      url.path.hasPrefix("/wf/"), UUID(uuidString: String(url.path.dropFirst(4))) != nil else { return nil }
    return url
  }

  static func allows(_ action: String, row: ChatValue, data: ChatValue) -> Bool {
    let provider = data["providers"].items.first { $0.id == "finapi" }
    let usable = provider != nil && data["canLink"].yes
    let manage = usable && row["provider"].text == "finapi" && row["environment"] == provider?["environment"]
    let status = row["status"].text
    switch action {
    case "add": return usable
    case "start": return manage && row["own"].yes && status == "pending"
    case "finish":
      return data["canLink"].yes && row["own"].yes && ["pending", "expired", "exchanging"].contains(status)
    case "refresh": return manage && status == "connected"
    case "disconnect": return data["canDisconnect"].yes && ["connected", "disconnecting"].contains(status)
    default: return false
    }
  }
}
