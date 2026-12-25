import Combine
import NessieUI
import SwiftUI

/// One open spreadsheet: what is on the screen, what is on its way to the server, and who else is in it.
/// The server owns the workbook and calculates it; nothing here knows what a formula means.
/// The same rules live in docs/DocsSheetSession.kt.
@MainActor final class DocsSheetSession: ObservableObject {
  @Published var layout: DocsSheetLayout?
  @Published var cells: [NessieSheetCell: DocsSheetCell] = [:]
  @Published var queue = DocsSheetQueue()
  @Published var selection = NessieSheetRange(NessieSheetCell(row: 1, column: 1))
  @Published var rows = DocsSheetRules.blockRows
  @Published var columns = DocsSheetRules.blockColumns
  @Published var isOffline = false
  /// Why the last change was refused, or why the sheet could not be read.
  @Published var refusal: String?
  @Published var failure: String?
  /// The version the server saved before a change that takes a lot away.
  @Published var savedVersion: String?
  @Published var filter: DocsSheetFilter?
  @Published var find = DocsSheetFind()
  /// A change that is not one of the grid's: a filter, a replacement, a version.
  @Published var isWorking = false
  @Published var draft = DocsSheetDraft()

  let presence = DocsPresence()
  let pageID: String
  let path: DocsSheetPath
  weak var api: ChatAPI?
  var sheet: Int { wanted ?? layout?.sheet ?? 0 }

  /// The sheet a person asked for, until its layout is here.
  private(set) var wanted: Int?
  private(set) var visible: [NessieSheetRange] = []
  /// Counts what may have changed the sheet; a block read before the last of them is read again.
  var epoch = 0
  var layoutAt = -1
  /// The newest state heard of.
  var head = 0
  var sender: Task<Void, Never>?
  var soon: Task<Void, Never>?
  private var readAt: [DocsSheetBlock: Int] = [:]
  private var reading: Task<Void, Never>?
  private var again: Task<Void, Never>?
  private var peers: AnyCancellable?
  /// What the last answer said; the layout says it when the sheet is opened.
  var undoable: (undo: Bool, redo: Bool)?
  /// A sheet is being made: how many there were before it. It is opened when it is there.
  var opening: Int?

  init(pageID: String) {
    self.pageID = pageID
    path = DocsSheetPath(pageID)
    peers = presence.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
  }

  // MARK: What the screen asks

  var canWrite: Bool { layout?.canWrite ?? false }
  /// Rows, columns or sheets are moving: a cell named now could be another one a moment later.
  var isMoving: Bool { queue.isMoving || isWorking }
  var canUndo: Bool { canWrite && (!queue.isEmpty || undoable?.undo ?? layout?.canUndo ?? false) }
  var canRedo: Bool { canWrite && (undoable?.redo ?? layout?.canRedo ?? false) }

  /// The calculated cell with whatever is on its way laid over it.
  func value(at cell: NessieSheetCell) -> NessieSheetValue? {
    let held = cells[cell]
    let isMarked = find.marks(cell, in: sheet)
    guard let waiting = queue.preview(of: cell, sheet: sheet) else {
      guard isMarked else { return held?.shown }
      var shown = held?.shown ?? NessieSheetValue("")
      shown.isMarked = true
      return shown
    }
    var look = waiting.isPlain ? DocsSheetLook() : held?.look ?? DocsSheetLook()
    if let style = waiting.style { look.style = look.style.with(style) }
    let typed = waiting.text.map { Double($0) == nil ? NessieSheetValue.Kind.text : .number }
    return NessieSheetValue(
      waiting.text ?? held?.text ?? "", kind: typed ?? held?.shown.kind ?? .text,
      look: look.drawn(fontSize: layout?.fontSize ?? 0), isMarked: isMarked, isPending: waiting.text != nil)
  }

  /// What is in a cell, for the formula line.
  func content(of cell: NessieSheetCell) -> String {
    queue.preview(of: cell, sheet: sheet)?.text ?? cells[cell]?.content ?? ""
  }

  /// How the first selected cell is asked to look, for the controls that show it.
  var style: DocsSheetStyle {
    let held = cells[selection.first]?.look.style ?? DocsSheetStyle()
    guard let waiting = queue.preview(of: selection.first, sheet: sheet) else { return held }
    return (waiting.isPlain ? DocsSheetStyle() : held).with(waiting.style ?? DocsSheetStyle())
  }

  func show(_ ranges: [NessieSheetRange]) {
    visible = ranges
    grow()
    if !ranges.isEmpty, needsReading { refresh() }
  }

  func open(sheet index: Int) {
    guard index != sheet else { return }
    wanted = index
    selection = NessieSheetRange(NessieSheetCell(row: 1, column: 1))
    draft = DocsSheetDraft()
    forget()
    refresh()
    presence.moved()
  }

  /// Drops what was read. Whatever is on its way stays on its way.
  func forget() {
    cells = [:]
    readAt = [:]
    rows = DocsSheetRules.blockRows
    columns = DocsSheetRules.blockColumns
    filter = nil
    epoch += 1
    layoutAt = -1
  }

  /// Something changed the workbook: everything on the screen is read again, and the rest when it is shown.
  func changed() {
    epoch += 1
    refresh()
  }

  // MARK: Reading

  var needsReading: Bool {
    layoutAt < epoch || !stale.isEmpty
  }

