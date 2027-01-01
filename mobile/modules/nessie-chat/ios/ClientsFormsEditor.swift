import SwiftUI

struct ClientsFormsEditor: View {
  let api: ChatAPI
  let form: ChatValue
  let navigate: (String) -> Void
  let patchForm: ([String: Any]) async throws -> Void
  @State private var lists: [ChatValue] = []
  @State private var senders: [ChatValue] = []
  @State private var properties: [ChatValue] = []
  @State private var provider: Bool?
  @State private var protectionProblem: String?
  @State private var protectionAttempt = 0
  @State private var ready = false
  @State private var loadProblem: String?
  @State private var problem: String?
  @State private var busy = false
  @State private var preview = false

  var body: some View {
    if let loadProblem {
      ClientsFormsProblem(message: loadProblem) { Task { await load() } }
    } else if !ready {
      ProgressView(formsText("setup.loading")).task { await load() }
    } else {
      Group {
        destination
        Section(formsText("setup.words.title")) {
          textRow("name", "rename.label", 120)
          textRow("title", "setup.words.heading", 120)
          textRow("description", "setup.words.description", 500)
          textRow("buttonLabel", "setup.words.button", 40)
          textRow("successMessage", "setup.words.success", 300)
        }
        ClientsFormsFields(fields: form["fields"].items, language: form["language"].text,
          properties: properties, save: { try await save(["fields": $0]) })
        appearance
        if let problem { Text(problem).foregroundStyle(.red) }
        Section {
          Button(formsText("preview.title")) { preview = true }
            .sheet(isPresented: $preview) {
              NavigationStack {
                ThemedList { ClientsFormsPublication(api: api, form: form, previewOnly: true, navigate: navigate) }
                  .navigationTitle(formsText("preview.title"))
                  .toolbar { Button(formsText("close")) { preview = false } }
              }
            }
        }
      }.disabled(busy)
    }
  }

  private var destination: some View {
    Section {
      Picker(formsText("setup.list.title"), selection: selection("listId")) {
        if form["listId"] == .null { Text(formsText("setup.list.none")).tag("") }
        ForEach(lists.filter { $0["consentRequired"].yes }, id: \.id) { Text($0.label).tag($0.id) }
      }
      if senders.isEmpty {
        Button(formsText("setup.notify.none")) { navigate("/admin/email-addresses") }
      } else {
        Picker(formsText("setup.notify.title"), selection: Binding(
          get: { form["notify"]["connectionId"].text },
          set: { mutate(["notifyConnectionId": $0.isEmpty ? NSNull() as Any : $0]) }
        )) {
          Text(formsText("setup.notify.choose")).tag("")
          ForEach(senders, id: \.self) { Text(clientsSenderLabel($0)).tag($0["connectionId"].text) }
        }
      }
      Toggle(formsText("setup.channel.title"), isOn: toggle("channel"))
      Picker(formsText("setup.language.title"), selection: selection("language")) {
        ForEach(formsLanguages, id: \.self) { Text(formsLanguageName($0)).tag($0) }
      }
    } header: { Text(formsText("setup.where.title")) }
  }

  @ViewBuilder private var appearance: some View {
    Section(formsText("look.title")) {
      Picker(formsText("look.style"), selection: selection("style")) {
        ForEach(["classic", "horizontal", "unstyled"], id: \.self) { Text(formsText("look.styles." + $0 + ".label")).tag($0) }
      }
      Text(formsText("look.styles." + form["style"].text + ".help")).font(.footnote).foregroundStyle(.secondary)
    }
    Section(formsText("protection.title")) {
      if let provider {
        if provider { Toggle(formsText("protection.challenge"), isOn: toggle("challenge")) }
        else { Button(formsText("protection.noProvider")) { navigate("/comms/newsletter?tab=settings") } }
      } else if let protectionProblem {
        ClientsFormsProblem(message: protectionProblem) { protectionAttempt += 1 }
      } else { ProgressView(formsText("setup.loading")) }
    }.task(id: protectionAttempt) { await loadProtection() }
    Section {
      Toggle(formsText("location.record"), isOn: toggle("recordLocation"))
    } header: { Text(formsText("location.title")) } footer: { Text(formsText("location.recordHelp")) }
    Section {
      Toggle(formsText("location.ipAddress"), isOn: toggle("recordIpAddress"))
    } footer: { Text(formsText("location.ipAddressHelp") + " " + formsText("location.help")) }
    Section {
      if !form["redirectUrl"].text.isEmpty {
        Button(formsText("setup.after.page")) { mutate(["redirectUrl": NSNull()]) }
      } else { Text(formsText("setup.after.page")) }
      textRow("redirectUrl", "setup.after.redirect", 2000)
    } header: { Text(formsText("setup.after.title")) } footer: { Text(formsText("setup.after.help")) }
  }

