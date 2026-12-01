import SwiftUI

private let fieldKinds = ["text", "textarea", "phone", "select", "radio", "checkbox", "checkboxes"]
private let choiceKinds = ["select", "radio", "checkboxes"]

private struct FormFieldDraft: Identifiable {
  let id: String
  var kind: String
  var label: String
  var help: String
  var property: String
  var required: Bool
  var options: [ChatValue]

  init(_ row: ChatValue) {
    id = row["tag"].text
    kind = row["kind"].text
    label = row["label"].text
    help = row["help"].text
    property = row["propertyKey"].text
    required = row["required"].yes
    options = row["options"].items
  }

  init(kind: String, label: String, fields: [ChatValue]) {
    let bases = ["text": "TEXT", "textarea": "MESSAGE", "phone": "PHONE", "radio": "CHOICE", "select": "OPTION",
      "checkbox": "TICK", "checkboxes": "TICKS", "consent": "MARKETING"]
    let base = bases[kind] ?? "FIELD"
    let tags = Set(fields.map { $0["tag"].text })
    var tag = base
    var index = 2
    while tags.contains(tag) { tag = base + String(index); index += 1 }
    id = tag
    self.kind = kind
    self.label = label
    help = ""
    property = ""
    required = false
    options = []
  }
  var payload: [String: Any] {
    ["tag": id, "kind": kind, "label": label, "help": help, "required": required,
      "propertyKey": property.isEmpty ? NSNull() as Any : property,
      "options": options.map { ["label": $0["label"].text, "value": $0["value"].text] }]
  }
}

struct ClientsFormsFields: View {
  let fields: [ChatValue]
  let language: String
  let properties: [ChatValue]
  let save: ([[String: Any]]) async throws -> Void
  @State private var editing: FormFieldDraft?
  @State private var problem: String?
  private var drafts: [FormFieldDraft] { fields.map(FormFieldDraft.init) }

  var body: some View {
    Section {
      ForEach(drafts) { field in
        HStack {
          Button { editing = field } label: {
            VStack(alignment: .leading) {
              Text(field.label)
              Text(formsText("fields.kinds." + field.kind)).font(.caption).foregroundStyle(.secondary)
            }
          }.buttonStyle(.plain)
          Spacer()
          Menu {
            Button(formsString("fields.moveUp", "label", field.label)) { move(field, by: -1) }
              .disabled(drafts.first?.id == field.id)
            Button(formsString("fields.moveDown", "label", field.label)) { move(field, by: 1) }
              .disabled(drafts.last?.id == field.id)
            if field.kind != "email" {
              Button(formsString("fields.remove", "label", field.label), role: .destructive) {
                apply(drafts.filter { $0.id != field.id })
              }
            }
          } label: { Image(systemName: "ellipsis.circle").accessibilityLabel(formsText("actions.more")) }
        }
      }
      if fields.count < 20 {
        Menu(formsText("fields.add")) {
          ForEach(fieldKinds + (drafts.contains { $0.kind == "consent" } ? [] : ["consent"]), id: \.self) { kind in
            Button(formsText("fields.kinds." + kind)) {
              let label = kind == "consent" ? consentLabel : formsText("fields.kinds." + kind)
              editing = FormFieldDraft(kind: kind, label: label, fields: fields)
            }
          }
        }
      }
      if let problem { Text(problem).foregroundStyle(.red) }
    } header: { Text(formsText("setup.fields.title")) }
    .sheet(item: $editing) { field in
      ClientsFormsFieldEditor(field: field, properties: properties) { new in
        var list = drafts
        if let i = list.firstIndex(where: { $0.id == new.id }) { list[i] = new } else { list.append(new) }
        try await save(list.map(\.payload))
        problem = nil
      }
    }
  }

  private var consentLabel: String {
    let bundle = nativeStrings.url(forResource: language, withExtension: "lproj").flatMap(Bundle.init(url:))
    return bundle?.localizedString(forKey: "consentSentence", value: nil, table: "ClientsForms")
      ?? formsText("consentSentence")
  }
  private func move(_ field: FormFieldDraft, by offset: Int) {
    var next = drafts
    guard let i = next.firstIndex(where: { $0.id == field.id }), next.indices.contains(i + offset) else { return }
    next.swapAt(i, i + offset)
    apply(next)
  }
  private func apply(_ next: [FormFieldDraft]) {
    Task {
      do { try await save(next.map(\.payload)); problem = nil } catch { problem = error.localizedDescription }
    }
  }
}

