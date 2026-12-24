import CryptoKit
import Foundation

/// Cross-platform canonical JSON, SHA-256 hashing, and structural delta (`nd1`) codec.
/// Mirrors `api/src/lib/native-delta/codec.ts` and Android `NativeDeltaCodec.kt` byte-for-byte.
enum NativeDeltaCodec {
  static let deltaTag = "$d"

  static func canonicalJSON(_ value: ChatValue) -> String {
    var out = ""
    appendCanonical(value, to: &out)
    return out
  }

  static func canonicalJSON(foundationObject value: Any) -> String {
    if let data = try? JSONSerialization.data(withJSONObject: value),
      let decoded = try? JSONDecoder().decode(ChatValue.self, from: data) {
      return canonicalJSON(decoded)
    }
    return "null"
  }

  static func sha256Hex(_ text: String) -> String {
    let digest = SHA256.hash(data: Data(text.utf8))
    return digest.map { String(format: "%02x", $0) }.joined()
  }

  static func canonicalHash(_ value: ChatValue) -> String {
    sha256Hex(canonicalJSON(value))
  }

  static func parseEtagHash(_ etag: String?) -> String? {
    guard var raw = etag?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
      return nil
    }
    if raw.hasPrefix("W/") || raw.hasPrefix("w/") {
      raw = String(raw.dropFirst(2)).trimmingCharacters(in: .whitespaces)
    }
    if raw.hasPrefix("\"") && raw.hasSuffix("\"") && raw.count >= 2 {
      raw = String(raw.dropFirst().dropLast())
    }
    for suffix in ["-gzip", "-br", "-zstd", "-deflate"] where raw.lowercased().hasSuffix(suffix) {
      raw = String(raw.dropLast(suffix.count))
      break
    }
    guard raw.hasPrefix("nd1-") else { return nil }
    let hex = String(raw.dropFirst(4)).lowercased()
    guard hex.count == 64, hex.allSatisfy({ ("0"..."9").contains($0) || ("a"..."f").contains($0) }) else {
      return nil
    }
    return hex
  }

  static func applyDelta(base: ChatValue, patch: ChatValue) -> ChatValue? {
    guard case .object(let patchObj) = patch, case .string(let op) = patchObj[deltaTag] else {
      return patch
    }
    switch op {
    case "v":
      return patchObj["v"] ?? .null
    case "o":
      return applyObjectDelta(base: base, patchObj: patchObj)
    case "a":
      return applyArrayDelta(base: base, patchObj: patchObj)
    default:
      return nil
    }
  }

  private static func applyObjectDelta(
    base: ChatValue, patchObj: [String: ChatValue]
  ) -> ChatValue? {
    guard case .object(var out) = base else { return nil }
    if let removed = patchObj["r"] {
      guard case .array(let keys) = removed else { return nil }
      for entry in keys {
        guard case .string(let key) = entry else { return nil }
        out.removeValue(forKey: key)
      }
    }
    if let sets = patchObj["s"] {
      guard case .object(let entries) = sets else { return nil }
      for (key, subPatch) in entries {
        let current = out[key] ?? .null
        guard let merged = applyDelta(base: current, patch: subPatch) else { return nil }
        out[key] = merged
      }
    }
    return .object(out)
  }

  private static func applyArrayDelta(
    base: ChatValue, patchObj: [String: ChatValue]
  ) -> ChatValue? {
    guard case .array(let items) = base else { return nil }
    let keyField: String
    if case .string(let k) = patchObj["k"], !k.isEmpty { keyField = k } else { keyField = "id" }

    var order: [String] = []
    var byID: [String: ChatValue] = [:]
    order.reserveCapacity(items.count)
    for item in items {
      guard case .object(let obj) = item, case .string(let id) = obj[keyField], !id.isEmpty else {
        return nil
      }
      order.append(id)
      byID[id] = item
    }

    var removedSet = Set<String>()
    if let removed = patchObj["r"] {
      guard case .array(let ids) = removed else { return nil }
      for entry in ids {
        guard case .string(let id) = entry else { return nil }
        removedSet.insert(id)
        byID.removeValue(forKey: id)
      }
    }
    var nextOrder = order.filter { !removedSet.contains($0) }

    if let updates = patchObj["u"] {
      guard case .object(let map) = updates else { return nil }
      for (id, itemPatch) in map {
        guard let current = byID[id],
          let merged = applyDelta(base: current, patch: itemPatch),
          case .object = merged
        else { return nil }
        byID[id] = merged
      }
    }

    if let added = patchObj["a"] {
      guard case .array(let newItems) = added else { return nil }
      for item in newItems {
        guard case .object(let obj) = item, case .string(let id) = obj[keyField], !id.isEmpty else {
          return nil
        }
        if byID[id] == nil { nextOrder.append(id) }
        byID[id] = item
      }
    }

    let finalOrder: [String]
    if let explicit = patchObj["o"] {
      guard case .array(let ids) = explicit else { return nil }
      var parsed: [String] = []
      parsed.reserveCapacity(ids.count)
      for entry in ids {
        guard case .string(let id) = entry else { return nil }
        parsed.append(id)
      }
      finalOrder = parsed
    } else {
      finalOrder = nextOrder
    }

    var result: [ChatValue] = []
    result.reserveCapacity(finalOrder.count)
    for id in finalOrder {
      guard let item = byID[id] else { return nil }
      result.append(item)
    }
    return .array(result)
  }

  private static func appendCanonical(_ value: ChatValue, to out: inout String) {
    switch value {
    case .null:
      out += "null"
    case .flag(let flag):
      out += flag ? "true" : "false"
    case .number(let num):
      out += formatNumber(num)
    case .string(let str):
      appendEscapedString(str, to: &out)
    case .array(let items):
      out += "["
      for (idx, item) in items.enumerated() {
        if idx > 0 { out += "," }
        appendCanonical(item, to: &out)
      }
      out += "]"
    case .object(let dict):
      out += "{"
      let keys = dict.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
      for (idx, key) in keys.enumerated() {
        if idx > 0 { out += "," }
        appendEscapedString(key, to: &out)
        out += ":"
        appendCanonical(dict[key] ?? .null, to: &out)
      }
      out += "}"
    }
  }

  /// RFC 8785-aligned decimal/scientific formatter matching `formatCanonicalNumber` in TS and Kotlin.
  static func formatNumber(_ value: Double) -> String {
    guard value.isFinite else { return "null" }
    if value == 0 { return "0" }
    let maxSafe = 9_007_199_254_740_991.0
    if value.rounded(.towardZero) == value && abs(value) <= maxSafe {
      return String(Int64(value))
    }
    let raw = String(value).lowercased()
    let sign = raw.hasPrefix("-") ? "-" : ""
    let unsigned = sign.isEmpty ? raw : String(raw.dropFirst())
    let parts = unsigned.split(separator: "e", maxSplits: 1, omittingEmptySubsequences: false)
    let mantissa = String(parts[0])
    var exp = parts.count > 1 ? (Int(parts[1]) ?? 0) : 0
    var digits: String
    if let dotIdx = mantissa.firstIndex(of: ".") {
      let fracCount = mantissa.distance(from: mantissa.index(after: dotIdx), to: mantissa.endIndex)
      exp -= fracCount
      digits = String(mantissa[..<dotIdx]) + String(mantissa[mantissa.index(after: dotIdx)...])
    } else {
      digits = mantissa
    }
    while digits.hasPrefix("0") { digits.removeFirst() }
    let preTrim = digits.count
    while digits.hasSuffix("0") { digits.removeLast() }
    exp += preTrim - digits.count
    guard !digits.isEmpty else { return "0" }

    let count = digits.count
    let k = exp + count
    let sciExp = k - 1
    if sciExp >= -6 && sciExp <= 20 {
      if k <= 0 {
        return sign + "0." + String(repeating: "0", count: -k) + digits
      }
      if k >= count {
        return sign + digits + String(repeating: "0", count: k - count)
      }
      let split = digits.index(digits.startIndex, offsetBy: k)
      return sign + String(digits[..<split]) + "." + String(digits[split...])
    }
    let head = count == 1 ? digits : "\(digits.prefix(1)).\(digits.dropFirst())"
    return "\(sign)\(head)e\(sciExp)"
  }

  private static func appendEscapedString(_ value: String, to out: inout String) {
    out += "\""
    for scalar in value.unicodeScalars {
      switch scalar.value {
      case 0x22: out += "\\\""
      case 0x5C: out += "\\\\"
      case 0x08: out += "\\b"
      case 0x0C: out += "\\f"
      case 0x0A: out += "\\n"
      case 0x0D: out += "\\r"
      case 0x09: out += "\\t"
      case 0x00..<0x20:
        out += String(format: "\\u%04x", scalar.value)
      default:
        out.unicodeScalars.append(scalar)
      }
    }
    out += "\""
  }
}

