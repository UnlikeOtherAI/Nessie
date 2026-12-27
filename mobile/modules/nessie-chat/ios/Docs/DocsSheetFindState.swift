import Foundation
#if canImport(NessieUI)
import NessieUI
#endif

/// One cell that holds what was searched for.
struct DocsSheetMatch: Hashable {
  let sheet: Int
  let cell: NessieSheetCell
}

/// What is searched for, how, and what was found. The same search lives in docs/DocsSheetFind.kt.
struct DocsSheetFind: Equatable {
  enum Scope: String, CaseIterable { case sheet, workbook, range }

  var isOpen = false
  var isReplacing = false
  var query = "" { didSet { if query != oldValue { invalidate() } } }
  var replacement = "" { didSet { if replacement != oldValue { result = nil } } }
  var scope = Scope.sheet { didSet { if scope != oldValue { invalidate() } } }
  /// The cells that were selected when "specific range" was chosen. Stepping moves the selection, not this.
  var range: NessieSheetRange? { didSet { if range != oldValue { invalidate() } } }
  var matchCase = false { didSet { if matchCase != oldValue { invalidate() } } }
  var wholeCell = false { didSet { if wholeCell != oldValue { invalidate() } } }
  var isPattern = false { didSet { if isPattern != oldValue { invalidate() } } }
  var inFormulas = false { didSet { if inFormulas != oldValue { invalidate() } } }

  var waiting = false
  var matches: [DocsSheetMatch] = [] {
    didSet {
      marked = Set(matches)
      waiting = false
    }
  }
  /// The same matches, for the grid, which asks about every cell it draws.
  private var marked: Set<DocsSheetMatch> = []
  var isTruncated = false
  var place: Int?
  /// Why nothing was searched: a pattern that is not finished.
  var isInvalid = false
  /// What the last replacement did.
  var result: String?

  /// The next query may be broader. No current cell belongs to it until the search returns.
  mutating func invalidate() {
    matches = []
    place = nil
    isInvalid = false
    isTruncated = false
    result = nil
    waiting = !query.isEmpty
  }

  /// What a new search depends on.
  var asked: [String] {
    [query, scope.rawValue, range?.name ?? "", String(matchCase), String(wholeCell), String(isPattern),
     String(inFormulas)]
  }

  func marks(_ cell: NessieSheetCell, in sheet: Int) -> Bool {
    isOpen && !marked.isEmpty && marked.contains(DocsSheetMatch(sheet: sheet, cell: cell))
  }
}
