import Foundation

// What each specialised approval asks a person to decide, read from the viewer-scoped responses the web cards
// read. Nothing here draws or localises: every value is checked before a view may offer a press.

private func numeric(_ value: ChatValue) -> Double? {
  if case .number(let amount) = value { return amount }
  return nil
}

private func wholeNumber(_ value: ChatValue) -> Int? {
  guard let amount = numeric(value), amount >= 0, amount.rounded() == amount, amount < 1_000_000_000_000 else {
    return nil
  }
  return Int(amount)
}

private func plainText(_ value: ChatValue) -> String? {
  if case .string(let text) = value { return text }
  return nil
}

// MARK: - DeepCRM

/// `context.deepCrm` of a DeepCRM continuation: DeepCRM's own words, who asked, for which team.
struct NativeDeepCrmContext: Equatable {
  enum Kind: String { case confirm, approval }

  let kind: Kind
  let message: String
  let tool: String
  let requiredRole: String?
  let requesterUserID: String
  let requesterName: String?
  let agentName: String
  let teamID: String
  let teamName: String?
  let argumentsSummary: String

  init?(_ value: ChatValue) {
    guard let kind = Kind(rawValue: value["kind"].text), let message = plainText(value["message"]),
      let agent = plainText(value["agentName"]), let summary = plainText(value["argumentsSummary"]),
      !value["tool"].text.isEmpty, UUID(uuidString: value["requesterUserId"].text) != nil,
      UUID(uuidString: value["teamId"].text) != nil
    else { return nil }
    let role = value["requiredRole"]
    guard role == .null || ["admin", "owner"].contains(role.text) else { return nil }
    self.kind = kind
    self.message = message
    tool = value["tool"].text
    requiredRole = role == .null ? nil : role.text
    requesterUserID = value["requesterUserId"].text
    requesterName = value["requesterName"].text.isEmpty ? nil : value["requesterName"].text
    agentName = agent
    teamID = value["teamId"].text
    teamName = value["teamName"].text.isEmpty ? nil : value["teamName"].text
    argumentsSummary = summary
  }
}

/// The viewer's live standing for the team the session acts in (`crm.viewer` of the DeepCRM product).
struct NativeDeepCrmViewer: Equatable {
  let userID: String
  let teamID: String
  let role: String?
  let signedIn: Bool

  static let productSlug = "deep-crm"

  /// Nil when the products list sent no DeepCRM verdict the card can read.
  static func read(products: ChatValue, userID: String, teamID: String) -> NativeDeepCrmViewer? {
    guard let product = products.items.first(where: { $0["slug"].text == productSlug }) else { return nil }
    let viewer = product["crm"]["viewer"]
    guard case .object = viewer, case .flag(let signedIn) = viewer["signedIn"] else { return nil }
    let role = viewer["role"].text
    return NativeDeepCrmViewer(userID: userID, teamID: teamID,
      role: ["owner", "admin", "member"].contains(role) ? role : nil, signedIn: signedIn)
  }
}

/// Who may press: DeepCRM's `confirm` is answered by the person the run acts for, its `approval` by a different
/// team admin or owner who is signed in with UnlikeOtherAI for the request's team. The route checks the same.
enum NativeDeepCrmStanding: Equatable {
  case mayPress, requester, notPerson, notSignedIn, role

  static func of(_ context: NativeDeepCrmContext, viewer: NativeDeepCrmViewer) -> NativeDeepCrmStanding {
    let signedIn = viewer.signedIn && NativeApprovalModel.sameID(viewer.teamID, context.teamID)
    if context.kind == .confirm {
      guard NativeApprovalModel.sameID(viewer.userID, context.requesterUserID) else { return .notPerson }
      return signedIn ? .mayPress : .notSignedIn
    }
    if NativeApprovalModel.sameID(viewer.userID, context.requesterUserID) { return .requester }
    guard signedIn else { return .notSignedIn }
    let allowed = context.requiredRole == "owner"
      ? viewer.role == "owner" : viewer.role == "owner" || viewer.role == "admin"
    return allowed ? .mayPress : .role
  }
}

// MARK: - A customer record change

/// `context.clientsRecord`: the entry the approval applies, named by id and never by customer text.
struct NativeRecordContext: Equatable {
  let entryID: String
  let conversationID: String
  let inboundMessageID: String

  init?(_ approval: ChatValue) {
    let value = approval["context"]["clientsRecord"]
    guard UUID(uuidString: value["entryId"].text) != nil, UUID(uuidString: value["conversationId"].text) != nil,
      UUID(uuidString: value["inboundMessageId"].text) != nil, ["stage", "follow_up"].contains(value["kind"].text)
    else { return nil }
    entryID = value["entryId"].text
    conversationID = value["conversationId"].text
    inboundMessageID = value["inboundMessageId"].text
  }
}

/// One entry of the conversation's records as the viewer reads it, with what it would change.
struct NativeRecordEntry: Equatable {
  let id: String
  let kind: String
  let status: String
  let approvalID: String?
  let agent: String
  let stage: String
  let title: String
  let dueDate: String
  let clientLabel: String?
  let currentStage: String?
  let assignee: String?
  let failureReason: String?
  let canDecide: Bool
  let recordPath: String?

