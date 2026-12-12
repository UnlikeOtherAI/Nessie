import SwiftUI

struct CreateTicketFromMailSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss

  let api: ChatAPI
  let accountRef: ChatPath.MailAccountRouteRef
  let threadID: String
  let folder: String?
  let defaultTitle: String
  let hasAttachments: Bool
  let isPersonalMailbox: Bool
  let onCreated: (String) -> Void

  @State private var projects: [ChatValue] = []
  @State private var selectedProjectID = ""
  @State private var title: String
  @State private var description = ""
  @State private var includeAttachments = true
  @State private var loading = true
  @State private var saving = false
  @State private var confirmSharedProject = false
  @State private var error: String?

  init(
    api: ChatAPI,
    accountRef: ChatPath.MailAccountRouteRef,
    threadID: String,
    folder: String?,
    defaultTitle: String,
    hasAttachments: Bool,
    isPersonalMailbox: Bool,
    onCreated: @escaping (String) -> Void
  ) {
    self.api = api
    self.accountRef = accountRef
    self.threadID = threadID
    self.folder = folder
    self.defaultTitle = defaultTitle
    self.hasAttachments = hasAttachments
    self.isPersonalMailbox = isPersonalMailbox
    self.onCreated = onCreated
    _title = State(initialValue: defaultTitle)
    _includeAttachments = State(initialValue: hasAttachments)
  }

  var body: some View {
    NavigationStack {
      Form {
        Section(L("Project")) {
          if loading {
            ProgressView().listRowBackground(palette.surface)
          } else if projects.isEmpty {
            Text(L("No projects available"))
              .foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else {
            Picker(L("Project"), selection: $selectedProjectID) {
              ForEach(projects, id: \.id) { project in
                Text(project.label).tag(project.id)
              }
            }
            .listRowBackground(palette.surface)
          }
        }

        Section(L("Ticket")) {
          TextField(L("Title"), text: $title)
            .listRowBackground(palette.surface)
          TextField(L("Notes (optional)"), text: $description, axis: .vertical)
            .lineLimit(3...6)
            .listRowBackground(palette.surface)
          if hasAttachments {
            Toggle(L("Include attachments"), isOn: $includeAttachments)
              .listRowBackground(palette.surface)
          }
        }

        if isPersonalMailbox {
          Section {
            Label {
              Text(L("This thread is in an Only you mailbox. Project members will be able to read the ticket summary."))
                .font(.caption)
                .foregroundStyle(palette.warning)
            } icon: {
              Image(systemName: "lock.open.trianglebadge.exclamationmark")
                .foregroundStyle(palette.warning)
            }
            .listRowBackground(palette.surface)
          }
        }

        if let error {
          Section {
            Text(error)
              .font(.caption)
              .foregroundStyle(palette.danger)
              .listRowBackground(palette.surface)
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .navigationTitle(L("Create Project Ticket"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(L("Create")) { Task { await submit(confirmShared: false) } }
            .disabled(saving || selectedProjectID.isEmpty || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .task { await loadProjects() }
      .alert(L("Create shared project ticket?"), isPresented: $confirmSharedProject) {
        Button(L("Create ticket")) {
          Task { await submit(confirmShared: true) }
        }
        Button(L("Cancel"), role: .cancel) {}
      } message: {
        Text(L("This email comes from an Only you mailbox. Confirm before copying details into a shared project."))
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }

  private func loadProjects() async {
    loading = true
    defer { loading = false }
    do {
      projects = try await api.get("/api/v1/tasks/projects").items
      if selectedProjectID.isEmpty, let first = projects.first {
        selectedProjectID = first.id
      }
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func submit(confirmShared: Bool) async {
    guard !saving, !selectedProjectID.isEmpty else { return }
    saving = true
    error = nil
    defer { saving = false }

    let src = encoded(accountRef.source)
    let acc = encoded(accountRef.accountID)
    let th = encoded(threadID)
    var body: [String: Any] = [
      "projectId": selectedProjectID,
      "includeAttachments": includeAttachments,
    ]
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedTitle.isEmpty { body["title"] = String(trimmedTitle.prefix(300)) }
    let trimmedDesc = description.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedDesc.isEmpty { body["description"] = String(trimmedDesc.prefix(20_000)) }
    if let folder, !folder.isEmpty { body["folder"] = folder }
    if confirmShared { body["confirmSharedProject"] = true }

    do {
      let res = try await api.get("/api/v1/comms/mail/accounts/\(src)/\(acc)/threads/\(th)/create-ticket", "POST", body)
      onCreated(res["title"].text.isEmpty ? trimmedTitle : res["title"].text)
      dismiss()
    } catch let failure as ChatFailure where failure.status == 409 && failure.code == "CONFIRM_SHARED_PROJECT_REQUIRED" {
      confirmSharedProject = true
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func encoded(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? value
  }
}

struct SendToFinanceSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss

  let api: ChatAPI
  let accountRef: ChatPath.MailAccountRouteRef
  let threadID: String
  let folder: String?
  let messageID: String
  let attachment: MailAttachmentItem
  let isPersonalMailbox: Bool
  let onSent: (String) -> Void

  @State private var note = ""
  @State private var amount = ""
  @State private var sending = false
  @State private var confirmSharedFinance = false
  @State private var error: String?

  var body: some View {
    NavigationStack {
      Form {
        Section(L("Receipt or invoice")) {
          LabeledContent(L("Attachment"), value: attachment.filename)
            .listRowBackground(palette.surface)
          LabeledContent(L("Size"), value: MailDateFormatting.byteCount(attachment.sizeBytes))
            .listRowBackground(palette.surface)
          TextField(L("Amount (optional)"), text: $amount)
            .keyboardType(.decimalPad)
            .listRowBackground(palette.surface)
          TextField(L("Label or note (optional)"), text: $note)
            .listRowBackground(palette.surface)
        }

        if isPersonalMailbox {
          Section {
            Label {
              Text(L("This file is in an Only you mailbox. Sending it to Finance shares it with team Finance members."))
                .font(.caption)
                .foregroundStyle(palette.warning)
            } icon: {
              Image(systemName: "lock.open.trianglebadge.exclamationmark")
                .foregroundStyle(palette.warning)
            }
            .listRowBackground(palette.surface)
          }
        }

        if let error {
          Section {
            Text(error)
              .font(.caption)
              .foregroundStyle(palette.danger)
              .listRowBackground(palette.surface)
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .navigationTitle(L("Send to Finance"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(L("Send")) { Task { await submit(confirmShared: false) } }
            .disabled(sending)
        }
      }
      .alert(L("Send personal file to Finance?"), isPresented: $confirmSharedFinance) {
        Button(L("Send to Finance")) {
          Task { await submit(confirmShared: true) }
        }
        Button(L("Cancel"), role: .cancel) {}
      } message: {
        Text(L("This attachment is from an Only you mailbox. Confirm before sending it to team Finance."))
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }

  private func submit(confirmShared: Bool) async {
    guard !sending else { return }
    sending = true
    error = nil
    defer { sending = false }

    let src = encoded(accountRef.source)
    let acc = encoded(accountRef.accountID)
    let th = encoded(threadID)
    var body: [String: Any] = [
      "messageId": messageID,
      "attachmentIndex": attachment.index,
    ]
    let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedNote.isEmpty { body["note"] = String(trimmedNote.prefix(1000)) }
    let trimmedAmount = amount.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedAmount.isEmpty { body["amount"] = String(trimmedAmount.prefix(40)) }
    if let folder, !folder.isEmpty { body["folder"] = folder }
    if confirmShared { body["confirmSharedFinance"] = true }

    do {
      let res = try await api.get("/api/v1/comms/mail/accounts/\(src)/\(acc)/threads/\(th)/send-to-finance", "POST", body)
      onSent(res["path"].text)
      dismiss()
    } catch let failure as ChatFailure where failure.status == 409 && failure.code == "CONFIRM_SHARED_FINANCE_REQUIRED" {
      confirmSharedFinance = true
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func encoded(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? value
  }
}

struct ShareMailInChannelSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss

  let api: ChatAPI
  let accountRef: ChatPath.MailAccountRouteRef
  let threadID: String
  let folder: String?
  let subject: String
  let isPersonalMailbox: Bool
  let onShared: (String) -> Void

  @State private var channels: [ChatValue] = []
  @State private var selectedChannelID = ""
  @State private var query = ""
  @State private var note = ""
  @State private var includeExcerpt = false
  @State private var loading = true
  @State private var sharing = false
  @State private var confirmSharedChannel = false
  @State private var error: String?

  init(
    api: ChatAPI,
    accountRef: ChatPath.MailAccountRouteRef,
    threadID: String,
    folder: String?,
    subject: String,
    isPersonalMailbox: Bool,
    onShared: @escaping (String) -> Void
  ) {
    self.api = api
    self.accountRef = accountRef
    self.threadID = threadID
    self.folder = folder
    self.subject = subject
    self.isPersonalMailbox = isPersonalMailbox
    self.onShared = onShared
    _includeExcerpt = State(initialValue: !isPersonalMailbox)
  }

  private var filteredChannels: [ChatValue] {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return channels.filter { ch in
      ch["systemChannelType"].text != "client_channel"
        && (trimmed.isEmpty || ch.label.localizedCaseInsensitiveContains(trimmed))
    }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section(L("Message")) {
          TextField(L("Add a note (optional)"), text: $note, axis: .vertical)
            .lineLimit(2...4)
            .listRowBackground(palette.surface)
          Toggle(L("Include email excerpt"), isOn: $includeExcerpt)
            .listRowBackground(palette.surface)
        }

        if isPersonalMailbox {
          Section {
            Label {
              Text(includeExcerpt
                ? L("Sharing an excerpt copies text from an Only you mailbox into the selected channel.")
                : L("Without an excerpt, only a doorway link gated by mailbox access is posted."))
                .font(.caption)
                .foregroundStyle(includeExcerpt ? palette.warning : palette.textMuted)
            } icon: {
              Image(systemName: includeExcerpt ? "lock.open.trianglebadge.exclamationmark" : "lock")
                .foregroundStyle(includeExcerpt ? palette.warning : palette.textMuted)
            }
            .listRowBackground(palette.surface)
          }
        }

        Section(L("Channel")) {
          TextField(L("Search channels"), text: $query)
            .listRowBackground(palette.surface)
          if loading {
            ProgressView().listRowBackground(palette.surface)
          } else {
            ForEach(filteredChannels, id: \.id) { channel in
              Button {
                selectedChannelID = channel.id
              } label: {
                HStack {
                  Image(systemName: channel["visibility"].text == "private" ? "lock" : "number")
                    .foregroundStyle(palette.textMuted)
                  Text(channel.label)
                    .foregroundStyle(palette.text)
                  Spacer()
                  if selectedChannelID == channel.id {
                    Image(systemName: "checkmark").foregroundStyle(palette.contentAccent)
                  }
                }
              }
              .listRowBackground(palette.surface)
            }
          }
        }

        if let error {
          Section {
            Text(error)
              .font(.caption)
              .foregroundStyle(palette.danger)
              .listRowBackground(palette.surface)
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .navigationTitle(L("Share in Channel"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(L("Share")) { Task { await submit(confirmShared: false) } }
            .disabled(sharing || selectedChannelID.isEmpty)
        }
      }
      .task { await loadChannels() }
      .alert(L("Share excerpt from personal mailbox?"), isPresented: $confirmSharedChannel) {
        Button(L("Share in Channel")) {
          Task { await submit(confirmShared: true) }
        }
        Button(L("Cancel"), role: .cancel) {}
      } message: {
        Text(L("This excerpt is from an Only you mailbox. Confirm before posting it to a shared channel."))
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }

  private func loadChannels() async {
    loading = true
    defer { loading = false }
    do {
      channels = try await api.get("/api/v1/messaging/channels").items.filter { $0["systemChannelType"].text != "client_channel" }
      if selectedChannelID.isEmpty, let first = channels.first {
        selectedChannelID = first.id
      }
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func submit(confirmShared: Bool) async {
    guard !sharing, !selectedChannelID.isEmpty else { return }
    sharing = true
    error = nil
    defer { sharing = false }

    let src = encoded(accountRef.source)
    let acc = encoded(accountRef.accountID)
    let th = encoded(threadID)
    var body: [String: Any] = [
      "channelId": selectedChannelID,
      "includeExcerpt": includeExcerpt,
    ]
    let trimmedNote = note.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedNote.isEmpty { body["note"] = String(trimmedNote.prefix(2000)) }
    if let folder, !folder.isEmpty { body["folder"] = folder }
    if confirmShared { body["confirmSharedChannel"] = true }

    do {
      let res = try await api.get("/api/v1/comms/mail/accounts/\(src)/\(acc)/threads/\(th)/share-channel", "POST", body)
      onShared(res["path"].text)
      dismiss()
    } catch let failure as ChatFailure where failure.status == 409 && failure.code == "CONFIRM_SHARED_CHANNEL_REQUIRED" {
      confirmSharedChannel = true
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func encoded(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? value
  }
}

struct AskMailAgentSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss

  let api: ChatAPI
  let accountRef: ChatPath.MailAccountRouteRef
  let threadID: String
  let folder: String?
  let subject: String
  let isPersonalMailbox: Bool
  let onOpenConversation: (String) -> Void

  @State private var personalAssistantAgent: ChatValue = .null
  @State private var personalAssistantChannelID = ""
  @State private var agents: [ChatValue] = []
  @State private var selectedAgentID = ""
  @State private var prompt = ""
  @State private var loading = true
  @State private var sending = false
  @State private var confirmSharedAgent = false
  @State private var error: String?

  private var starterPrompts: [String] {
    [
      L("Summarize thread"),
      L("Draft a reply"),
      L("Create ticket"),
      L("Save attachments to Docs"),
    ]
  }

  private var selectedIsPersonalAssistant: Bool {
    !personalAssistantAgent.id.isEmpty && selectedAgentID == personalAssistantAgent.id
  }

  var body: some View {
    NavigationStack {
      Form {
        Section(L("Agent")) {
          if loading {
            ProgressView().listRowBackground(palette.surface)
          } else {
            Picker(L("Agent"), selection: $selectedAgentID) {
              if !personalAssistantAgent.id.isEmpty {
                Text(L("Personal Assistant")).tag(personalAssistantAgent.id)
              }
              ForEach(agents.filter { $0.id != personalAssistantAgent.id }, id: \.id) { agent in
                Text(agent.label).tag(agent.id)
              }
            }
            .listRowBackground(palette.surface)
          }
        }

        Section(L("Starter prompts")) {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
              ForEach(starterPrompts, id: \.self) { chip in
                Button {
                  prompt = chip
                } label: {
                  Text(chip)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(palette.text)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background(palette.controlSurface, in: Capsule())
                }
                .buttonStyle(.plain)
              }
            }
            .padding(.vertical, 4)
          }
          .listRowBackground(palette.surface)

          TextField(L("Ask about this email thread"), text: $prompt, axis: .vertical)
            .lineLimit(3...6)
            .listRowBackground(palette.surface)
        }

        if isPersonalMailbox && !selectedIsPersonalAssistant {
          Section {
            Label {
              Text(L("This email is in an Only you mailbox. Confirm before referencing it with a shared team agent."))
                .font(.caption)
                .foregroundStyle(palette.warning)
            } icon: {
              Image(systemName: "lock.open.trianglebadge.exclamationmark")
                .foregroundStyle(palette.warning)
            }
            .listRowBackground(palette.surface)
          }
        }

        if let error {
          Section {
            Text(error)
              .font(.caption)
              .foregroundStyle(palette.danger)
              .listRowBackground(palette.surface)
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .navigationTitle(L("Ask Agent"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(L("Send")) {
            if isPersonalMailbox && !selectedIsPersonalAssistant {
              confirmSharedAgent = true
            } else {
              Task { await send() }
            }
          }
          .disabled(sending || selectedAgentID.isEmpty || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .task { await loadAgents() }
      .alert(L("Share email context with team agent?"), isPresented: $confirmSharedAgent) {
        Button(L("Send")) { Task { await send() } }
        Button(L("Cancel"), role: .cancel) {}
      } message: {
        Text(L("This email is in an Only you mailbox. Team agents may store conversation history in team channels."))
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }

  private func loadAgents() async {
    loading = true
    defer { loading = false }
    do {
      async let pa = try? api.get("/api/v1/messaging/personal-assistant")
      async let roster = api.get("/api/v1/agents")
      let (paVal, rosterVal) = try await (pa, roster)
      if let paVal, !paVal["agent"].id.isEmpty {
        personalAssistantAgent = paVal["agent"]
        personalAssistantChannelID = paVal["channel"].id
      }
      agents = rosterVal.items
      if selectedAgentID.isEmpty {
        selectedAgentID = personalAssistantAgent.id.isEmpty ? (agents.first?.id ?? "") : personalAssistantAgent.id
      }
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func send() async {
    let trimmed = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sending, !selectedAgentID.isEmpty, !trimmed.isEmpty else { return }
    sending = true
    error = nil
    defer { sending = false }

    let threadURL = ChatPath.canonicalPath(for: .mailThread(account: accountRef, threadID: threadID, folder: folder))
    let contextLine = subject.isEmpty ? threadURL : "\(subject) (\(threadURL))"
    let messageText = "\(trimmed)\n\n\(contextLine)"

    do {
      let channelID: String
      if selectedIsPersonalAssistant {
        if !personalAssistantChannelID.isEmpty {
          channelID = personalAssistantChannelID
        } else {
          let boot = try await api.get("/api/v1/messaging/personal-assistant/bootstrap", "POST", [:])
          channelID = boot["channel"]["id"].text
        }
      } else if let agent = agents.first(where: { $0.id == selectedAgentID }),
                let existing = agent["channelIds"].items.first?.text, !existing.isEmpty {
        channelID = existing
      } else {
        let conv = try await api.get("/api/v1/messaging/channels/conversations", "POST", [
          "agentIds": [selectedAgentID],
          "userIds": [] as [String],
        ])
        channelID = conv.id
      }
      guard !channelID.isEmpty else {
        error = L("Conversation unavailable")
        return
      }
      let created = try await api.get("/api/v1/agents/\(selectedAgentID)/conversations", "POST", [
        "channelId": channelID,
        "message": messageText,
        "clientMessageId": UUID().uuidString,
      ])
      let convID = created["conversation"].id
      dismiss()
      if !convID.isEmpty {
        onOpenConversation("/channels/\(channelID)/threads/\(convID)")
      } else {
        onOpenConversation("/channels/\(channelID)")
      }
    } catch {
      self.error = error.localizedDescription
    }
  }
}
