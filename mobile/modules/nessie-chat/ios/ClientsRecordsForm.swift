import SwiftUI
import CryptoKit

extension ChatValue {
  var recordsObject: [String: ChatValue] {
    if case .object(let fields) = self { return fields }
    return [:]
  }
  var recordsJSON: Any {
    switch self {
    case .null: return NSNull()
    case .string(let s): return s
    case .flag(let b): return b
    case .number(let n): return n
    case .object(let o): return o.mapValues(\.recordsJSON)
    case .array(let a): return a.map(\.recordsJSON)
    }
  }
  var recordsDisplay: String { recordsInline(self) }
}

// An interrupted create keeps the exact submitted body and key for reconciliation.
// The file is local to this person, CRM authority and calling form.
struct RecordsAttempt {
  let url: URL
  private let user: String
  init(api: ChatAPI, schema: ChatValue, context: String) throws {
    let scope = [api.endpoint.absoluteString, api.userID, api.drafts.scope.organization, api.teamID,
      schema["provider"].text, schema["authorityId"].text, schema["authorityBinding"].text,
      schema["objectId"].text, context]
    let hash = SHA256.hash(data: try JSONEncoder().encode(scope)).map { String(format: "%02x", $0) }.joined()
    user = api.userID
    url = PersonStore.item(hash, on: .records, user: user)
  }
  func read() throws -> [String: Any]? {
    guard FileManager.default.fileExists(atPath: url.path) else { return nil }
    guard let body = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any]
    else { throw ChatFailure(message: recordsText("create.keepOpen")) }
    return body
  }
  func save(_ body: [String: Any]) throws {
    try PersonStore.open(url.deletingLastPathComponent(), user: user)
    try JSONSerialization.data(withJSONObject: body).write(to: url, options: [.atomic,.completeFileProtection])
  }
  func clear() throws { try FileManager.default.removeItem(at: url) }
}

