import Foundation

/// The draft of an email watch set up from a conversation with the Personal Assistant, and the calls the
/// web editor makes for it: the registered choices, the one setup writer, the person's own approval of
/// automatic replies, and the mailbox's Inbox choice when somebody else answers it.
@MainActor
final class ConversationEmailSetupModel: ObservableObject {
  struct Place {
    let agentID: String
    let channelID: String
    let threadID: String
    /// The room is an agent's conversation with one person, so a new watch gets a conversation of its own.
    let ownConversation: Bool
    /// Set up inside one of those conversations, the watch may post there instead.
    let hereOffered: Bool
  }

  let api: ChatAPI
  let place: Place

  @Published var name = ""
  @Published var instructions = ""
  @Published var account: String? { didSet { if account != oldValue { accountChanged() } } }
  @Published var behaviour: String? = "review"
  @Published var sender: String?
  @Published var duration: String? = "30d"
  @Published var postHere = false
  @Published private(set) var options: ChatValue = .null
  @Published private(set) var loading = false
  @Published private(set) var optionsFailed = false
  @Published private(set) var saving = false
  @Published private(set) var problem: String?
  /// The mailbox's Inbox choices, read only when somebody else already answers new email there.
  @Published private(set) var routing: ChatValue = .null
  @Published private(set) var handingOver = false
  @Published private(set) var handoverProblem: String?

  init(api: ChatAPI, place: Place) {
    self.api = api
    self.place = place
  }

  /// Each opening starts a new draft.
  func reset() {
    name = ""
    instructions = ""
    account = nil
    behaviour = "review"
    sender = nil
    duration = "30d"
    postHere = false
    problem = nil
  }

  // MARK: Choices

  static func key(_ reference: ChatValue) -> String { reference["kind"].text + ":" + reference["id"].text }

  /// The server writes an account's label as `<label> · <address>`, or the bare address.
  static func address(_ label: String) -> String {
    label.components(separatedBy: " · ").last ?? label
  }

  /// The Personal Assistant watches its owner's own mailboxes only.
  var accounts: [ChatValue] { options["accounts"].items.filter { $0["personal"].yes } }
  var correspondents: [ChatValue] { options["correspondents"].items }
  var choice: ChatValue? { accounts.first { Self.key($0["account"]) == account } }
  var correspondent: ChatValue? { correspondents.first { Self.key($0["account"]) == sender } }
  var replies: Bool { behaviour != "review" }
  var automatic: Bool { behaviour == "automatic" }
  var automaticOffered: Bool { choice?["automaticReplyEligible"].yes == true }
  var readBlocked: Bool { choice.map { !$0["readerEligible"].yes } ?? false }

  /// Where a person turns on the access the watch needs.
  var accessAddress: String? {
    guard let reference = choice?["account"], reference["id"].isUUID else { return nil }
    let id = (reference["kind"].text == "provider" ? "comms:" : "mailbox:") + reference["id"].text
    return "/settings/accounts/" + id
  }

  private var routeID: String? {
    guard let reference = choice?["account"], reference["id"].isUUID else { return nil }
    return (reference["kind"].text == "provider" ? "comms:" : "mailbox:") + reference["id"].text
  }

  /// Who holds new Inbox email now, when that keeps this watch from hearing of it.
  private var blocker: String? {
    guard let action = choice?["incomingMailActions"]["inboxEffectiveAction"].text,
          !action.isEmpty, action != "none"
    else { return nil }
    return action
  }

  var inboxTaken: Bool { blocker != nil }
  var canHandOver: Bool { routing["canManage"].yes }

  var inboxSentence: String? {
    guard let blocker else { return nil }
    let named = routing["agents"].items.first { $0.id == blocker }?["name"].text
      ?? (choice?["currentReader"]["agentId"].text == blocker ? choice?["currentReader"]["name"].text : nil)
    return String(format: L("%@ already answers new email in Inbox."), named ?? L("Another agent"))
  }

  private func accountChanged() {
    sender = nil
    routing = .null
    handoverProblem = nil
    if automatic && !automaticOffered { behaviour = "review" }
    Task { await readRouting() }
  }

  // MARK: Reading