  private var stale: [DocsSheetBlock] {
    let first = [NessieSheetRange(top: 1, left: 1, bottom: 40, right: 12)]
    return DocsSheetRules.blocks(covering: visible.isEmpty ? first : visible).filter { (readAt[$0] ?? -1) < epoch }
  }

  /// Reads what is out of date, once at a time. What changes meanwhile is read in the next round.
  @discardableResult func refresh() -> Task<Void, Never> {
    if let reading { return reading }
    let task = Task { [weak self] in
      while let self, self.needsReading, self.api?.isActive == true, !Task.isCancelled {
        guard await self.readOnce() else { break }
      }
      self?.reading = nil
    }
    reading = task
    return task
  }

  private func readOnce() async -> Bool {
    guard let api else { return false }
    let now = epoch
    let asked = wanted ?? layout?.sheet
    do {
      if layoutAt < now {
        let value = DocsSheetLayout(try await api.get(path.layout(sheet: asked), forceNetwork: true))
        // Older than a change that has landed since it was asked for.
        guard value.headSeq >= head, take(value) else { return true }
        if now == epoch { layoutAt = now }
        await readFilter(api, sheet: value.sheet)
      }
      let sheet = self.sheet
      var oldest = Int.max
      for block in stale {
        guard let window = DocsSheetWindow(
          try await api.get(path.window(sheet: sheet, range: block.range), forceNetwork: true),
          fontSize: layout?.fontSize ?? 0)
        else { continue }
        // Read for a sheet that is no longer open, or older than a change that has landed since.
        guard sheet == self.sheet, window.headSeq >= head else { return true }
        if window.headSeq > head {
          head = window.headSeq
          // Somebody wrote between two blocks: they have to come from one state.
          if oldest != Int.max { epoch += 1 }
        }
        oldest = min(oldest, window.headSeq)
        merge(window, whole: true)
        readAt[block] = now
      }
      if oldest != Int.max, now == epoch { queue.read(upTo: oldest) }
      failure = nil
      if sender == nil { isOffline = false }
      return true
    } catch {
      guard !Task.isCancelled else { return false }
      return missed(error)
    }
  }

  /// True when there is something else to read right away.
  private func missed(_ error: Error) -> Bool {
    let refused = (error as? ChatFailure)?.refusedDefinitively == true
    if refused, (error as? ChatFailure)?.status == 400, let known = layout, wanted ?? known.sheet != 0 {
      // The sheet that was open is gone.
      wanted = 0
      forget()
      return true
    }
    if refused {
      layout = nil
      cells = [:]
      failure = sheetsText("loadFailed")
    } else if layout == nil {
      failure = sheetsText("loadFailed")
    } else {
      // What is on the screen stays there while it is asked for again.
      isOffline = true
      again?.cancel()
      again = Task { [weak self] in
        do { try await Task.sleep(for: .seconds(5)) } catch { return }
        self?.refresh()
      }
    }
    return false
  }

  /// False when the sheet that was open now stands somewhere else, and has to be read there.
  private func take(_ next: DocsSheetLayout) -> Bool {
    if wanted == nil, let open = layout?.tab, next.tab?.name != open.name,
      let moved = next.tabs.first(where: { $0.name == open.name }) {
      wanted = moved.index
      return false
    }
    if let before = opening, next.tabs.count > before, let made = next.tabs.last {
      opening = nil
      selection = NessieSheetRange(NessieSheetCell(row: 1, column: 1))
      forget()
      wanted = made.index
      return false
    }
    if layout?.sheet != next.sheet { readAt = [:] }
    wanted = nil
    undoable = nil
    layout = next
    head = max(head, next.headSeq)
    grow()
    return true
  }

  func merge(_ window: DocsSheetWindow, whole: Bool) {
    guard window.sheet == sheet else { return }
    var next = cells
    if whole {
      for row in window.range.top...window.range.bottom {
        for column in window.range.left...window.range.right {
          next[NessieSheetCell(row: row, column: column)] = nil
        }
      }
    }
    next.merge(window.cells) { $1 }
    cells = next
  }

  private func grow() {
    let shownRow = visible.map(\.bottom).max() ?? 0
    let shownColumn = visible.map(\.right).max() ?? 0
    let whole = (rows: selection.top == 1 && selection.bottom >= rows,
                 columns: selection.left == 1 && selection.right >= columns)
    let nextRows = DocsSheetRules.offered(
      used: max(layout?.usedRows ?? 0, selection.top), shown: shownRow, before: rows,
      block: DocsSheetRules.blockRows, most: DocsSheetRules.lastRow)
    let nextColumns = DocsSheetRules.offered(
      used: max(layout?.usedColumns ?? 0, selection.left), shown: shownColumn, before: columns,
      block: DocsSheetRules.blockColumns, most: DocsSheetRules.lastColumn)
    guard nextRows != rows || nextColumns != columns else { return }
    rows = nextRows
    columns = nextColumns
    // A whole column stays whole when the sheet gets longer.
    if whole.rows || whole.columns {
      selection = NessieSheetRange(
        top: selection.top, left: selection.left,
        bottom: whole.rows ? rows : selection.bottom, right: whole.columns ? columns : selection.right)
    }
  }
}

extension NessieSheetRange {
  var size: Int { (bottom - top + 1) * (right - left + 1) }
}
