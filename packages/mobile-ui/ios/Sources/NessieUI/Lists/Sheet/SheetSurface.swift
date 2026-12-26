import UIKit

/// The sheet on the screen: a drawing that never moves, under a scroll view that has nothing in it but the
/// size of the sheet. The system's own scrolling moves the drawing's content instead of the drawing.
final class SheetSurface: UIView, UIScrollViewDelegate, UIGestureRecognizerDelegate {
  private final class Paper: UIView {
    weak var surface: SheetSurface?

    override func draw(_ rect: CGRect) {
      guard let surface, let context = UIGraphicsGetCurrentContext() else { return }
      surface.painter.draw(surface.view, in: context)
    }
  }

  private(set) var view = SheetViewport()
  var labels = SheetSurface.noWords
  var onSelect: (NessieSheetRange) -> Void = { _ in }
  var onEdit: ((NessieSheetCell) -> Void)?
  var onResize: ((ClosedRange<Int>, CGFloat) -> Void)?
  var onShow: ([NessieSheetRange]) -> Void = { _ in }
  /// The cell a field lies over, and what is told where that is.
  var edited: NessieSheetCell?
  var onPlace: (SheetPlace?) -> Void = { _ in }

  private static let noWords = NessieSheetLabels(
    empty: "", row: "", column: "", all: "", formula: "", content: "", confirm: "", cancel: "",
    extendUp: "", extendDown: "", extendLeft: "", extendRight: "")

  private let painter = SheetPainter()
  private let paper = Paper()
  private let scroller = UIScrollView()
  private let grip = UIPanGestureRecognizer()
  private let reading = SheetReading()
  private var plainRows = NessieSheetAxis(count: 1, standard: 1)
  private var plainColumns = NessieSheetAxis(count: 1, standard: 1)
  private var reported: [NessieSheetRange] = []
  private var placed: SheetPlace?
  /// The selection this surface last told the host, so the host's own changes can be scrolled to.
  private var told: NessieSheetRange?
  private var drag: Drag?
  private var ticker: CADisplayLink?

  private enum Drag {
    /// The corner that stays where it is, and the finger.
    case selection(anchor: NessieSheetCell, finger: CGPoint)
    case width(columns: ClosedRange<Int>, before: CGFloat, start: CGFloat)
  }

  var contents: SheetContents { painter.contents }
  var selection: NessieSheetRange? { contents.selection }
  var canResize: Bool { onResize != nil }
  var records: NessieSheetRecords? { contents.records }

  override init(frame: CGRect) {
    super.init(frame: frame)
    // Column A is on the left in every language, as it is in the file.
    semanticContentAttribute = .forceLeftToRight
    clipsToBounds = true
    paper.surface = self
    paper.isOpaque = true
    paper.contentMode = .redraw
    paper.isUserInteractionEnabled = false
    addSubview(paper)
    scroller.delegate = self
    scroller.bounces = false
    scroller.contentInsetAdjustmentBehavior = .never
    scroller.semanticContentAttribute = .forceLeftToRight
    addSubview(scroller)
    grip.addTarget(self, action: #selector(gripMoved))
    grip.delegate = self
    scroller.addGestureRecognizer(grip)
    scroller.panGestureRecognizer.require(toFail: grip)
    scroller.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { nil }

  // MARK: What the host gives

  func update(rows: NessieSheetAxis, columns: NessieSheetAxis, contents next: SheetContents) {
    let moved = rows != plainRows || columns != plainColumns || next.scale != contents.scale
      || shape(next.records) != shape(contents.records)
    let jump = next.selection != told && next.selection != contents.selection
    painter.contents = next
    if moved {
      plainRows = rows
      plainColumns = columns
      measure()
    }
    told = next.selection
    if jump, let first = next.selection?.first { reveal(.cell(first)) }
    refresh()
  }

  /// What the room for the headings and the totals depends on.
  private func shape(_ records: NessieSheetRecords?) -> [Bool] {
    records.map { [$0.onTick != nil, !$0.footings.isEmpty] } ?? []
  }

  private func measure() {
    let scale = contents.scale
    view.rows = plainRows.scaled(scale)
    view.columns = plainColumns.scaled(scale)
    let digits = CGFloat(String(plainRows.count).count)
    let numbers = (digits * NessieSize.sheetText * 0.65 + NessieSpace.s12) * scale
    let line = max(NessieSize.sheetColumnHeader, NessieSize.sheetText * scale * 2)
    view.headings = CGSize(
      width: records?.onTick == nil
        ? max(NessieSize.sheetRowHeader, numbers) : SheetTicks.width(rows: plainRows.count, scale: scale),
      // A name opens the menu of its column, so it is as tall as a button.
      height: records == nil ? line : max(NessieSize.touchTarget, line))
    view.footing = records?.footings.isEmpty == false ? line : 0
    view.margin = NessieSize.touchTarget
    scroller.contentSize = view.content
    follow()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.size != view.size else { return }
    let first = selection?.first
    let wasShown = first.map { cell in view.shown.contains { $0.contains(cell) } } ?? false
    paper.frame = bounds
    scroller.frame = bounds
    view.size = bounds.size
    follow()
    // The keyboard takes half of the sheet: the cell being typed into stays in sight.
    if wasShown, let first { reveal(.cell(first)) }
    refresh()
  }

  // MARK: Scrolling

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    follow()
    refresh()
  }

  private func follow() {
    let furthest = view.furthest
    view.scroll = CGPoint(
      x: min(max(0, scroller.contentOffset.x), furthest.x), y: min(max(0, scroller.contentOffset.y), furthest.y))
  }

  private func refresh() {
    paper.setNeedsDisplay()
    place()
    let shown = view.shown
    guard shown != reported, !shown.isEmpty else { return }
    reported = shown
    // The host answers by changing its state, which it may not do while it is updating this view.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.reported == shown else { return }
      self.onShow(shown)
    }
  }

