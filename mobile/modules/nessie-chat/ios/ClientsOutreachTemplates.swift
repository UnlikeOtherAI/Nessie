import SwiftUI

struct ReachTemplateCreate: View {
  let api: ChatAPI
  let saved: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var purpose = "marketing"
  @State private var language = Locale.current.language.languageCode?.identifier ?? "en"
  @State private var busy = false
  @State private var error = ""
  var body: some View {
    Form {
      TextField(reachText("t.new.name"), text: $name)
      ReachPurpose(value: $purpose)
      ReachLanguage(title: reachText("t.new.language"), value: $language)
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
      Button(reachText("t.new.create")) {
        Task {
          guard !busy else { return }
          busy = true
          defer { busy = false }
          do {
            let result = try await api.get(reachRoot + "/templates", "POST",
              ["name": name, "purpose": purpose, "defaultLanguage": language])
            saved(result["template"].id)
          } catch { self.error = error.localizedDescription }
        }
      }.disabled(name.isEmpty || language.isEmpty)
    }.disabled(busy).interactiveDismissDisabled(busy).navigationTitle(reachText("t.new.title"))
    .toolbar { Button(reachText("r.actions.cancel")) { dismiss() }.disabled(busy) }
  }
}

private struct WordingAction: Identifiable {
  enum Kind { case edit, translate, submit }
  let id = UUID()
  let kind: Kind
  let channel: String
  let variant: ChatValue
}

struct ReachTemplate: View {
  @ObservedObject var api: ChatAPI
  let id: String
  @State private var template = ChatValue.null
  @State private var rights = ReachRights()
  @State private var name = ""
  @State private var action: WordingAction?
  @State private var error = ""
  @State private var saving = false
  @State private var request = UUID()
  @State private var admittedGrant: ClientsGrant?
  private var grant: ClientsGrant { ClientsGrant(api) }
  private var admitted: Bool { admittedGrant == grant && api.isActive }
  var path: String { reachRoot + "/templates/" + id }
  var waiting: Bool { template["variants"].items.contains { $0["approvalState"].text == "submitted" } }
  var body: some View {
    List {
      if !error.isEmpty { ReachFailure(message: error) { Task { await load() } } }
      if admitted && template != .null {
        if rights.writer {
          TextField(reachText("t.page.rename"), text: $name)
          if name != template.label {
            Button(reachText("t.variant.save")) { Task { await rename() } }.disabled(name.isEmpty || saving)
          }
        }
        Text(reachText("t.page.purposeLine." + template["purpose"].text))
        Text(reachText("t.page.writtenIn", ["language": template["defaultLanguage"].text]))
        ForEach(reachChannels, id: \.self) { channel in section(channel) }
        ReachMergeFields(api: api, template: template, writer: rights.writer) { template = $0 }
      } else if error.isEmpty { ProgressView() }
    }.navigationTitle(!admitted || template.label.isEmpty ? reachText("t.page.fallbackTitle") : template.label)
    .task(id: grant) { await load() }.refreshable { await load() }
    .task(id: waiting) {
      while waiting && !Task.isCancelled {
        do { try await Task.sleep(nanoseconds: 60_000_000_000) } catch { return }
        if action == nil && name == template.label { await load() }
      }
    }
    .sheet(item: $action) { item in
      NavigationStack {
        ReachWording(api: api, template: template, rights: rights, action: item) {
          action = nil
          Task { await load() }
        }
      }.disabled(!admitted || !rights.writer)
    }
  }
  @ViewBuilder private func section(_ channel: String) -> some View {
    let variants = template["variants"].items.filter { $0["channel"].text == channel }
    Section(reachText("t.grid.label", ["channel": reachText("r.channels." + channel)])) {
      if variants.isEmpty { Text(reachText("t.list.noWording")) }
      ForEach(variants, id: \.id) { row in
        let language = row["language"].text
        let latest = !variants.contains { $0["language"].text == language && $0["revision"].count > row["revision"].count }
        DisclosureGroup {
          if !row["subject"].text.isEmpty { Text(row["subject"].text).bold() }
          if channel == "email" { ReachReadEmail(api: api, words: row["body"].text) }
          else { Text(row["body"].text) }
          if !row["rejectionReason"].text.isEmpty { Text(reachText("t.grid.rejected", ["reason": row["rejectionReason"].text])) }
          if !latest { Text(reachText("t.grid.stillSending")) }
          if latest && rights.writer {
            Button(reachText("t.grid.edit")) { action = .init(kind: .edit, channel: channel, variant: row) }
            if language == template["defaultLanguage"].text {
              Button(reachText("t.grid.translate")) { action = .init(kind: .translate, channel: channel, variant: row) }
            }
            if channel == "whatsapp" && row["approvalState"].text == "draft" {
              Button(reachText("t.grid.submit")) { action = .init(kind: .submit, channel: channel, variant: row) }
            }
          }
        } label: {
          Text((Locale.current.localizedString(forIdentifier: language) ?? language) +
            " · " + reachText("t.approval." + row["approvalState"].text))
        }
      }
      if rights.writer {
        Button(reachText("t.grid.addLanguage")) { action = .init(kind: .edit, channel: channel, variant: .null) }
      }
    }
  }
  @MainActor private func load() async {
    let scope = grant
    let read = UUID()
    request = read
    do {
      async let access = ReachRights.read(api)
      async let detail = api.get(path)
      let (current, permissions) = try await (detail["template"], access)
      guard request == read, !Task.isCancelled, grant == scope, api.isActive else { return }
      if name == template.label || !permissions.writer { name = current.label }
      template = current
      rights = permissions
      admittedGrant = scope
      error = ""
    } catch {
      guard request == read, !Task.isCancelled, grant == scope else { return }
      if ReachOutboxEdit.denied(error) { template = .null; rights = ReachRights(); admittedGrant = nil; action = nil; name = "" }
      self.error = error.localizedDescription
    }
  }
  @MainActor private func rename() async {
    guard admitted && rights.writer && !saving else { return }
    let scope = grant
    saving = true
    defer { saving = false }
    do {
      let next = try await api.get(path, "PATCH", ["name": name])["template"]
      if grant == scope && admitted { template = next; name = template.label; error = "" }
    } catch { if grant == scope { self.error = error.localizedDescription } }
  }
}

