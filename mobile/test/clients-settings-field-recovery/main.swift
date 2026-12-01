// Compile with ChatWire.swift and ClientsSettingsFieldRecovery.swift.
import Foundation

func option(_ key: String, _ label: String, color: String = "") -> ChatValue {
  .object(["value": .string(key), "label": .string(label), "color": .string(color)])
}

func schema(version: String = "1", authority: String = "a1", binding: String = "connection",
  canConfigure: Bool = true, archivable: Bool = true, fields: Bool = true) -> ChatValue {
  let field: ChatValue = .object(["key": .string("status"), "type": .string("select"),
    "custom": .flag(true), "archivable": .flag(archivable)])
  return .object(["schemaVersion": .string(version), "authorityVersion": .string(authority),
    "authorityId": .string("authority"), "authorityBinding": .string(binding),
    "provider": .string("deepcrm"), "teamId": .string("team"), "kind": .string("contacts"),
    "objectType": .string("contact"), "objectId": .string("people"),
    "canConfigure": .flag(canConfigure), "fields": .array(fields ? [field] : [])])
}

for (key, archive) in [(nil as String?, false), ("status", false), ("status", true)] {
  var editor = SettingsFieldRecovery(schema: schema(), fieldKey: key, archive: archive)
  precondition(editor.writeVersions?["schemaVersion"] == "1")
  editor.beginRefresh()
  precondition(editor.writeVersions == nil) // Includes a failed read after a refusal.
  editor.receive(schema(version: "2"))
  precondition(editor.status == .changed && editor.writeVersions == nil)
  editor.acceptRevision()
  precondition(editor.writeVersions == ["authorityVersion": "a1", "schemaVersion": "2"])
  editor.receive(schema(version: "2", authority: "a2"))
  precondition(editor.status == .changed && editor.writeVersions == nil)
  editor.acceptRevision()
  precondition(editor.writeVersions?["authorityVersion"] == "a2")

  editor.receive(schema(canConfigure: false))
  editor.acceptRevision()
  precondition(editor.status == .denied && editor.writeVersions == nil)
  editor.receive(schema(), refusedAccess: true) // Provider refused despite local admin access.
  precondition(editor.status == .denied && editor.writeVersions == nil)
  editor.receive(schema(binding: "a different CRM account"))
  editor.acceptRevision()
  precondition(editor.status == .differentScope && editor.writeVersions == nil)
  if key != nil {
    editor.receive(schema(archivable: false))
    precondition(editor.status == .fieldUnavailable && editor.writeVersions == nil)
    editor.receive(schema(fields: false))
    precondition(editor.status == .fieldUnavailable && editor.writeVersions == nil)
  }
}

let edited = SettingsFieldChoice(key: "a", label: "My edit", original: option("a", "Before"))
let unchanged = SettingsFieldChoice(key: "b", label: "Before", original: option("b", "Before"))
let added = SettingsFieldChoice(key: "c", label: "My new choice")
let removed = SettingsFieldChoice(key: "d", label: "Retired", original: option("d", "Retired"))
let now = [option("a", "Other edit", color: "blue"), option("b", "Latest"), option("e", "Their new choice")]
let result = SettingsFieldChoice.reapply([edited, unchanged, added, removed], to: now)
precondition(result.map(\.label) == ["My edit", "Latest", "Their new choice", "My new choice"])
precondition(result[0].original["color"].text == "blue" && result.last?.original == .null)
print("Passed CRM field revision, permission, authority and draft recovery checks")
