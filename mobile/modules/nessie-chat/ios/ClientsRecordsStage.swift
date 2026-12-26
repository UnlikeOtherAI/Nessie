import NessieUI
import SwiftUI

struct RecordsStageEditor: View {
  let api: ChatAPI
  let scope: RecordsScope
  let schema: ChatValue
  let field: ChatValue
  @Environment(\.dismiss) private var dismiss
  @State private var options: [ChatValue] = []
  @State private var outcome: ChatValue = .null
  @State private var error = ""
  @State private var busy = false
  /// The CRM versions the next write is judged against, read again after somebody else changed the stages.
  @State private var live: ChatValue = .null
  @State private var elsewhere = false
  private let icons = ["signpost","flag","star","user","users","handshake","heart","check",
    "circle-check","bolt","seedling","trophy","briefcase","clock","archive","tag"]
  private func member(_ i: Int, _ key: String) -> Binding<String> {
    Binding(get: { options.indices.contains(i) ? options[i][key].text : "" }, set: { s in
      guard options.indices.contains(i) else { return }
      var row = options[i].recordsObject
      if s.isEmpty && key != "label" { row.removeValue(forKey:key) } else { row[key] = .string(s) }
      options[i] = .object(row)
    })
  }
  private var valid: Bool {
    !options.isEmpty && options.count <= 30 && !options.contains { row in
      let name = row.label.trimmingCharacters(in:.whitespacesAndNewlines)
      let colour = row["color"].text
      return name.isEmpty || name.count > 120 ||
        (!colour.isEmpty && colour.range(of:"^#[0-9a-fA-F]{6}$",options:.regularExpression) == nil)
    }
  }
  var body: some View {
    NavigationStack {
      ThemedForm {
        Text(recordsText("lifecycle.help")).font(.caption).foregroundStyle(.secondary)
        if !valid { Text(recordsText("lifecycle.invalid")) }
        if elsewhere { Text(recordsText("lifecycle.updatedElsewhere")) }
        ForEach(options.indices,id: \.self) { i in
          Section {
            TextField(recordsText("fields.label"),text:member(i,"label"))
            NessieColorPicker(
              recordsText("lifecycle.colourFor").replacingOccurrences(of: "{{name}}", with: options[i].label),
              value: options[i]["color"].text.isEmpty ? "#829b9e" : options[i]["color"].text,
              onChange: { member(i, "color").wrappedValue = $0 })
            ClientsStageMarkPicker(
              title: recordsText("lifecycle.chooseIcon"), value: options[i]["icon"].text,
              options: ([""] + icons).map { icon in
                ClientsStageOption(
                  value: icon,
                  name: icon.isEmpty ? recordsText("profiles.clear") : recordsText("lifecycle.icons." + icon),
                  stage: clientsStage(
                    key: options[i]["value"].text, icon: icon, color: options[i]["color"].text))
              },
              onPick: { member(i, "icon").wrappedValue = $0 })
            Button(recordsText("fields.remove"),role:.destructive) { options.remove(at:i) }
          }
        }.disabled(outcome != .null)
        Button(recordsText("lifecycle.add")) {
          options.append(.object(["value":.string("stage_" + UUID().uuidString.replacingOccurrences(of:"-",with:"").lowercased()),
            "label":.string(recordsText("lifecycle.newName")),"icon":.string("signpost")]))
        }.disabled(outcome != .null || options.count >= 30)
        if !error.isEmpty { Text(error) }
        if outcome != .null {
          RecordsOutcome(result:outcome,confirm:{ await submit(confirm:true) },cancel:{ outcome = .null })
        } else {
          Button(recordsText("fields.save")) { Task { await submit(confirm:false) } }.disabled(!valid)
        }
      }.disabled(busy)
      .navigationTitle(recordsText("lifecycle.edit"))
      .toolbar { Button(recordsText("fields.cancel")) { dismiss() }.disabled(busy) }
    }.onAppear { options = field["options"].items }.interactiveDismissDisabled(busy)
  }
  @MainActor private func submit(confirm: Bool) async {
    guard !busy else { return }
    busy = true; error = ""; elsewhere = false
    let versions = live == .null ? schema : live
    defer { busy = false }
    do {
      if confirm {
        outcome = try await api.get(scope.base + "/continue","POST",["continuation":outcome["continuation"].text,"confirmed":true])
      } else {
        var definition = field.recordsObject.filter { ["key","label","description","type","multiple"].contains($0.key) }
        definition["options"] = .array(options)
        outcome = try await api.get(scope.base + "/fields/" + recordsSegment(field["key"].text),"PUT",
          ["authorityVersion":versions["authorityVersion"].text,"schemaVersion":versions["schemaVersion"].text,
           "field":definition.mapValues(\.recordsJSON)])
      }
      if outcome["state"].text == "done" { dismiss() }
    } catch {
      self.error = recordsError(error)
      let code = (error as? ChatFailure)?.code ?? ""
      if ["CRM_AUTHORITY_CHANGED","CRM_SCHEMA_CHANGED"].contains(code) { await reload() }
    }
  }
  /// Somebody else changed the stages first: show what the CRM holds now rather than overwrite it.
  @MainActor private func reload() async {
    guard let fresh = try? await api.get(scope.base + "/schema") else { return }
    live = fresh
    if let now = fresh["fields"].items.first(where: { $0["key"].text == field["key"].text }) {
      options = now["options"].items
    }
    outcome = .null
    elsewhere = true
  }
}
