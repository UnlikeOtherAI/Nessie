import SwiftUI

/// General settings for standard rooms. The enclosing Details screen owns the edits across section changes.
@MainActor struct ChannelInfoRoomEditor: View {
  struct Fields {
    fileprivate var draftLabel = ""
    fileprivate var draftTopic = ""
    fileprivate var draftDescription = ""
    fileprivate var savingForm = false
    fileprivate var formError: String?
    fileprivate var formNotice: String?
    fileprivate var visibilityBusy = false
    fileprivate var announcementBusy = false
    fileprivate var lifecycleBusy = false
    fileprivate var confirmArchive = false
    fileprivate var confirmDelete = false

    init() {}

    var needsInitialLabel: Bool { draftLabel.isEmpty }

    mutating func syncDraftFields(from fresh: ChatValue) {
      draftLabel = fresh["label"].text
      draftTopic = fresh["topic"].text
      draftDescription = fresh["description"].text
    }
  }

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channelID: String
  let activeChannel: ChatValue
  let canManage: Bool
  let canConfigureAnnouncements: Bool
  let isArchived: Bool
  let navigate: (String) -> Void
  let applyUpdatedChannel: (ChatValue) -> Void
  @Binding var fields: Fields

  private var formDirty: Bool {
    let normLabel = ChatChannelSlug.normalize(fields.draftLabel)
    let savedLabel = activeChannel["label"].text
    let savedTopic = activeChannel["topic"].text
    let savedDesc = activeChannel["description"].text
    return (!normLabel.isEmpty && normLabel != savedLabel)
      || fields.draftTopic.trimmingCharacters(in: .whitespacesAndNewlines) != savedTopic
      || fields.draftDescription.trimmingCharacters(in: .whitespacesAndNewlines) != savedDesc
  }

