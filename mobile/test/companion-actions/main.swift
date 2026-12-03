import Foundation

// Host check of the companion-card decisions (NativeCompanionPlans.swift): which pointer a message carries,
// and which presses the server's own answer allows for Research, a DeepWater notice, an outcome job, a
// workflow run and the two account-connect prompts. Compile with ChatWire.swift:
//   swiftc -o companion main.swift ../../modules/nessie-chat/ios/ChatWire.swift \
//     ../../modules/nessie-chat/ios/NativeCompanionPlans.swift && ./companion

var failures = 0
func check(_ condition: Bool, _ what: String, line: Int = #line) {
  if !condition {
    failures += 1
    print("FAIL (line \(line)): \(what)")
  }
}

let run1 = "00000000-0000-4000-8000-000000000001"
let space = "00000000-0000-4000-8000-000000000002"
let page = "00000000-0000-4000-8000-000000000003"
let other = "00000000-0000-4000-8000-000000000004"
let me = "00000000-0000-4000-8000-0000000000aa"
let channel = "00000000-0000-4000-8000-000000000005"
let thread = "00000000-0000-4000-8000-000000000006"

func str(_ text: String) -> ChatValue { .string(text) }
func obj(_ fields: [String: ChatValue]) -> ChatValue { .object(fields) }
func flag(_ value: Bool) -> ChatValue { .flag(value) }

// MARK: Research pointers

let cardMeta = obj(["researchRunRef": obj(["schemaVersion": .number(1), "runId": str(run1)])])
check(CompanionPlans.researchRunID(cardMeta, notice: false) == run1, "a research card names its run")
check(CompanionPlans.researchRunID(cardMeta, notice: true) == nil, "a research card is not a notice")
check(
  CompanionPlans.researchRunID(
    obj(["researchRunRef": obj(["schemaVersion": .number(2), "runId": str(run1)])]), notice: false) == nil,
  "an unknown pointer version draws nothing")
check(
  CompanionPlans.researchRunID(
    obj(["researchRunRef": obj(["schemaVersion": .number(1), "runId": str("../runs")])]), notice: false) == nil,
  "a run id must be a UUID")
for kind in ["result", "blocked", "failed"] {
  let notice = obj(["deepWaterNotice": obj(["kind": str(kind), "runId": str(run1)])])
  check(CompanionPlans.researchRunID(notice, notice: true) == run1, "a \(kind) notice names its run")
}
check(
  CompanionPlans.researchRunID(
    obj(["deepWaterNotice": obj(["kind": str("started"), "runId": str(run1)])]), notice: true) == nil,
  "other notices have no actions")

// MARK: Research plan

func research(_ extra: [String: ChatValue] = [:]) -> ChatValue {
  var fields: [String: ChatValue] = [
    "id": str(run1), "status": str("completed"), "topic": str("Are heat pumps worth it?"), "title": .null,
    "requestedByUserId": str(me), "reportKind": str("full"), "outputTier": str("full"), "truncated": flag(false),
    "origin": obj(["kind": str("person"), "channelId": str(channel), "threadId": str(thread), "rootMessageId": .null]),
    "delivery": obj(["state": str("delivered"), "blockedReason": .null]),
    "viewer": obj(["canEdit": flag(false), "canStart": flag(false), "canCancel": flag(false),
      "canRetryDelivery": flag(false)]),
    "artifacts": obj(["report": flag(true), "sources": flag(true)]),
    "report": obj(["spaceId": str(space), "pageId": str(page)]), "summary": .null, "cancelFailure": .null,
    "publicUrl": .null,
  ]
  for (key, value) in extra { fields[key] = value }
  return obj(fields)
}

func plan(_ run: ChatValue, notice: Bool = false, viewer: String = me) -> CompanionPlans.ResearchPlan {
  CompanionPlans.researchPlan(run, viewer: viewer, notice: notice)!
}

