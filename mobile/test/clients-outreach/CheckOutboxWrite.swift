import Foundation

@main struct CheckOutboxWrite {
  static func main() throws {
    typealias Words = [String: ChatValue]
    func row(_ revision: Int, _ words: Words, writable: Bool = true) -> ChatValue {
      .object(["id": .string("item"), "channel": .string("email"), "endpointId": .string("default"),
        "revision": .number(Double(revision)), "message": .object(words), "canChange": .flag(writable)])
    }
    let original: Words = ["subject": .string("Original"), "body": .string("Original"), "trackOpens": .flag(true)]
    var submitted = original
    submitted["body"] = .string("My exact draft")
    let opened = row(7, original), mine = row(8, submitted)
    let write = ReachOutboxWrite(original: opened, submitted: submitted)
    let saved = try write.reconcile(mine, current: opened, draft: submitted, conflict: nil)
    precondition(saved.item == mine && saved.draft == submitted && saved.conflict == nil)

    // The first PATCH committed but its response was lost. A replay with the same key returns a fresh read.
    let replay = try write.reconcile(mine, current: opened, draft: submitted, conflict: nil)
    precondition(replay.draft == submitted && replay.conflict == nil)
    var other = submitted
    other["body"] = .string("Another reviewer's draft")
    let later = row(9, other)
    let superseded = try write.reconcile(later, current: opened, draft: submitted, conflict: nil)
    precondition(superseded.item == later && superseded.draft == other && superseded.conflict == submitted)

    // The same mismatch can come from a post-commit read racing another writer, or from a faster refresh.
    let newerRead = try write.reconcile(mine, current: later, draft: other, conflict: nil)
    precondition(newerRead.item == later && newerRead.conflict == submitted)
    let wrongWords = try write.reconcile(row(8, other), current: opened, draft: submitted, conflict: nil)
    precondition(wrongWords.conflict == submitted)
    let sameWordsNewRevision = try write.reconcile(row(9, submitted), current: opened, draft: submitted, conflict: nil)
    precondition(sameWordsNewRevision.conflict == submitted)
    var newerLocal = submitted
    newerLocal["body"] = .string("My next edit")
    let typed = try write.reconcile(mine, current: opened, draft: newerLocal, conflict: nil)
    precondition(typed.draft == newerLocal && typed.conflict == nil)
    let raced = try write.reconcile(later, current: opened, draft: newerLocal, conflict: nil)
    precondition(raced.draft == other && raced.conflict == newerLocal)
    let revoked = try write.reconcile(row(10, other, writable: false), current: later, draft: submitted, conflict: submitted)
    precondition(revoked.draft == other && revoked.conflict == nil)

    // Reapply starts a new write at the authoritative revision and can acknowledge those exact local words.
    let reapplied = ReachOutboxWrite(original: superseded.item, submitted: superseded.conflict!)
    let fresh = try reapplied.reconcile(row(10, submitted), current: later, draft: submitted, conflict: nil)
    precondition(fresh.item["revision"].count == 10 && fresh.draft == submitted && fresh.conflict == nil)
    let pasted: Words = ["body": .string("one\r\ntwo"), "subject": .string("\u{FEFF} Subject\nline \u{FEFF}"), "senderEndpointId": .string("default")]
    let canonical: Words = ["body": .string("one\ntwo"), "subject": .string("Subject line"), "trackOpens": .flag(true)]
    let cleaned = try ReachOutboxWrite(original: opened, submitted: pasted).reconcile(
      row(8, canonical), current: opened, draft: pasted, conflict: nil)
    precondition(cleaned.draft == canonical && cleaned.conflict == nil)
    print("Outbox receipt, lost response, concurrent read, revocation and reapply checks passed")
  }
}