  @MainActor private func saveRoomFields() {
    guard canManage, !fields.savingForm else { return }
    let label = ChatChannelSlug.normalize(fields.draftLabel)
    guard !label.isEmpty else {
      fields.formError = L("A channel needs a name.")
      return
    }
    fields.savingForm = true
    fields.formError = nil
    fields.formNotice = nil
    Task {
      defer { fields.savingForm = false }
      let topic = fields.draftTopic.trimmingCharacters(in: .whitespacesAndNewlines)
      let desc = fields.draftDescription.trimmingCharacters(in: .whitespacesAndNewlines)
      let body: [String: Any] = [
        "label": label,
        "topic": topic.isEmpty ? NSNull() : topic,
        "description": desc.isEmpty ? NSNull() : desc,
      ]
      do {
        let fresh = try await api.get("/api/v1/messaging/channels/" + channelID, "PATCH", body)
        applyUpdatedChannel(fresh)
        fields.formNotice = L("Saved")
      } catch {
        let taken = (error as? ChatFailure)?.code == "CHANNEL_SLUG_CONFLICT"
        fields.formError = taken ? L("details.nameTaken") : chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func setVisibility(_ next: String) {
    guard canManage, !fields.visibilityBusy, next != activeChannel["visibility"].text else { return }
    fields.visibilityBusy = true
    fields.formError = nil
    Task {
      defer { fields.visibilityBusy = false }
      do {
        let fresh = try await api.get("/api/v1/messaging/channels/" + channelID, "PATCH", ["visibility": next])
        applyUpdatedChannel(fresh)
      } catch {
        fields.formError = chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func setAnnouncementFlag(_ key: String, _ next: Bool) {
    guard canConfigureAnnouncements, !fields.announcementBusy else { return }
    fields.announcementBusy = true
    fields.formError = nil
    Task {
      defer { fields.announcementBusy = false }
      do {
        let fresh = try await api.get("/api/v1/messaging/channels/" + channelID, "PATCH", [key: next])
        applyUpdatedChannel(fresh)
      } catch {
        fields.formError = chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func toggleArchive() {
    guard canManage, !fields.lifecycleBusy else { return }
    fields.lifecycleBusy = true
    fields.formError = nil
    let route = "/api/v1/messaging/channels/" + channelID + (isArchived ? "/unarchive" : "/archive")
    Task {
      defer { fields.lifecycleBusy = false }
      do {
        let fresh = try await api.get(route, "POST", [:])
        if !fresh.id.isEmpty { applyUpdatedChannel(fresh) }
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
      } catch {
        fields.formError = chatFormError(error, "details.saveFailed")
      }
    }
  }

  @MainActor private func deleteChannel() {
    guard canManage, !fields.lifecycleBusy else { return }
    fields.lifecycleBusy = true
    fields.formError = nil
    Task {
      defer { fields.lifecycleBusy = false }
      do {
        try await api.get("/api/v1/messaging/channels/" + channelID, "DELETE")
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        navigate("/channels")
      } catch {
        fields.formError = chatFormError(error, "details.saveFailed")
      }
    }
  }

  var body: some View {
    Section {
      if !canManage {
        Text(L("Only members of this channel, or an organisation owner or admin, can change it."))
          .font(.footnote).foregroundStyle(palette.textMuted)
          .listRowBackground(palette.surface)
      }
      VStack(alignment: .leading, spacing: 4) {
        Text(L("Name")).font(.caption).foregroundStyle(palette.textMuted)
        TextField(L("Name"), text: $fields.draftLabel)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .disabled(!canManage)
          .onChange(of: fields.draftLabel) { _, next in
            let filtered = ChatChannelSlug.editing(next)
            if filtered != next { fields.draftLabel = filtered }
          }
        Text(L("details.nameRules")).font(.caption).foregroundStyle(palette.textMuted)
      }.listRowBackground(palette.surface)

      VStack(alignment: .leading, spacing: 4) {
        Text(L("Topic")).font(.caption).foregroundStyle(palette.textMuted)
        TextField(
          L("Topic"), text: $fields.draftTopic,
          prompt: Text(L("details.channelAbout")).foregroundColor(palette.textMuted))
          .disabled(!canManage)
          .onChange(of: fields.draftTopic) { _, next in
            if next.count > 500 { fields.draftTopic = String(next.prefix(500)) }
          }
      }.listRowBackground(palette.surface)

      VStack(alignment: .leading, spacing: 4) {
        Text(L("Description")).font(.caption).foregroundStyle(palette.textMuted)
        TextField(
          L("Description"), text: $fields.draftDescription,
          prompt: Text(L("details.longDescription")).foregroundColor(palette.textMuted), axis: .vertical)
          .lineLimit(3...6)
          .disabled(!canManage)
          .onChange(of: fields.draftDescription) { _, next in
            if next.count > 2000 { fields.draftDescription = String(next.prefix(2000)) }
          }
      }.listRowBackground(palette.surface)

      if canManage {
        Button(fields.savingForm ? L("Saving…") : L("Save")) { saveRoomFields() }
          .disabled(fields.savingForm || !formDirty)
          .listRowBackground(palette.surface)
      }

      if let formNotice = fields.formNotice {
        Text(formNotice).font(.footnote).foregroundStyle(palette.textMuted).listRowBackground(palette.surface)
      }
      if let formError = fields.formError {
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
      .disabled(!canManage || fields.visibilityBusy)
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
      .disabled(!canConfigureAnnouncements || fields.announcementBusy)
      .listRowBackground(palette.surface)

      Toggle(L("Mandatory admin announcements"), isOn: Binding(
        get: { activeChannel["mandatoryAnnouncements"].yes },
        set: { setAnnouncementFlag("mandatoryAnnouncements", $0) }
      ))
      .disabled(!canConfigureAnnouncements || fields.announcementBusy)
      .listRowBackground(palette.surface)
    } header: {
      Text(L("Announcements"))
    }

    Section(L(isArchived ? "Archived" : "Archive or delete")) {
      Button(L(isArchived ? "Unarchive" : "Archive")) {
        if isArchived { toggleArchive() } else { fields.confirmArchive = true }
      }
      .disabled(!canManage || fields.lifecycleBusy)
      .listRowBackground(palette.surface)

      Button(L("Delete channel"), role: .destructive) {
        fields.confirmDelete = true
      }
      .disabled(!canManage || fields.lifecycleBusy)
      .listRowBackground(palette.surface)
    }
    .alert(L("Archive channel?"), isPresented: $fields.confirmArchive) {
      Button(L("Archive"), role: .destructive) { toggleArchive() }
      Button(L("Cancel"), role: .cancel) {}
    } message: {
      Text(String(format: L("#%@ will be hidden from the channel list. You can unarchive it later."), activeChannel.label))
    }
    .alert(L("Delete channel?"), isPresented: $fields.confirmDelete) {
      Button(L("Delete channel"), role: .destructive) { deleteChannel() }
      Button(L("Cancel"), role: .cancel) {}
    } message: {
      Text(String(format: L("#%@ and its conversations disappear for everyone in it. Nothing here can bring it back."), activeChannel.label))
    }
  }
}