let finished = plan(research())
check(finished.report?.path == "/knowledge-base?spaceId=\(space)&pageId=\(page)", "the report opens in Documents")
check(finished.downloadsReport && finished.downloadsSources, "stored files are offered when they exist")
check(finished.block == nil && finished.cancelFailure == nil && finished.agreeing == nil, "nothing else to say")
check(finished.briefPath == "/channels/\(channel)?research=\(run1)", "the brief opens over its conversation")
check(!finished.continuesBrief, "a finished research has no brief to continue")
check(CompanionPlans.researchPlan(research(["id": str("nope")]), viewer: me, notice: false) == nil, "a run needs a UUID id")
check(CompanionPlans.researchPlan(.null, viewer: me, notice: false) == nil, "no run, no actions")

let both = plan(research(["summary": obj(["spaceId": str(space), "pageId": str(other)])]))
check(both.summary?.page == other && both.report?.page == page, "a summary and a full report are two links")
let same = plan(research(["summary": obj(["spaceId": str(space), "pageId": str(page)])]))
check(same.summary?.page == page && same.report == nil, "a summary that is the report is offered once")

check(plan(research(["status": str("drafting"), "artifacts": .null, "report": .null])).agreeing == .you, "the requester agrees the brief")
check(
  plan(research(["status": str("drafting"), "artifacts": .null, "report": .null]), viewer: other).agreeing == .others,
  "someone else is told the brief is being agreed")
check(
  plan(research([
    "status": str("drafting"), "origin": obj(["kind": str("agent"), "channelId": .null, "threadId": .null,
      "rootMessageId": .null]),
  ])).agreeing == .agent, "an agent's brief says so")
let draft = plan(research([
  "status": str("drafting"), "viewer": obj(["canEdit": flag(true), "canStart": flag(true), "canCancel": flag(true),
    "canRetryDelivery": flag(false)]),
]))
check(draft.continuesBrief, "the requester continues a brief they may edit")
check(plan(research(["status": str("drafting")])).continuesBrief == false, "a viewer who may not edit only views it")
check(
  plan(research(["origin": obj(["kind": str("person"), "channelId": .null, "threadId": .null, "rootMessageId": .null])]))
    .briefPath == "/knowledge-base/views/deep-water-research?research=\(run1)",
  "a research with no conversation opens its brief in Knowledge")

// A notice draws only actions: no brief line, no brief doorway, no cancel failure.
let noticeDraft = plan(research(["status": str("drafting")]), notice: true)
check(noticeDraft.agreeing == nil && noticeDraft.briefPath.isEmpty && !noticeDraft.continuesBrief, "a notice is actions only")

// Blocked deliveries: only the person whose remedy it is is offered one.
func blocked(_ reason: String, canRetry: Bool, requester: String = me) -> ChatValue {
  research([
    "requestedByUserId": str(requester), "delivery": obj(["state": str("blocked"), "blockedReason": str(reason)]),
    "viewer": obj(["canEdit": flag(false), "canStart": flag(false), "canCancel": flag(false),
      "canRetryDelivery": flag(canRetry)]),
  ])
}
check(plan(blocked("knowledge_destination_unavailable", canRetry: true)).block?.action == .retry, "retry import is offered when the server allows it")
check(plan(blocked("knowledge_destination_unavailable", canRetry: false), viewer: other).block?.action == CompanionPlans.ResearchBlock.Action.none, "no retry without the server's say-so")
check(plan(blocked("knowledge_destination_unavailable", canRetry: false), viewer: other).block?.requester == false, "others are told what happened, not what to do")
check(plan(blocked("requester_identity_changed", canRetry: true)).block?.action == .newResearch, "a withdrawn permission needs a new brief, never a retry")
check(plan(blocked("requester_identity_changed", canRetry: true, requester: other), viewer: me).block?.action == CompanionPlans.ResearchBlock.Action.none, "only the requester starts the new brief")
check(plan(blocked("report_expired", canRetry: true)).block?.reason == "report_expired", "the reason is the server's code")
check(plan(research(["delivery": obj(["state": str("blocked"), "blockedReason": .null])])).block == nil, "a block without a reason says nothing")

