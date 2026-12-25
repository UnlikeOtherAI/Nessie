import Foundation

/// The web's record form layout (record-form-layout.ts): what a person fills in first, the rest behind "More fields".
struct RecordsLayout {
  struct Group: Identifiable {
    let id: String
    let label: String
    var fields: [ChatValue]
  }
  let primary: [ChatValue]
  let more: [Group]

  private static let orders: [String: [String]] = [
    "person": ["name", "firstname", "lastname", "emails", "email", "phones", "phone", "mobilephone", "company",
      "title", "jobtitle", "job_title", "lifecycle_stage", "lifecyclestage"],
    "business": ["name", "website", "domains", "domain", "industry", "size", "location", "lifecycle_stage",
      "lifecyclestage", "description"],
    "location": ["name", "kind", "address", "phones", "emails", "website", "nessie_owned_by", "description"],
    "affiliation": ["name", "person", "business", "location", "role", "title", "start_date", "end_date"]
  ]

  private static func shape(_ schema: ChatValue) -> String {
    let kind = schema["kind"].text
    let type = schema["objectType"].text
    if kind == "contacts" || ["person", "people", "contact", "contacts"].contains(type) { return "person" }
    if kind == "businesses" || ["company", "companies", "business", "businesses"].contains(type) { return "business" }
    if ["nessie_location", "location"].contains(type) { return "location" }
    if ["nessie_affiliation", "affiliation"].contains(type) { return "affiliation" }
    return "other"
  }

  init(schema: ChatValue, shown: [ChatValue], valued: (ChatValue) -> Bool) {
    let order = Self.orders[Self.shape(schema)] ?? []
    let nameField = schema["nameField"].text
    let ranked = shown.enumerated().map { index, field -> (Int, ChatValue) in
      let key = field["key"].text
      if key == nameField { return (0, field) }
      if let known = order.firstIndex(of: key) { return (known + 1, field) }
      return (1000 + index, field)
    }.sorted { $0.0 < $1.0 }.map(\.1)
    var first = ranked.filter {
      $0["key"].text == nameField || order.contains($0["key"].text) || recordsRequired($0) || valued($0)
    }
    if order.isEmpty {
      for field in shown where first.count < 6 && !first.contains(field) { first.append(field) }
    }
    var groups: [Group] = []
    for field in shown where !first.contains(field) {
      let id = field["group"].text
      if let index = groups.firstIndex(where: { $0.id == id }) {
        groups[index].fields.append(field)
      } else {
        groups.append(Group(id: id, label: field["groupLabel"].text, fields: [field]))
      }
    }
    primary = first
    more = groups
  }
}

func recordsRequired(_ field: ChatValue) -> Bool {
  (field["required"].yes || field["profileRequired"].yes) && !field["hasDefault"].yes
}

private let recordsTemplateLabels = [
  "domains": "domains", "emails": "emails", "kind": "kind", "phones": "phones",
  "registry_id": "registry identifier", "size": "size", "tax_id": "tax identifier", "websites": "websites"
]

/// The CRM's own label, unless it still carries the standard template's vaguer one.
func recordsFieldLabel(_ field: ChatValue) -> String {
  let key = field["key"].text
  if ["lifecycle_stage", "lifecyclestage"].contains(key) { return recordsText("lifecycle.label") }
  if recordsTemplateLabels[key] == field.label.trimmingCharacters(in: .whitespaces).lowercased() {
    return recordsText("fieldNames." + key)
  }
  return field.label
}

func recordsFieldHelp(_ field: ChatValue, locked: Bool) -> String {
  if locked { return recordsText("fields.readOnly") }
  if !field["description"].text.isEmpty { return field["description"].text }
  let known = ["domains", "lifecycle_stage", "nessie_owned_by", "nessie_operated_by", "nessie_physical_parent",
    "source"]
  return known.contains(field["key"].text) ? recordsText("fieldHelp." + field["key"].text) : ""
}

func recordsPlaceholder(_ key: String) -> String? {
  ["domains": "example.com", "email": "name@example.com", "emails": "name@example.com",
    "linkedin": "https://www.linkedin.com/in/…", "website": "https://", "websites": "https://"][key]
}
