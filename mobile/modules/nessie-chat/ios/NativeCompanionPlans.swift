import Foundation

/// What the iPhone offers on the companion cards (Research, a DeepWater notice, an outcome job, a workflow
/// run, and the two account-connect prompts), decided from the message's pointer and the server's own
/// answer. The message only points; the viewer-scoped answer says what may be pressed, so nothing here
/// copies a record or guesses an entitlement. Foundation only, so the decisions can be checked on a host.
enum CompanionPlans {
  static func isUUID(_ text: String) -> Bool { UUID(uuidString: text) != nil }

  static func isObject(_ value: ChatValue) -> Bool {
    if case .object = value { return true }
    return false
  }

  /// A path segment taken from a record: letters, digits and dashes only.
  static func isSafeID(_ text: String) -> Bool {
    !text.isEmpty && text.utf16.count <= 100
      && text.unicodeScalars.allSatisfy { CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_" }
  }

  // MARK: Research

  static let researchRuns = "/api/v1/integrations/products/deep-water/research-runs/"

  /// The run a Research card (`metadata.researchRunRef`) or a DeepWater notice (`metadata.deepWaterNotice`)
  /// names. A notice only has actions while it says a result, a blocked delivery or a failure.
  static func researchRunID(_ metadata: ChatValue, notice: Bool) -> String? {
    if notice {
      let pointer = metadata["deepWaterNotice"]
      guard ["result", "blocked", "failed"].contains(pointer["kind"].text), isUUID(pointer["runId"].text)
      else { return nil }
      return pointer["runId"].text
    }
    let pointer = metadata["researchRunRef"]
    guard pointer["schemaVersion"] == .number(1), isUUID(pointer["runId"].text) else { return nil }
    return pointer["runId"].text
  }

  struct PageRef: Equatable {
    let space: String
    let page: String
    var path: String { "/knowledge-base?spaceId=" + space + "&pageId=" + page }
  }

  enum Agreeing: Equatable { case agent, you, others }

  struct ResearchBlock: Equatable {
    enum Action: Equatable { case retry, newResearch, none }
    /// The server's machine code for why the result could not be saved.
    let reason: String
    /// Whether the viewer is the one whose remedy it is; everyone else is only told what happened.
    let requester: Bool
    let action: Action
  }

  struct ResearchPlan: Equatable {
    var runID = ""
    var agreeing: Agreeing?
    var summary: PageRef?
    var report: PageRef?
    var summaryNote = false
    var truncated = false
    var reportKind = ""
    var block: ResearchBlock?
    var cancelFailure: String?
    var downloadsReport = false
    var downloadsSources = false
    var publicURL: URL?
    var briefPath = ""
    var continuesBrief = false
    var newResearchPath = ""

    var hasArtifacts: Bool { downloadsReport || downloadsSources || publicURL != nil }
  }

  private static func page(_ value: ChatValue) -> PageRef? {
    guard isUUID(value["spaceId"].text), isUUID(value["pageId"].text) else { return nil }
    return PageRef(space: value["spaceId"].text, page: value["pageId"].text)
  }

  /// The one address a finished public report may have: HTTPS, a host, no credentials.
  static func publicReportURL(_ text: String) -> URL? {
    guard text.utf16.count <= 2048, let url = URL(string: text), url.scheme == "https", url.host?.isEmpty == false,
      url.user == nil, url.password == nil
    else { return nil }
    return url
  }

  /// `notice` draws only the actions: the notice's own words already say what happened.
  static func researchPlan(_ run: ChatValue, viewer: String, notice: Bool) -> ResearchPlan? {
    let id = run["id"].text
    guard isUUID(id) else { return nil }
    var plan = ResearchPlan(runID: id)
    let status = run["status"].text
    let me = !viewer.isEmpty && run["requestedByUserId"].text == viewer
    let summary = page(run["summary"])
    let report = page(run["report"])
    plan.summary = summary
    plan.report = report == summary ? nil : report
    plan.reportKind = run["reportKind"].text
    if !notice {
      if status == "drafting" {
        plan.agreeing = run["origin"]["kind"].text == "agent" ? .agent : (me ? .you : .others)
      }
      plan.summaryNote = status == "completed" && run["reportKind"].text == "summary"
        && run["outputTier"].text != "summary"
      plan.truncated = status == "completed" && run["truncated"].yes
      if isObject(run["cancelFailure"]), run["viewer"]["canCancel"].yes {
        plan.cancelFailure = run["cancelFailure"]["code"].text
      }
      plan.continuesBrief = status == "drafting" && run["viewer"]["canEdit"].yes
      let channel = run["origin"]["channelId"].text
      plan.briefPath = isUUID(channel)
        ? "/channels/" + channel + "?research=" + id
        : "/knowledge-base/views/deep-water-research?research=" + id
    }
    if run["delivery"]["state"].text == "blocked", !run["delivery"]["blockedReason"].text.isEmpty {
      let reason = run["delivery"]["blockedReason"].text
      let remedyIsViewers = run["viewer"]["canRetryDelivery"].yes || me
      let action: ResearchBlock.Action
      if reason == "requester_identity_changed" {
        action = me ? .newResearch : .none
      } else {
        action = run["viewer"]["canRetryDelivery"].yes ? .retry : .none
      }
      plan.block = ResearchBlock(reason: reason, requester: remedyIsViewers, action: action)
    }
    plan.downloadsReport = run["artifacts"]["report"].yes
    plan.downloadsSources = run["artifacts"]["sources"].yes
    plan.publicURL = publicReportURL(run["publicUrl"].text)
    let origin = run["origin"]
    let channel = origin["channelId"].text
    let thread = origin["threadId"].text
    if isUUID(channel), isUUID(thread) {
      let root = origin["rootMessageId"].text
      plan.newResearchPath = "/channels/" + channel + "/threads/" + thread
        + (isUUID(root) ? "/replies/" + root : "")
    } else if isUUID(channel) {
      plan.newResearchPath = "/channels/" + channel
    } else {
      plan.newResearchPath = "/knowledge-base/views/deep-water-research"
    }
    return plan
  }

  /// Whether the research is still moving, so the card asks again.
  static func researchIsOpen(_ run: ChatValue) -> Bool {
    ["starting", "running", "drafting"].contains(run["status"].text)
  }

  /// A download's file name: the title or question, lower-cased and dashed, as the web names it.
  static func researchFileName(_ run: ChatValue, sources: Bool) -> String {
    let title = run["title"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    let source = title.isEmpty ? run["topic"].text : title
    let folded = source.folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "en"))
      .lowercased()
    var base = ""
    var dashed = false
    for scalar in folded.unicodeScalars {
      if scalar.isASCII, CharacterSet.alphanumerics.contains(scalar) {
        base.unicodeScalars.append(scalar)
        dashed = false
      } else if !dashed, !base.isEmpty {
        base += "-"
        dashed = true
      }
    }
    base = String(base.prefix(80))
    while base.hasSuffix("-") { base.removeLast() }
    if base.isEmpty { base = "deepwater-research" }
    if sources { return base + ".csv" }
    return run["reportKind"].text == "summary" ? base + "-summary.md" : base + ".md"
  }

