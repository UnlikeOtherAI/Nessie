var detail = ClientsFormsDetailState()
let old = ChatValue.object(["fields": .array([.string("Email")]), "challenge": .flag(true)])
let edited = ChatValue.object(["fields": .array([.string("New label")]), "challenge": .flag(true)])
let initialRead = detail.beginRequest()
detail.apply(old, for: initialRead)

// A detail GET was already in flight when the editor saved its field changes.
let staleRead = detail.beginRequest()
let patch = detail.beginRequest()
detail.apply(edited, for: patch)
detail.apply(old, for: staleRead)
precondition(detail.form == edited)

// The inbox reports form-wide counts even under a search or an unread filter.
// Only those two values belong to the inbox, regardless of other response keys.
let beforeDismissal = detail.beginRequest()
detail.updateSubmissionCounts(.object(["all": .number(4), "unread": .number(1), "fields": .array([])]))
detail.apply(old, for: beforeDismissal)
precondition(detail.form?["fields"] == edited["fields"])
precondition(detail.form?["challenge"] == .flag(true))
precondition(detail.form?["counts"] == .object(["total": .number(4), "unread": .number(1)]))

let afterDismissal = detail.form
detail.updateSubmissionCounts(.object(["all": .number(0)]))
precondition(detail.form == afterDismissal)

// A fresh detail read still reflects changes made elsewhere in the team.
let newest = detail.beginRequest()
detail.apply(old, for: newest)
precondition(detail.form == old)
print("Contact form read, edit and inbox reconciliation passed")
