import Foundation
import Observation

/// What the composer knows about the conversation it posts to, read when it acts so a renewed directory is used.
struct ChatComposerContext {
  let channel: ChatValue
  let thread: String
  let root: String?
  let agents: [ChatValue]
  let mentions: ChatMentions
  /// Every room the person can see, for the `#` list.
  var rooms: [ChatValue] = []
  /// The room is a conversation with one agent, which is what a goal is set with.
  var conversationHasAgent = false
  /// The Personal Assistant's own conversation, where a run on a computer is not offered.
  var assistantRoom = false

  /// A standard room may ask a mentioned outsider to join; a DM or a system conversation may not.
  var mayAskToInvite: Bool { channel["type"].text == "standard" && channel["systemChannelType"].text.isEmpty }
  /// The agents the room runs, which a run on a computer may use.
  var boundAgents: [ChatValue] {
    assistantRoom ? [] : agents.filter { agent in agent["channelIds"].items.contains { $0.text == channel.id } }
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

  let api: ChatAPI
  let draft: ChatComposerDraft
  let refresh: (ChatSendAttempt?) async throws -> Void
  var error: String?
  var working = false
  var requiresConfirmation = false
  var pendingAgents: [PendingAgent] = []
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

  private func addressedAgents(in text: String) -> [String] {
    draft.agents.filter { text.contains("@" + $0.value) }.keys.sorted()
  }

  /// Send what is typed, or repeat the send that is waiting for an answer.
  func submit(_ context: ChatComposerContext, goal: Bool = false) async {
    guard !busy, !draft.attachmentBusy else { return }
    error = nil
    if let attempt = draft.attempt {
      await deliver(attempt, context)
      return
    }
    let typed = draft.text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard goal ? !typed.isEmpty : (!typed.isEmpty || !draft.attachments.isEmpty) else { return }
    let content = goal ? String(format: L("Set a goal and continue until it is finished: %@"), typed) : typed
    await compose(Turn(content: content, agentIDs: addressedAgents(in: typed), goal: goal), context)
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
    guard context.mayAskToInvite, turn.content.contains("@") else {
      await start(turn, delivery: nil, context)
      return
    }
    guard let delivery = await resolveAudience(turn, context) else { return }
    await start(turn, delivery: delivery, context)
  }

  func start(
    _ turn: Turn, delivery: Delivery?, _ context: ChatComposerContext, extraFiles: [String] = []
  ) async {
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
      kelpieDeviceId: browser?.id)
    draft.attempt = attempt
    draft.flush()
    await deliver(attempt, context)
  }

  private static func body(_ attempt: ChatSendAttempt) -> [String: Any] {
    var body: [String: Any] = ["content": attempt.content, "clientMessageId": attempt.clientMessageId]
    if !attempt.attachmentIds.isEmpty { body["attachmentIds"] = attempt.attachmentIds }
    if !attempt.agentIds.isEmpty {
      body["agentMentions"] = attempt.agentIds.map { ["type": "agent", "agentId": $0] }
    }
    if attempt.explicitGoalIntent { body["explicitGoalIntent"] = true }
    if let ids = attempt.channelMentionUserIds { body["channelMentionUserIds"] = ids }
    if let root = attempt.rootMessageId {
      body["rootMessageId"] = root
      body["alsoSendToChannel"] = attempt.alsoSendToChannel
    }
    if attempt.requiresConfirmation { body["requiresConfirmation"] = true }
    if let device = attempt.kelpieDeviceId { body["kelpieDeviceId"] = device }
    return body
  }

  /// Posts the attempt, then each direct copy, and lets the draft go only once everything is acknowledged.
  func deliver(_ saved: ChatSendAttempt, _ context: ChatComposerContext) async {
    working = true
    draft.sending = true
    defer {
      working = false
      draft.sending = false
    }
    var attempt = saved
    do {
      if !attempt.sourcePosted {
        let base = "/api/threads/" + context.thread + "/messages"
        let result = try await api.get(base, "POST", Self.body(attempt))
        track(result, context)
        if !attempt.directCopies.isEmpty {
          guard result["message"]["content"].text == attempt.content, result["message"]["deletedAt"] == .null else {
            throw ChatFailure(message: L("The message changed before its direct copies were sent."))
          }
          attempt.sourcePosted = true
          draft.attempt = attempt
          draft.flush()
        }
      }
      for copy in attempt.directCopies {
        try await sendDirect(copy, content: attempt.content)
        attempt.directCopies.removeAll { $0 == copy }
        draft.attempt = attempt
        draft.flush()
      }
      draft.clear()
      requiresConfirmation = false
      try? await refresh(attempt)
    } catch {
      settle(error, attempt)
    }
  }

  private func sendDirect(_ copy: ChatSendAttempt.DirectCopy, content: String) async throws {
    let room = try await api.get("/api/dm/" + copy.userId, "POST", [:])
    guard UUID(uuidString: room["defaultThreadId"].text) != nil else {
      throw ChatFailure(message: L("Conversation unavailable"))
    }
    try await api.get(
      "/api/threads/" + room["defaultThreadId"].text + "/messages", "POST",
      ["content": content, "clientMessageId": copy.clientMessageId, "directTextRecipientId": copy.userId])
  }

  /// A refusal says no message was made, so the draft unlocks with the reason; anything else leaves the
  /// attempt in place and the composer offers the same request again.
  private func settle(_ failure: Error, _ attempt: ChatSendAttempt) {
    guard !(failure is CancellationError), api.isActive else { return }
    // Once the post exists only its direct copies are outstanding, and the composer says so while the attempt stays.
    if !attempt.sourcePosted, let refused = failure as? ChatFailure, refused.refusedDefinitively {
      draft.attempt = nil
      draft.flush()
      error = refused.message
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
