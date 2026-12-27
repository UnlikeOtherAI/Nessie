import SwiftUI

struct ReachBatchForm: View {
  let api: ChatAPI
  let rights: ReachRights
  let batch: ChatValue
  let initialList: String
  let navigate: (String) -> Void
  let saved: (ChatValue) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var purpose = "marketing"
  @State private var endpoint = ""
  @State private var list = ""
  @State private var template = ""
  @State private var subject = ""
  @State private var words = ""
  @State private var language = "en"
  @State private var translate = false
  @State private var later = false
  @State private var date = Date().addingTimeInterval(3600)
  @State private var fields: [String: String] = [:]
  @State private var lists: [ChatValue] = []
  @State private var templates: [ChatValue] = []
  @State private var ready = false
  @State private var busy = false
  @State private var error = ""
  var new: Bool { batch == .null }
  var channel: String {
    new ? rights.creators.first { $0.id == endpoint }?["provider"].text ?? "" : batch["channel"].text
  }
  var choices: [ChatValue] {
    templates.filter { ($0["archivedAt"].text.isEmpty || $0.id == template) && $0["variants"].items.contains {
      $0["channel"].text == channel && (channel != "whatsapp" || $0["approvalState"].text == "approved")
    } }
  }
  var keys: [String] {
    if !template.isEmpty {
      return templates.first { $0.id == template }?["mergeFields"].items
        .filter { $0["source"].text == "custom" }.map { $0["key"].text } ?? []
    }
    let text = reachNormalizeTokens(subject + "\n" + words)
    let pattern = #"\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}"#
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
    let matches = regex.matches(in: text, range: NSRange(text.startIndex..., in: text))
    return Set(matches.compactMap { Range($0.range(at: 1), in: text).map { String(text[$0]) } })
      .subtracting(["name", "first_name"]).sorted()
  }
  var valid: Bool {
    !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !endpoint.isEmpty
      && (!list.isEmpty || (!new && batch["audience"]["kind"].text != "list"))
      && ((!template.isEmpty && choices.contains { $0.id == template }) ||
        (channel != "whatsapp" && !words.isEmpty && (channel != "email" || !subject.isEmpty)
          && reachMessageFits(words, subject: subject, channel: channel)))
      && !language.isEmpty && (!later || date > Date())
  }
  private func hint(_ key: String) -> some View {
    Text(reachText(key)).font(.footnote).foregroundStyle(.secondary)
  }
  var body: some View {
    ThemedForm {
      if !ready && error.isEmpty { ProgressView() }
      if ready {
        TextField(reachText("r.new.name"), text: $name)
        if new { hint("r.new.nameHelp") }
        if new && rights.creators.isEmpty {
          Text(reachText("r.new.noChannel"))
          Button(reachText("r.new.noChannelLink")) { navigate("/comms/accounts") }
        }
        if new && !rights.creators.isEmpty {
          Picker(reachText("r.new.channel"), selection: $endpoint) {
            ForEach(rights.creators, id: \.id) { Text($0.label + " · " + $0["address"].text).tag($0.id) }
          }.onChange(of: endpoint) { _ in template = "" }
          hint("r.new.channelHelp")
        } else if !new { LabeledContent(reachText("r.setup.channel"), value: batch["endpoint"].label) }
        Picker(reachText("r.new.list"), selection: $list) {
          let audience = batch["audience"]
          let named = audience["kind"].text == "records"
          Text(!new && audience["kind"].text != "list"
            ? reachText(named ? "r.setup.namedRecords" : "r.setup.namedAddresses",
              ["count": String(audience[named ? "refs" : "items"].items.count)])
            : reachText("r.new.chooseList")).tag("")
          ForEach(lists, id: \.id) {
            Text(reachText("r.new.listOption", ["name": $0.label, "people": String($0["count"].count)])).tag($0.id)
          }
        }
        if let chosen = lists.first(where: { $0.id == list }) {
          Text(reachCount("r.setup.listCount", chosen["count"].count)).font(.footnote).foregroundStyle(.secondary)
        } else if new { hint("r.new.listHelp") }
        ReachPurpose(value: $purpose)
        Picker(reachText("r.message.template"), selection: $template) {
          Text(reachText(channel == "whatsapp" ? "r.message.chooseTemplate" : "r.message.ownWords")).tag("")
          ForEach(choices, id: \.id) { Text($0.label).tag($0.id) }
        }
        if template.isEmpty && channel != "whatsapp" {
          if channel == "email" { TextField(reachText("r.message.subject"), text: $subject) }
          if channel == "email" {
            ReachRichEditor(words: $words, title: reachText("r.message.body"))
            ReachMedia(api: api, words: $words)
          } else { TextField(reachText("r.message.body"), text: $words, axis: .vertical).lineLimit(3...12) }
          ReachMessageNote(words: words, subject: channel == "email" ? subject : "", channel: channel)
        }
        if !keys.isEmpty {
          Section(reachText("r.setup.fields")) {
            ForEach(keys, id: \.self) { key in TextField(key, text: Binding(get: { fields[key] ?? "" },
              set: { fields[key] = $0 })) }
          }
        }
        if channel == "email", let sender = rights.endpoints.first(where: { $0.id == endpoint }) {
          ReachSignature(api: api, endpoint: sender, navigate: navigate).id(sender.id)
        }
        ReachLanguage(title: reachText("r.setup.sourceLanguage"), value: $language)
        if channel != "whatsapp" {
          Toggle(reachText("r.setup.translate"), isOn: $translate)
          hint("r.setup.translateHelp")
          Button(reachText("r.setup.translateLink")) { navigate("/comms/translation-settings") }
        }
        Toggle(reachText("r.setup.whenLater"), isOn: $later)
        if later { DatePicker(reachText("r.setup.whenAt"), selection: $date, in: Date()...) }
        Button(reachText(new ? "r.new.create" : "t.variant.save")) { Task { await save() } }.disabled(!valid)
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red)
        if !ready { Button(reachText("r.actions.retry")) { Task { await load() } } }
      }
    }.disabled(busy).interactiveDismissDisabled(busy)
    .navigationTitle(reachText(new ? "r.new.title" : "r.setup.title"))
    .toolbar { Button(reachText("r.actions.cancel")) { dismiss() }.disabled(busy) }
    .task { await load() }
  }
  @MainActor private func load() async {
    do {
      async let directory = api.get("/api/v1/comms/contact-lists")
      async let library = api.get(reachRoot + "/templates")
      (lists, templates) = try await (directory["lists"].items, library["templates"].items)
      endpoint = new ? rights.creators.first?.id ?? "" : batch["endpoint"].id
      name = batch.label
      purpose = new ? "marketing" : batch["purpose"].text
      list = new ? initialList : batch["audience"]["listId"].text
      template = batch["templateId"].text
      words = batch["body"].text
      subject = batch["subject"].text
      fields = batch["fields"].reachObject.mapValues(\.text)
      language = new ? Locale.current.language.languageCode?.identifier ?? "en" : batch["sourceLanguage"].text
      translate = batch["translate"].yes
      if let scheduled = reachDate(batch["scheduledFor"].text) { date = scheduled; later = true }
      ready = true
      error = ""
    } catch { self.error = reachRefusal(error, reachText("r.batch.loadFailed")) }
  }
  @MainActor private func save() async {
    guard valid && !busy else { return }
    busy = true
    defer { busy = false }
    var input: [String: Any] = ["name": name, "purpose": purpose, "sourceLanguage": language,
      "translate": channel != "whatsapp" && translate,
      "fields": fields.filter { keys.contains($0.key) && !$0.value.isEmpty }]
    if !list.isEmpty { input["audience"] = ["kind": "list", "listId": list] }
    if new { input["endpointId"] = endpoint } else { input["expectedRevision"] = batch["revision"].count }
    if later {
      input["scheduledFor"] = ISO8601DateFormatter().string(from: date)
    } else if !new {
      input["scheduledFor"] = NSNull()
    }
    if !template.isEmpty {
      input["templateId"] = template
    } else {
      input["body"] = reachNormalizeTokens(words)
      if channel == "email" { input["subject"] = reachNormalizeTokens(subject) }
      if !new { input["templateId"] = NSNull() }
    }
    do {
      let path = reachRoot + "/batches" + (new ? "" : "/" + batch.id)
      saved(try await api.get(path, new ? "POST" : "PATCH", input))
    } catch { self.error = reachRefusal(error, reachText(new ? "r.new.failed" : "r.errors.notSaved")) }
  }
}

func reachDate(_ timestamp: String) -> Date? {
  let format = ISO8601DateFormatter()
  format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return format.date(from: timestamp) ?? ISO8601DateFormatter().date(from: timestamp)
}
