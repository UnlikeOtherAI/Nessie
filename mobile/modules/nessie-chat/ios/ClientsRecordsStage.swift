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
  var body: some View {
    NavigationStack {
      Form {
        ForEach(options.indices,id: \.self) { i in
          Section {
            TextField(recordsText("fields.label"),text:member(i,"label"))
            TextField(recordsText("lifecycle.colourFor").replacingOccurrences(of:"{{name}}",with:options[i].label),text:member(i,"color")).textInputAutocapitalization(.never)
            Picker(recordsText("lifecycle.chooseIcon"),selection:member(i,"icon")) {
              Text("—").tag("")
              ForEach(icons,id: \.self) { Text(recordsText("lifecycle.icons." + $0)).tag($0) }
            }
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
          Button(recordsText("fields.save")) { Task { await submit(confirm:false) } }
            .disabled(options.isEmpty || options.contains { $0.label.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty ||
              $0.label.count > 120 || (!$0["color"].text.isEmpty && $0["color"].text.range(of:"^#[0-9a-fA-F]{6}$",options:.regularExpression) == nil) })
        }
      }.disabled(busy)
      .navigationTitle(recordsText("lifecycle.edit"))
      .toolbar { Button(recordsText("fields.cancel")) { dismiss() }.disabled(busy) }
    }.onAppear { options = field["options"].items }.interactiveDismissDisabled(busy)
  }
  @MainActor private func submit(confirm: Bool) async {
    guard !busy else { return }
    busy = true; error = ""
    defer { busy = false }
    do {
      if confirm {
        outcome = try await api.get(scope.base + "/continue","POST",["continuation":outcome["continuation"].text,"confirmed":true])
      } else {
        var definition = field.recordsObject.filter { ["key","label","description","type","multiple"].contains($0.key) }
        definition["options"] = .array(options)
        outcome = try await api.get(scope.base + "/fields/" + recordsSegment(field["key"].text),"PUT",
          ["authorityVersion":schema["authorityVersion"].text,"schemaVersion":schema["schemaVersion"].text,
           "field":definition.mapValues(\.recordsJSON)])
      }
      if outcome["state"].text == "done" { dismiss() }
    } catch { self.error = recordsError(error) }
  }
}