  // MARK: Outcome job

  struct OutcomeAccess: Equatable {
    let id: String
    let text: String
    let setupPath: String?
    /// Only a block still waiting for the person can be resumed here.
    let resumable: Bool
  }

  struct OutcomePlan: Equatable {
    var goalControls: [String] = []
    var canSaveTeam = false
    var canFinish = false
    var canStop = false
    var access: [OutcomeAccess] = []
    var teamPath: String?
    var setupApproved = false
    var hasSetup = false
  }

  static func outcomeJobID(_ metadata: ChatValue) -> String? {
    let id = metadata["outcomeJobId"].text
    return isUUID(id) ? id : nil
  }

  /// A link the job carries is followed only inside Nessie or over HTTPS.
  static func outcomeLink(_ href: String) -> (path: String?, url: URL?) {
    if href.hasPrefix("/"), !href.hasPrefix("//"), !href.contains("\\"), href.utf16.count <= 2048 {
      return (href, nil)
    }
    if href.utf16.count <= 4096, let url = URL(string: href), url.scheme == "https", url.host?.isEmpty == false,
      url.user == nil, url.password == nil
    {
      return (nil, url)
    }
    return (nil, nil)
  }

  /// The presses the server allows on a goal, in the order the web shows them.
  static func goalControls(_ goal: ChatValue) -> [String] {
    guard isObject(goal) else { return [] }
    var controls: [String] = []
    if goal["canPause"].yes { controls.append("pause") }
    if goal["canResume"].yes { controls.append("resume") }
    if goal["canStop"].yes { controls.append("stop") }
    return controls
  }