  init?(_ record: ChatValue) {
    let value = record["value"]
    guard UUID(uuidString: record["id"].text) != nil, ["stage", "follow_up"].contains(record["kind"].text),
      value["kind"].text == record["kind"].text, !record["status"].text.isEmpty
    else { return nil }
    id = record["id"].text
    kind = record["kind"].text
    status = record["status"].text
    approvalID = record["approvalId"].text.isEmpty ? nil : record["approvalId"].text
    agent = record["agent"]["name"].text
    stage = value["stage"].text
    title = value["title"].text
    dueDate = value["dueDate"].text
    let proposal = record["proposal"]
    clientLabel = proposal["clientLabel"].text.isEmpty ? nil : proposal["clientLabel"].text
    currentStage = proposal["currentStage"].text.isEmpty ? nil : proposal["currentStage"].text
    assignee = proposal["assigneeName"].text.isEmpty ? nil : proposal["assigneeName"].text
    failureReason = record["failureReason"].text.isEmpty ? nil : record["failureReason"].text
    canDecide = record["canDecide"].yes
    let target = proposal["clientRecord"]
    recordPath = target == .null ? nil : "/comms/records/" + ["provider", "teamId", "objectId", "recordId"]
      .map { inboxSegment(target[$0].text) }.joined(separator: "/")
  }

  /// The entry of this approval in `GET /api/v1/comms/conversations/:id/records`.
  static func find(in records: ChatValue, context: NativeRecordContext) -> NativeRecordEntry? {
    records["records"].items.first { $0["id"].text.lowercased() == context.entryID.lowercased() }
      .flatMap { NativeRecordEntry($0) }
  }

  /// Consent needs the whole action on screen: a next step whose assignee cannot be named is not offered.
  var showable: Bool { kind != "follow_up" || assignee != nil }

  /// An open proposal of exactly this approval that this reader may answer.
  func answerable(approvalID expected: String) -> Bool {
    status == "awaiting_approval" && canDecide && showable
      && approvalID.map { NativeApprovalModel.sameID($0, expected) } == true
  }
}

// MARK: - An outreach batch

/// What a batch's Send would send (`OutreachBatchPreview`), the one value the review and the card both draw.
struct NativeOutreachPreview: Equatable {
  struct Language: Equatable {
    let tag: String
    let recipients: Int
    let subject: String?
    let body: String?
  }

  static let skipOrder = ["optedOut", "declined", "notConfirmed", "suppressed", "noAddress", "duplicate",
    "restricted", "tooRecent", "noApprovedTemplate", "missingField"]

  let batchID: String
  let name: String
  let channel: String
  let purpose: String
  let address: String
  let label: String
  let recipients: Int
  let skipped: [(key: String, count: Int)]
  let scheduledFor: String?
  let languages: [Language]
  let segments: Int?
  let credits: Double?
  let currency: String?
  let translations: Int

  init?(_ value: ChatValue) {
    guard UUID(uuidString: value["batchId"].text) != nil, let name = plainText(value["name"]),
      ["email", "sms", "whatsapp"].contains(value["channel"].text),
      ["marketing", "service"].contains(value["purpose"].text),
      let recipients = wholeNumber(value["recipients"]), case .object = value["skipped"]
    else { return nil }
    var skipped: [(key: String, count: Int)] = []
    for key in Self.skipOrder {
      guard let count = wholeNumber(value["skipped"][key]) else { return nil }
      if count > 0 { skipped.append((key, count)) }
    }
    var languages: [Language] = []
    for entry in value["languages"].items {
      guard let count = wholeNumber(entry["recipients"]), !entry["language"].text.isEmpty else { return nil }
      let sample = entry["sample"]
      languages.append(Language(tag: entry["language"].text, recipients: count,
        subject: plainText(sample["subject"]).flatMap { $0.isEmpty ? nil : $0 }, body: plainText(sample["body"])))
    }
    batchID = value["batchId"].text
    self.name = name
    channel = value["channel"].text
    purpose = value["purpose"].text
    address = value["endpoint"]["address"].text
    label = value["endpoint"]["label"].text
    self.recipients = recipients
    self.skipped = skipped
    scheduledFor = value["scheduledFor"].text.isEmpty ? nil : value["scheduledFor"].text
    self.languages = languages.enumerated().sorted {
      $0.element.recipients != $1.element.recipients ? $0.element.recipients > $1.element.recipients
        : $0.offset < $1.offset
    }.map(\.element)
    let estimate = value["estimate"]
    segments = wholeNumber(estimate["segments"])
    credits = numeric(estimate["credits"])
    currency = estimate["currency"].text.isEmpty ? nil : estimate["currency"].text
    translations = wholeNumber(estimate["translations"]) ?? 0
  }

  static func == (left: NativeOutreachPreview, right: NativeOutreachPreview) -> Bool {
    left.batchID == right.batchID && left.recipients == right.recipients && left.languages == right.languages
      && left.skipped.map(\.key) == right.skipped.map(\.key) && left.skipped.map(\.count) == right.skipped.map(\.count)
  }
}

/// One answer of `POST …/batches/:id/review`: how far the audience is read, or what Send would send.
struct NativeOutreachReview: Equatable {
  let revision: Int
  let looked: Int
  let total: Int
  let preview: NativeOutreachPreview?

  /// Nil when the answer is not for this batch, or is a preview that cannot be trusted.
  init?(_ result: ChatValue, batchID: String) {
    let batch = result["batch"]
    guard NativeApprovalModel.sameID(batch["id"].text, batchID) else { return nil }
    let progress = batch["audienceProgress"]
    looked = wholeNumber(progress["looked"]) ?? 0
    total = wholeNumber(progress["total"]) ?? 0
    revision = wholeNumber(batch["revision"]) ?? 0
    if result["preview"] == .null {
      preview = nil
    } else {
      guard let read = NativeOutreachPreview(result["preview"]), NativeApprovalModel.sameID(read.batchID, batchID),
        revision >= 1
      else { return nil }
      preview = read
    }
  }

  /// Send is offered only for a preview of this batch that names somebody to send to.
  var sendable: Bool { (preview?.recipients ?? 0) > 0 && revision >= 1 }
}
