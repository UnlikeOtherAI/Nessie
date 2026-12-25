import Foundation

private var failed = 0

private func check(_ name: String, _ holds: Bool) {
  guard !holds else { return }
  failed += 1
  print("FAIL HTML edit: \(name)")
}

private let first = DocsFileRevision(id: "v1", number: 1, draft: 0)
private let next = DocsFileRevision(id: "v1", number: 1, draft: 1)
private let last = DocsFileRevision(id: "v2", number: 2, draft: 0)

/// The rules an open HTML file is edited by. android/src/test/.../docs/DocsHtmlEditTest.kt holds the same cases.
func htmlEditFailures() -> Int {
  checkMerges()
  checkSitting()
  checkConflict()
  checkKeptWords()
  return failed
}

private func checkMerges() {
  func merges(_ base: String, _ mine: String, _ theirs: String, into want: String?) {
    let got = DocsHTMLEdit.merged(base: base, mine: mine, theirs: theirs)
    check("merge \(base) | \(mine) | \(theirs)", got == want)
  }
  let base = "one two three"
  merges(base, "ONE two three", "one two THREE", into: "ONE two THREE")
  merges(base, "one two THREE", "ONE two three", into: "ONE two THREE")
  merges(base, "one TWO three", "one 2 three", into: nil)
  merges(base, base, "one 2 three", into: "one 2 three")
  merges(base, "one 2 three", base, into: "one 2 three")
  merges(base, "one 2 three", "one 2 three", into: "one 2 three")
  merges("a😀b", "a😁b", "a😀b!", into: "a😁b!")
  merges("a\r\nb", "a\r\nb1", "0a\r\nb", into: "0a\r\nb1")
}

private func checkSitting() {
  check("draft revisions order one version", first.isOlder(than: next) && !next.isOlder(than: first))
  check("numbers order versions", next.isOlder(than: last) && !last.isOlder(than: next))
  check("versions without numbers have no order", !DocsFileRevision(id: "x", number: 0, draft: 0).isOlder(than: last))

  var edit = DocsHTMLEdit(first, "one two three")
  check("nothing typed is nothing to send", edit.upload() == nil && edit.upload(seal: true) == nil)
  edit.type("ONE two three")
  let upload = edit.upload()
  check("what is typed goes over what was read", upload?.text == "ONE two three" && upload?.base == first)
  if let upload { edit.stored(upload, as: next) }
  check("what was saved waits no more", !edit.isWaiting && edit.unsaved == nil && edit.head == next)
  check("a list that is behind is not read", !edit.wants(first) && !edit.wants(next) && edit.wants(last))
  let seal = edit.upload(seal: true)
  check("leaving seals what this sitting wrote", seal?.seal == true)
  if let seal { edit.stored(seal, as: DocsFileRevision(id: "v1", number: 1, draft: 2)) }
  check("a sealed sitting is not sealed again", edit.upload(seal: true) == nil)
}

private func checkConflict() {
  var edit = DocsHTMLEdit(first, "ONE two three")
  edit.type("ONE two three!")
  edit.arrive(last, "ONE 2 three")
  check("words apart from the newer ones go on top", edit.draft == "ONE 2 three!" && edit.isWaiting)
  edit.type("ONE zwei three!")
  let newest = DocsFileRevision(id: "v3", number: 3, draft: 0)
  edit.arrive(newest, "ONE dos three")
  check("words that meet are held", edit.held == "ONE zwei three!" && edit.draft == "ONE dos three")
  check("saving waits", !edit.isWaiting && edit.upload() == nil && edit.review == nil)
  check("held words are kept", edit.unsaved == "ONE zwei three!")
  edit.type("ONE dos/zwei three")
  let review = edit.review
  check("typing over the newer words is a look at them", review == newest.key)
  let settled = edit.upload(review: review)
  check("a look allows the save", settled?.text == "ONE dos/zwei three" && settled?.base == newest)
  var later = edit
  if let settled { edit.stored(settled, as: DocsFileRevision(id: "v3", number: 3, draft: 1)) }
  check("the save settles it", edit.held == nil && edit.unsaved == nil)
  later.arrive(DocsFileRevision(id: "v4", number: 4, draft: 0), "ONE drei three")
  check("yet another version asks for another look",
        later.review == nil && later.heldAgain == "ONE dos/zwei three" && later.held == "ONE zwei three!")

  var agreed = DocsHTMLEdit(first, "one")
  agreed.type("two")
  agreed.arrive(last, "three")
  agreed.type("three!")
  agreed.type("three")
  let nothing = agreed.upload(review: agreed.review)
  check("agreeing with the newer words needs no save", nothing == nil && agreed.held == nil)
}

private func checkKeptWords() {
  var kept = DocsHTMLEdit(first, "one")
  kept.restore("one more", moved: false)
  check("words of an earlier sitting go on", kept.isWaiting && kept.draft == "one more")
  var stale = DocsHTMLEdit(first, "one")
  stale.restore("other", moved: true)
  check("words over a file that moved on are held", stale.held == "other" && stale.draft == "one")
}