// Cancel failure is said only to someone who may cancel.
let failure = obj(["code": str("unavailable"), "message": str("x")])
check(plan(research(["status": str("running"), "cancelFailure": failure])).cancelFailure == nil, "a viewer who cannot cancel is not told")
check(
  plan(research([
    "status": str("running"), "cancelFailure": failure,
    "viewer": obj(["canEdit": flag(false), "canStart": flag(false), "canCancel": flag(true), "canRetryDelivery": flag(false)]),
  ])).cancelFailure == "unavailable", "whoever may cancel is told why it did not go through")

// Notes on a finished research.
check(plan(research(["reportKind": str("summary"), "outputTier": str("full")])).summaryNote, "a summary where a full report was asked says so")
check(!plan(research(["reportKind": str("summary"), "outputTier": str("summary")])).summaryNote, "a summary that was asked for is not apologised for")
check(plan(research(["truncated": flag(true)])).truncated, "a cut report says so")
check(!plan(research(["status": str("running"), "truncated": flag(true)])).truncated, "only a finished research can be cut")

// Public links: HTTPS, a host, no credentials.
check(CompanionPlans.publicReportURL("https://research.deepwater.live/r/abc") != nil, "an https report opens")
check(CompanionPlans.publicReportURL("http://research.deepwater.live/r/abc") == nil, "plain http does not")
check(CompanionPlans.publicReportURL("javascript:alert(1)") == nil, "a script does not")
check(CompanionPlans.publicReportURL("https://user:pw@research.deepwater.live/r") == nil, "credentials in the address do not")
check(plan(research(["publicUrl": str("https://research.deepwater.live/r/abc")])).publicURL != nil, "the plan carries a good public link")

// Where a new research from a blocked one lands.
check(plan(research()).newResearchPath == "/channels/\(channel)/threads/\(thread)", "back to the conversation it was asked in")
check(
  plan(research(["origin": obj(["kind": str("person"), "channelId": str(channel), "threadId": str(thread),
    "rootMessageId": str(other)])])).newResearchPath == "/channels/\(channel)/threads/\(thread)/replies/\(other)",
  "back to its reply thread")

// File names follow the web's: dashed, ASCII, summary marked.
check(CompanionPlans.researchFileName(research(["title": str("Heat pumps in Czech homes")]), sources: false) == "heat-pumps-in-czech-homes.md", "report file name")
check(CompanionPlans.researchFileName(research(["title": str("Heat pumps in Czech homes")]), sources: true) == "heat-pumps-in-czech-homes.csv", "sources file name")
check(CompanionPlans.researchFileName(research(["title": .null, "reportKind": str("summary")]), sources: false) == "are-heat-pumps-worth-it-summary.md", "summary file name from the question")
check(CompanionPlans.researchFileName(research(["title": str("../../etc/passwd")]), sources: false) == "etc-passwd.md", "a title cannot climb out of the folder")
check(CompanionPlans.researchFileName(research(["title": str("???"), "topic": str("")]), sources: false) == "deepwater-research.md", "an empty name falls back")

check(CompanionPlans.researchIsOpen(research(["status": str("running")])), "running is open")
check(!CompanionPlans.researchIsOpen(research()), "finished is not")

// MARK: Outcome job

check(CompanionPlans.outcomeJobID(obj(["outcomeJobId": str(run1)])) == run1, "an outcome job id")
check(CompanionPlans.outcomeJobID(obj(["outcomeJobId": str("not-a-uuid")])) == nil, "a malformed id draws nothing")

func job(_ extra: [String: ChatValue] = [:]) -> ChatValue {
  var fields: [String: ChatValue] = [
    "id": str(run1), "status": str("working"), "canFinish": flag(false), "canSaveTeam": flag(false),
    "canStop": flag(false), "accessBlocks": .array([]), "artifacts": .array([]),
  ]
  for (key, value) in extra { fields[key] = value }
  return obj(fields)
}

