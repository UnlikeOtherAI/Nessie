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

  @State private var roomFields: ChannelInfoRoomEditor.Fields
  @State private var webhookFields = ChannelInfoWebhooks.Fields()

  // Notifications
  @State private var muteBusy = false
  @State private var muteError: String?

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
    _roomFields = State(initialValue: ChannelInfoRoomEditor.Fields(initialChannel ?? .null))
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

  private func applyUpdatedChannel(_ fresh: ChatValue) {
    applyRoomUpdate(fresh, nil)
  }

  private func applyRoomUpdate(_ fresh: ChatValue, _ submitted: ChannelInfoDraft?) {
    roomFields.accept(fresh, replacing: submitted ?? ChannelInfoDraft(activeChannel))
    channel = fresh
    onChannelUpdated(fresh)
  }

  @MainActor private func loadAll() async {
    let before = activeChannel
    loadingChannel = true
    defer { loadingChannel = false }
    do {
      let detail = try await api.get("/api/v1/messaging/channels/" + channelID, forceNetwork: true)
      let fresh = detail["channel"].id.isEmpty ? detail : detail["channel"]
      if !Task.isCancelled, fresh.id == channelID, activeChannel == before {
        roomFields.accept(fresh, replacing: ChannelInfoDraft(before))
        channel = fresh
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
    .onChange(of: initialSection) { _, next in section = next }
    .task(id: channelID + "/" + threadID) { await loadAll() }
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
      ChannelInfoWebhooks(
        api: api, channelID: channelID, isRoom: isRoom, canManage: canManage,
        isArchived: isArchived, fields: $webhookFields
      )
    default:
      generalSection
    }
  }

  // MARK: General Section

  private var generalSection: some View {
    Form {
      Section {
        ChannelInfoIdentity(
          api: api, activeChannel: activeChannel, directory: directory, isRoom: isRoom,
          memberCount: memberCount, agentCount: boundAgents.count
        )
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
        ChannelInfoRoomEditor(
          api: api, channelID: channelID, activeChannel: activeChannel, canManage: canManage,
          canConfigureAnnouncements: canConfigureAnnouncements, isArchived: isArchived,
          navigate: navigate, applyUpdatedChannel: applyRoomUpdate, fields: $roomFields
        )
      }
    }
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
    .refreshable { await loadAll() }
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
}