  private func place() {
    let next = edited.flatMap { view.place(of: $0) }
    guard next != placed else { return }
    placed = next
    DispatchQueue.main.async { [weak self] in
      guard let self, self.placed == next else { return }
      self.onPlace(next)
    }
  }

  func reveal(_ hit: SheetHit) {
    let cell: NessieSheetCell
    let shown = view.shown.first
    switch hit {
    case .corner, .footing: return
    case .cell(let place): cell = place
    case .column(let column): cell = NessieSheetCell(row: shown?.top ?? 1, column: column)
    case .row(let row): cell = NessieSheetCell(row: row, column: shown?.left ?? 1)
    }
    guard bounds.width > 0 else { return }
    let next = view.revealing(cell)
    guard next != view.scroll else { return }
    scroller.setContentOffset(next, animated: false)
  }

  // MARK: Touch

  @objc private func tapped(_ tap: UITapGestureRecognizer) {
    guard tap.state == .ended else { return }
    let point = tap.location(in: self)
    // Past the last column of a table there is nothing to press.
    let end = view.headings.width + view.columns.length - (view.furthest.x > 0 ? view.scroll.x : 0)
    if records != nil, point.x > end { return }
    activate(view.hit(point))
  }

  /// The first tap selects a cell and the second one edits it.
  func activate(_ hit: SheetHit) {
    let rows = view.rows.count
    let columns = view.columns.count
    if let records, answer(hit, records) { return }
    switch hit {
    case .footing: return
    case .corner: select(NessieSheetRange(top: 1, left: 1, bottom: rows, right: columns))
    case .column(let column): select(NessieSheetRange(top: 1, left: column, bottom: rows, right: column))
    case .row(let row): select(NessieSheetRange(top: row, left: 1, bottom: row, right: columns))
    case .cell(let cell):
      if selection == NessieSheetRange(cell) { onEdit?(cell) } else { select(NessieSheetRange(cell)) }
    }
  }

  private func select(_ range: NessieSheetRange) {
    guard range != selection else { return }
    painter.contents.selection = range
    told = range
    refresh()
    onSelect(range)
  }

  private func target(at point: CGPoint) -> Drag? {
    let reach = NessieSize.touchTarget / 2
    if records != nil, canResize, point.y < view.headings.height {
      return view.column(withEdgeAt: point.x, reach: reach).map {
        .width(columns: $0...$0, before: view.columns.size(of: $0), start: point.x)
      }
    }
    guard let selection else { return nil }
    if canResize, selection.covers(rows: view.rows.count), point.y < view.headings.height,
       let edge = view.edge(ofColumn: selection.right), abs(point.x - edge) < reach {
      let columns = selection.left...selection.right
      return .width(columns: columns, before: view.columns.size(of: selection.right), start: point.x)
    }
    let ends = view.handles(selection)
    func near(_ place: CGPoint?) -> Bool {
      place.map { abs($0.x - point.x) < reach && abs($0.y - point.y) < reach } ?? false
    }
    // The last handle wins where both can be held: a small cell usually grows down and to the right.
    if near(ends.last) { return .selection(anchor: selection.first, finger: point) }
    if near(ends.first) { return .selection(anchor: selection.last, finger: point) }
    return nil
  }

