import Foundation

/// The editable copy of an app's catalogue entry. Live content stays as it is until changes are applied.
struct AppCurationForm: Equatable {
  static let categories = [
    "communication", "development", "productivity", "crm_sales", "project_management", "customer_support",
    "data_databases", "analytics", "finance", "marketing", "files_documents", "ai_search", "infrastructure",
    "commerce", "other",
  ]
  static let classifications = ["nessie_made", "nessie_approved", "checked", "public_unverified"]
  static let textKeys = [
    "displayName", "shortDescription", "longDescription", "primaryCategory", "vendor", "websiteUrl",
    "documentationUrl", "repositoryUrl", "description",
  ]
  static let listKeys = ["tags", "aliases"]

  var text: [String: String] = [:]
  /// Comma-separated while it is typed, so a trailing comma survives.
  var lists: [String: String] = [:]
  var kept = ChatValue.null
  var classification = "public_unverified"
  var revision = 0

  init(record: ChatValue) {
    let source = record["candidate"].appsMissing ? record : record["candidate"]
    kept = source["fields"]
    for key in Self.textKeys { text[key] = kept[key].text }
    for key in Self.listKeys { lists[key] = kept[key].appsStrings.joined(separator: ", ") }
    classification = source["classification"].text
    revision = record["revision"].count
  }

  private static func parts(_ value: String) -> [String] {
    value.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  }

  /// The fields as the server takes them: what was not edited is sent back as it came.
  var fields: [String: Any] {
    var result = kept.appsJSON as? [String: Any] ?? [:]
    for key in Self.textKeys {
      let value = text[key] ?? ""
      let required = ["displayName", "shortDescription", "description", "primaryCategory"].contains(key)
      if value.isEmpty && !required {
        result[key] = NSNull()
      } else {
        result[key] = value
      }
    }
    for key in Self.listKeys { result[key] = Self.parts(lists[key] ?? "") }
    return result
  }

  /// Whether only the classification differs from the record it was read from.
  func sameFields(_ record: ChatValue) -> Bool {
    Self.textKeys.allSatisfy { (text[$0] ?? "") == record["fields"][$0].text }
      && Self.listKeys.allSatisfy { Self.parts(lists[$0] ?? "") == record["fields"][$0].appsStrings }
  }
}
