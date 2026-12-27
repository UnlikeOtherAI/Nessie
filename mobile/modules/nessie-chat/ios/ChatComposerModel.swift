import Foundation
import Observation

/// What the composer knows about the conversation it posts to, read when it acts so a renewed directory is used.
struct ChatComposerContext {
  let channel: ChatValue
  let thread: String
  let root: String?
  let agents: [ChatValue]
  var mentions: ChatMentions
  /// Every room the person can see, for the `#` list.
  var rooms: [ChatValue] = []
  /// The room is a conversation with one agent, which is what a goal is set with.
  var conversationAgent: ChatValue?
  var conversationHasAgent: Bool { conversationAgent != nil }
  /// The Personal Assistant's own conversation, where a run on a computer is not offered.
  var assistantRoom = false
  /// What the surface lets the box offer; a family team's chats get a plain one.
  var policy = ChatComposerPolicy.work
  /// The document this conversation with the designer was opened from. Its messages carry no files.
  @MainActor var design: DocsDesignContext? { root == nil ? DocsDesignChats.context(thread: thread) : nil }
  /// Called before posting when sending from an agent home without an active thread yet.
  var openThread: (() async throws -> (channelID: String, threadID: String))? = nil
  /// Called after an opening message lands cleanly so the host opens the conversation.
  var openedThread: ((String, String) -> Void)? = nil

  /// A standard room may ask a mentioned outsider to join; a DM or a system conversation may not.
  var mayAskToInvite: Bool { channel["type"].text == "standard" && channel["systemChannelType"].text.isEmpty }
  /// The agents the room runs, which a run on a computer may use.
  var boundAgents: [ChatValue] {
    assistantRoom ? [] : agents.filter { $0.servesChannel(channel.id) }
  }
}

enum ChatComposerLimits {
  static let characters = 4000
  static let files = 10
  static let fileBytes = 25 * 1024 * 1024
}

/// The composer's work: turning a draft into one send whose outcome is never lost, and what surrounds it (a
/// credential held for the vault, a mention that reaches outside the room, an agent that is not in the room).
/// The draft carries what must survive a relaunch; this object carries what is only true while the screen is up.
@MainActor @Observable final class ChatComposerModel {
  struct Turn {
    let content: String
    let agentIDs: [String]
    let goal: Bool
    /// Personal Assistants addressed by the agent and the person each answers for.
    var presences: [ChatSendAttempt.Presence] = []
  }
  struct Delivery {
    let channelMentionUserIDs: [String]
    let directUserIDs: [String]
  }
  struct PendingAgent: Identifiable, Equatable {
    let id: String
    let name: String
    let channelID: String
    let channelLabel: String
    let canBind: Bool
    let trigger: String
  }
  struct SecretCapture {
    let value: String
    let kind: ChatDetectedSecret.Kind
    let replacement: String
    let agentIDs: [String]
    var presences: [ChatSendAttempt.Presence] = []
    /// The project the secret may be saved to beside Personal; never preselected.
    let projectID: String?
    /// The text was too long to post and is being sent as a file.
    let asFile: Bool
  }
  struct AudiencePrompt {
    let turn: Turn
    let ids: [String]
    var outsiders: [ChatMentions.Candidate]
    let canInvite: Bool
    let announcement: Bool
    var working = false
    var error: String?
  }
  enum AudienceChoice { case direct, invite, channel }
  struct BrowserChoice: Equatable {
    let id: String
    let label: String
  }

  var api: ChatAPI
  let draft: ChatComposerDraft
  var visit = ChatComposerVisit()
  let refresh: (ChatSendAttempt?) async throws -> Void
  /// Told `<thread>/<message>` once the server has the message.
  var sent: (String) -> Void = { _ in }
  var error: String?
  var openingError: String?
  var working = false
  var requiresConfirmation = false
  var pendingAgents: [PendingAgent] = []
  var uploads: [ChatUpload] = []
  var invitingAgent: String?
  var inviteErrors: [String: String] = [:]
  var secret: SecretCapture?
  var secretWorking = false
  var secretError: String?
  var audience: AudiencePrompt?
  /// A draft longer than a message may be, held while the person chooses to send it as a file.
  var oversize: String?
  var browser: BrowserChoice?

  init(api: ChatAPI, draft: ChatComposerDraft, refresh: @escaping (ChatSendAttempt?) async throws -> Void) {
    self.api = api
    self.draft = draft
    self.refresh = refresh
  }