/// Shared eligibility, URL normalization, and revocation-subtree rules matching `api/src/lib/native-delta/policy.ts`.
enum NativeDeltaPolicy {
  private static let excludedPrefixes: [String] = [
    "/api/admin", "/api/v1/admin", "/api/v1/billing", "/api/v1/billing-platform",
    "/api/v1/ops", "/api/v1/platform", "/api/v1/audit-log", "/api/v1/ledger", "/api/v1/usage",
    "/api/v1/safeguarding", "/api/v1/supervision", "/api/v1/workflows/audit-log",
    "/api/v1/workflows/secrets", "/api/v1/workflows/approvals", "/api/v1/identity/safeguarding",
    "/api/v1/identity/supervision", "/api/v1/integrations/admin",
    "/api/v1/finance", "/api/auth", "/api/health", "/api/attachments",
    "/api/v1/comms/mail", "/api/v1/comms/gmail", "/api/v1/comms/google", "/api/v1/gmail",
    "/api/v1/comms/agent-email", "/api/v1/comms/mailbox", "/api/v1/comms/mailbox-connections",
    "/api/v1/comms/mailbox-shares", "/api/v1/comms/connections", "/api/v1/comms/whatsapp",
    "/api/v1/comms/meta/connect", "/api/v1/comms/meta/status", "/api/v1/comms/providers",
    "/api/v1/comms/import-sources", "/api/v1/comms/customer-imports", "/api/v1/comms/sms-administration",
    "/api/v1/tasks/shared-boards", "/api/v1/tasks/shared",
    "/api/v1/integrations/deeptest", "/api/v1/integrations/mcp/agent-access", "/api/v1/mcp/agent-access",
    "/api/executor-pairing", "/api/v1/executors/executor-access-changes",
    "/api/v1/executors/executor-sessions", "/api/v1/executors/retained-t3-import",
    "/api/v1/executors/t3/environments", "/api/v1/executors/t3/execution",
    "/api/v1/executors/dev/machines/t3-sessions", "/api/v1/executors/dev/machines/t3-connect",
    "/api/v1/t3/environments", "/api/v1/executors/dev/builds", "/api/v1/dev/builds",
    "/api/v1/messaging/search", "/api/v1/messaging/messages/search",
  ]

