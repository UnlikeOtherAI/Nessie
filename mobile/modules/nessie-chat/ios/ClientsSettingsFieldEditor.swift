import SwiftUI

private struct FieldChoice: Identifiable {
  var id = UUID()
  var key = ""
  var label = ""
  var original = ChatValue.null
  var json: [String: Any] {
    var row = original.settingsJSON as? [String: Any] ?? [:]
    row["value"] = key
    row["label"] = label
    return row
  }
}

private func fieldSlug(_ label: String, limit: Int) -> String {
  var slug = label.folding(options: .diacriticInsensitive, locale: Locale(identifier: "en_US_POSIX"))
    .lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "_", options: .regularExpression)
    .trimmingCharacters(in: CharacterSet(charactersIn: "_"))
  if slug.first?.isNumber == true { slug = "f_" + slug }
  return String(slug.prefix(limit)).trimmingCharacters(in: CharacterSet(charactersIn: "_"))
}

struct SettingsFieldEditor: View {
  let api: ChatAPI
  let schema: ChatValue
  let catalog: ChatValue
  let path: String
  let field: ChatValue
  let archive: Bool
  let reconnect: () -> Void
  @Environment(\.dismiss) private var dismiss
  @StateObject private var request = SettingsRequest()
  @State private var label = ""
  @State private var key = ""
  @State private var customKey = false
  @State private var description = ""
  @State private var type = "text"
  @State private var multiple = false
  @State private var choices: [FieldChoice] = []
  @State private var targets: [String] = []
  @State private var node = SettingsJSONNode()
  @State private var outcome = ChatValue.null
  private var existing: Bool { field != .null }
  private var deep: Bool { schema["provider"].text == "deepcrm" }
  private var types: [String] {
    "text textarea number boolean date datetime email phone url select personal_name location currency hours decimal reference json".components(separatedBy: " ")
      .filter { deep ? !["textarea", "decimal"].contains($0) : !["reference", "json"].contains($0) }
  }
  private var canRepeat: Bool { !["hours", "json"].contains(type) && (deep || !["number", "boolean", "date", "datetime"].contains(type)) }
  private var valid: Bool {
    key.range(of: "^[a-z][a-z0-9_]{1,62}$", options: .regularExpression) != nil &&
      !label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && label.count <= (deep ? 120 : 200)
      && description.count <= (deep ? 500 : 2000) &&
      (type != "select" || (!choices.isEmpty && choices.count <= 200 && choices.allSatisfy {
        !$0.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && $0.label.count <= (deep ? 120 : 200) && !$0.key.isEmpty
      } && Set(choices.map(\.key)).count == choices.count)) &&
      (type != "reference" || (!targets.isEmpty && targets.count <= 20)) && (type != "json" || existing || node.valid)
  }
  private var title: String {
    if archive { return crmSettingsText("fields.archiveTitle").replacingOccurrences(of: "{{name}}", with: field.label) }
    return crmSettingsText(existing ? "fields.edit" : "fields.add")
  }
  var body: some View {
    NavigationStack {
      Form {
        if archive { Text(crmSettingsText("fields.archiveHelp")) }
        else { form.disabled(outcome != .null) }
        if !request.problem.isEmpty {
          let key = "commsCrm.fields.errors." + request.problem
          let message = settingsText(key)
          Text(message == key ? request.problem : message).foregroundStyle(.red)
          if request.problem == "CRM_UNAUTHORIZED" { Button(crmSettingsText("fields.reconnect"), action: reconnect) }
        }
        switch outcome["state"].text {
        case "confirmation", "partial":
          Text(outcome["message"].text)
          Button(crmSettingsText(outcome["state"].text == "partial" ? "profiles.resumeReplacement" : "fields.confirm")) {
            submit(continuing: true)
          }
        case "approval_required": Text(crmSettingsText("fields.approvalRequired"))
        default:
          Button(crmSettingsText(archive ? "fields.archive" : "fields.save")) { submit(continuing: false) }
            .disabled(!archive && !valid)
        }
        if request.pending { ProgressView() }
        Button(crmSettingsText("fields.cancel")) { dismiss() }
      }.navigationTitle(title).disabled(request.pending)
    }.interactiveDismissDisabled(request.pending)
      .onAppear {
        guard existing else { return }
        customKey = true; label = field.label; key = field["key"].text; type = field["type"].text
        description = field["description"].text; multiple = field["multiple"].yes
        choices = field["options"].items.map { FieldChoice(key: $0["value"].text, label: $0.label, original: $0) }
        targets = field["targetObjectIds"].items.map(\.text)
        if type == "json" { node = SettingsJSONNode.read(field["config"]["schema"]) }
      }
  }
  @ViewBuilder private var form: some View {
    TextField(crmSettingsText("fields.label"), text: Binding(get: { label }, set: {
      label = $0
      if !customKey { key = fieldSlug($0, limit: 63) }
    }))
    Picker(crmSettingsText("fields.type"), selection: $type) {
      ForEach(types, id: \.self) { Text(crmSettingsText("fields.types." + $0)).tag($0) }
    }.disabled(existing).onChange(of: type) { _, _ in if !existing { multiple = false } }
    if existing { Text(crmSettingsText("fields.typeFixed")).font(.footnote) }
    if canRepeat { Toggle(crmSettingsText("fields.multipleLabel"), isOn: $multiple).disabled(existing) }
    if type == "select" { options }
    if type == "reference" {
      Section(crmSettingsText("profiles.targetObjects")) {
        ForEach(catalog["objects"].items, id: \.id) { item in
          Toggle(item.label, isOn: Binding(get: { targets.contains(item.id) }, set: { enabled in
            targets.removeAll { $0 == item.id }
            if enabled { targets.append(item.id) }
          })).disabled(existing)
        }
      }
    }
    if type == "json" { SettingsJSONEditor(node: $node, depth: 0).disabled(existing) }
    TextField(crmSettingsText("fields.description"), text: $description, axis: .vertical)
    Text(crmSettingsText("fields.descriptionHelp")).font(.footnote)
    DisclosureGroup(crmSettingsText("fields.technical")) {
      TextField(crmSettingsText("fields.key"), text: Binding(get: { key }, set: { customKey = true; key = $0 }))
        .autocorrectionDisabled().textInputAutocapitalization(.never).disabled(existing)
      Text(crmSettingsText(existing ? "fields.keyFixed" : "fields.keyHelp")).font(.footnote)
      if type == "select" && !choices.isEmpty {
        Text(crmSettingsText("fields.optionKeys").replacingOccurrences(of: "{{keys}}", with: choices.map(\.key).joined(separator: ", ")))
      }
    }
  }
  private var options: some View {
    Section(crmSettingsText("fields.options")) {
      ForEach($choices) { $choice in
        let index = choices.firstIndex(where: { $0.id == choice.id }) ?? 0
        TextField(crmSettingsText("fields.optionLabel").replacingOccurrences(of: "{{number}}", with: String(index + 1)),
          text: Binding(get: { choice.label }, set: { value in
            choice.label = value
            if choice.original == .null {
              let used = Set(choices.filter { $0.id != choice.id }.map(\.key))
              let slug = fieldSlug(value, limit: deep ? 60 : 197)
              let base = slug.isEmpty ? "choice" : slug
              var candidate = base, n = 2
              while used.contains(candidate) { candidate = base + "_" + String(n); n += 1 }
              choice.key = candidate
            }
          }))
        if choice.original == .null {
          let choiceID = choice.id
          Button(crmSettingsText("fields.remove")) { choices.removeAll { $0.id == choiceID } }
        }
      }
      Button(crmSettingsText("fields.addOption")) { choices.append(FieldChoice()) }.disabled(choices.count >= 200)
    }
  }
  private func submit(continuing: Bool) {
    Task { await request.run {
      guard schema["canConfigure"].yes else { return }
      var body: [String: Any] = ["authorityVersion": schema["authorityVersion"].text, "schemaVersion": schema["schemaVersion"].text]
      let suffix = existing ? "/fields/" + settingsSegment(field["key"].text) : "/fields"
      if continuing {
        outcome = try await api.get(path + "/continue", "POST", ["continuation": outcome["continuation"].text, "confirmed": true])
      } else if archive {
        body["confirmed"] = true
        outcome = try await api.get(path + suffix + "/archive", "POST", body)
      } else {
        guard valid else { return }
        var content: [String: Any] = ["key": key, "label": label.trimmingCharacters(in: .whitespacesAndNewlines),
          "description": description, "type": type, "multiple": canRepeat && multiple,
          "options": type == "select" ? choices.map(\.json) : []]
        if type == "reference" { content["targetObjectIds"] = targets }
        if type == "json" { content["config"] = existing ? field["config"].settingsJSON : ["schema": node.json] }
        body["field"] = content
        outcome = try await api.get(path + suffix, existing ? "PUT" : "POST", body)
      }
      if outcome["state"].text == "done" { dismiss() }
    } }
  }
}
