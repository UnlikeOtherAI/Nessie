import NessieUI
import SwiftUI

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
  var query = ""
  var replacement = ""
  var scope = Scope.sheet
  /// The cells that were selected when "specific range" was chosen. Stepping moves the selection, not this.
  var range: NessieSheetRange?
  var matchCase = false
  var wholeCell = false
  var isPattern = false
  var inFormulas = false

  var matches: [DocsSheetMatch] = [] { didSet { marked = Set(matches) } }
  /// The same matches, for the grid, which asks about every cell it draws.
  private var marked: Set<DocsSheetMatch> = []
  var isTruncated = false
  var place: Int?
  /// Why nothing was searched: a pattern that is not finished.
  var isInvalid = false
  /// What the last replacement did.
  var result: String?

  /// What a new search depends on.
  var asked: [String] {
    [query, scope.rawValue, range?.name ?? "", String(matchCase), String(wholeCell), String(isPattern),
     String(inFormulas)]
  }

  func marks(_ cell: NessieSheetCell, in sheet: Int) -> Bool {
    isOpen && !marked.isEmpty && marked.contains(DocsSheetMatch(sheet: sheet, cell: cell))
  }
}

extension DocsSheetSession {
  /// What the results on the screen depend on: the question, and the sheet it was asked about.
  var searched: [String] { find.asked + (find.scope == .workbook ? [] : [String(sheet)]) }

  func search() async {
    guard find.isOpen, let api else { return }
    let asked = searched
    // Another sheet's results are not to be stepped through, or replaced, while this one is read.
    if find.scope != .workbook, find.matches.contains(where: { $0.sheet != sheet }) {
      find.matches = []
      find.place = nil
    }
    guard !find.query.isEmpty else {
      find.matches = []
      find.place = nil
      find.isInvalid = false
      return
    }
    do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
    var query = ["q": find.query, "limit": "200"]
    if find.scope != .workbook { query["sheet"] = String(sheet) }
    if find.scope == .range { query["a1"] = (find.range ?? selection).name }
    for (key, isOn) in [
      ("matchCase", find.matchCase), ("wholeCell", find.wholeCell), ("regex", find.isPattern),
      ("inFormulas", find.inFormulas)
    ] where isOn { query[key] = "true" }
    do {
      let found = try await api.get(docsQuery(path.base + "find", query), forceNetwork: true)
      guard asked == searched, !Task.isCancelled else { return }
      find.matches = found["matches"].items.map {
        DocsSheetMatch(
          sheet: $0["sheet"].count, cell: NessieSheetCell(row: $0["row"].count, column: $0["column"].count))
      }
      find.isTruncated = found["truncated"].yes
      find.isInvalid = false
      find.place = nil
    } catch {
      guard asked == searched, !Task.isCancelled else { return }
      find.matches = []
      find.place = nil
      find.isInvalid = find.isPattern && (error as? ChatFailure)?.status == 400
      if !find.isInvalid { refusal = sheetsText("needsConnection") }
    }
  }

  /// Goes to the next result, or the one before; after the last comes the first.
  func step(by direction: Int) {
    guard !find.matches.isEmpty else { return }
    let count = find.matches.count
    let next = find.place.map { ($0 + direction + count) % count } ?? (direction > 0 ? 0 : count - 1)
    find.place = next
    let match = find.matches[next]
    if match.sheet != sheet { open(sheet: match.sheet) }
    selection = NessieSheetRange(match.cell)
    presence.moved()
  }