  static func isTableQuery(path: String, method: String) -> Bool {
    guard method.uppercased() == "POST" else { return false }
    let clean = splitPath(path).0
    let parts = clean.split(separator: "/")
    return parts.count == 5 && parts[0] == "api" && parts[1] == "v1"
      && parts[2] == "tables" && parts[4] == "query"
  }

  static func isReadOnlyPost(path: String, method: String) -> Bool {
    guard method.uppercased() == "POST" else { return false }
    if isTableQuery(path: path, method: method) { return true }
    return splitPath(path).0 == "/api/v1/knowledge/search"
  }

  static func isCacheable(path: String, method: String = "GET") -> Bool {
    let (rawClean, query) = splitPath(path)
    guard let clean = rawClean.removingPercentEncoding, clean.hasPrefix("/api/") else { return false }
    let loweredRaw = rawClean.lowercased()
    if rawClean != clean && (loweredRaw.contains("%2f") || loweredRaw.contains("%5c") || loweredRaw.contains("%2e")) {
      return false
    }
    let upper = method.uppercased()
    guard upper == "GET" || isReadOnlyPost(path: clean, method: upper) else { return false }
    for prefix in excludedPrefixes where clean == prefix || clean.hasPrefix(prefix + "/") { return false }
    if isExcludedPattern(clean) { return false }
    if clean.hasSuffix("/stream") || clean.hasSuffix("/events") || clean.hasSuffix("/live")
      || clean == "/api/v1/messaging/activity" || clean.hasSuffix("/avatar") || clean.hasSuffix("/download") {
      return false
    }
    if query.contains("updatedSince=") || query.contains("afterSeq=") { return false }
    return true
  }

  private static func splitPath(_ path: String) -> (String, String) {
    guard let q = path.firstIndex(of: "?") else { return (path, "") }
    return (String(path[..<q]), String(path[path.index(after: q)...]))
  }