  func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard recognizer === grip else { return true }
    drag = target(at: touch.location(in: self))
    return drag != nil
  }

  @objc private func gripMoved(_ pan: UIPanGestureRecognizer) {
    let point = pan.location(in: self)
    switch (pan.state, drag) {
    case (.changed, .selection(let anchor, _)), (.began, .selection(let anchor, _)):
      drag = .selection(anchor: anchor, finger: point)
      if ticker == nil {
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        ticker = link
      }
      select(NessieSheetRange(anchor, view.nearest(point)))
    case (.changed, .width(let columns, let before, let start)):
      resize(columns, to: before + point.x - start, ended: false)
    case (.ended, .width(let columns, let before, let start)):
      resize(columns, to: before + point.x - start, ended: true)
      stopDragging()
    case (.cancelled, .width), (.failed, .width):
      measure()
      refresh()
      stopDragging()
    case (.ended, _), (.cancelled, _), (.failed, _): stopDragging()
    default: break
    }
  }

  private func stopDragging() {
    drag = nil
    ticker?.invalidate()
    ticker = nil
  }

  /// Holding a handle at the edge keeps the sheet moving under it.
  @objc private func tick() {
    guard case .selection(let anchor, let finger) = drag else { return }
    func push(_ place: CGFloat, _ start: CGFloat, _ end: CGFloat) -> CGFloat {
      if place < start + NessieSpace.s24 { return -NessieSpace.s8 }
      return place > end - NessieSpace.s24 ? NessieSpace.s8 : 0
    }
    let furthest = view.furthest
    let next = CGPoint(
      x: min(max(0, view.scroll.x + push(finger.x, view.headings.width, bounds.width)), furthest.x),
      y: min(max(0, view.scroll.y + push(finger.y, view.headings.height, bounds.height)), furthest.y))
    guard next != view.scroll else { return }
    scroller.setContentOffset(next, animated: false)
    select(NessieSheetRange(anchor, view.nearest(finger)))
  }

  override func willMove(toWindow newWindow: UIWindow?) {
    super.willMove(toWindow: newWindow)
    if newWindow == nil { stopDragging() }
  }

  /// Widths are told in the sheet's own points, without the reader's text size in them.
  private func resize(_ columns: ClosedRange<Int>, to width: CGFloat, ended: Bool) {
    let asked = (width / contents.scale).rounded()
    let plain = records.map { min(max($0.widths.lowerBound, asked), $0.widths.upperBound) }
      ?? max(NessieSpace.s16, asked)
    let before = plainColumns
    var runs = before.runs.flatMap { run -> [NessieSheetAxis.Run] in
      [
        NessieSheetAxis.Run(start: run.start, end: min(run.end, columns.lowerBound - 1), size: run.size),
        NessieSheetAxis.Run(start: max(run.start, columns.upperBound + 1), end: run.end, size: run.size)
      ].filter { $0.start <= $0.end }
    }
    runs.append(NessieSheetAxis.Run(start: columns.lowerBound, end: columns.upperBound, size: plain))
    let next = NessieSheetAxis(
      count: before.count, standard: before.standard, runs: runs, frozen: before.frozen)
    if ended {
      plainColumns = next
      onResize?(columns, plain)
    }
    view.columns = next.scaled(contents.scale)
    scroller.contentSize = view.content
    follow()
    refresh()
  }

  // MARK: Without touch

  override var isAccessibilityElement: Bool {
    get { false }
    set { super.isAccessibilityElement = newValue }
  }

  override var accessibilityElements: [Any]? {
    get { reading.elements(for: self) }
    set { super.accessibilityElements = newValue }
  }

  func widen(_ hit: SheetHit, by direction: CGFloat) {
    guard canResize, case .column(let column) = hit else { return }
    let step = direction * NessieSpace.s12 * contents.scale
    resize(column...column, to: view.columns.size(of: column) + step, ended: true)
  }
}

// MARK: - A table of records

extension SheetSurface {
  /// What a table of records does with a touch that a spreadsheet would select by.
  private func answer(_ hit: SheetHit, _ records: NessieSheetRecords) -> Bool {
    switch hit {
    case .corner: records.onTick?(nil)
    case .column(let column): records.onHeading(column, view.edge(of: column, isFooting: false))
    case .row(let row):
      guard let tick = records.onTick else { return false }
      tick(row)
    case .footing(let column): records.onFooting?(column, view.edge(of: column, isFooting: true))
    case .cell(let cell):
      // A box is ticked by the first touch, as a box is anywhere else.
      guard contents.value(cell)?.kind == .check, let onEdit else { return false }
      select(NessieSheetRange(cell))
      onEdit(cell)
    }
    return true
  }
}

// MARK: - Actions for a screen reader

extension SheetSurface {
  /// Growing and shrinking a selection without its handles.
  var extensions: [UIAccessibilityCustomAction] {
    func action(_ name: String, _ rows: Int, _ columns: Int) -> UIAccessibilityCustomAction {
      UIAccessibilityCustomAction(name: name) { [weak self] _ in
        guard let self, let range = self.selection else { return false }
        let end = NessieSheetCell(
          row: rows == 0 ? range.bottom : self.view.rows.step(from: range.bottom, by: rows),
          column: columns == 0 ? range.right : self.view.columns.step(from: range.right, by: columns))
        guard end.row >= range.top, end.column >= range.left else { return false }
        self.select(NessieSheetRange(range.first, end))
        UIAccessibility.post(notification: .announcement, argument: NessieSheetRange(range.first, end).name)
        return true
      }
    }
    return [
      action(labels.extendDown, 1, 0), action(labels.extendUp, -1, 0),
      action(labels.extendRight, 0, 1), action(labels.extendLeft, 0, -1)
    ]
  }
}