  static func outcomePlan(_ job: ChatValue) -> OutcomePlan {
    var plan = OutcomePlan()
    let goal = job["goal"]
    plan.goalControls = goalControls(goal)
    plan.canSaveTeam = job["canSaveTeam"].yes
    plan.canFinish = job["canFinish"].yes
    // A goal has its own Stop; the job's Stop is for a job without one.
    plan.canStop = job["canStop"].yes && !isObject(goal)
    plan.hasSetup = isObject(job["setup"])
    plan.setupApproved = job["setup"]["status"].text == "approved"
    plan.access = job["accessBlocks"].items
      .filter { ["waiting", "ready", "resuming"].contains($0["status"].text) && isSafeID($0.id) }
      .map { block in
        let line = [block["operation"].text, block["resourceRef"].text, block["status"].text]
          .filter { !$0.isEmpty }.joined(separator: " · ")
        return OutcomeAccess(
          id: block.id, text: line, setupPath: outcomeLink(block["setupHref"].text).path,
          resumable: block["status"].text == "waiting")
      }
    plan.teamPath = outcomeLink(job["teamHref"].text).path
    return plan
  }

  // MARK: Workflow run

  struct WorkflowCard: Equatable {
    let runID: String
    let installationID: String
    let failed: Bool
    var viewPath: String {
      "/admin/automations?tab=workflows&installation=" + installationID + "&run=" + runID
    }
  }

  /// The message stamps a finished or failed run; any other status draws nothing.
  static func workflowCard(_ metadata: ChatValue) -> WorkflowCard? {
    let pointer = metadata["workflowRun"]
    guard isUUID(pointer["workflowRunId"].text), isUUID(pointer["installationId"].text),
      ["completed", "failed"].contains(pointer["status"].text)
    else { return nil }
    return WorkflowCard(
      runID: pointer["workflowRunId"].text, installationID: pointer["installationId"].text,
      failed: pointer["status"].text == "failed")
  }

  /// Retry starts the whole workflow over, and only a workflow admin may press it. It is offered while the
  /// run is still the failed one: a run that was already retried, or that the viewer cannot read, is not.
  static func offersWorkflowRetry(_ card: WorkflowCard, live: ChatValue, admin: Bool) -> Bool {
    card.failed && admin && live["run"]["status"].text == "failed"
  }

  // MARK: Account connections

  static let knownCommsProviders = ["slack", "google", "microsoft"]

  /// The providers a `comms_connect` card offers, in its order, with the web's default when it names none.
  static func commsProviders(_ metadata: ChatValue) -> [String]? {
    let card = metadata["card"]
    guard isObject(card), card["kind"].text == "comms_connect" else { return nil }
    var seen = Set<String>()
    let named = card["providers"].items.map(\.text).filter { knownCommsProviders.contains($0) && seen.insert($0).inserted }
    return named.isEmpty ? ["slack", "google"] : named
  }

  /// `user` for a person's own mailbox, `team` for a shared one.
  static func emailScope(_ metadata: ChatValue) -> String? {
    let card = metadata["card"]
    guard isObject(card), card["kind"].text == "email_account_connect" else { return nil }
    return card["scope"].text == "team" ? "team" : "user"
  }

  /// The account a person has already connected for a provider, if any.
  static func connectedAccount(_ provider: String, in connections: ChatValue) -> String? {
    connections["connections"].items.first {
      $0["provider"].text == provider && $0["status"].text == "active"
    }.map { $0["externalUserId"].text }
  }

  /// Google's consent is a screen of its own; Slack and Microsoft start from the card.
  static func startsFromCard(_ provider: String) -> Bool { provider == "slack" || provider == "microsoft" }

  static func emailDestination(scope: String) -> String {
    scope == "team" ? "/admin/email-addresses/new" : "/mail"
  }

  // MARK: Idempotent presses

  /// The id a press carries. It stays the same while the outcome is unknown, so a second press of the same
  /// intent is the server's answer to read again, and changes once the server has answered.
  struct ActionID: Equatable {
    private(set) var value = UUID().uuidString.lowercased()
    mutating func settle(failure: Error?) {
      if failure == nil || (failure as? ChatFailure)?.refusedDefinitively == true {
        value = UUID().uuidString.lowercased()
      }
    }
  }
}
