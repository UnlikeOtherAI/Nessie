import Foundation

struct SettingsFieldChoice: Identifiable {
  var id = UUID()
  var key = ""
  var label = ""
  var original = ChatValue.null

  static func reapply(_ draft: [Self], to current: [ChatValue]) -> [Self] {
    let currentKeys = Set(current.map { $0["value"].text })
    let retained = current.map { option -> Self in
      let key = option["value"].text
      // Keep the current option's metadata while reapplying a label the author changed.
      let edit = draft.first { $0.key == key && $0.label != $0.original.label }
      return Self(key: key, label: edit?.label ?? option.label, original: option)
    }
    let additions = draft.filter {
      !currentKeys.contains($0.key) && ($0.original == .null || $0.label != $0.original.label)
    }
    return retained + additions.map { Self(key: $0.key, label: $0.label) }
  }
}

/// The draft belongs to the connection and object on which editing began.
/// Only a read can restore write access, and a new revision needs a person's review.
struct SettingsFieldRecovery {
  enum Status: Equatable { case unavailable, denied, differentScope, fieldUnavailable, changed, ready }

  private(set) var base: ChatValue
  private(set) var latest: ChatValue
  let fieldKey: String?
  let archive: Bool
  private var refusedAccess = false

  init(schema: ChatValue, fieldKey: String?, archive: Bool) {
    base = schema
    latest = schema
    self.fieldKey = fieldKey
    self.archive = archive
  }

  func field(in schema: ChatValue) -> ChatValue {
    guard let fieldKey else { return .null }
    return schema["fields"].items.first { $0["key"].text == fieldKey } ?? .null
  }

  var status: Status {
    guard latest != .null,
      !latest["schemaVersion"].text.isEmpty, !latest["authorityVersion"].text.isEmpty
    else { return .unavailable }
    guard latest["canConfigure"].yes && !refusedAccess else { return .denied }
    let scope = ["teamId", "provider", "authorityId", "authorityBinding", "kind", "objectId", "objectType"]
    guard scope.allSatisfy({ base[$0] == latest[$0] }) else { return .differentScope }
    if fieldKey != nil {
      let current = field(in: latest)
      guard current["archivable"].yes && current["custom"].yes &&
        (archive || (current["type"].text != "unsupported" && current["type"] == field(in: base)["type"]))
      else { return .fieldUnavailable }
    }
    return latest["schemaVersion"] == base["schemaVersion"] && latest["authorityVersion"] == base["authorityVersion"]
      ? .ready : .changed
  }

  mutating func beginRefresh() { latest = .null }

  mutating func receive(_ schema: ChatValue, refusedAccess: Bool = false) {
    latest = schema
    self.refusedAccess = refusedAccess
  }

  mutating func acceptRevision() {
    guard status == .changed else { return }
    base = latest
  }

  var writeVersions: [String: String]? {
    guard status == .ready else { return nil }
    return ["authorityVersion": latest["authorityVersion"].text, "schemaVersion": latest["schemaVersion"].text]
  }
}
