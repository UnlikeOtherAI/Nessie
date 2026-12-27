import SwiftUI

/// Native Channel & Conversation Information (`/channels/:id[/threads/:tid]/info[/members[/add]]`)
/// covering General, People, Agents, Notifications, How agents respond, Automations, and Webhooks.
@MainActor struct ChannelInfoView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let channelID: String
  let initialChannel: ChatValue?
  let threadID: String
  let directory: ChatDirectory
  let initialSection: String
  let startAddingPeople: Bool
  let navigate: (String) -> Void
  let onChannelUpdated: (ChatValue) -> Void

  @State private var section: String
  @State private var channel: ChatValue?
  @State private var loadingChannel = false
  @State private var loadError: String?
  @State private var memberCount: Int?
  @State private var conversationRecord: ChatValue?
  @State private var browserLive = false

  // Reminders
  @State private var reminders: [ChatValue] = []
  @State private var remindersCursor: String?
  @State private var remindersError: String?
  @State private var cancellingReminders: Set<String> = []

  // Room settings form
  @State private var draftLabel = ""
  @State private var draftTopic = ""
  @State private var draftDescription = ""
  @State private var savingForm = false
  @State private var formError: String?
  @State private var formNotice: String?
  @State private var visibilityBusy = false
  @State private var announcementBusy = false
  @State private var lifecycleBusy = false
  @State private var confirmArchive = false
  @State private var confirmDelete = false

  // Notifications
  @State private var muteBusy = false
  @State private var muteError: String?

  // Webhooks
  @State private var webhooks: [ChatValue] = []
  @State private var webhooksLoaded = false
  @State private var webhookProblem: String?
  @State private var newWebhookName = ""
  @State private var webhookBusy = false
  @State private var revealedWebhook: (id: String, url: String)?
  @State private var renamingWebhook: ChatValue?
  @State private var renameWebhookText = ""
  @State private var confirmRotateWebhook: ChatValue?
  @State private var confirmDeleteWebhook: ChatValue?
  @State private var copiedURL = false
  @State private var copiedCurl = false

  init(
    api: ChatAPI,
    channelID: String,
    initialChannel: ChatValue?,
    threadID: String,
    directory: ChatDirectory,
    initialSection: String,
    startAddingPeople: Bool,
    navigate: @escaping (String) -> Void,
    onChannelUpdated: @escaping (ChatValue) -> Void
  ) {
    self.api = api
    self.channelID = channelID
    self.initialChannel = initialChannel
    self.threadID = threadID
    self.directory = directory
    self.initialSection = initialSection
    self.startAddingPeople = startAddingPeople
    self.navigate = navigate
    self.onChannelUpdated = onChannelUpdated
    _section = State(initialValue: initialSection)
    _channel = State(initialValue: initialChannel)
  }

  private var activeChannel: ChatValue { channel ?? initialChannel ?? .null }
  private var isRoom: Bool {
    activeChannel["type"].text == "standard" && activeChannel["systemChannelType"].text.isEmpty
  }
  private var isDirect: Bool { activeChannel["type"].text == "dm" }
  private var canManage: Bool { isRoom && activeChannel["viewerCanManage"].yes }
  private var canConfigureAnnouncements: Bool {
    isRoom && activeChannel["viewerCanConfigureAnnouncements"].yes
  }
  private var isMember: Bool { isRoom ? activeChannel["viewerIsMember"].yes : true }
  private var isArchived: Bool { !activeChannel["archivedAt"].text.isEmpty }
  private var isOrgAdmin: Bool {
    directory.me["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) }
  }
  private var activeThreadID: String {
    threadID.isEmpty ? activeChannel["defaultThreadId"].text : threadID
  }
  private var boundAgents: [ChatValue] {
    directory.agents.filter { $0.servesChannel(channelID) }
  }
  private var toolAgents: [ChatValue] {
    let defaultThread = activeChannel["defaultThreadId"].text
    if !threadID.isEmpty && threadID != defaultThread,
      let agentID = conversationRecord?["agentId"].text,
      let matched = directory.agents.first(where: { $0.id == agentID })
    {
      return [matched]
    }
    if let single = directory.agent(for: activeChannel) { return [single] }
    return boundAgents
  }
  private var isSelfDM: Bool {
    isDirect && !activeChannel["isGroupDm"].yes && activeChannel["systemChannelType"].text.isEmpty
      && activeChannel["dmUserId"].text == api.userID && toolAgents.isEmpty
  }
  private var showsChatsDoorway: Bool { !isDirect && !toolAgents.isEmpty }
  private var showsBrowserDoorway: Bool {
    (toolAgents.count == 1 && toolAgents[0]["browserEnabled"].yes) || isSelfDM
  }

  private var offeredSections: [(id: String, label: String, symbol: String)] {
    if isRoom {
      return [
        ("general", L("General"), "info.circle"),
        ("people", L("People"), "person.2"),
        ("agents", L("Agents"), "sparkles"),
        ("notifications", L("Notifications"), "bell"),
        ("responses", L("How agents respond"), "slider.horizontal.3"),
        ("automations", L("Automations"), "bolt"),
        ("webhooks", L("Webhooks"), "arrow.triangle.branch"),
      ]
    }
    return [
      ("general", L("General"), "info.circle"),
      ("people", L("People"), "person.2"),
      ("notifications", L("Notifications"), "bell"),
    ]
  }

  private var resolvedSection: String {
    offeredSections.contains(where: { $0.id == section }) ? section : "general"
  }

  private var formDirty: Bool {
    let normLabel = ChatChannelSlug.normalize(draftLabel)
    let savedLabel = activeChannel["label"].text
    let savedTopic = activeChannel["topic"].text
    let savedDesc = activeChannel["description"].text
    return (!normLabel.isEmpty && normLabel != savedLabel)
      || draftTopic.trimmingCharacters(in: .whitespacesAndNewlines) != savedTopic
      || draftDescription.trimmingCharacters(in: .whitespacesAndNewlines) != savedDesc
  }

  private func syncDraftFields(from fresh: ChatValue) {
    draftLabel = fresh["label"].text
    draftTopic = fresh["topic"].text
    draftDescription = fresh["description"].text
  }

  private func applyUpdatedChannel(_ fresh: ChatValue) {
    channel = fresh
    syncDraftFields(from: fresh)
    onChannelUpdated(fresh)
  }

  private func kindSummary() -> String {
    if !isRoom {
      let base = activeChannel["isGroupDm"].yes ? L("Group conversation") : L("Direct message")
      if let count = memberCount {
        return base + " · " + String(format: L("%lld people"), Int64(count))
      }
      return base
    }
    var parts: [String] = [
      L(activeChannel["visibility"].text == "protected" ? "Protected channel" : "Public channel")
    ]
    let projectName = activeChannel["projectName"].text
    if activeChannel["scope"].text != "standalone", !projectName.isEmpty {
      parts.append(String(format: L("in %@"), projectName))
    }
    if let count = memberCount {
      parts.append(String(format: L("%lld people"), Int64(count)))
    }
    if !boundAgents.isEmpty {
      parts.append(String(format: L("%lld agents"), Int64(boundAgents.count)))
    }
    return parts.joined(separator: " · ")
  }

  @MainActor private func loadAll() async {
    let before = activeChannel
    loadingChannel = true
    defer { loadingChannel = false }
    do {
      let detail = try await api.get("/api/v1/messaging/channels/" + channelID, forceNetwork: true)
      let fresh = detail["channel"].id.isEmpty ? detail : detail["channel"]
      if !Task.isCancelled, fresh.id == channelID, activeChannel == before {
        channel = fresh
        syncDraftFields(from: fresh)
      }
      loadError = nil
    } catch where !Task.isCancelled {
      if activeChannel.id.isEmpty { loadError = chatFormError(error, "Something went wrong. Try again.") }
    } catch {}
    if !threadID.isEmpty && threadID != activeChannel["defaultThreadId"].text {
      conversationRecord = try? await api.get(
        "/api/v1/agents/threads/" + threadID + "/conversation",
        forceNetwork: true)
    }
    if let members = try? await api.get("/api/v1/messaging/channels/" + channelID + "/members", forceNetwork: true) {
      memberCount = members.items.count
    }
    if !activeThreadID.isEmpty, activeChannel["systemChannelType"].text.isEmpty {
      await loadReminders(append: false)
    }
    if showsBrowserDoorway, !activeThreadID.isEmpty,
      let sessions = try? await api.get(
        "/api/v1/executors/threads/" + activeThreadID + "/browser-sessions?active=1",
        forceNetwork: true)
    {
      browserLive = !sessions["sessions"].items.isEmpty
    }
  }

  @MainActor private func loadReminders(append: Bool) async {
    var path = "/api/v1/messaging/threads/" + activeThreadID + "/reminders"
    if append, let cursor = remindersCursor { path += "?cursor=" + cursor }
    do {
      let page = try await api.get(path, forceNetwork: true)
      reminders = (append ? reminders : []) + page["reminders"].items
      remindersCursor = page["nextCursor"].text.isEmpty ? nil : page["nextCursor"].text
      remindersError = nil
    } catch where !Task.isCancelled {
      remindersError = L("Reminders could not be loaded.")
    } catch {}
  }

  @MainActor private func cancelReminder(_ id: String) {
    guard cancellingReminders.insert(id).inserted else { return }
    Task {
      defer { cancellingReminders.remove(id) }
      do {
        try await api.get("/api/v1/messaging/threads/" + activeThreadID + "/reminders/" + id, "DELETE")
        reminders.removeAll { $0.id == id }
        remindersError = nil
      } catch {
        remindersError = L("This reminder could not be cancelled.")
      }
    }
  }

  @MainActor private func saveRoomFields() {
    guard canManage, !savingForm else { return }
    let label = ChatChannelSlug.normalize(draftLabel)
    guard !label.isEmpty else {
      formError = L("A channel needs a name.")
      return
    }
    savingForm = true
    formError = nil
    formNotice = nil
    Task {
      defer { savingForm = false }
      let topic = draftTopic.trimmingCharacters(in: .whitespacesAndNewlines)
      let desc = draftDescription.trimmingCharacters(in: .whitespacesAndNewlines)
      let body: [String: Any] = [
        "label": label,
        "topic": topic.isEmpty ? NSNull() : topic,
        "description": desc.isEmpty ? NSNull() : desc,
      ]
      do {
        let fresh = try await api.get("/api/v1/messaging/channels/" + channelID, "PATCH", body)
        applyUpdatedChannel(fresh)
        formNotice = L("Saved")
      } catch {
        let taken = (error as? ChatFailure)?.code == "CHANNEL_SLUG_CONFLICT"
        formError = taken ? L("details.nameTaken") : chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func setVisibility(_ next: String) {
    guard canManage, !visibilityBusy, next != activeChannel["visibility"].text else { return }
    visibilityBusy = true
    formError = nil
    Task {
      defer { visibilityBusy = false }
      do {
        let fresh = try await api.get("/api/v1/messaging/channels/" + channelID, "PATCH", ["visibility": next])
        applyUpdatedChannel(fresh)
      } catch {
        formError = chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func setAnnouncementFlag(_ key: String, _ next: Bool) {
    guard canConfigureAnnouncements, !announcementBusy else { return }
    announcementBusy = true
    formError = nil
    Task {
      defer { announcementBusy = false }
      do {
        let fresh = try await api.get("/api/v1/messaging/channels/" + channelID, "PATCH", [key: next])
        applyUpdatedChannel(fresh)
      } catch {
        formError = chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func toggleArchive() {
    guard canManage, !lifecycleBusy else { return }
    lifecycleBusy = true
    formError = nil
    let route = "/api/v1/messaging/channels/" + channelID + (isArchived ? "/unarchive" : "/archive")
    Task {
      defer { lifecycleBusy = false }
      do {
        let fresh = try await api.get(route, "POST", [:])
        if !fresh.id.isEmpty { applyUpdatedChannel(fresh) }
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
      } catch {
        formError = chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func deleteChannel() {
    guard canManage, !lifecycleBusy else { return }
    lifecycleBusy = true
    formError = nil
    Task {
      defer { lifecycleBusy = false }
      do {
        try await api.get("/api/v1/messaging/channels/" + channelID, "DELETE")
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        navigate("/channels")
      } catch {
        formError = chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func setMuted(_ next: Bool) {
    guard isMember, !muteBusy else { return }
    muteBusy = true
    muteError = nil
    Task {
      defer { muteBusy = false }
      do {
        let saved = try await api.get(
          "/api/v1/messaging/channels/" + channelID + "/notifications", "PATCH", ["muted": next])
        guard let updated = activeChannel.applyingMute(saved, for: channelID) else { return }
        // Do not rehydrate the General form or wait for a second network request.
        channel = updated
        onChannelUpdated(updated)
      } catch {
        muteError = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  // MARK: Webhooks

  @MainActor private func loadWebhooks() async {
    guard isRoom, canManage else { return }
    do {
      webhooks = try await api.get("/api/v1/messaging/channels/" + channelID + "/webhooks", forceNetwork: true).items
      webhooksLoaded = true
      webhookProblem = nil
    } catch where !Task.isCancelled {
      webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      webhooksLoaded = true
    } catch {}
  }

  private func showRevealedWebhook(_ result: ChatValue) {
    revealedWebhook = (result["webhook"].id, result["url"].text)
    copiedURL = false
    copiedCurl = false
  }

  @MainActor private func createWebhook() {
    let name = newWebhookName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard canManage, !name.isEmpty, !webhookBusy else { return }
    webhookBusy = true
    webhookProblem = nil
    Task {
      defer { webhookBusy = false }
      do {
        let created = try await api.get("/api/v1/messaging/channels/" + channelID + "/webhooks", "POST", ["name": String(name.prefix(80))])
        newWebhookName = ""
        showRevealedWebhook(created)
        await loadWebhooks()
      } catch {
        webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  @MainActor private func saveWebhookRename() {
    guard let target = renamingWebhook else { return }
    let name = renameWebhookText.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty, !webhookBusy else { return }
    webhookBusy = true
    webhookProblem = nil
    Task {
      defer { webhookBusy = false }
      do {
        _ = try await api.get(
          "/api/v1/messaging/channels/" + channelID + "/webhooks/" + target.id, "PATCH",
          ["name": String(name.prefix(80))])
        renamingWebhook = nil
        renameWebhookText = ""
        await loadWebhooks()
      } catch {
        webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  @MainActor private func rotateWebhook(_ target: ChatValue) {
    guard canManage, !webhookBusy else { return }
    webhookBusy = true
    webhookProblem = nil
    Task {
      defer { webhookBusy = false }
      do {
        let rotated = try await api.get(
          "/api/v1/messaging/channels/" + channelID + "/webhooks/" + target.id + "/new-url", "POST", [:])
        showRevealedWebhook(rotated)
        await loadWebhooks()
      } catch {
        webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  @MainActor private func deleteWebhook(_ target: ChatValue) {
    guard canManage, !webhookBusy else { return }
    webhookBusy = true
    webhookProblem = nil
    Task {
      defer { webhookBusy = false }
      do {
        try await api.get("/api/v1/messaging/channels/" + channelID + "/webhooks/" + target.id, "DELETE")
        if revealedWebhook?.id == target.id { revealedWebhook = nil }
        await loadWebhooks()
      } catch {
        webhookProblem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  // MARK: View Body

  var body: some View {
    VStack(spacing: 0) {
      sectionStrip
      Divider().overlay(palette.divider)
      if let loadError, activeChannel.id.isEmpty {
        ContentUnavailableView {
          Label(L("Details"), systemImage: "exclamationmark.triangle")
        } description: {
          Text(loadError)
        } actions: {
          Button(L("Try again")) { Task { await loadAll() } }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.surface)
      } else if activeChannel.id.isEmpty && loadingChannel {
        ProgressView().tint(palette.link)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(palette.surface)
      } else {
        sectionContent
      }
    }
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .foregroundStyle(palette.text)
    .tint(palette.link)
    .onAppear {
      if initialChannel != nil && draftLabel.isEmpty { syncDraftFields(from: activeChannel) }
    }
    .onChange(of: initialSection) { _, next in section = next }
    .task(id: channelID + "/" + threadID) { await loadAll() }
    .alert(L("Archive channel?"), isPresented: $confirmArchive) {
      Button(L("Archive"), role: .destructive) { toggleArchive() }
      Button(L("Cancel"), role: .cancel) {}
    } message: {
      Text(String(format: L("#%@ will be hidden from the channel list. You can unarchive it later."), activeChannel.label))
    }
    .alert(L("Delete channel?"), isPresented: $confirmDelete) {
      Button(L("Delete channel"), role: .destructive) { deleteChannel() }
      Button(L("Cancel"), role: .cancel) {}
    } message: {
      Text(String(format: L("#%@ and its conversations disappear for everyone in it. Nothing here can bring it back."), activeChannel.label))
    }
    .alert(L("Give this webhook a new address?"), isPresented: Binding(
      get: { confirmRotateWebhook != nil },
      set: { if !$0 { confirmRotateWebhook = nil } }
    )) {
      Button(L("New address"), role: .destructive) {
        if let target = confirmRotateWebhook { rotateWebhook(target) }
        confirmRotateWebhook = nil
      }
      Button(L("Cancel"), role: .cancel) { confirmRotateWebhook = nil }
    } message: {
      Text(L("The current webhook URL will stop working immediately."))
    }
    .alert(L("Delete this webhook?"), isPresented: Binding(
      get: { confirmDeleteWebhook != nil },
      set: { if !$0 { confirmDeleteWebhook = nil } }
    )) {
      Button(L("Delete"), role: .destructive) {
        if let target = confirmDeleteWebhook { deleteWebhook(target) }
        confirmDeleteWebhook = nil
      }
      Button(L("Cancel"), role: .cancel) { confirmDeleteWebhook = nil }
    }
  }

  private var sectionStrip: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: 8) {
        ForEach(offeredSections, id: \.id) { item in
          let selected = item.id == resolvedSection
          Button {
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            section = item.id
          } label: {
            Label(item.label, systemImage: item.symbol)
              .font(.subheadline.weight(selected ? .semibold : .regular))
              .padding(.horizontal, 12).padding(.vertical, 6)
              .background(selected ? palette.selection : Color.clear, in: Capsule())
              .contentShape(Capsule())
          }
          .buttonStyle(.plain)
          .foregroundStyle(selected ? palette.text : palette.textMuted)
        }
      }.padding(.horizontal, 12).padding(.vertical, 6)
    }
    .background(palette.controlSurface)
  }

  @ViewBuilder private var sectionContent: some View {
    switch resolvedSection {
    case "people":
      ChannelInfoPeopleView(
        api: api,
        channel: activeChannel,
        directory: directory,
        boundAgents: boundAgents,
        isRoom: isRoom,
        startAddingPeople: startAddingPeople,
        onChannelUpdated: applyUpdatedChannel,
        onMembersChanged: { memberCount = $0 }
      )
    case "agents":
      ChannelInfoAgentsView(
        api: api,
        channel: activeChannel,
        directory: directory,
        boundAgents: boundAgents,
        navigate: navigate,
        onChannelUpdated: applyUpdatedChannel
      )
    case "notifications":
      notificationsSection
    case "responses":
      ChannelDecisionPolicyView(
        api: api,
        channel: activeChannel,
        boundAgents: boundAgents,
        onChannelUpdated: applyUpdatedChannel
      )
    case "automations":
      ConversationAutomationsPanel(
        api: api, channelID: channelID, canPause: isOrgAdmin, navigate: navigate)
    case "webhooks":
      webhooksSection
    default:
      generalSection
    }
  }

  // MARK: General Section

  private var generalSection: some View {
    Form {
      Section {
        HStack(spacing: 12) {
          identityGraphic
          VStack(alignment: .leading, spacing: 3) {
            Text(isRoom ? "#" + activeChannel.label : directory.roomLabel(for: activeChannel))
              .font(.headline)
              .foregroundStyle(palette.text)
            Text(kindSummary())
              .font(.caption)
              .foregroundStyle(palette.textMuted)
          }
        }.listRowBackground(palette.surface)
      }

      Section(L("In this conversation")) {
        if showsChatsDoorway {
          Button { navigate("/channels/" + channelID + "/tools/conversations") } label: {
            Label(L("Chats"), systemImage: "bubble.left.and.bubble.right")
          }.listRowBackground(palette.surface)
        }
        if showsBrowserDoorway {
          Button { navigate("/channels/" + channelID + "/tools/browser") } label: {
            HStack {
              Label(L("Browser"), systemImage: "safari")
              Spacer()
              if browserLive {
                Text(L("Browsing now — watch what it sees"))
                  .font(.caption).foregroundStyle(palette.contentAccent)
              }
            }
          }.listRowBackground(palette.surface)
        }
        Button { navigate("/channels/" + channelID + "/files") } label: {
          Label(L("Files and links"), systemImage: "paperclip")
        }.listRowBackground(palette.surface)
      }

      if !activeThreadID.isEmpty, activeChannel["systemChannelType"].text.isEmpty,
        !reminders.isEmpty || remindersError != nil || remindersCursor != nil
      {
        Section(L("Follow-up reminders")) {
          if let remindersError {
            Text(remindersError).font(.footnote).foregroundStyle(palette.danger).listRowBackground(palette.surface)
          }
          ForEach(reminders, id: \.self) { reminder in
            HStack {
              VStack(alignment: .leading, spacing: 2) {
                Text(reminder["note"].text)
                if let date = chatDate(reminder["dueAt"].text) {
                  let style = Date.FormatStyle(date: .abbreviated, time: .shortened).locale(palette.contentLocale)
                  Text(String(format: L("Due %@"), date.formatted(style)))
                    .font(.caption).foregroundStyle(palette.textMuted)
                }
              }
              Spacer()
              Button(L("Cancel")) { cancelReminder(reminder.id) }
                .buttonStyle(.borderless)
                .disabled(cancellingReminders.contains(reminder.id))
            }.listRowBackground(palette.surface)
          }
          if remindersCursor != nil {
            Button(L("Load more")) { Task { await loadReminders(append: true) } }
              .listRowBackground(palette.surface)
          }
        }
      }

      if isRoom {
        Section {
          if !canManage {
            Text(L("Only members of this channel, or an organisation owner or admin, can change it."))
              .font(.footnote).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          }
          VStack(alignment: .leading, spacing: 4) {
            Text(L("Name")).font(.caption).foregroundStyle(palette.textMuted)
            TextField(L("Name"), text: $draftLabel)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
              .disabled(!canManage)
              .onChange(of: draftLabel) { _, next in
                let filtered = ChatChannelSlug.editing(next)
                if filtered != next { draftLabel = filtered }
              }
            Text(L("details.nameRules")).font(.caption).foregroundStyle(palette.textMuted)
          }.listRowBackground(palette.surface)

          VStack(alignment: .leading, spacing: 4) {
            Text(L("Topic")).font(.caption).foregroundStyle(palette.textMuted)
            TextField(
              L("Topic"), text: $draftTopic,
              prompt: Text(L("details.channelAbout")).foregroundColor(palette.textMuted))
              .disabled(!canManage)
              .onChange(of: draftTopic) { _, next in
                if next.count > 500 { draftTopic = String(next.prefix(500)) }
              }
          }.listRowBackground(palette.surface)

          VStack(alignment: .leading, spacing: 4) {
            Text(L("Description")).font(.caption).foregroundStyle(palette.textMuted)
            TextField(
              L("Description"), text: $draftDescription,
              prompt: Text(L("details.longDescription")).foregroundColor(palette.textMuted), axis: .vertical)
              .lineLimit(3...6)
              .disabled(!canManage)
              .onChange(of: draftDescription) { _, next in
                if next.count > 2000 { draftDescription = String(next.prefix(2000)) }
              }
          }.listRowBackground(palette.surface)

          if canManage {
            Button(savingForm ? L("Saving…") : L("Save")) { saveRoomFields() }
              .disabled(savingForm || !formDirty)
              .listRowBackground(palette.surface)
          }

          if let formNotice {
            Text(formNotice).font(.footnote).foregroundStyle(palette.textMuted).listRowBackground(palette.surface)
          }
          if let formError {
            Text(formError).font(.footnote).foregroundStyle(palette.danger).listRowBackground(palette.surface)
          }
        } header: {
          Text(L("About"))
        }

        Section {
          Picker(L("Visibility"), selection: Binding(
            get: { activeChannel["visibility"].text == "protected" ? "protected" : "public" },
            set: { setVisibility($0) }
          )) {
            Text(L("Public")).tag("public")
            Text(L("Protected")).tag("protected")
          }
          .disabled(!canManage || visibilityBusy)
          .listRowBackground(palette.surface)

          Text(activeChannel["visibility"].text == "protected"
            ? L("Only invited members can see messages in a protected channel.")
            : L("Anyone in this team can find and join a public channel."))
            .font(.caption).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        } header: {
          Text(L("Who can see it"))
        }

        Section {
          if !canConfigureAnnouncements {
            Text(L("Only an organisation owner or admin, or an owner or admin of this channel’s team, can change these."))
              .font(.footnote).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          }
          Toggle(L("Read-only for members"), isOn: Binding(
            get: { activeChannel["adminOnlyPosting"].yes },
            set: { setAnnouncementFlag("adminOnlyPosting", $0) }
          ))
          .disabled(!canConfigureAnnouncements || announcementBusy)
          .listRowBackground(palette.surface)

          Toggle(L("Mandatory admin announcements"), isOn: Binding(
            get: { activeChannel["mandatoryAnnouncements"].yes },
            set: { setAnnouncementFlag("mandatoryAnnouncements", $0) }
          ))
          .disabled(!canConfigureAnnouncements || announcementBusy)
          .listRowBackground(palette.surface)
        } header: {
          Text(L("Announcements"))
        }

        Section(L(isArchived ? "Archived" : "Archive or delete")) {
          Button(L(isArchived ? "Unarchive" : "Archive")) {
            if isArchived { toggleArchive() } else { confirmArchive = true }
          }
          .disabled(!canManage || lifecycleBusy)
          .listRowBackground(palette.surface)

          Button(L("Delete channel"), role: .destructive) {
            confirmDelete = true
          }
          .disabled(!canManage || lifecycleBusy)
          .listRowBackground(palette.surface)
        }
      }
    }
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
    .refreshable { await loadAll() }
  }

  @ViewBuilder private var identityGraphic: some View {
    if let agent = directory.agent(for: activeChannel) {
      ChatAuthorAvatar(api: api, identity: .agent(agent, name: agent.label, viewerID: api.userID), size: 44)
    } else if !isRoom {
      let dmUserID = activeChannel["dmUserId"].text
      let personRecord = dmUserID.isEmpty ? nil : directory.mentions.identities[dmUserID]
      if !dmUserID.isEmpty {
        ChatAuthorAvatar(
          api: api,
          identity: ChatIdentity(
            name: personRecord?["displayName"].text.isEmpty == false
              ? (personRecord?["displayName"].text ?? activeChannel.label) : activeChannel.label,
            userID: dmUserID,
            uoaSub: personRecord?["uoaSub"].text ?? "",
            attachment: personRecord?["avatarAttachmentId"].text ?? "",
            remote: (personRecord?["avatarUrl"].text.hasPrefix("https://") == true)
              ? (personRecord?["avatarUrl"].text ?? "") : ""),
          size: 44)
      } else {
        ChatAvatar(
          name: activeChannel.label, photo: "", size: 44,
          background: palette.controlSurface, foreground: palette.text)
      }
    } else {
      Image(systemName: activeChannel["visibility"].text == "protected" ? "lock" : "number")
        .font(.title3.weight(.semibold))
        .foregroundStyle(palette.text)
        .frame(width: 44, height: 44)
        .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
    }
  }

  // MARK: Notifications Section

  private var notificationsSection: some View {
    Form {
      if activeChannel["mandatoryAnnouncements"].yes {
        Section {
          VStack(alignment: .leading, spacing: 4) {
            Text(L("Notifications always on")).font(.headline)
            Text(L("Admin announcements create in-app alerts for the team, except guests and the author."))
              .font(.footnote).foregroundStyle(palette.textMuted)
          }.listRowBackground(palette.surface)
        }
      } else {
        Section {
          Toggle(L("Mute this conversation"), isOn: Binding(
            get: { activeChannel["muted"].yes },
            set: { setMuted($0) }
          ))
          .disabled(!isMember || muteBusy)
          .listRowBackground(palette.surface)

          if !isMember {
            Text(L("Join this channel to choose its notifications."))
              .font(.footnote).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          }
          if let muteError {
            Text(muteError).font(.footnote).foregroundStyle(palette.danger)
              .listRowBackground(palette.surface)
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
  }

  // MARK: Webhooks Section

  private var webhooksSection: some View {
    Form {
      if !canManage {
        Section {
          Text(L("Only members of this channel, or an organisation owner or admin, can change it."))
            .font(.footnote).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }
      } else {
        if let revealed = revealedWebhook, !revealed.url.isEmpty {
          Section(L("Webhook URL")) {
            Text(revealed.url).font(.caption.monospaced()).textSelection(.enabled).secretOnScreen()
              .listRowBackground(palette.controlSurface)
            Button(L(copiedURL ? "Copied" : "Copy URL")) {
              SecretPasteboard.copy(revealed.url)
              copiedURL = true
            }.listRowBackground(palette.surface)
            Button(L(copiedCurl ? "Copied" : "Copy test command")) {
              SecretPasteboard.copy(
                "curl -X POST " + revealed.url + " -H 'Content-Type: application/json' -d '{\"content\":\"Hello\"}'")
              copiedCurl = true
            }.listRowBackground(palette.surface)
            Button(L("Done")) { revealedWebhook = nil }.listRowBackground(palette.surface)
          }
        }

        if let webhookProblem {
          Section {
            Text(webhookProblem).font(.footnote).foregroundStyle(palette.danger)
              .listRowBackground(palette.surface)
          }
        }

        Section(L("Webhooks")) {
          if !webhooksLoaded {
            ProgressView().tint(palette.link).listRowBackground(palette.surface)
          } else if webhooks.isEmpty {
            Text(L("No webhooks yet.")).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else {
            ForEach(webhooks, id: \.id) { hook in
              VStack(alignment: .leading, spacing: 6) {
                if renamingWebhook?.id == hook.id {
                  HStack {
                    TextField(L("Name"), text: $renameWebhookText)
                    Button(L("Save")) { saveWebhookRename() }.disabled(webhookBusy)
                    Button(L("Cancel")) { renamingWebhook = nil }
                  }
                } else {
                  Text(hook["name"].text).font(.headline)
                }
                let hint = hook["tokenHint"].text
                let lastUsed = hook["lastUsedAt"].text.isEmpty
                  ? L("No messages yet")
                  : String(format: L("Last message %@"), palette.relative(hook["lastUsedAt"].text))
                Text((hint.isEmpty ? "" : "…" + hint + " · ") + lastUsed)
                  .font(.caption).foregroundStyle(palette.textMuted)
                if !hook["createdBy"]["name"].text.isEmpty {
                  Text(String(format: L("Added by %@"), hook["createdBy"]["name"].text))
                    .font(.caption).foregroundStyle(palette.textMuted)
                }
                HStack(spacing: 16) {
                  Button(L("Rename")) {
                    renamingWebhook = hook
                    renameWebhookText = hook["name"].text
                  }
                  if !isArchived {
                    Button(L("New address")) { confirmRotateWebhook = hook }
                  }
                  Button(L("Delete"), role: .destructive) { confirmDeleteWebhook = hook }
                }
                .font(.footnote)
                .buttonStyle(.borderless)
                .disabled(webhookBusy)
              }
              .padding(.vertical, 4)
              .listRowBackground(palette.surface)
            }
          }
        }

        Section(L("Add a webhook")) {
          if isArchived {
            Text(L("This channel is archived. Restore it to add webhooks."))
              .font(.footnote).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else if webhooks.count >= 10 {
            Text(L("This channel has 10 webhooks, the most it can have. Delete one to add another."))
              .font(.footnote).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else {
            TextField(L("Name"), text: $newWebhookName)
              .onChange(of: newWebhookName) { _, next in
                if next.count > 80 { newWebhookName = String(next.prefix(80)) }
              }
              .listRowBackground(palette.surface)
            Button(L("Create webhook")) { createWebhook() }
              .disabled(webhookBusy || newWebhookName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
              .listRowBackground(palette.surface)
          }
        }
      }
    }
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
    .task(id: channelID + "/" + resolvedSection + "/" + String(canManage)) {
      if resolvedSection == "webhooks" { await loadWebhooks() }
    }
  }
}
