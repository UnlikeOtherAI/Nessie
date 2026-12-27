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
    ThemedForm {
      Text(reachText("t.new.lead"))
      TextField(reachText("t.new.name"), text: $name)
      hint("t.new.nameHelp")
      ReachPurpose(value: $purpose, help: "t.new.purposeHelp.")
      ReachLanguage(title: reachText("t.new.language"), value: $language)
      hint("t.new.languageHelp")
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
          } catch { self.error = reachTemplateRefusal(error, reachText("t.new.failed")) }
        }
      }.disabled(name.isEmpty || language.isEmpty)
    }.disabled(busy).interactiveDismissDisabled(busy).navigationTitle(reachText("t.new.title"))
    .toolbar { Button(reachText("r.actions.cancel")) { dismiss() }.disabled(busy) }
  }
  private func hint(_ key: String) -> some View {
    Text(reachText(key)).font(.footnote).foregroundStyle(.secondary)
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
  private var archived: Bool { !template["archivedAt"].text.isEmpty }
  /// An archived template is read only until it is restored.
  private var writable: Bool { rights.writer && !archived }
  @State private var archiving = false
  var path: String { reachRoot + "/templates/" + id }
  var waiting: Bool { template["variants"].items.contains { $0["approvalState"].text == "submitted" } }
  var body: some View {
    ThemedList {
      if !error.isEmpty { ReachFailure(message: error) { Task { await load() } } }
      if admitted && template != .null {
        if archived { Text(reachText("t.archive.archivedNotice")).foregroundStyle(.secondary) }
        if writable {
          TextField(reachText("t.page.rename"), text: $name)
          if name != template.label {
            Button(reachText("t.variant.save")) { Task { await rename() } }.disabled(name.isEmpty || saving)
          }
        }
        Text(reachText("t.page.purposeLine." + template["purpose"].text))
        Text(reachText("t.page.writtenIn", ["language": reachLanguage(template["defaultLanguage"].text)]))
        ForEach(reachChannels, id: \.self) { channel in section(channel) }
        ReachMergeFields(api: api, template: template, writer: writable) { template = $0 }
        if rights.writer {
          if archived {
            Button(reachText("t.actions.restore")) { Task { await setArchived(false) } }.disabled(saving)
          } else {
            Button(reachText("t.actions.archive"), role: .destructive) { archiving = true }.disabled(saving)
          }
        }
      } else if error.isEmpty { ProgressView() }
    }.navigationTitle(!admitted || template.label.isEmpty ? reachText("t.page.fallbackTitle") : template.label)
    .task(id: grant) { await load() }.refreshable { await load() }
    .task(id: waiting) {
      while waiting && !Task.isCancelled {
        do { try await Task.sleep(nanoseconds: 60_000_000_000) } catch { return }
        if action == nil && name == template.label { await load() }
      }
    }
    .confirmationDialog(reachText("t.archive.title", ["name": template.label]), isPresented: $archiving,
      titleVisibility: .visible) {
      Button(reachText("t.actions.archive"), role: .destructive) { Task { await setArchived(true) } }
      Button(reachText("r.actions.cancel"), role: .cancel) {}
    } message: { Text(reachText("t.archive.body")) }
    .sheet(item: $action) { item in
      NavigationStack {
        ReachWording(api: api, template: template, rights: rights, action: item) {
          action = nil
          Task { await load() }
        }
      }.disabled(!admitted || !writable)
    }
  }
  /// Without a channel to submit through, a WhatsApp wording is only ever put into a reply.
  private func lead(_ channel: String) -> String {
    channel == "whatsapp" && rights.templateSenders.isEmpty
      ? reachText("t.grid.lead.whatsappReplies") : reachText("t.grid.lead." + channel)
  }
  @ViewBuilder private func section(_ channel: String) -> some View {
    let variants = template["variants"].items.filter { $0["channel"].text == channel }
    let waiting = variants.filter { $0["approvalState"].text == "submitted" }.count
    Section(reachText("t.grid.label", ["channel": reachText("r.channels." + channel)])) {
      Text(channel == "whatsapp" && waiting > 0 ? reachCount("t.grid.waiting", waiting)
        : lead(channel)).font(.footnote).foregroundStyle(.secondary)
      if variants.isEmpty { Text(reachText("t.list.noWording")) }
      ForEach(variants, id: \.id) { row in
        let language = row["language"].text
        let latest = !variants.contains {
          $0["language"].text == language && $0["revision"].count > row["revision"].count
        }
        DisclosureGroup {
          if !row["subject"].text.isEmpty { Text(row["subject"].text).bold() }
          if channel == "email" {
            ReachReadEmail(api: api, words: row["body"].text)
          } else { Text(row["body"].text) }
          if !row["rejectionReason"].text.isEmpty {
            Text(reachText("t.grid.rejected", ["reason": row["rejectionReason"].text]))
          }
          if !latest { Text(reachText("t.grid.stillSending")) }
          if latest && writable {
            Button(reachText("t.grid.edit")) { action = .init(kind: .edit, channel: channel, variant: row) }
            if language == template["defaultLanguage"].text {
              Button(reachText("t.grid.translate")) { action = .init(kind: .translate, channel: channel, variant: row) }
            }
            if channel == "whatsapp" && row["approvalState"].text == "draft" && !rights.templateSenders.isEmpty {
              Button(reachText("t.grid.submit")) { action = .init(kind: .submit, channel: channel, variant: row) }
            }
          }
        } label: {
          Text((Locale.current.localizedString(forIdentifier: language) ?? language) +
            " · " + reachText("t.approval." + row["approvalState"].text))
        }
      }
      if writable {
        Button(reachText("t.grid.addLanguage")) { action = .init(kind: .edit, channel: channel, variant: .null) }
      }
    }
  }
  @MainActor private func setArchived(_ value: Bool) async {
    guard !saving else { return }
    saving = true
    defer { saving = false }
    do {
      _ = try await api.get(path, "PATCH", ["archived": value])
      await load()
    } catch {
      self.error = reachTemplateRefusal(error, reachText(value ? "t.archive.failed" : "t.archive.restoreFailed"))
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
      if ReachOutboxEdit.denied(error) {
        template = .null; rights = ReachRights(); admittedGrant = nil; action = nil; name = ""
      }
      self.error = reachTemplateRefusal(error, reachText("t.page.loadFailed"))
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
    } catch { if grant == scope { self.error = reachTemplateRefusal(error, reachText("t.page.renameFailed")) } }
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
  var channels: [ChatValue] { rights.templateSenders }
  var title: String {
    switch action.kind {
    case .edit: return reachText("t.grid.label", ["channel": reachText("r.channels." + action.channel)])
    case .translate: return reachText("t.translate.title", ["language": reachLanguage(action.variant["language"].text)])
    case .submit: return reachText("t.submit.title", ["language": reachLanguage(action.variant["language"].text)])
    }
  }
  var valid: Bool {
    switch action.kind {
    case .edit: return !language.isEmpty && !words.isEmpty && (action.channel != "email" || !subject.isEmpty)
      && reachMessageFits(words, subject: subject, channel: action.channel)
      && (!action.variant.id.isEmpty || !hasLanguage)
    case .translate: return !language.isEmpty && !hasLanguage
    case .submit: return !endpoint.isEmpty
    }
  }
  var hasLanguage: Bool { template["variants"].items.contains {
    $0["channel"].text == action.channel && $0["language"].text.caseInsensitiveCompare(language) == .orderedSame
  } }
  var body: some View {
    ThemedForm {
      switch action.kind {
      case .edit:
        Text(reachText("t.variant.lead", ["channel": reachText("r.channels." + action.channel)]))
        if action.channel == "whatsapp" && !action.variant.id.isEmpty
          && action.variant["approvalState"].text != "draft" {
          Text(reachText("t.variant.newRevision"))
        }
        if action.variant["approvalState"].text == "rejected" && !action.variant["rejectionReason"].text.isEmpty {
          Text(reachText("t.variant.rejectedBecause", ["reason": action.variant["rejectionReason"].text]))
        }
        ReachLanguage(title: reachText("t.variant.language"), value: $language).disabled(!action.variant.id.isEmpty)
        if action.channel == "email" { TextField(reachText("t.variant.subject"), text: $subject) }
        if action.channel == "email" {
          ReachRichEditor(words: $words, title: reachText("t.variant.body"))
          ReachMedia(api: api, words: $words)
        } else {
          TextField(reachText("t.variant.body"), text: $words, axis: .vertical).lineLimit(3...12)
        }
        ReachMessageNote(words: words, subject: action.channel == "email" ? subject : "", channel: action.channel)
        if action.channel == "sms" { Text(inboxSmsEstimate(words)).font(.caption).foregroundStyle(.secondary) }
        let keys = ["first_name", "name"] + template["mergeFields"].items.map { $0["key"].text }
        Text(reachText("t.variant.fieldsHelp", ["fields": keys.map { "{{" + $0 + "}}" }.joined(separator: ", ")]))
          .font(.footnote)
      case .translate:
        Text(reachText("t.translate.lead", ["channel": reachText("r.channels." + action.channel),
          "language": Locale.current.localizedString(forIdentifier: action.variant["language"].text)
            ?? action.variant["language"].text]))
        source
        ReachLanguage(title: reachText("t.translate.into"), value: $language)
      case .submit:
        source
        Text(reachText("t.submit.lead"))
        if channels.isEmpty { Text(reachText("t.submit.noChannel")) }
        Picker(reachText("t.submit.channel"), selection: $endpoint) {
          ForEach(channels, id: \.id) { Text($0.label + " · " + $0["address"].text).tag($0.id) }
        }
        Text(reachText("t.submit.channelHelp")).font(.footnote)
        Picker(reachText("t.submit.category"), selection: $category) {
          ForEach(["utility", "marketing", "authentication"], id: \.self) {
            Text(reachText("t.submit.categories." + $0)).tag($0)
          }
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
  @ViewBuilder private var source: some View {
    if action.channel == "email" {
      ReachReadEmail(api: api, words: action.variant["body"].text)
    } else {
      Text(action.variant["body"].text)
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
        var fields = ["channel": action.channel, "language": language, "body": reachNormalizeTokens(words)]
        if action.channel == "email" { fields["subject"] = reachNormalizeTokens(subject) }
        try await api.get(path, "PUT", fields)
      case .translate: try await api.get(path + "/translate", "POST", ["channel": action.channel, "language": language])
      case .submit: try await api.get(path + "/" + action.variant.id + "/submit", "POST",
        ["category": category, "endpointId": endpoint])
      }
      saved()
    } catch {
      let fallback = action.kind == .edit ? "t.variant.failed"
        : action.kind == .translate ? "t.translate.failed" : "t.submit.failed"
      self.error = reachTemplateRefusal(error, reachText(fallback))
    }
  }
}