let working = CompanionPlans.outcomePlan(job(["canFinish": flag(true), "canSaveTeam": flag(true), "canStop": flag(true)]))
check(working.canFinish && working.canSaveTeam && working.canStop, "the server's flags decide the presses")
let none = CompanionPlans.outcomePlan(job())
check(!none.canFinish && !none.canSaveTeam && !none.canStop && none.goalControls.isEmpty, "no flag, no press")
let goalJob = CompanionPlans.outcomePlan(job([
  "canStop": flag(true),
  "goal": obj(["owner": obj(["kind": str("outcome_job"), "id": str(run1)]), "revision": .number(3),
    "canPause": flag(true), "canResume": flag(false), "canStop": flag(true), "criteria": .array([])]),
]))
check(!goalJob.canStop, "a job with a goal is stopped through the goal, not twice")
check(goalJob.goalControls == ["pause", "stop"], "the goal's own presses, in the web's order")
check(CompanionPlans.goalControls(.null).isEmpty, "no goal, no controls")

let access = CompanionPlans.outcomePlan(job([
  "accessBlocks": .array([
    obj(["id": str("block-1"), "status": str("waiting"), "operation": str("send"), "resourceRef": str("mail:1"),
      "setupHref": str("/settings/google")]),
    obj(["id": str("block-2"), "status": str("resuming"), "operation": str("read"), "resourceRef": str("doc:2")]),
    obj(["id": str("block-3"), "status": str("resolved"), "operation": str("read"), "resourceRef": str("doc:3")]),
    obj(["id": str("../block"), "status": str("waiting"), "operation": str("x"), "resourceRef": str("y")]),
  ]),
]))
check(access.access.map(\.id) == ["block-1", "block-2"], "resolved blocks and unsafe ids are not listed")
check(access.access[0].resumable && !access.access[1].resumable, "only a waiting block can be resumed")
check(access.access[0].setupPath == "/settings/google", "a setup link inside Nessie is kept")
check(access.access[0].text == "send · mail:1 · waiting", "the block's own words")

let approved = CompanionPlans.outcomePlan(job(["setup": obj(["status": str("approved")]), "teamHref": str("/admin/agents/x")]))
check(approved.hasSetup && approved.setupApproved && approved.teamPath == "/admin/agents/x", "an approved setup and its team page")
check(!CompanionPlans.outcomePlan(job(["setup": obj(["status": str("proposed")])])).setupApproved, "a proposed setup is still to review")
check(CompanionPlans.outcomePlan(job(["teamHref": str("//evil.example/x")])).teamPath == nil, "a protocol-relative address is not followed")

check(CompanionPlans.outcomeLink("/api/attachments/abc").path == "/api/attachments/abc", "an attachment is a path")
check(CompanionPlans.outcomeLink("https://example.com/a").url != nil, "an https link opens outside")
check(CompanionPlans.outcomeLink("http://example.com/a").url == nil && CompanionPlans.outcomeLink("http://example.com/a").path == nil, "plain http does not")
check(CompanionPlans.outcomeLink("javascript:alert(1)").url == nil, "a script does not")
check(CompanionPlans.outcomeLink("https://u:p@example.com/").url == nil, "credentials do not")

// MARK: Workflow run

func workflowMeta(_ status: String, run: String = run1, installation: String = other) -> ChatValue {
  obj(["workflowRun": obj(["workflowRunId": str(run), "installationId": str(installation), "status": str(status)])])
}
let failedCard = CompanionPlans.workflowCard(workflowMeta("failed"))
check(failedCard?.failed == true, "a failed run")
check(failedCard?.viewPath == "/admin/automations?tab=workflows&installation=\(other)&run=\(run1)", "View run opens the run in automations")
check(CompanionPlans.workflowCard(workflowMeta("completed"))?.failed == false, "a completed run")
check(CompanionPlans.workflowCard(workflowMeta("running")) == nil, "any other status draws nothing")
check(CompanionPlans.workflowCard(workflowMeta("failed", run: "x")) == nil, "a malformed run id draws nothing")