  func load() async {
    loading = true
    optionsFailed = false
    do {
      let value = try await api.get(
        "/api/v1/workflows/agents/" + place.agentID + "/email-trigger-options",
        forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      options = value
      await readRouting()
    } catch where !Task.isCancelled && api.isActive {
      optionsFailed = true
    } catch {}
    loading = false
  }

  private func readRouting() async {
    guard inboxTaken, let routeID else { return }
    do {
      let value = try await api.get("/api/v1/identity/accounts/" + routeID + "/mail-automation", forceNetwork: true)
      guard api.isActive, !Task.isCancelled, routeID == self.routeID else { return }
      routing = value
    } catch where !Task.isCancelled && api.isActive {
      handoverProblem = chatProblem(error, fallback: L("Unable to save trigger."))
    } catch {}
  }

  /// Sets the Inbox to No action, through the mailbox's own folder-choice writer.
  func handOver() async {
    guard canHandOver, !handingOver, let routeID, let choice else { return }
    handingOver = true
    handoverProblem = nil
    defer { handingOver = false }
    let inbox = choice["incomingMailActions"]["inboxFolderId"].text
    var folders: [String: Any] = [:]
    if case .object(let saved) = routing["folderActions"] {
      for (folder, action) in saved { folders[folder] = action.text }
    }
    folders[inbox.isEmpty ? "INBOX" : inbox] = "none"
    var body: [String: Any] = ["defaultAction": routing["defaultAction"].text, "folderActions": folders]
    if case .array = routing["inboxAgentIds"] { body["inboxAgentIds"] = routing["inboxAgentIds"].items.map(\.text) }
    do {
      _ = try await api.get("/api/v1/identity/accounts/" + routeID + "/mail-automation", "PUT", body)
      guard api.isActive, !Task.isCancelled else { return }
      await load()
    } catch where !Task.isCancelled && api.isActive {
      handoverProblem = chatProblem(error, fallback: L("Unable to save trigger."))
    } catch {}
  }

  // MARK: Saving

  private static let refusals: [String: String] = [
    "EMAIL_TRIGGER_INBOX_OVERRIDE": "New email in this mailbox’s Inbox already goes somewhere else.",
    "EMAIL_TRIGGER_READER_CONFLICT": "New email in this mailbox’s Inbox already goes somewhere else.",
    "EMAIL_TRIGGER_DESTINATION_UNAVAILABLE":
      "Choose a readable channel in this team where the agent is already present.",
    "EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED":
      "The person who set up this email trigger needs to join this channel. Open the channel, then try again.",
    "EMAIL_TRIGGER_DESTINATION_CONFLICT":
      "This watch already exists and posts somewhere else. " +
          "To change where it posts, ask the agent to move its updates.",
    "EMAIL_TRIGGER_CORRESPONDENT_REQUIRED": "Choose the address that gets replies.",
    "EMAIL_TRIGGER_AUTOMATIC_UNAVAILABLE": "Automatic replies are not available for this provider.",
    "EMAIL_TRIGGER_UNAVAILABLE": "Mailbox no longer available",
    "EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE": "The current email source could not be checked.",
    "EMAIL_TRIGGER_READER_ACCESS_REQUIRED":
      "This agent needs mailbox read access and enabled mail tools before it can review arrivals.",
  ]

  private var missing: String? {
    if choice == nil { return L("Choose a mailbox") }
    if readBlocked {
      return L("This agent needs mailbox read access and enabled mail tools before it can review arrivals.")
    }
    if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return L("Trigger name is required.") }
    if replies && correspondent == nil { return L("Choose the address that gets replies.") }
    return nil
  }

  private func body(_ choice: ChatValue) -> [String: Any] {
    var body: [String: Any] = [
      "account": ["kind": choice["account"]["kind"].text, "id": choice["account"]["id"].text],
      "name": name.trimmingCharacters(in: .whitespacesAndNewlines),
      "instructions": instructions, "replyBehavior": behaviour ?? "review",
      "targetChannelId": place.channelID,
    ]
    if !place.threadID.isEmpty { body["targetThreadId"] = place.threadID }
    if replies, let reference = correspondent?["account"] {
      body["senderAccount"] = ["kind": reference["kind"].text, "id": reference["id"].text]
    }
    if place.ownConversation { body["conversation"] = place.hereOffered && postHere ? "here" : "own" }
    return body
  }

  /// Saves the watch. The answer is where to take the person next: nil keeps the form open, an empty
  /// address means the conversation's own list shows the result.
  func save() async -> String? {
    guard !saving else { return nil }
    problem = missing
    guard problem == nil, let choice else { return nil }
    saving = true
    defer { saving = false }
    let result: ChatValue
    do {
      result = try await api.get(
        "/api/v1/workflows/agents/" + place.agentID + "/email-trigger", "POST", body(choice))
    } catch where !Task.isCancelled && api.isActive {
      let code = (error as? ChatFailure)?.code ?? ""
      problem = Self.refusals[code].map { L($0) } ?? chatProblem(error, fallback: L("Unable to save trigger."))
      // A routing refusal means the choices were stale: read them again so the Inbox press is offered.
      if code == "EMAIL_TRIGGER_INBOX_OVERRIDE" || code == "EMAIL_TRIGGER_READER_CONFLICT" { await load() }
      return nil
    } catch { return nil }
    guard api.isActive, !Task.isCancelled else { return nil }
    if result["kind"].text == "clients" { return result["source"]["settingsUrl"].text }
    let trigger = result["trigger"].id
    guard automatic, let reference = correspondent?["account"], !trigger.isEmpty else { return "" }
    return await allowReplies(trigger: trigger, sender: reference)
  }

  /// The owner's Save is the approval of what the form showed: the waiting request, then its approval.
  private func allowReplies(trigger: String, sender reference: ChatValue) async -> String? {
    let consent = "/api/v1/workflows/triggers/" + trigger + "/email-replies"
    do {
      let view = try await api.get(
        consent + "/request", "POST",
        ["senderAccount": ["kind": reference["kind"].text, "id": reference["id"].text]])
      let pending = view["requests"].items.first {
        $0["state"].text == "pending" && Self.key($0["scope"]["senderAccount"]) == Self.key(reference)
          && $0["scope"]["projectId"].text.isEmpty
      }
      guard let pending, pending.id.isUUID else {
        problem = L("Permission could not be checked or saved. Try again.")
        return nil
      }
      _ = try await api.get(consent + "/" + pending.id + "/approve", "POST", ["duration": duration ?? "30d"])
      return "/admin/automations/triggers/" + trigger
    } catch where !Task.isCancelled && api.isActive {
      // Saving again reuses the same watch, so the form stays open.
      problem = (error as? ChatFailure)?.code == "EMAIL_REPLY_PERMISSION_EXISTS"
        ? L("Stop the existing permission before allowing another reply watch for this sender.")
        : chatProblem(error, fallback: L("Permission could not be checked or saved. Try again."))
      return nil
    } catch { return nil }
  }
}
