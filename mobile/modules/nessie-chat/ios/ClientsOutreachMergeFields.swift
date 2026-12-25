import SwiftUI

struct ReachMergeFields: View {
  let api: ChatAPI
  let template: ChatValue
  let writer: Bool
  let saved: (ChatValue) -> Void
  @State private var name = ""
  @State private var crm = false
  @State private var attribute = ""
  @State private var attributes: [String: String] = [:]
  @State private var error = ""
  @State private var saving = false
  var declared: [[String: String]] { template["mergeFields"].items.map { $0.reachObject.mapValues(\.text) } }
  var key: String {
    let folded = name.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en_US_POSIX"))
    let slug = folded.lowercased().replacingOccurrences(of: "[^a-z0-9]+", with: "_", options: .regularExpression)
      .replacingOccurrences(of: "^[^a-z]+|_+$", with: "", options: .regularExpression)
    return String(slug.prefix(40))
  }
  var body: some View {
    Section(reachText("t.fields.title")) {
      Text(reachText("t.fields.lead")).font(.footnote).foregroundStyle(.secondary)
      ForEach(["first_name", "name"], id: \.self) { key in
        LabeledContent("{{" + key + "}}", value: reachText("t.fields.builtin." + key))
      }
      ForEach(template["mergeFields"].items, id: \.self) { field in
        VStack(alignment: .leading) {
          Text(field.label + " · {{" + field["key"].text + "}}")
          let source = field["source"].text
          Text(source.hasPrefix("crm:") ? reachText("t.fields.fromCrm", ["attribute": String(source.dropFirst(4))])
            : source == "custom" ? reachText("t.fields.perBatch") : reachText("t.fields.builtin." + String(source.dropFirst(8))))
            .font(.caption)
          if writer {
            Button(reachText("t.fields.remove"), role: .destructive) {
              Task { await write(declared.filter { $0["key"] != field["key"].text }) }
            }
          }
        }
      }
      if writer {
        TextField(reachText("t.fields.name"), text: $name)
        Picker(reachText("t.fields.source"), selection: $crm) {
          Text(reachText("t.fields.perBatch")).tag(false)
          Text(reachText("t.fields.crm")).tag(true)
        }
        if crm {
          Picker(reachText("t.fields.attribute"), selection: $attribute) {
            Text(reachText(attributes.isEmpty ? "t.fields.noCrmFields" : "t.fields.attribute")).tag("")
            ForEach(attributes.keys.sorted(), id: \.self) { Text(attributes[$0] ?? $0).tag($0) }
          }
        }
        Button(reachText(key.isEmpty ? "t.fields.add" : "t.fields.addNamed", ["key": key])) {
          Task {
            await write(declared + [["key": key, "label": name, "source": crm ? "crm:" + attribute : "custom"]])
          }
        }.disabled(key.isEmpty || name.count > 60 || (crm && attributes[attribute] == nil) ||
          ["first_name", "name"].contains(key) || declared.contains { $0["key"] == key })
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
    }.disabled(saving)
    .task(id: crm) {
      guard crm && writer else { return }
      do {
        let authorities = try await api.get("/api/v1/comms/crm-authorities")["authorities"].items
        var options: [String: String] = [:]
        for authority in authorities where authority["teamId"].text == api.teamID {
          let path = "/api/v1/comms/crm-records/contacts/" + authority["provider"].text + "/" + api.teamID + "/schema"
          for field in try await api.get(path)["fields"].items {
            if ["text", "textarea", "number", "decimal", "boolean", "date", "datetime", "email", "phone", "url",
              "select", "personal_name"].contains(field["type"].text),
              field["key"].text.range(of: #"^[A-Za-z0-9_.-]{1,80}$"#, options: .regularExpression) != nil {
              options[field["key"].text] = field.label
            }
          }
        }
        try Task.checkCancellation()
        attributes = options; error = ""
      } catch { if !Task.isCancelled { self.error = reachTemplateRefusal(error, reachText("t.fields.failed")) } }
    }
  }
  @MainActor private func write(_ fields: [[String: String]]) async {
    guard writer && !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let result = try await api.get(reachRoot + "/templates/" + template.id, "PATCH", ["mergeFields": fields])
      saved(result["template"]); name = ""; attribute = ""; error = ""
    } catch { self.error = reachTemplateRefusal(error, reachText("t.fields.failed")) }
  }
}