private struct ReachWording: View {
  let api: ChatAPI
  let template: ChatValue
  let rights: ReachRights
  let action: WordingAction
  let saved: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var language = ""
  @State private var subject = ""
  @State private var words = ""
  @State private var category = "utility"
  @State private var endpoint = ""
  @State private var busy = false
  @State private var error = ""
  var channels: [ChatValue] { rights.endpoints.filter {
    $0["provider"].text == "whatsapp" && $0["status"].text == "active" && $0["whatsAppTemplateSender"] != .flag(false)
      && (rights.admin || $0["canManage"].yes)
  } }
  var title: String {
    switch action.kind {
    case .edit: return reachText("t.grid.label", ["channel": reachText("r.channels." + action.channel)])
    case .translate: return reachText("t.translate.title", ["language": action.variant["language"].text])
    case .submit: return reachText("t.submit.title", ["language": action.variant["language"].text])
    }
  }
  var valid: Bool {
    switch action.kind {
    case .edit: return !language.isEmpty && !words.isEmpty && (action.channel != "email" || !subject.isEmpty)
      && (!action.variant.id.isEmpty || !hasLanguage)
    case .translate: return !language.isEmpty && !hasLanguage
    case .submit: return !endpoint.isEmpty
    }
  }
  var hasLanguage: Bool { template["variants"].items.contains {
    $0["channel"].text == action.channel && $0["language"].text.caseInsensitiveCompare(language) == .orderedSame
  } }
  var body: some View {
    Form {
      switch action.kind {
      case .edit:
        ReachLanguage(title: reachText("t.variant.language"), value: $language).disabled(!action.variant.id.isEmpty)
        if action.channel == "email" { TextField(reachText("t.variant.subject"), text: $subject) }
        if action.channel == "email" {
          ReachRichEditor(words: $words, title: reachText("t.variant.body"))
          ReachMedia(api: api, words: $words)
        } else { TextField(reachText("t.variant.body"), text: $words, axis: .vertical).lineLimit(3...12) }
        let keys = ["first_name", "name"] + template["mergeFields"].items.map { $0["key"].text }
        Text(reachText("t.variant.fieldsHelp", ["fields": keys.map { "{{" + $0 + "}}" }.joined(separator: ", ")]))
          .font(.footnote)
      case .translate:
        Text(action.variant["body"].text)
        ReachLanguage(title: reachText("t.translate.into"), value: $language)
      case .submit:
        Text(action.variant["body"].text)
        Text(reachText("t.submit.lead"))
        if channels.isEmpty { Text(reachText("t.submit.noChannel")) }
        Picker(reachText("t.submit.channel"), selection: $endpoint) {
          ForEach(channels, id: \.id) { Text($0.label + " · " + $0["address"].text).tag($0.id) }
        }
        Picker(reachText("t.submit.category"), selection: $category) {
          ForEach(["utility", "marketing", "authentication"], id: \.self) { Text(reachText("t.submit.categories." + $0)).tag($0) }
        }
        Text(reachText("t.submit.categoryHelp." + category)).font(.footnote)
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
      Button(reachText(action.kind == .edit ? "t.variant.save" :
        action.kind == .translate ? "t.translate.go" : "t.submit.send")) { Task { await save() } }.disabled(!valid)
    }.disabled(busy).interactiveDismissDisabled(busy).navigationTitle(title)
    .toolbar { Button(reachText("r.actions.cancel")) { dismiss() }.disabled(busy) }
    .onAppear {
      language = action.kind == .translate ? "" : action.variant["language"].text
      if action.kind == .edit && action.variant == .null && !template["variants"].items.contains(where: {
        $0["channel"].text == action.channel && $0["language"].text == template["defaultLanguage"].text
      }) { language = template["defaultLanguage"].text }
      words = action.variant["body"].text; subject = action.variant["subject"].text
      category = template["purpose"].text == "marketing" ? "marketing" : "utility"
      endpoint = channels.first?.id ?? ""
    }
  }
  @MainActor private func save() async {
    guard valid && !busy && rights.writer else { return }
    busy = true
    defer { busy = false }
    let path = reachRoot + "/templates/" + template.id + "/variants"
    do {
      switch action.kind {
      case .edit:
        var fields = ["channel": action.channel, "language": language, "body": words]
        if action.channel == "email" { fields["subject"] = subject }
        try await api.get(path, "PUT", fields)
      case .translate: try await api.get(path + "/translate", "POST", ["channel": action.channel, "language": language])
      case .submit: try await api.get(path + "/" + action.variant.id + "/submit", "POST",
        ["category": category, "endpointId": endpoint])
      }
      saved()
    } catch { self.error = error.localizedDescription }
  }
}