  /// A send that was started and never answered: the same request is repeated, never a new message.
  var outcomeUnknown: Bool { draft.attempt?.sourcePosted == false && !working }
  var directUnconfirmed: Bool { draft.attempt?.sourcePosted == true && !working }
  var busy: Bool { working || draft.sending || audience != nil || secret != nil }

  func failureText(_ error: Error, fallback: String) -> String {
    (error as? ChatFailure)?.message ?? (error.localizedDescription.isEmpty ? fallback : error.localizedDescription)
  }

  /// Send what is typed, or repeat the send that is waiting for an answer.
  func submit(_ context: ChatComposerContext, goal: Bool = false) async {
    guard visit.id != nil, !busy, !draft.attachmentBusy else { return }
    error = nil
    openingError = nil
    if let attempt = draft.attempt {
      await deliver(attempt, context)
      return
    }
    let typed = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard goal ? !typed.isEmpty : (!typed.isEmpty || !draft.attachments.isEmpty) else { return }
    let content = goal ? String(format: L("Set a goal and continue until it is finished: %@"), typed) : typed
    let addressed = context.mentions.addressedAgents(in: typed, picked: draft.agents, people: draft.people)
    if addressed.ambiguous {
      error = L("Pick each assistant again from the @ menu. Two of them have the same name.")
      return
    }
    if addressed.missing {
      error = L("A mentioned assistant is no longer in this conversation. Update the mention before sending.")
      return
    }
    let agents = addressed.plain.filter { draft.address.count == 0 || draft.address.agents[$0] != nil }
    await compose(Turn(content: content, agentIDs: agents, goal: goal, presences: addressed.presences), context)
  }

  /// The checks a send passes before a request: length, credentials, then who a mention reaches.
  func compose(_ turn: Turn, _ context: ChatComposerContext) async {
    guard turn.content.count <= ChatComposerLimits.characters else {
      oversize = turn.content
      return
    }
    if let found = ChatSecretScan.detect(turn.content).first {
      await hold(found, turn: turn, context, asFile: false)
      return
    }
    working = true
    defer { working = false }
    let picked = !draft.people.isEmpty || !draft.agents.isEmpty
    guard context.mayAskToInvite || picked, turn.content.contains("@") else {
      await start(turn, delivery: nil, context)
      return
    }
    guard let delivery = await resolveAudience(turn, context) else { return }
    await start(turn, delivery: delivery, context)
  }

  func start(
    _ turn: Turn, delivery: Delivery?, _ context: ChatComposerContext, extraFiles: [String] = []
  ) async {
    // One attempt per draft: a send that began while another composer on this destination was still asking
    // about its audience must not replace the one already made.
    guard visit.id != nil, draft.attempt == nil else { return }
    let announcement = context.channel["adminOnlyPosting"].yes && context.channel["visibility"].text == "public"
    let attempt = ChatSendAttempt(
      clientMessageId: UUID().uuidString, content: turn.content,
      attachmentIds: draft.attachments.map(\.id) + extraFiles, agentIds: turn.agentIDs,
      rootMessageId: context.root, alsoSendToChannel: context.root != nil && draft.alsoSend,
      channelMentionUserIds: delivery?.channelMentionUserIDs,
      directCopies: (delivery?.directUserIDs ?? []).map {
        ChatSendAttempt.DirectCopy(userId: $0, clientMessageId: UUID().uuidString)
      },
      sourcePosted: false, explicitGoalIntent: turn.goal,
      requiresConfirmation: requiresConfirmation && announcement && context.root == nil,
      kelpieDeviceId: browser?.id, nativeBrowserClientId: api.nativeBrowserClientID,
      presenceMentions: turn.presences.isEmpty ? nil : turn.presences, requested: false,
      designContext: context.design)
    draft.attempt = attempt
    draft.flush()
    await deliver(attempt, context)
  }

