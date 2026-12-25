import Foundation

/// A ticket trigger's settings while they are edited (`ticket-trigger-form.ts`).
struct AutoTicketForm: Equatable {
  static let allKinds = [
    "comment", "description", "moved", "thread_message", "document", "priority", "labels", "assignee"
  ]

  var boardID = ""
  /// Chosen only for a private agent; the server takes the project from the board.
  var projectID = ""
  var pickup: [String] = []
  var assignOnPickup = true
  var kinds = ["comment", "description", "moved", "thread_message", "document"]
  var sourceEvents = false
  var endOnTodo = false
  var endOnDone = true
  var endColumns: [String] = []
  /// Empty: an assignment or a column starts the work.
  var admission = ""
  var onAssignment = true
  var types: [String] = []
  var instructions = ""
  /// nil: never set, so it is not sent. `.null` turns it off.
  var research: ChatValue?

  init() {}

  init(_ config: ChatValue) {
    guard !config["boardId"].text.isEmpty else { return }
    boardID = config["boardId"].text
    pickup = Auto.strings(config["pickup"]["columnIds"])
    assignOnPickup = config["pickup"] == .null || config["pickup"]["assignOnPickup"] != .flag(false)
    if case .array = config["follow"]["kinds"] { kinds = Auto.strings(config["follow"]["kinds"]) }
    sourceEvents = config["follow"]["includeSourceEvents"].yes
    let ends = config["endOn"].items
    endOnTodo = ends.contains { $0["category"].text == "todo" }
    endOnDone = ends.contains { $0["category"].text == "done" }
    endColumns = ends.compactMap { Auto.filled($0.id) }
    admission = config["admission"].text == "legacy" ? "" : config["admission"].text
    onAssignment = config["onAssignment"].yes
    types = Auto.strings(config["typeIds"])
    instructions = config["instructions"]["general"].text
    research = Auto.fields(config)["boardResearch"]
  }

  func ends(_ column: ChatValue) -> Bool {
    let category = column["category"].text
    return endOnTodo && category == "todo" || endOnDone && category == "done" || endColumns.contains(column.id)
  }

  private var researchHolds: Bool {
    guard let research, research != .null else { return true }
    let tools = Auto.strings(research["crmRegistryEntryIds"])
    let reads = Auto.strings(research["crmReadRegistryEntryIds"])
    let named = ["coordinatorAgentId", "readyTriggerId", "readyColumnId"].allSatisfy { !research[$0].text.isEmpty }
    return named && !tools.isEmpty && !reads.isEmpty && tools.count <= 100 && reads.allSatisfy(tools.contains)
  }

  func config() throws -> [String: Any] {
    if boardID.isEmpty { throw AutoFormRefusal(adminText("triggers.ticket.errors.board"), field: "boardId") }
    if admission == "assignment_and_column", pickup.isEmpty {
      throw AutoFormRefusal(adminText("triggers.ticket.bothHint"), field: "pickup")
    }
    let general = instructions.trimmingCharacters(in: .whitespacesAndNewlines)
    if general.isEmpty {
      throw AutoFormRefusal(adminText("triggers.ticket.errors.instructions"), field: "instructions")
    }
    if !researchHolds {
      throw AutoFormRefusal(adminText("triggers.ticket.research.incomplete"), field: "boardResearch")
    }
    var ends: [[String: Any]] = []
    if endOnTodo { ends.append(["category": "todo"]) }
    if endOnDone { ends.append(["category": "done"]) }
    ends += endColumns.map { ["id": $0] }
    let start: [String: Any] = ["assignOnPickup": assignOnPickup, "columns": pickup.map { ["id": $0] }]
    var config: [String: Any] = [
      "boardId": boardID, "pickup": pickup.isEmpty ? NSNull() : start,
      "follow": ["includeSourceEvents": sourceEvents, "kinds": kinds] as [String: Any],
      "endOn": ends, "onAssignment": onAssignment, "typeIds": types, "instructions": ["general": general]
    ]
    if !admission.isEmpty { config["admission"] = admission }
    if let research { config["boardResearch"] = Auto.raw(research) }
    return config
  }
}

/// A document trigger's settings while they are edited (`document-trigger-form.ts`).
struct AutoDocumentForm: Equatable {
  static let maxPages = 50
  static let maxLabels = 20
  private static let quietRange = 10...3600

  var spaceID = ""
  var folderID = ""
  var pages: [String] = []
  var labels: [String] = []
  var kinds = ["document", "file"]
  var fireOn = "save"
  var quiet = "180"
  var agentEdits = false
  var instructions = ""

