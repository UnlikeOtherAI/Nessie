/// The preview scopes the link to the selected worksheet and file revision.
/// An unavailable target can still be refreshed or unlinked by an editor.
func docsWorkbookHasProgress(_ state: String) -> Bool {
  state == "ready" || state == "unavailable"
}

enum DocsWorkbookProgressFailure: String {
  case changed = "workbook.progressChanged"
  case unlink = "workbook.progressUnlinkError"
  case link = "workbook.progressSaveError"

  init(status: Int?, unlinking: Bool) {
    self = status == 409 ? .changed : (unlinking ? .unlink : .link)
  }
}

let docsWorkbookRows = 25

/// Paging does not change an annotated copy. A new source or progress version does.
struct DocsWorkbookCopy: Equatable {
  let sourceVersionID: String
  let draftRevision: Int
  let sheet: String
  let progressVersionID: String
}

/// The sheet and row page belong to one read, including a retry after a temporary failure.
struct DocsWorkbookRange: Equatable {
  var sheet = ""
  var firstRow = 1

  func retry(status: Int?) -> Self {
    if !sheet.isEmpty, status == 400 || status == 413 { return Self() }
    return self
  }

  func jump(to row: Int, total: Int) -> Self? {
    guard row > 0, row <= (total > 0 ? total : 1_048_576) else { return nil }
    return Self(sheet: sheet, firstRow: (row - 1) / docsWorkbookRows * docsWorkbookRows + 1)
  }

  func isEmpty(rowCount: Int, hasMore: Bool) -> Bool {
    firstRow == 1 && rowCount == 0 && !hasMore
  }
}