  /// Replaces the result that is shown, or every one of them.
  func replace(all: Bool) {
    let match = find.place.map { find.matches[$0] }
    guard all || match != nil else {
      step(by: 1)
      return
    }
    var body: [String: Any] = [
      "clientOpId": UUID().uuidString.lowercased(), "query": find.query, "replacement": find.replacement,
      "sheet": match.map(\.sheet) ?? sheet, "scope": find.scope.rawValue, "all": all,
      "matchCase": find.matchCase, "wholeCell": find.wholeCell, "regex": find.isPattern,
      "inFormulas": find.inFormulas
    ]
    if all { body["sheet"] = sheet }
    let range = all ? find.range ?? selection : match.map { NessieSheetRange($0.cell) }
    body["selection"] = range.map(DocsSheetRules.json)
    work { api, path in
      try await api.get(path.base + "replace", "POST", body)
    } then: { answer in
      let done = String(answer["replaced"].items.count)
      let left = answer["refused"].items
      self.find.result = left.isEmpty
        ? sheetsText("find.replaced", ["replaced": done])
        : sheetsText("find.replacedSome", [
          "replaced": done, "refused": String(left.count),
          "details": left.prefix(3).map { $0["a1"].text }.joined(separator: ", ")
        ])
      Task { await self.search() }
    }
  }
}

/// Finding, and replacing, in a line above the sheet, so the results stay in sight.
struct DocsSheetFindBar: View {
  @ObservedObject var session: DocsSheetSession

  var body: some View {
    let find = session.find
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      HStack(spacing: NessieSpace.s4) {
        NessieSearchField(text: $session.find.query, placeholder: sheetsText("find.find")) { session.step(by: 1) }
        NessieIconButton(.chevronUp, label: sheetsText("find.previous"), size: .compact) { session.step(by: -1) }
          .disabled(find.matches.isEmpty)
        NessieIconButton(.chevronDown, label: sheetsText("find.next"), size: .compact) { session.step(by: 1) }
          .disabled(find.matches.isEmpty)
        NessieMenu(sections: options) { NessieIcon(.sliders, size: .lg, label: sheetsText("find.options")) }
          .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
        NessieIconButton(.close, label: sheetsText("close"), size: .compact) { session.find = DocsSheetFind() }
      }
      if find.isReplacing {
        HStack(spacing: NessieSpace.s8) {
          NessieTextField(sheetsText("find.replaceWith"), text: $session.find.replacement)
          NessieButton(sheetsText("find.replace"), size: .compact) { session.replace(all: false) }
          NessieButton(sheetsText("find.replaceAll"), size: .compact) { session.replace(all: true) }
        }
        .disabled(find.matches.isEmpty || session.isMoving)
      }
      if let status {
        Text(status).nessieText(.footnote, find.isInvalid ? .dangerText : .inkMuted)
      }
    }
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s8)
    .onChange(of: session.searched) { session.find.result = nil }
    .task(id: session.searched) { await session.search() }
  }

  private var status: String? {
    let find = session.find
    if find.isInvalid { return sheetsText("find.invalid") }
    if let result = find.result { return result }
    guard !find.query.isEmpty else { return nil }
    if find.matches.isEmpty { return sheetsText("find.none") }
    let total = String(find.matches.count) + (find.isTruncated ? "+" : "")
    return find.place.map { sheetsText("find.place", ["place": String($0 + 1), "total": total]) }
      ?? sheetsText("find.total", ["total": total])
  }

  private var options: [[NessieMenuItem]] {
    let find = session.find
    let scopes = DocsSheetFind.Scope.allCases.map { scope in
      NessieMenuItem(sheetsText("find.scope." + scope.rawValue), selected: find.scope == scope) {
        session.find.range = scope == .range ? session.selection : nil
        session.find.scope = scope
      }
    }
    var toggles = [
      NessieMenuItem(sheetsText("find.matchCase"), selected: find.matchCase) { session.find.matchCase.toggle() },
      NessieMenuItem(sheetsText("find.wholeCell"), selected: find.wholeCell) { session.find.wholeCell.toggle() },
      NessieMenuItem(sheetsText("find.pattern"), selected: find.isPattern) { session.find.isPattern.toggle() },
      NessieMenuItem(sheetsText("find.formulas"), selected: find.inFormulas) { session.find.inFormulas.toggle() }
    ]
    if session.canWrite {
      toggles.append(NessieMenuItem(sheetsText("find.replace"), selected: find.isReplacing) {
        session.find.isReplacing.toggle()
      })
    }
    return [scopes, toggles]
  }
}