  private func textRow(_ key: String, _ label: String, _ limit: Int) -> some View {
    ClientsFormsTextRow(title: formsText(label), value: form[key].text, limit: limit,
      required: ["name", "title", "buttonLabel"].contains(key)) { value in
      let patchValue: Any = key == "redirectUrl" && value.isEmpty ? NSNull() as Any : value
      try await save([key: patchValue])
    }
  }
  private func selection(_ key: String) -> Binding<String> {
    Binding(get: { form[key].text }, set: { mutate([key: $0]) })
  }
  private func toggle(_ key: String) -> Binding<Bool> {
    Binding(get: { form[key].yes }, set: { mutate([key: $0]) })
  }
  private func mutate(_ patch: [String: Any]) {
    Task {
      do { try await save(patch) } catch { problem = formsRefusal(error) }
    }
  }
  private func save(_ patch: [String: Any]) async throws {
    guard !busy else { throw CancellationError() }
    busy = true
    problem = nil
    defer { busy = false }
    try await patchForm(patch)
  }
  private func loadProtection() async {
    guard provider == nil else { return }
    protectionProblem = nil
    do {
      let challenge = try await clientsFormsChallenge(api)
      try Task.checkCancellation()
      provider = challenge != .null
    } catch { if !Task.isCancelled { protectionProblem = formsRefusal(error, formsText("loadFailedOne")) } }
  }
  private func load() async {
    do {
      async let listData = api.get("/api/v1/comms/contact-lists")
      async let senderData = api.get("/api/v1/comms/newsletter/senders")
      async let propertyData = api.get("/api/v1/comms/newsletter/forms/properties")
      let support = try await (listData, senderData, propertyData)
      try Task.checkCancellation()
      lists = support.0["lists"].items
      senders = support.1["senders"].items
      properties = support.2["properties"].items
      loadProblem = nil
      ready = true
    } catch { if !Task.isCancelled { loadProblem = formsRefusal(error, formsText("loadFailedOne")) } }
  }
}

private struct ClientsFormsTextRow: View {
  let title: String
  let value: String
  let limit: Int
  let required: Bool
  let save: (String) async throws -> Void
  @State private var editing = false

  var body: some View {
    Button { editing = true } label: {
      LabeledContent(title) { Text(value).lineLimit(2) }
    }
    .sheet(isPresented: $editing) {
      ClientsFormsTextEditor(title: title, initial: value, limit: limit, required: required, save: save)
    }
  }
}

private struct ClientsFormsTextEditor: View {
  let title: String
  let limit: Int
  let required: Bool
  let save: (String) async throws -> Void
  @State private var value: String
  @State private var busy = false
  @State private var problem: String?
  @Environment(\.dismiss) private var dismiss

  init(title: String, initial: String, limit: Int, required: Bool, save: @escaping (String) async throws -> Void) {
    self.title = title
    self.limit = limit
    self.required = required
    self.save = save
    _value = State(initialValue: initial)
  }
  var body: some View {
    NavigationStack {
      ThemedForm {
        TextField(title, text: $value, axis: .vertical)
        if let problem { Text(problem).foregroundStyle(.red) }
      }
      .navigationTitle(title)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button(formsText("actions.cancel")) { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(formsText("save")) {
            Task {
              guard !busy else { return }
              busy = true
              defer { busy = false }
              do { try await save(trimmed); dismiss() } catch { problem = formsRefusal(error) }
            }
          }.disabled((required && trimmed.isEmpty) || trimmed.utf16.count > limit)
        }
      }
    }.disabled(busy).interactiveDismissDisabled(busy)
  }
  private var trimmed: String { value.trimmingCharacters(in: .whitespacesAndNewlines) }
}