struct RecordsForm: View {
  let api: ChatAPI
  let scope: RecordsScope
  let catalog: ChatValue
  let record: ChatValue
  let suppliedSchema: ChatValue
  let title: String
  var initial: [String: ChatValue] = [:]
  var context = "directory"
  let done: (String, String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var schema: ChatValue = .null
  @State private var edits: [String: ChatValue] = [:]
  @State private var result: ChatValue = .null
  @State private var error = ""
  @State private var busy = false
  @State private var held: [String: Any]?
  @State private var store: RecordsAttempt?
  @State private var draftStore: RecordsAttempt?
  @State private var fieldErrors: [String: String] = [:]
  @State private var showsMore = false
  @State private var reconnect = false
  @Environment(\.recordsNavigation) private var navigation
  private var creating: Bool { record == .null }
  private var fields: [ChatValue] {
    let system = ["last_activity_at","created_at","updated_at","createdate","lastmodifieddate","hs_object_id"]
    return schema["fields"].items.filter {
      !system.contains($0["key"].text) && $0["type"].text != "unsupported" &&
        (!$0["readOnly"].yes || (!creating && value($0) != .null))
    }
  }
  private var layout: RecordsLayout {
    RecordsLayout(schema: schema, shown: fields) { field in
      record["values"][field["key"].text] != .null || initial[field["key"].text] != nil
    }
  }
  @ViewBuilder private func section(_ field: ChatValue) -> some View {
    let key = field["key"].text
    let locked = field["readOnly"].yes || (!creating && field["immutableOnUpdate"].yes)
    let label = recordsFieldLabel(field)
    let help = restricted(field) ? "" : recordsFieldHelp(field, locked: locked)
    Section {
      if restricted(field) { Text(recordsText("fields.restricted")) }
      else if locked {
        let shown = recordsReadable(value(field), field: field)
        Text(shown.isEmpty ? recordsText("fields.emptyValue") : shown)
      } else {
        RecordsField(api: api, scope: scope, catalog: catalog, field: field,
          value: Binding(get: { value(field) }, set: { edits[key] = $0; fieldErrors[key] = nil }))
      }
      if let problem = fieldErrors[key] { Text(problem).font(.caption).foregroundStyle(.red) }
    } header: {
      Text(label + (recordsRequired(field) ? " *" : ""))
    } footer: {
      if !help.isEmpty { Text(help) }
    }
  }
  @ViewBuilder private var form: some View {
    let layout = layout
    ForEach(layout.primary, id: \.self) { section($0) }
    if !layout.more.isEmpty {
      Button { showsMore.toggle() } label: {
        Label(recordsText("profiles.moreFields"), systemImage: showsMore ? "chevron.down" : "chevron.right")
      }
      if showsMore {
        ForEach(layout.more) { group in
          if !group.label.isEmpty { Text(group.label).font(.headline) }
          ForEach(group.fields, id: \.self) { section($0) }
        }
      }
    }
  }
  private func value(_ field: ChatValue) -> ChatValue {
    let key = field["key"].text
    if let edited = edits[key] { return edited }
    if creating && key == schema["nameField"].text && catalog["mapping"]["objects"]["affiliation"] == schema["objectId"],
      let person = edits["person"], !person.label.isEmpty { return .string(person.label) }
    return record["values"][key]
  }
  private func restricted(_ f: ChatValue) -> Bool {
    record["redactedKeys"].items.contains(f["key"])
  }
  var body: some View {
    NavigationStack {
      ThemedForm {
        if schema == .null && error.isEmpty { ProgressView() }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        if held != nil && result == .null { Text(recordsText("create.recovery")) }
        if reconnect, let navigation {
          Button(recordsText("fields.reconnect")) { dismiss(); navigation.navigate("/admin/apps/deep-crm") }
        }
        form.disabled(busy || held != nil || result != .null)
        if result != .null {
          RecordsOutcome(result: result, confirm: { await save(continuation: true) },
            cancel: { result = .null })
        } else if schema != .null {
          Button(recordsText(held != nil ? "contact.retry" : creating ? "profiles.createRecord" : "fields.save")) {
            Task { await save() }
          }.disabled(edits.isEmpty && held == nil)
          if creating && (held != nil || !edits.isEmpty) {
            Button(recordsText("create.discardDraft"), role: .destructive) { discard() }
          }
        } else if !error.isEmpty {
          Button(recordsText("contact.retry")) { Task { await load() } }
        }
      }
      .disabled(busy)
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(recordsText("fields.cancel")) { dismiss() }.disabled(busy)
        }
      }
    }.interactiveDismissDisabled(busy)
    .onChange(of: edits) { _, next in
      guard !busy, held == nil, creating, let draftStore else { return }
      do { try draftStore.save(["values":next.mapValues(\.recordsJSON)]) }
      catch { self.error = recordsText("create.keepOpen") }
    }.task { await load() }
  }
  private func discard() {
    do {
      if let draftStore, try draftStore.read() != nil { try draftStore.clear() }
      // An interrupted create that keeps failing is let go here; nothing else would ever end it.
      if held != nil { try store?.clear() }
      held = nil
      edits = initial
      fieldErrors = [:]
      error = ""
    } catch { self.error = recordsText("create.keepOpen") }
  }
  private func problems() -> [String: String] {
    var found: [String: String] = [:]
    for field in fields {
      let key = field["key"].text
      guard !field["readOnly"].yes, !restricted(field), creating || edits[key] != nil,
        !recordsValid(field, value(field), required: recordsRequired(field)) else { continue }
      found[key] = recordsText(value(field) == .null ? "fields.requiredValue" : "fields.invalidValue")
    }
    return found
  }
  @MainActor private func load() async {
    do {
      error = ""
      let s: ChatValue
      if suppliedSchema == .null { s = try await api.get(scope.base + "/schema") } else { s = suppliedSchema }
      guard s["teamId"].text == scope.team, s["provider"].text == scope.provider,
        !s["objectId"].text.isEmpty, scope.object.isEmpty || s["objectId"].text == scope.object else {
        throw ChatFailure(message: recordsText("detail.unavailable"))
      }
      if creating {
        let attempt = try RecordsAttempt(api: api, schema: s, context: context)
        held = try attempt.read()
        store = attempt
        let draft = try RecordsAttempt(api: api, schema: s, context: "draft/" + context)
        let recovered = try draft.read()
        draftStore = draft
        if let values = held?["values"] ?? recovered?["values"] {
          edits = try JSONDecoder().decode([String: ChatValue].self, from: JSONSerialization.data(withJSONObject: values))
        } else { edits = initial }
      }
      schema = s
    } catch { self.error = recordsError(error, fallback: "fields.loadFailed") }
  }
  @MainActor private func save(continuation: Bool = false) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    error = ""
    reconnect = false
    let base = RecordsScope(kind: schema["kind"].text, provider: scope.provider, team: scope.team,
      object: schema["objectId"].text).base
    do {
      let outcome: ChatValue
      if continuation {
        outcome = try await api.get(base + "/continue", "POST",
          ["continuation":result["continuation"].text, "confirmed":true])
      } else {
        var body: [String: Any] = ["authorityVersion":schema["authorityVersion"].text,
          "schemaVersion":schema["schemaVersion"].text, "values":edits.mapValues(\.recordsJSON)]
        if held == nil {
          fieldErrors = problems()
          if !fieldErrors.isEmpty {
            if layout.primary.allSatisfy({ fieldErrors[$0["key"].text] == nil }) { showsMore = true }
            throw ChatFailure(message: recordsText("profiles.invalidValues"))
          }
        }
        if creating {
          if let held { body = held }
          else {
            if let nameField = fields.first(where: { $0["key"].text == schema["nameField"].text }), value(nameField) != .null {
              var values = edits
              values[schema["nameField"].text] = value(nameField)
              body["values"] = values.mapValues(\.recordsJSON)
            }
            body["idempotencyKey"] = UUID().uuidString
            guard let store else { throw ChatFailure(message: recordsText("create.keepOpen")) }
            try store.save(body)
            held = body
          }
          outcome = try await api.get(base + "/records", "POST", body)
        } else {
          body["version"] = record["version"].recordsJSON
          outcome = try await api.get(base + "/records/" + recordsSegment(record.id), "PATCH", body)
        }
      }
      if outcome["state"].text == "done" {
        let id = creating ? outcome["recordId"].text : record.id
        guard !id.isEmpty else { throw ChatFailure(message: recordsText("detail.unavailable")) }
        if creating {
          if let draftStore, try draftStore.read() != nil { try draftStore.clear() }
          try store?.clear()
          held = nil
        }
        if api.isActive { done(id, schema["objectId"].text) }
      } else { result = outcome }
    } catch {
      if creating, let failure = error as? ChatFailure, failure.details["createAttemptState"].text == "not_applied" {
        do { try store?.clear(); held = nil; result = .null }
        catch { self.error = recordsError(error); return }
      }
      self.error = recordsError(error)
      reconnect = (error as? ChatFailure)?.code == "CRM_UNAUTHORIZED"
    }
  }
}