let liveFailed = obj(["run": obj(["status": str("failed")])])
let liveDone = obj(["run": obj(["status": str("completed")])])
check(CompanionPlans.offersWorkflowRetry(failedCard!, live: liveFailed, admin: true), "an admin may retry a failed run")
check(!CompanionPlans.offersWorkflowRetry(failedCard!, live: liveFailed, admin: false), "a member may not")
check(!CompanionPlans.offersWorkflowRetry(failedCard!, live: .null, admin: true), "an unreadable run is not retried")
check(!CompanionPlans.offersWorkflowRetry(failedCard!, live: liveDone, admin: true), "a run that is no longer failed is not retried")
check(!CompanionPlans.offersWorkflowRetry(CompanionPlans.workflowCard(workflowMeta("completed"))!, live: liveFailed, admin: true), "a finished run has no retry")

// MARK: Account connections

func comms(_ providers: [String]?) -> ChatValue {
  var card: [String: ChatValue] = ["kind": str("comms_connect")]
  if let providers { card["providers"] = .array(providers.map(str)) }
  return obj(["card": obj(card)])
}
check(CompanionPlans.commsProviders(comms(["google", "slack"])) == ["google", "slack"], "the card's providers, in its order")
check(CompanionPlans.commsProviders(comms(nil)) == ["slack", "google"], "no providers means the default pair")
check(CompanionPlans.commsProviders(comms(["slack", "slack", "teams", "microsoft"])) == ["slack", "microsoft"], "duplicates and unknown providers are dropped")
check(CompanionPlans.commsProviders(comms(["teams"])) == ["slack", "google"], "only unknown providers means the default pair")
check(CompanionPlans.commsProviders(obj(["card": obj(["kind": str("email_account_connect")])])) == nil, "another card is not this one")
check(CompanionPlans.commsProviders(.null) == nil, "no card")

let connections = obj(["connections": .array([
  obj(["provider": str("slack"), "status": str("revoked"), "externalUserId": str("old@slack")]),
  obj(["provider": str("google"), "status": str("active"), "externalUserId": str("me@example.com")]),
])])
check(CompanionPlans.connectedAccount("google", in: connections) == "me@example.com", "an active connection shows its account")
check(CompanionPlans.connectedAccount("slack", in: connections) == nil, "a revoked connection is not connected")
check(CompanionPlans.connectedAccount("microsoft", in: connections) == nil, "an absent one is not connected")
check(CompanionPlans.connectedAccount("slack", in: .null) == nil, "before the read, nothing is connected")
check(CompanionPlans.startsFromCard("slack") && CompanionPlans.startsFromCard("microsoft"), "Slack and Microsoft start on the server")
check(!CompanionPlans.startsFromCard("google"), "Google's consent is its own screen")

check(CompanionPlans.emailScope(obj(["card": obj(["kind": str("email_account_connect")])])) == "user", "a personal mailbox by default")
check(CompanionPlans.emailScope(obj(["card": obj(["kind": str("email_account_connect"), "scope": str("team")])])) == "team", "a shared mailbox")
check(CompanionPlans.emailScope(obj(["card": obj(["kind": str("email_account_connect"), "scope": str("everyone")])])) == "user", "an unknown scope is personal")
check(CompanionPlans.emailScope(comms(nil)) == nil, "another card is not this one")
check(CompanionPlans.emailDestination(scope: "user") == "/mail" && CompanionPlans.emailDestination(scope: "team") == "/admin/email-addresses/new", "where each scope connects")

// MARK: Action ids

var id = CompanionPlans.ActionID()
let first = id.value
id.settle(failure: ChatFailure(message: "offline"))
check(id.value == first, "an unknown outcome keeps the id, so the same press is the same intent")
id.settle(failure: ChatFailure(message: "busy", status: 503))
check(id.value == first, "a server error does not say the press failed")
id.settle(failure: ChatFailure(message: "no", status: 409))
check(id.value != first, "a definitive refusal frees the id")
let second = id.value
id.settle(failure: nil)
check(id.value != second, "a success frees the id")

if failures == 0 { print("companion actions: all checks passed") } else { print("\(failures) check(s) failed"); exit(1) }