private struct ClientsFormsFieldEditor: View {
  let properties: [ChatValue]
  let save: (FormFieldDraft) async throws -> Void
  @State private var field: FormFieldDraft
  @State private var optionText: String
  @State private var busy = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss
  init(field: FormFieldDraft, properties: [ChatValue], save: @escaping (FormFieldDraft) async throws -> Void) {
    self.properties = properties
    self.save = save
    _field = State(initialValue: field)
    _optionText = State(initialValue: field.options.isEmpty ? formsText("fields.sampleOptions")
      : field.options.map { $0["label"].text }.joined(separator: "\n"))
  }

  var body: some View {
    NavigationStack {
      Form {
        TextField(formsText(field.kind == "consent" ? "fields.sentence" : "fields.label"), text: $field.label, axis: .vertical)
        if field.kind == "email" || field.kind == "consent" {
          LabeledContent(formsText("fields.kind"), value: formsText("fields.kinds." + field.kind))
          Text(formsText(field.kind == "email" ? "fields.emailFixed" : "fields.consentFixed"))
        } else {
          Picker(formsText("fields.kind"), selection: $field.kind) {
            ForEach(fieldKinds, id: \.self) { Text(formsText("fields.kinds." + $0)).tag($0) }
          }
          Picker(formsText("fields.savedTo"), selection: $field.property) {
            Text(formsText("fields.keptOnly")).tag("")
            if !field.property.isEmpty && !properties.contains(where: { $0["key"].text == field.property }) {
              Text(field.property).tag(field.property)
            }
            ForEach(properties.filter { $0["identity"].text != "email" }, id: \.self) {
              Text($0["label"].text).tag($0["key"].text)
            }
          }
        }
        if choiceKinds.contains(field.kind) {
          Section {
            TextField(formsText("fields.options"), text: $optionText, axis: .vertical)
          } footer: { Text(formsText("fields.optionsHelp")) }
        }
        if field.kind == "consent" { Text(formsText("fields.consentNeverRequired")) }
        else { Toggle(formsText("fields.required"), isOn: $field.required).disabled(field.kind == "email") }
        if let problem { Text(problem).foregroundStyle(.red) }
      }
      .navigationTitle(formsText("fields.kinds." + field.kind))
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(formsText("actions.cancel")) { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(formsText("save")) { Task { await commit() } }.disabled(!valid)
        }
      }
    }.disabled(busy).interactiveDismissDisabled(busy)
  }
  private var lines: [String] {
    optionText.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
  }
  private var valid: Bool {
    !field.label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && field.label.utf16.count <= 200 &&
      (!choiceKinds.contains(field.kind) || (!lines.isEmpty && lines.count <= 50 && lines.allSatisfy { $0.utf16.count <= 200 }))
  }
  private func commit() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    var next = field
    next.options = choiceKinds.contains(field.kind) ? options() : []
    do { try await save(next); dismiss() } catch { problem = error.localizedDescription }
  }

  // Unchanged choices retain their posted values, including provider-specific CRM enum IDs.
  private func options() -> [ChatValue] {
    var remaining = field.options
    var used = Set<String>()
    let kept = Set(remaining.filter { lines.contains($0["label"].text) }.map { $0["value"].text })
    return lines.map { label in
      if let i = remaining.firstIndex(where: { $0["label"].text == label }) {
        let existing = remaining.remove(at: i)
        used.insert(existing["value"].text)
        return existing
      }
      let slug = label.folding(options: .diacriticInsensitive, locale: Locale(identifier: "en_US_POSIX"))
        .lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "-", options: .regularExpression)
        .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
      let base = slug.isEmpty ? "option" : String(slug.prefix(60))
      var value = base
      var suffix = 2
      while used.contains(value) || kept.contains(value) { value = "\(base)-\(suffix)"; suffix += 1 }
      used.insert(value)
      return .object(["label": .string(label), "value": .string(value)])
    }
  }
}
