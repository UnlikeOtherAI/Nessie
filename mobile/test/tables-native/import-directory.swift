import Foundation

func checkImportDirectory() {
  let spaces = [TableImportDocument(id: "a", title: "Sales"), TableImportDocument(id: "b", title: "Events")]
  let list = TableImportDocument(id: "list", title: "Venues.csv")
  var directory = TableImportDirectory()
  func read(_ id: String?) -> UUID {
    guard let token = directory.begin(id) else {
      check(false, "a fresh directory read starts")
      return UUID()
    }
    return token
  }
  let first = read(nil)
  check(directory.begin(nil) == nil, "coalesce repeated space reads")
  directory.finish(first, failure: "offline")
  check(directory.failure == "offline" && directory.spaceID == nil, "retry the spaces themselves")
  let retry = read(nil)
  directory.finish(retry, items: spaces)
  check(directory.failure == nil && directory.spaces == spaces, "retry restores the spaces")
  check(directory.begin("removed") == nil, "ignore a space no longer offered")

  let earlier = read("a")
  let other = read("b")
  let latest = read("a")
  check(directory.begin("a") == nil, "coalesce duplicate taps")
  directory.finish(earlier, items: [list])
  check(directory.documents.isEmpty && directory.pending == latest, "the original A cannot satisfy a later A")
  directory.finish(latest, failure: "retry")
  check(directory.spaceID == "a" && directory.failure == "retry", "retry keeps the selected space")
  let again = read("a")
  directory.finish(again, items: [list])
  directory.finish(other, failure: "late")
  check(directory.failure == nil && directory.documents == [list], "B cannot overwrite a successful retry")
  let dismissed = read("b")
  check(directory.documents.isEmpty, "previous files disappear when switching")
  directory = TableImportDirectory()
  let reopened = read(nil)
  directory.finish(dismissed, failure: "late")
  check(directory.pending == reopened && directory.failure == nil, "old requests cannot affect a new import")
  directory.finish(reopened, items: [])
  check(directory.pending == nil && directory.spaces.isEmpty, "empty is a completed read")

  check(TableImportDocument.accepts(kind: "spreadsheet", title: "Sales"), "native spreadsheet")
  for name in ["A.CSV", "B.tsv", "C.xlsx"] {
    check(TableImportDocument.accepts(kind: "file", title: name), "importable file")
    check(!TableImportDocument.accepts(kind: "folder", title: name), "a folder is not a file")
    check(!TableImportDocument.accepts(kind: "document", title: name), "a document is not a file")
  }
  check(!TableImportDocument.accepts(kind: "file", title: "A.pdf"), "unsupported file")
}