  init(spaceID: String = "", folderID: String = "", pages: [String] = []) {
    self.spaceID = spaceID
    self.folderID = folderID
    self.pages = pages
  }

  init(_ config: ChatValue) {
    guard !config["spaceId"].text.isEmpty else { return }
    spaceID = config["spaceId"].text
    folderID = config["folderPageId"].text
    pages = Auto.strings(config["pageIds"])
    labels = Auto.strings(config["labels"])
    if case .array = config["kinds"] { kinds = Auto.strings(config["kinds"]) }
    fireOn = Auto.filled(config["fireOn"].text) ?? "save"
    if let seconds = Auto.number(config["quietSeconds"]) { quiet = String(Int(seconds)) }
    agentEdits = config["includeAgentEdits"].yes
    instructions = config["instructions"]["general"].text
  }

  /// An edit is merged over the stored settings, so only null takes a narrowing away.
  func config(editing: Bool) throws -> [String: Any] {
    if kinds.isEmpty { throw AutoFormRefusal(adminText("triggers.document.errors.kinds"), field: "kinds") }
    if pages.count > Self.maxPages {
      let text = adminText("triggers.document.errors.pageLimit", ["max": String(Self.maxPages)])
      throw AutoFormRefusal(text, field: "pageIds")
    }
    var seen: Set<String> = []
    let named = labels.map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty && seen.insert($0.lowercased()).inserted }
    if named.count > Self.maxLabels {
      let text = adminText("triggers.document.errors.labelLimit", ["max": String(Self.maxLabels)])
      throw AutoFormRefusal(text, field: "labels")
    }
    guard let seconds = Int(quiet.trimmingCharacters(in: .whitespaces)), Self.quietRange.contains(seconds) else {
      let text = adminText("triggers.document.errors.quietWindow", [
        "min": String(Self.quietRange.lowerBound), "max": String(Self.quietRange.upperBound)
      ])
      throw AutoFormRefusal(text, field: "quietSeconds")
    }
    let general = instructions.trimmingCharacters(in: .whitespacesAndNewlines)
    if general.isEmpty {
      throw AutoFormRefusal(adminText("triggers.document.errors.instructions"), field: "instructions")
    }
    var config: [String: Any] = [
      "kinds": kinds, "fireOn": fireOn, "quietSeconds": seconds, "includeAgentEdits": agentEdits,
      "instructions": ["general": general]
    ]
    if !spaceID.isEmpty { config["spaceId"] = spaceID }
    let narrowings: [(String, Any?)] = [
      ("folderPageId", folderID.isEmpty ? nil : folderID), ("pageIds", pages.isEmpty ? nil : pages),
      ("labels", named.isEmpty ? nil : named)
    ]
    for (key, value) in narrowings {
      if let value { config[key] = value } else if editing { config[key] = NSNull() }
    }
    return config
  }
}

/// What a webhook trigger listens to (`webhook-trigger-form.ts`). No secret is ever kept here.
struct AutoWebhookForm: Equatable {
  var source = "generic"
  var categories = ""
  var crm = false
  var objectType = ""
  var titleField = ""
  var categoryField = ""
  var sentry = ChatValue.object([
    "organizationSlug": .string(""), "mode": .string("new_issues"), "projectId": .string(""),
    "boardId": .string(""), "bugTypeId": .string(""), "routes": .array([Self.route])
  ])
  static let route = ChatValue.object(["projectSlug": .string(""), "epicId": .string("")])

  init() {}

  init(_ config: ChatValue) {
    let intake = config["untrustedInput"]
    if Auto.fields(config)["untrustedInput"] != nil {
      source = "untrusted"
      categories = Auto.strings(intake["categories"]).joined(separator: ", ")
      crm = intake["crm"] != .null
      objectType = intake["crm"]["objectType"].text
      titleField = intake["crm"]["titleField"].text
      categoryField = intake["crm"]["categoryField"].text
    } else if config["repositorySource"] != .null {
      source = "repository"
    } else if config["sentry"] != .null {
      source = "sentry"
      sentry = config["sentry"]
    }
  }

  private static func matches(_ text: String, _ pattern: String) -> Bool {
    text.range(of: pattern, options: .regularExpression) != nil
  }