  private static func isExcludedPattern(_ clean: String) -> Bool {
    let parts = clean.split(separator: "/")
    if clean == "/api/v1/messaging/alerts" { return true }
    if clean.hasSuffix("/public-link") && clean.hasPrefix("/api/v1/knowledge/pages/") { return true }
    if clean.hasSuffix("/call") && clean.hasPrefix("/api/v1/messaging/channels/") { return true }
    if clean.hasSuffix("/messages/search") && clean.hasPrefix("/api/v1/messaging/channels/") { return true }
    if parts.count >= 6 && parts[0] == "api" && parts[1] == "v1" && parts[2] == "identity"
      && (parts[3] == "people" || parts[3] == "channels") && parts[5] == "supervision" { return true }
    if parts.count >= 6 && parts[0] == "api" && parts[1] == "v1" && parts[2] == "identity"
      && parts[3] == "accounts" && (parts[5] == "mail-sync" || parts[5] == "mail-automation") { return true }
    if parts.count >= 6 && parts[0] == "api" && parts[1] == "v1" && parts[2] == "comms"
      && parts[3] == "agents" && parts[5] == "mailbox" { return true }
    if clean.hasPrefix("/api/v1/comms/crm/") && (clean.hasSuffix("/relations/pending")
      || clean.contains("/relations/pending/")) { return true }
    if parts.count >= 7 && parts[0] == "api" && parts[1] == "v1" && parts[2] == "integrations"
      && parts[3] == "mcp" && parts[4] == "instances" && parts[6] == "credentials" { return true }
    if clean.hasSuffix("/screenshot") && clean.hasPrefix("/api/v1/executors/browser-sessions/") { return true }
    if parts.count >= 5 && parts[0] == "api" && parts[1] == "v1" && parts[2] == "executors" {
      let sub = parts[4]
      if sub == "coding-sessions" || sub == "t3-sessions" || sub == "access"
        || sub == "pairing-pending" || sub == "monitor" {
        return true
      }
      if parts.count >= 6 && parts[3] == "dev" && parts[4] == "work" && parts.count >= 7 && parts[6] == "log" {
        return true
      }
    }
    if clean.hasSuffix("/draft-approval") && clean.hasPrefix("/api/v1/comms/conversations/") { return true }
    if clean.hasSuffix("/draft") && clean.hasPrefix("/api/v1/comms/approvals/") { return true }
    if clean.hasSuffix("/evidence") && clean.hasPrefix("/api/v1/workflows/triggers/") { return true }
    if clean.contains("/attachments/") { return true }
    return clean.hasSuffix("/thumbnail") || clean.hasSuffix("/export")
  }

  static func normalizePath(_ path: String) -> String {
    guard let qIndex = path.firstIndex(of: "?") else { return path }
    let clean = String(path[..<qIndex])
    guard let components = URLComponents(string: path), let items = components.queryItems, !items.isEmpty else {
      return clean
    }
    let sorted = items.sorted {
      $0.name == $1.name ? ($0.value ?? "") < ($1.value ?? "") : $0.name < $1.name
    }
    var rebuilt = URLComponents()
    rebuilt.queryItems = sorted
    return clean + (rebuilt.percentEncodedQuery.map { "?\($0)" } ?? "")
  }

  static func revocationSubtreePrefixes(_ rawPath: String) -> [String] {
    let clean = splitPath(rawPath).0
    let parts = clean.split(separator: "/")
    guard parts.count >= 4, parts[0] == "api", parts[1] == "v1" else { return [] }
    if parts[2] == "tasks" && parts[3] == "projects" && parts.count >= 5 {
      let pid = String(parts[4])
      if parts.count >= 7 && parts[5] == "boards" {
        let bid = String(parts[6])
        return ["|/api/v1/tasks/projects/\(pid)/boards/\(bid)", "boardId=\(bid)"]
      }
      return ["|/api/v1/tasks/projects/\(pid)", "project=\(pid)", "projectId=\(pid)"]
    }
    if parts[2] == "tasks" && parts.count >= 4 && parts[3] != "projects" && parts[3] != "shared-boards" {
      return ["|/api/v1/tasks/\(parts[3])"]
    }
    if parts[2] == "messaging" && parts.count >= 5 && (parts[3] == "channels" || parts[3] == "threads") {
      return ["|/api/v1/messaging/\(parts[3])/\(parts[4])"]
    }
    if parts[2] == "knowledge" && parts.count >= 5 && (parts[3] == "spaces" || parts[3] == "pages") {
      return ["|/api/v1/knowledge/\(parts[3])/\(parts[4])"]
    }
    if parts[2] == "tables" && parts.count >= 4 { return ["|/api/v1/tables/\(parts[3])"] }
    if parts[2] == "integrations" && parts.count >= 5 && parts[3] == "dashboards" {
      return ["|/api/v1/integrations/dashboards/\(parts[4])"]
    }
    if parts[2] == "comms" && parts.count >= 5
      && (parts[3] == "conversations" || parts[3] == "contacts" || parts[3] == "contact-lists" || parts[3] == "outbox") {
      return ["|/api/v1/comms/\(parts[3])/\(parts[4])"]
    }
    if parts[2] == "executors" && parts.count >= 6 && parts[3] == "dev" && parts[4] == "machines" {
      return ["|/api/v1/executors/dev/machines/\(parts[5])"]
    }
    return []
  }
}
