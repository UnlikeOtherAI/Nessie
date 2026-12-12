import Foundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// One file the person chose, read only when its turn to upload comes.
struct ChatIncomingFile {
  let name: String
  let load: @Sendable () async throws -> (data: Data, mime: String)
}

extension ChatComposerModel {
  // MARK: Who a mention reaches

  /// Asks the server which mentioned people are outside the room. Nil means the send is held for an answer
  /// from the person, or stopped with a reason.
  func resolveAudience(_ turn: Turn, _ context: ChatComposerContext) async -> Delivery? {
    let people = context.mentions.addressedPeople(in: turn.content, picked: draft.people)
    if people.ambiguous {
      error = L("Choose the person from the @ menu. More than one teammate has this name.")
      return nil
    }
    let ids = people.ids.filter { $0 != api.userID }
    guard !ids.isEmpty else { return Delivery(channelMentionUserIDs: [], directUserIDs: []) }
    do {
      let check = try await api.get(
        "/api/v1/messaging/channels/" + context.channel.id + "/mention-audience?userIds=" + ids.joined(separator: ","))
      if check["unavailable"].yes {
        error = L("A mentioned person is no longer available in this team. Update the mention before sending.")
        return nil
      }
      let outside = Set(check["outsiderUserIds"].items.map(\.text))
      if outside.isEmpty { return Delivery(channelMentionUserIDs: ids, directUserIDs: []) }
      let outsiders = context.mentions.candidates.filter { !$0.isAgent && outside.contains($0.id) }
      guard outsiders.count == outside.count else {
        error = L("Couldn’t check channel membership. Try again.")
        return nil
      }
      let announcement = requiresConfirmation
        || (context.channel["mandatoryAnnouncements"].yes && context.channel["viewerCanConfigureAnnouncements"].yes)
      audience = AudiencePrompt(
        turn: turn, ids: ids, outsiders: outsiders, canInvite: check["viewerCanAddMembers"].yes,
        announcement: announcement)
    } catch {
      if api.isActive, !(error is CancellationError) {
        self.error = failureText(error, fallback: L("Couldn’t check channel membership. Try again."))
      }
    }
    return nil
  }

  func cancelAudience() {
    guard audience?.working != true else { return }
    audience = nil
  }

  /// Delivers to the people outside the room as chosen. Adding them happens first and may stop part-way, in
  /// which case the question stays open with the people still to add.
  func chooseAudience(_ choice: AudienceChoice, _ context: ChatComposerContext) async {
    guard var held = audience, !held.working, choice != .invite || held.canInvite else { return }
    held.working = true
    held.error = nil
    audience = held
    if choice == .invite {
      for person in held.outsiders {
        do {
          try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/members", "POST", ["userId": person.id])
          held.outsiders.removeAll { $0 == person }
          audience = held
        } catch {
          guard api.isActive else { return }
          held.working = false
          let names = held.outsiders.map(\.label).formatted(.list(type: .and))
          held.error = String(
            format: L("The message has not been posted. Still to add: %@. Choose Add to channel and post to retry."),
            names)
          audience = held
          return
        }
      }
    }
    let outsiderIDs = held.outsiders.map(\.id)
    let delivery = Delivery(
      channelMentionUserIDs: choice == .invite ? held.ids : held.ids.filter { !outsiderIDs.contains($0) },
      directUserIDs: choice == .direct ? outsiderIDs : [])
    audience = nil
    await start(held.turn, delivery: delivery, context)
  }

  // MARK: Credentials

  /// Holds a draft that carries a credential: the raw value leaves the draft and the device's copy of it at
  /// once, and lives only here until the vault has it or the person discards it.
  func hold(_ found: ChatDetectedSecret, turn: ChatComposerModel.Turn, _ context: ChatComposerContext, asFile: Bool)
    async
  {
    let project = await secretProjectID(context)
    secretError = nil
    secret = SecretCapture(
      value: ChatSecretScan.value(in: turn.content, of: found), kind: found.kind,
      replacement: ChatSecretScan.redacted(turn.content), agentIDs: turn.agentIDs, presences: turn.presences,
      projectID: project, asFile: asFile)
    oversize = nil
    draft.text = ""
    draft.flush()
  }