  /// The settings of an intake, or a refusal when they do not hold.
  func intake() throws -> [String: Any] {
    let names = categories.components(separatedBy: ",").map { $0.trimmingCharacters(in: .whitespaces) }
    let fine = names.allSatisfy { (1...48).contains($0.count) && Self.matches($0, "^[\\p{L}\\p{M}\\p{N} _-]+$") }
    guard fine, (2...8).contains(names.count), Set(names).count == names.count else {
      throw AutoFormRefusal(adminText("triggers.intake.invalid"))
    }
    guard crm else { return ["categories": names] }
    let slugs = [objectType, titleField, categoryField]
    let whole = slugs.allSatisfy {
      Self.matches($0, "^[a-z][a-z0-9_]{0,62}$") && $0 != "constructor" && $0 != "prototype"
    }
    guard whole, titleField != categoryField else { throw AutoFormRefusal(adminText("triggers.intake.invalid")) }
    return [
      "categories": names,
      "crm": ["objectType": objectType, "titleField": titleField, "categoryField": categoryField]
    ]
  }

  func sentrySettings() throws -> [String: Any] {
    func slug(_ value: ChatValue) -> String { value.text.trimmingCharacters(in: .whitespaces) }
    let pattern = "^[a-z0-9_-]{1,200}$"
    let routes = sentry["routes"].items
    let slugs = routes.map { slug($0["projectSlug"]) }
    let placed = ["projectId", "boardId", "bugTypeId"].allSatisfy { !sentry[$0].text.isEmpty }
    let routed = routes.allSatisfy { Self.matches(slug($0["projectSlug"]), pattern) && !$0["epicId"].text.isEmpty }
    guard placed, routed, (1...100).contains(routes.count), Set(slugs).count == slugs.count,
      Self.matches(slug(sentry["organizationSlug"]), pattern)
    else { throw AutoFormRefusal(adminText("triggers.sentry.invalid")) }
    return [
      "organizationSlug": slug(sentry["organizationSlug"]), "mode": sentry["mode"].text,
      "projectId": sentry["projectId"].text, "boardId": sentry["boardId"].text,
      "bugTypeId": sentry["bugTypeId"].text,
      "routes": routes.map { ["projectSlug": slug($0["projectSlug"]), "epicId": $0["epicId"].text] }
    ]
  }
}

/// An email watch's settings (`email-trigger-form.ts`).
struct AutoEmailForm: Equatable {
  var account = ChatValue.null
  /// An older filter names only an id.
  var legacyAccountID = ""
  var sender = ChatValue.null
  var behavior = "review"
  var duration = "30d"
  var legacy = false

  init() {}

  /// nil: not an email trigger, or a watch the assistant keeps itself.
  init?(trigger: ChatValue) {
    let config = trigger["config"]
    guard ConversationTriggerFacts.isEmailReceived(trigger), Auto.fields(config)["watch"] == nil else { return nil }
    let source = config["emailSource"]
    if !source["account"].id.isEmpty {
      account = source["account"]
      sender = source["senderAccount"]
      let saved = config["emailReplyBehavior"].text
      if ["draft", "automatic"].contains(saved) { behavior = saved }
      return
    }
    legacy = true
    let routing = config["mailboxRouting"]
    let filter = config["filter"]
    legacyAccountID = Auto.filled(routing["accountId"].text) ?? filter["connectionId"].text
    var kind = ""
    if routing["source"].text == "mailbox" || filter["source"].text == "mailbox" {
      kind = "mailbox"
    } else if routing["source"].text == "provider" || ["google", "microsoft"].contains(filter["provider"].text) {
      kind = "provider"
    }
    if !legacyAccountID.isEmpty, !kind.isEmpty {
      account = .object(["id": .string(legacyAccountID), "kind": .string(kind)])
    }
  }

  static func same(_ left: ChatValue, _ right: ChatValue) -> Bool {
    !left.id.isEmpty && left.id == right.id && left["kind"] == right["kind"]
  }

  func choice(_ options: ChatValue?) -> ChatValue? {
    options?["accounts"].items.first { row in
      account == .null ? !legacyAccountID.isEmpty && row["account"].id == legacyAccountID
        : Self.same(row["account"], account)
    }
  }

  func correspondent(_ options: ChatValue?) -> ChatValue? {
    options?["correspondents"].items.first { Self.same($0["account"], sender) }
  }

  /// "Work · me@example.com" is that address.
  static func address(_ label: String) -> String {
    label.components(separatedBy: " · ").last ?? label
  }

  static func routeID(_ choice: ChatValue) -> String {
    (choice["account"]["kind"].text == "provider" ? "comms" : "mailbox") + ":" + choice["account"].id
  }

  static func settings(_ choice: ChatValue) -> String {
    (choice["personal"].yes ? "/settings/accounts/" : "/admin/email-addresses/") + routeID(choice)
  }
}

/// Why a form cannot be sent, and on which field.
struct AutoFormRefusal: Error {
  let message: String
  let field: String?

  init(_ message: String, field: String? = nil) {
    self.message = message
    self.field = field
  }
}
