import Foundation

// Checks the native approval decisions without a screen: what each kind asks, who may press, and which
// responses are refused. Run on a Mac with `python3 mobile/test/native-approval/run.py`.

var failures = 0
func check(_ condition: Bool, _ message: String, line: Int = #line) {
  if !condition {
    failures += 1
    print("FAIL line \(line): \(message)")
  }
}

// Clients' own spelling of one part of an address (ClientsInboxPage).
func inboxSegment(_ value: String) -> String {
  value.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) ?? value
}

func json(_ text: String) -> ChatValue {
  do { return try JSONDecoder().decode(ChatValue.self, from: Data(text.utf8)) } catch { fatalError("\(error)") }
}

let approval = "11111111-1111-4111-8111-111111111111"
let batch = "22222222-2222-4222-8222-222222222222"
let user = "33333333-3333-4333-8333-333333333333"
let other = "44444444-4444-4444-8444-444444444444"
let team = "55555555-5555-4555-8555-555555555555"
let entry = "66666666-6666-4666-8666-666666666666"
let conversation = "77777777-7777-4777-8777-777777777777"
let message = "88888888-8888-4888-8888-888888888888"
let file = "99999999-9999-4999-8999-999999999999"

// MARK: Kinds, binding and liveness

func gate(_ action: String, tool: String = "", status: String = "pending") -> ChatValue {
  json(#"{"approvalId":"\#(approval)","action":"\#(action)","toolName":"\#(tool)","status":"\#(status)"}"#)
}
let none = ChatValue.null
check(NativeApprovalKind.of(gate: gate("deepcrm.tool.continue"), approval: none) == .deepCrm, "deepcrm by card")
check(NativeApprovalKind.of(gate: gate("tool.invoke"), approval: json(#"{"action":"deepcrm.tool.continue"}"#))
  == .deepCrm, "deepcrm by request row")
check(NativeApprovalKind.of(gate: gate("clients.batch.send"), approval: none) == .outreach, "outreach")
check(NativeApprovalKind.of(gate: gate("clients.record.apply"), approval: none) == .record, "record")
check(NativeApprovalKind.of(gate: gate("tool.invoke", tool: "clients_reply"), approval: none) == .clientsReply, "reply")
let ticket = gate("tool.invoke", tool: "ticket_comment_add")
check(NativeApprovalKind.of(gate: ticket, approval: json(#"{"context":{"publicationPreview":true}}"#))
  == .ticketPublication, "ticket publication")
check(NativeApprovalKind.of(gate: ticket, approval: json(#"{"context":{}}"#)) == .tool,
  "ticket comment without preview")
check(NativeApprovalKind.of(gate: gate("tool.invoke", tool: "email_send"), approval: none) == .tool, "mail is a tool")

let reply = gate("tool.invoke", tool: "clients_reply")
let shouted = json(#"{"id":"\#(approval.uppercased())","toolName":"clients_reply"}"#)
check(NativeApprovalModel.bound(gate: reply, approval: shouted), "same request, id case ignored")
check(!NativeApprovalModel.bound(gate: reply, approval: json(#"{"id":"\#(other)","toolName":"clients_reply"}"#)),
  "another request")
check(!NativeApprovalModel.bound(gate: reply, approval: json(#"{"id":"\#(approval)","toolName":"email_send"}"#)),
  "another tool")
check(NativeApprovalModel.bound(gate: gate("knowledge.page.publish"), approval: json(#"{"id":"\#(approval)"}"#)),
  "a publication names no tool")

let future = "2999-01-01T00:00:00.000Z"
let past = "2001-01-01T00:00:00.000Z"
let live = json(#"{"status":"pending","expiresAt":"\#(future)"}"#)
check(NativeApprovalModel.isLive(gate: gate("a"), approval: live, settled: nil), "live")
check(!NativeApprovalModel.isLive(gate: gate("a"), approval: live, settled: "approved"), "answered here")
check(!NativeApprovalModel.isLive(gate: gate("a", status: "approved"), approval: live, settled: nil), "card settled")
check(!NativeApprovalModel.isLive(gate: gate("a"), approval: json(#"{"status":"rejected","expiresAt":"\#(future)"}"#),
  settled: nil), "request settled")
check(!NativeApprovalModel.isLive(gate: gate("a"), approval: json(#"{"status":"pending","expiresAt":"\#(past)"}"#),
  settled: nil), "ran out")

check(NativeApprovalModel.publicationMessage(json(#"{"status":"approved","documentPublicationOutcome":"changed"}"#))?.contains("changed or moved") == true, "changed draft")
check(NativeApprovalModel.publicationMessage(json(#"{"status":"approved","documentPublicationOutcome":"denied"}"#))?.contains("access changed") == true, "lost rights")
check(NativeApprovalModel.publicationMessage(json(#"{"status":"expired","documentPublicationOutcome":"review_required"}"#))?.contains("fresh review") == true, "legacy review")
check(NativeApprovalModel.publicationMessage(json(#"{"status":"approved","documentPublicationOutcome":"unknown"}"#)) == "The record does not show whether this version was published.", "legacy decision without a receipt")
check(NativeApprovalModel.publicationMessage(json(#"{"status":"approved","resolutionNote":"effect: published"}"#)) == nil, "ordinary approval has no publication receipt")

// MARK: DeepCRM

func deepCrm(kind: String, role: String? = "admin", requester: String = user) -> ChatValue {
  let required = role.map { #""\#($0)""# } ?? "null"
  return json("""
    {"kind":"\(kind)","message":"Create the deal?","tool":"create_deal","exposedName":"x","requiredRole":\(required),
    "requesterUserId":"\(requester)","requesterName":"Ada","agentName":"Sales","teamId":"\(team)","teamName":"Core",
    "argumentsSummary":"name=Acme"}
    """)
}
func standing(_ context: ChatValue, userID: String, teamID: String = team, role: String?,
              signedIn: Bool = true) -> NativeDeepCrmStanding? {
  guard let parsed = NativeDeepCrmContext(context) else { return nil }
  return NativeDeepCrmStanding.of(parsed, viewer: NativeDeepCrmViewer(userID: userID, teamID: teamID, role: role,
    signedIn: signedIn))
}
let confirm = deepCrm(kind: "confirm", role: nil)
check(standing(confirm, userID: user, role: "member") == .mayPress, "the requester confirms")
check(standing(confirm, userID: other, role: "owner") == .notPerson, "only the requester confirms")
check(standing(confirm, userID: user, role: "member", signedIn: false) == .notSignedIn, "confirm needs the sign-in")
check(standing(confirm, userID: user, teamID: other, role: "member") == .notSignedIn, "sign-in of another team")
let approve = deepCrm(kind: "approval")
check(standing(approve, userID: user, role: "owner") == .requester, "no approving your own request")
check(standing(approve, userID: other, role: "admin") == .mayPress, "an admin approves")
check(standing(approve, userID: other, role: "owner") == .mayPress, "an owner approves")
check(standing(approve, userID: other, role: "member") == .role, "a member does not")
check(standing(approve, userID: other, role: nil) == .role, "no role does not")
check(standing(approve, userID: other, role: "admin", signedIn: false) == .notSignedIn, "approval needs the sign-in")
let ownerOnly = deepCrm(kind: "approval", role: "owner")
check(standing(ownerOnly, userID: other, role: "admin") == .role, "owner-only change")
check(standing(ownerOnly, userID: other, role: "owner") == .mayPress, "owner-only change by an owner")
check(NativeDeepCrmContext(json(#"{"kind":"other"}"#)) == nil, "unknown kind is not read")
check(NativeDeepCrmContext(deepCrm(kind: "approval", requester: "nope")) == nil, "requester must be an id")
let odd = json("""
  {"kind":"approval","message":"m","tool":"t","requiredRole":"root","requesterUserId":"\(user)","agentName":"a",
  "teamId":"\(team)","argumentsSummary":""}
  """)
check(NativeDeepCrmContext(odd) == nil, "role outside the vocabulary")
let products = json("""
  [{"slug":"other","crm":{"viewer":{"role":"owner","signedIn":true}}},
   {"slug":"deep-crm","crm":{"viewer":{"role":"admin","signedIn":true}}}]
  """)
check(NativeDeepCrmViewer.read(products: products, userID: user, teamID: team)?.role == "admin", "viewer read")
check(NativeDeepCrmViewer.read(products: json(#"[{"slug":"deep-crm"}]"#), userID: user, teamID: team) == nil,
  "no verdict sent")
check(NativeDeepCrmViewer.read(products: json("[]"), userID: user, teamID: team) == nil, "no product")

// MARK: Customer record

let recordApproval = json("""
  {"context":{"clientsRecord":{"entryId":"\(entry)","kind":"stage","conversationId":"\(conversation)",
  "inboundMessageId":"\(message)"}}}
  """)
func record(status: String = "awaiting_approval", approvalID: String = approval, canDecide: Bool = true,
            kind: String = "stage", assignee: String = "Bo") -> ChatValue {
  let value = kind == "stage" ? #"{"kind":"stage","stage":"Won"}"#
    : #"{"kind":"follow_up","assigneeUserId":"\#(user)","dueDate":"2026-12-24","title":"Call"}"#
  return json("""
    {"records":[{"id":"\(entry)","kind":"\(kind)","status":"\(status)","approvalId":"\(approvalID)","value":\(value),
    "agent":{"name":"Sales"},"canDecide":\(canDecide),"failureReason":null,
    "proposal":{"clientLabel":"Acme","currentStage":"Lead","assigneeName":"\(assignee)"}}],"flaggedMessageIds":[]}
    """)
}
let recordContext = NativeRecordContext(recordApproval)
check(recordContext != nil, "record context")
if let recordContext {
  let found = NativeRecordEntry.find(in: record(), context: recordContext)
  check(found?.answerable(approvalID: approval) == true, "open entry of this approval")
  check(found?.answerable(approvalID: other) == false, "another approval's entry")
  check(NativeRecordEntry.find(in: record(canDecide: false), context: recordContext)?
    .answerable(approvalID: approval) == false, "a reader who cannot answer")
  check(NativeRecordEntry.find(in: record(status: "applied"), context: recordContext)?
    .answerable(approvalID: approval) == false, "an applied entry")
  check(NativeRecordEntry.find(in: record(kind: "follow_up", assignee: ""), context: recordContext)?
    .answerable(approvalID: approval) == false, "a next step with nobody named")
  check(NativeRecordEntry.find(in: record(kind: "follow_up"), context: recordContext)?.dueDate == "2026-12-24",
    "next step due date")
  check(NativeRecordEntry.find(in: json(#"{"records":[]}"#), context: recordContext) == nil, "entry gone")
}
check(NativeRecordContext(json(#"{"context":{"clientsRecord":{"entryId":"x"}}}"#)) == nil, "record context needs ids")

// MARK: Outreach

func preview(batchID: String = batch, recipients: Int = 3, extra: String = "") -> String {
  """
  {"batchId":"\(batchID)","name":"Spring","channel":"sms","purpose":"marketing",
  "endpoint":{"address":"+420","label":"Shop"},"recipients":\(recipients),
  "skipped":{"optedOut":2,"declined":0,"notConfirmed":0,"suppressed":0,"noAddress":1,"duplicate":0,"restricted":0,
  "tooRecent":0,"noApprovedTemplate":0,"missingField":0},"scheduledFor":null,
  "languages":[{"language":"cs","recipients":1,"sample":{"subject":null,"body":"Ahoj"}},
  {"language":"en","recipients":2,"sample":{"subject":"Hi","body":"Hello"}},
  {"language":"de","recipients":0,"sample":null}],
  "estimate":{"recipients":3,"segments":4,"credits":1.5,"currency":"EUR","translations":1}\(extra)}
  """
}
let parsed = NativeOutreachPreview(json(preview()))
check(parsed?.languages.map(\.tag) == ["en", "cs", "de"], "languages by recipients")
check(parsed?.skipped.map(\.key) == ["optedOut", "noAddress"], "only reasons with people")
check(parsed?.segments == 4 && parsed?.credits == 1.5 && parsed?.translations == 1, "estimate")
check(NativeOutreachPreview(json(preview().replacingOccurrences(of: "\"sms\"", with: "\"fax\""))) == nil, "channel")
check(NativeOutreachPreview(json(preview().replacingOccurrences(of: "\"optedOut\":2,", with: ""))) == nil,
  "every skip reason is named")
func review(_ body: String, revision: Int = 5, id: String = batch) -> ChatValue {
  json("""
    {"batch":{"id":"\(id)","revision":\(revision),"audienceProgress":{"looked":4,"total":9}},"preview":\(body)}
    """)
}
let ready = NativeOutreachReview(review(preview()), batchID: batch)
check(ready?.sendable == true && ready?.revision == 5, "ready review")
check(NativeOutreachReview(review("null"), batchID: batch)?.preview == nil, "still reading")
check(NativeOutreachReview(review("null"), batchID: batch)?.looked == 4, "progress")
check(NativeOutreachReview(review(preview()), batchID: other) == nil, "another batch")
check(NativeOutreachReview(review(preview(batchID: other)), batchID: batch) == nil, "another batch's preview")
check(NativeOutreachReview(review(preview(), revision: 0), batchID: batch) == nil, "no revision to send at")
check(NativeOutreachReview(review(preview(recipients: 0)), batchID: batch)?.sendable == false, "nobody to send to")

// MARK: Mail

func mail(status: String = "pending", id: String = approval, recipients: String = #"["a@x.test"]"#,
          extra: String = "") -> ChatValue {
  json("""
    {"approvalId":"\(id)","mailboxAddress":"me@x.test","to":\(recipients),"cc":[],"bcc":["hidden@x.test"],
    "subject":"Hi","text":"Body\\n-- \\nAda","externalDisclosureSources":["Drive"],"status":"\(status)",
    "attachments":[{"id":"f","name":"a.pdf"}]\(extra)}
    """)
}
let draft = NativeMailDraft(mail(extra: #","html":"<p>Body</p>""#), approvalID: approval)
check(draft?.bcc == ["hidden@x.test"] && draft?.html == "<p>Body</p>", "complete draft")
check(draft?.signed.body == "Body" && draft?.signed.signature == "Ada", "signature split")
check(draft?.attachments.map { $0["name"].text } == ["a.pdf"] && draft?.sources == ["Drive"], "files and sources")
check(NativeMailDraft(mail(), approvalID: approval)?.html == nil, "text only")
check(NativeMailDraft(mail(id: other), approvalID: approval) == nil, "another approval's draft")
check(NativeMailDraft(mail(status: "approved"), approvalID: approval) == nil, "a settled draft")
check(NativeMailDraft(mail(recipients: "[]"), approvalID: approval) == nil, "no recipient")
check(NativeMailSource.of(tool: "mailbox_send")?.rendersHTML == true, "mailbox sends are drawn whole")
check(NativeMailSource.of(tool: "email_send")?.rendersHTML == false, "agent email is the text form")
check(NativeMailSource.of(tool: "ticket_comment_add") == nil, "not mail")
check(NativeMailSource(tool: "clients_reply").path(approval: approval) == "/api/v1/comms/approvals/\(approval)/draft",
  "reply draft path")

// MARK: Ticket comment

let posted = json(#"{"publicationPosted":true}"#)
let notCopied = json(#"{"publicationPosted":true,"publicationNotCopied":true}"#)
check(TicketPublicationReceipt.read(notCopied, draftState: "completed") == .notCopied, "readable without local copy")
check(TicketPublicationReceipt.read(posted, draftState: "unknown") == .posted, "confirmation beats earlier uncertainty")
check(TicketPublicationReceipt.read(.null, draftState: "unknown") == .unknown, "uncertain preview")
check(TicketPublicationReceipt.read(.null, draftState: "approved") == nil, "approval does not confirm delivery")

func ticketDraft(path: String? = nil, mime: String = "image/png", body: String? = nil, state: String = "pending")
  -> ChatValue {
  let route = path ?? "/api/v1/workflows/approvals/\(approval)/ticket-comment/files/\(file)"
  let text = body ?? "Fixed ![shot](\(route)) and ![x](https://evil.test/p.png)"
  return json("""
    {"approvalId":"\(approval)","body":"\(text)","awaitsAnswer":true,"state":"\(state)",
    "expiresAt":"\(future)",
    "destination":{"ticketTitle":"Login","externalKey":"NES-1","provider":"linear"},
    "files":[{"id":"\(file)","filename":"shot.png","mime":"\(mime)","previewPath":"\(route)","inline":true}]}
    """)
}
let comment = NativeTicketDraft(ticketDraft(), approvalID: approval)
if let comment {
  check(comment.isReadable(at: comment.expiresAt.addingTimeInterval(-1)), "one second left to review")
  check(!comment.isReadable(at: comment.expiresAt), "the comment closes at its own deadline")
}
if case .object(var invalid) = ticketDraft() {
  invalid["expiresAt"] = nil
  check(NativeTicketDraft(.object(invalid), approvalID: approval) == nil, "no deadline for the comment")
}
check(NativeTicketDraft(ticketDraft(state: "rejected"), approvalID: approval) == nil, "no rejected preview")
check(comment?.files.count == 1 && comment?.awaitsAnswer == true, "ticket draft")
check(comment?.reviewed(pictures: [], missing: [file]) == false, "failed screenshot")
check(comment?.reviewed(pictures: [other], missing: []) == false, "waiting for this screenshot on retry")
check(comment?.reviewed(pictures: [file], missing: []) == true, "decoded screenshot after retry")
if case .object(var draft) = ticketDraft(), case .array(let entries) = draft["files"] ?? .null {
  draft["files"] = .array(entries + entries)
  check(NativeTicketDraft(.object(draft), approvalID: approval) == nil, "duplicate screenshot")
  draft["files"] = nil
  check(NativeTicketDraft(.object(draft), approvalID: approval) == nil, "missing screenshot inventory")
  draft["files"] = .array([])
  check(NativeTicketDraft(.object(draft), approvalID: approval)?.reviewed(pictures: [], missing: []) == true,
    "empty screenshot inventory")
}
let shown = comment?.shownBody(screenshot: "[Screenshot: %@]", image: "[Picture: %@]") ?? ""
check(shown == "Fixed [Screenshot: shot.png] and [Picture: x https://evil.test/p.png]", "images named, got \(shown)")
check(NativeTicketDraft(ticketDraft(path: "/api/v1/workflows/approvals/\(other)/ticket-comment/files/\(file)"), approvalID: approval)
  == nil, "a file route of another approval")
check(NativeTicketDraft(ticketDraft(path: "/api/attachments/\(file)"), approvalID: approval) == nil, "other route")
check(NativeTicketDraft(ticketDraft(mime: "text/html"), approvalID: approval) == nil, "not a picture")
check(NativeTicketDraft(ticketDraft(state: "weird"), approvalID: approval) == nil, "state outside the vocabulary")
check(NativeTicketDraft(ticketDraft(), approvalID: other) == nil, "another approval's comment")

// MARK: Answered sends

check(NativeApprovalModel.answeredSendLine(tool: "mailbox_send", status: "pending") == nil, "still a question")
check(NativeApprovalModel.answeredSendLine(tool: "mailbox_send", status: "approved") == "Approved to be sent.",
  "approved send")
for status in ["rejected", "expired", "cancelled"] {
  check(NativeApprovalModel.answeredSendLine(tool: "gmail_draft_send", status: status) == "Not sent.", status)
}
check(NativeApprovalModel.answeredSendLine(tool: "calendar_event_create", status: "approved") == nil, "not a send")

// MARK: Who answered

func answered(_ status: String, resolver: String = "u1", at: String = "2026-12-24T09:00:00Z") -> ChatValue {
  .object(["status": .string(status), "resolverId": .string(resolver), "resolvedAt": .string(at)])
}
check(NativeApprovalModel.decisionFormat(answered("approved")) == "Approved by %1$@ · %2$@", "approved by")
check(NativeApprovalModel.decisionFormat(answered("rejected")) == "Rejected by %1$@ · %2$@", "rejected by")
check(NativeApprovalModel.decisionFormat(answered("expired")) == nil, "nobody answered")
check(NativeApprovalModel.decisionFormat(answered("pending")) == nil, "still open")
check(NativeApprovalModel.decisionFormat(answered("approved", resolver: "")) == nil, "no resolver")
check(NativeApprovalModel.decisionFormat(answered("approved", at: "")) == nil, "no time")

// MARK: Time

let enUS = Locale(identifier: "en_US")
check(NativeApprovalTime.parse("2026-12-02T08:15:00.123Z") != nil, "fractional seconds")
check(NativeApprovalTime.parse("2026-12-02T08:15:00Z") != nil, "whole seconds")
check(NativeApprovalTime.parse("yesterday") == nil, "not a time")
check(NativeApprovalTime.day("2026-12-24", locale: enUS) == "Dec 24, 2026", "day")
check(NativeApprovalTime.day("2026-02-30", locale: enUS) == "2026-02-30", "not a date stays as written")
let waited = NativeApprovalTime.waited(created: "2026-12-01T00:00:00Z", expires: "2026-12-02T00:00:00Z", locale: enUS)
check(waited == "24 hours", "waited \(waited ?? "-")")
check(NativeApprovalTime.waited(created: "2026-12-02T00:00:00Z", expires: "2026-12-01T00:00:00Z", locale: enUS) == nil,
  "negative wait")

if failures > 0 {
  print("\(failures) checks failed")
  exit(1)
}
print("native approval checks passed")