  /// Posts the attempt, then each direct copy, and lets the draft go only once everything is acknowledged. The
  /// post is repeated with the same key on every retry, and it is what shows whether the source still stands:
  /// a send is never settled by a refusal of its retry.
  func deliver(_ saved: ChatSendAttempt, _ context: ChatComposerContext) async {
    // The draft's own flag is the claim, so a second composer on the same destination (an iPad column beside
    // the full screen) cannot send the same attempt while this one is out.
    guard let original = visit.id, !draft.sending, draft.attempt?.clientMessageId == saved.clientMessageId else {
      return
    }
    working = true
    draft.sending = true
    defer {
      working = false
      draft.sending = false
    }
    var attempt = saved
    // Only an attempt that was never requested can be settled by a refusal; one stored before this was
    // recorded is treated as requested.
    let mayHaveBeenAccepted = attempt.requested != false
    do {
      let threadID: String
      if !context.thread.isEmpty {
        threadID = context.thread
      } else if let existing = attempt.targetThreadId, !existing.isEmpty {
        threadID = existing
      } else if let openThread = context.openThread {
        let target = try await openThread()
        guard draft.attempt?.clientMessageId == attempt.clientMessageId else { return }
        threadID = target.threadID
        attempt.targetChannelId = target.channelID
        attempt.targetThreadId = threadID
        draft.attempt = attempt
        draft.flush()
        guard visit.accepts(original) else { return }
      } else {
        throw ChatFailure(message: L("Conversation unavailable"))
      }
      if attempt.requested != true {
        attempt.requested = true
        draft.attempt = attempt
        draft.flush()
      }
      let base = "/api/v1/messaging/threads/" + threadID + "/messages"
      let result = try await api.get(base, "POST", ChatSendReconciliation.requestBody(attempt))
      guard draft.attempt?.clientMessageId == attempt.clientMessageId else { return }
      track(result, context)
      sent(threadID + "/" + result["message"].id)
      if !attempt.directCopies.isEmpty {
        // Accepted, so only the copies are outstanding from here on, whatever the source turns out to say.
        attempt.sourcePosted = true
        draft.attempt = attempt
        draft.flush()
        guard result["message"]["content"].text == attempt.content, result["message"]["deletedAt"] == .null else {
          throw ChatSourceChanged(message: L("The message changed before its direct copies were sent."))
        }
      }
      for copy in attempt.directCopies {
        try await sendDirect(copy, content: attempt.content)
        guard draft.attempt?.clientMessageId == attempt.clientMessageId else { return }
        attempt.directCopies.removeAll { $0 == copy }
        draft.attempt = attempt
        draft.flush()
      }
      draft.clear()
      requiresConfirmation = false
      try? await refresh(attempt)
      if context.thread.isEmpty, visit.accepts(original) {
        context.openedThread?(attempt.targetChannelId ?? context.channel.id, threadID)
      }
    } catch {
      settle(error, attempt, mayHaveBeenAccepted: mayHaveBeenAccepted)
    }
  }

  private func sendDirect(_ copy: ChatSendAttempt.DirectCopy, content: String) async throws {
    let room = try await api.get("/api/v1/messaging/dm/" + copy.userId, "POST", [:])
    guard UUID(uuidString: room["defaultThreadId"].text) != nil else {
      throw ChatFailure(message: L("Conversation unavailable"))
    }
    try await api.get(
      "/api/v1/messaging/threads/" + room["defaultThreadId"].text + "/messages", "POST",
      ["content": content, "clientMessageId": copy.clientMessageId, "directTextRecipientId": copy.userId])
  }

  /// A refusal of the first request says no message was made, so the draft unlocks with the reason. Anything
  /// else leaves the attempt in place, with its key and its audience, and the composer offers the same request
  /// again; a refusal that someone can act on (a sign-in, an access) is said without settling it.
  private func settle(_ failure: Error, _ attempt: ChatSendAttempt, mayHaveBeenAccepted: Bool) {
    if draft.releaseUnsentOpening(attempt.clientMessageId) {
      draft.flush()
      if !(failure is CancellationError), api.isActive {
        openingError = (failure as? ChatFailure)?.message ?? L("Could not start a conversation. Please try again.")
      }
      return
    }
    guard !(failure is CancellationError), api.isActive, draft.attempt?.clientMessageId == attempt.clientMessageId
    else { return }
    switch ChatSendReconciliation.settlement(
      failure, mayHaveBeenAccepted: mayHaveBeenAccepted, sourcePosted: attempt.sourcePosted)
    {
    case .unlock(let reason):
      draft.attempt = nil
      draft.flush()
      error = reason
    case .keep(let notice):
      error = notice
    }
  }

  /// The post exists and only its direct copies are outstanding: stop trying them and let the draft go.
  func stopRetryingDirectCopies() {
    guard !working, draft.attempt?.sourcePosted == true else { return }
    draft.clear()
    error = nil
  }

  private func track(_ result: ChatValue, _ context: ChatComposerContext) {
    for invite in result["pendingAgentInvites"].items where !pendingAgents.contains(where: { $0.id == invite.id }) {
      pendingAgents.append(
        PendingAgent(
          id: invite.id, name: invite["name"].text, channelID: context.channel.id,
          channelLabel: context.channel.label, canBind: context.channel["viewerCanManageAgents"].yes,
          trigger: result["message"].id))
    }
  }
}