@MainActor private func recordsValid(_ field: ChatValue, _ value: ChatValue, required: Bool) -> Bool {
  if value == .null { return !required }
  let many = field["multiple"].yes
  let items = many ? value.items : [value]
  if many { guard case .array = value else { return false } }
  guard items.count <= 200, !items.isEmpty || !required else { return false }
  return items.allSatisfy { item in
    switch field["type"].text {
    case "number": if case .number(let n) = item { return n.isFinite }; return false
    case "boolean": if case .flag = item { return true }; return false
    case "decimal": return item.text.range(of: #"^-?(0|[1-9][0-9]*)(\.[0-9]{1,4})?$"#, options: .regularExpression) != nil
    case "select": return field["options"].items.contains { $0["value"] == item }
    case "reference": return field["targetObjectIds"].items.contains(item["objectId"]) && !item["recordId"].text.isEmpty
    case "url": return URLComponents(string: item.text)?.scheme != nil
    case "email": return item.text.range(of: #"^[^@\s]+@[^@\s]+\.[^@\s]+$"#, options: .regularExpression) != nil
    case "personal_name","location","currency","hours": return !item.recordsObject.isEmpty
    case "json": return RecordsJSON.supports(field["config"]["schema"])
    default: return item.text.count <= 4000 && (!required || !item.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }
  }
}

struct RecordsOutcome: View {
  let result: ChatValue
  let confirm: () async -> Void
  let cancel: () -> Void
  var body: some View {
    if result["state"].text == "approval_required" {
      Text(recordsText("fields.approvalRequired"))
    } else if !result["continuation"].text.isEmpty {
      Text(result["message"].text)
      Button(recordsText("fields.confirm")) { Task { await confirm() } }
      Button(recordsText("fields.cancel"), action: cancel)
    } else { Text(recordsText("fields.failed")) }
  }
}