  /// An organisation owner or admin, who alone may write a secret that every member of a project can use.
  func viewerIsOrganizationAdmin() async -> Bool {
    guard let me = try? await api.get("/api/auth/me") else { return false }
    return me["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) }
  }

  /// Only an ordinary project room has a project to offer beside Personal, and only an administrator may use it.
  private func secretProjectID(_ context: ChatComposerContext) async -> String? {
    let room = context.channel
    guard room["type"].text == "standard", room["scope"].text == "project", !room["isGroupDm"].yes,
      room["systemChannelType"].text.isEmpty, UUID(uuidString: room["projectId"].text) != nil,
      await viewerIsOrganizationAdmin()
    else { return nil }
    return room["projectId"].text
  }

  func discardSecret() {
    guard !secretWorking else { return }
    secret = nil
    secretError = nil
  }

  /// Saves the credential to the vault, then sends the turn with every detected value masked.
  func saveSecret(name: String, inProject: Bool, _ context: ChatComposerContext) async {
    guard let held = secret, !secretWorking else { return }
    secretWorking = true
    secretError = nil
    defer { secretWorking = false }
    do {
      var request: [String: Any] = ["name": name, "value": held.value, "scopeType": inProject ? "project" : "personal"]
      if inProject, let project = held.projectID { request["scopeId"] = project }
      let saved = try await api.get("/api/v1/workflows/secrets", "POST", request)
      secret = nil
      let key = saved["name"].text.isEmpty ? name : saved["name"].text
      let note = "[Secret protected and saved as " + key + "; the value was replaced.]"
      let content = [held.replacement, note].filter { !$0.isEmpty }.joined(separator: "\n\n")
      if held.asFile {
        await sendAsFile(content, context)
      } else {
        await compose(
          Turn(content: content, agentIDs: held.agentIDs, goal: false, presences: held.presences), context)
      }
    } catch {
      if api.isActive, !(error is CancellationError) {
        secretError = failureText(error, fallback: L("Could not save this secret."))
      }
    }
  }

  // MARK: A message longer than a message may be

  /// Posts the text as a file instead, with a one-line message naming it. The draft's own words stay until it lands.
  func sendAsFile(_ text: String, _ context: ChatComposerContext) async {
    guard !busy else { return }
    if let found = ChatSecretScan.detect(text).first {
      await hold(found, turn: Turn(content: text, agentIDs: [], goal: false), context, asFile: true)
      return
    }
    working = true
    defer { working = false }
    do {
      let file = try await api.upload(Data(text.utf8), name: "pasted-text.txt", mime: "text/plain")
      oversize = nil
      await start(
        Turn(content: "Shared file: " + file["filename"].text, agentIDs: [], goal: false), delivery: nil, context,
        extraFiles: [file.id])
    } catch {
      if api.isActive, !(error is CancellationError) { self.error = failureText(error, fallback: L("Upload failed")) }
    }
  }

  // MARK: Agents that are not in the room

  func invite(_ agent: PendingAgent) async {
    guard invitingAgent == nil else { return }
    invitingAgent = agent.id
    inviteErrors[agent.id] = nil
    defer { invitingAgent = nil }
    var request: [String: Any] = ["channelId": agent.channelID]
    if !agent.trigger.isEmpty { request["triggerMessageId"] = agent.trigger }
    do {
      try await api.get("/api/v1/agents/" + agent.id + "/bindings", "POST", request)
      pendingAgents.removeAll { $0.id == agent.id }
    } catch {
      guard api.isActive, !(error is CancellationError) else { return }
      inviteErrors[agent.id] = inviteMessage(error)
    }
  }

  private func inviteMessage(_ error: Error) -> String {
    let failure = error as? ChatFailure
    switch (failure?.status, failure?.code) {
    case (403, "POLICY_DENIED"?): return L("Nessie’s policy does not allow this agent in this channel.")
    case (403, "CHANNEL_SYSTEM_MANAGED"?): return L("Agents can’t be added to system conversations.")
    case (404, "AGENT_NOT_FOUND"?): return L("This agent is no longer available in the selected team.")
    default: return failureText(error, fallback: L("Could not invite this agent. Please try again."))
    }
  }

  func dismiss(_ agent: PendingAgent) {
    pendingAgents.removeAll { $0.id == agent.id }
    inviteErrors[agent.id] = nil
  }

  // MARK: Files

  /// Uploads each file in turn; the draft stays unsendable until every one has finished or failed.
  func attach(_ incoming: [ChatIncomingFile]) async {
    guard !draft.locked, !draft.sending else { return }
    let room = ChatComposerLimits.files - draft.attachments.count - draft.busyFiles
    let accepted = Array(incoming.prefix(max(0, room)))
    if accepted.count < incoming.count {
      error = String(format: L("You can attach up to %lld files per message."), Int64(ChatComposerLimits.files))
    }
    draft.busyFiles += accepted.count
    var failed: [String] = []
    for item in accepted {
      defer { draft.busyFiles -= 1 }
      do {
        let loaded = try await item.load()
        guard loaded.data.count <= ChatComposerLimits.fileBytes else {
          failed.append(item.name)
          continue
        }
        let saved = try await api.upload(loaded.data, name: item.name, mime: loaded.mime)
        guard !saved.id.isEmpty else { throw ChatFailure(message: L("Could not read the selected file.")) }
        draft.attachments.append(
          ChatDraftFile(id: saved.id, filename: saved["filename"].text.isEmpty ? item.name : saved["filename"].text))
      } catch {
        guard api.isActive, !(error is CancellationError) else { return }
        failed.append(item.name)
      }
    }
    if !failed.isEmpty {
      error = String(format: L("These files could not be attached: %@"), failed.formatted(.list(type: .and)))
    }
  }

  func attach(urls: [URL]) async {
    await attach(
      urls.map { url in
        ChatIncomingFile(name: url.lastPathComponent) {
          let access = url.startAccessingSecurityScopedResource()
          defer { if access { url.stopAccessingSecurityScopedResource() } }
          let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
          return (try Data(contentsOf: url), mime)
        }
      })
  }

  func attach(photos: [PhotosPickerItem]) async {
    await attach(
      photos.enumerated().map { index, item in
        let type = item.supportedContentTypes.first ?? .data
        return ChatIncomingFile(name: "attachment-\(index + 1)." + (type.preferredFilenameExtension ?? "bin")) {
          guard let data = try await item.loadTransferable(type: Data.self) else {
            throw ChatFailure(message: L("Could not read the selected file."))
          }
          return (data, type.preferredMIMEType ?? "application/octet-stream")
        }
      })
  }

  /// Removes an uploaded file from the draft and from the server, which frees it.
  func remove(_ file: ChatDraftFile) async {
    guard !draft.locked, !draft.sending, !draft.attachmentBusy else { return }
    draft.busyFiles += 1
    defer { draft.busyFiles -= 1 }
    do {
      try await api.get("/api/attachments/" + file.id, "DELETE")
      draft.attachments.removeAll { $0.id == file.id }
    } catch {
      guard api.isActive, !(error is CancellationError) else { return }
      if (error as? ChatFailure)?.status == 404 {
        draft.attachments.removeAll { $0.id == file.id }
      } else {
        self.error = failureText(error, fallback: L("The file could not be removed. Try again."))
      }
    }
  }
}
