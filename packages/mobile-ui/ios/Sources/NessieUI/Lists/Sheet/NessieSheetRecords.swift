import SwiftUI

/// What makes a sheet a table of records: columns with names instead of letters, rows that can be ticked and a
/// line of totals that stays at the bottom. Give it to `NessieSheetGrid` where every row is one thing and every
/// column says something about it. Without it the grid is a spreadsheet.
///
/// Text in a table of records ends with an ellipsis at the edge of its own cell instead of running on over the
/// empty ones beside it, and any column's edge can be dragged, not only a selected one's.
public struct NessieSheetRecords {
  /// The heading of one column.
  public struct Heading: Hashable, Sendable {
    public var name: String
    /// What kind of values the column holds.
    public var icon: NessieIconName?
    /// The way the rows are sorted by this column.
    public var mark: NessieIconName?

    public init(_ name: String, icon: NessieIconName? = nil, mark: NessieIconName? = nil) {
      self.name = name
      self.icon = icon
      self.mark = mark
    }
  }

  /// What stands under one column: what was worked out, and the answer.
  public struct Footing: Hashable, Sendable {
    public var name: String
    public var text: String

    /// Without words, a plus shows that something can be put here.
    public init(_ name: String = "", text: String = "") {
      self.name = name
      self.text = text
    }
  }

  /// The box over all the row boxes.
  public enum Ticks: String, CaseIterable, Sendable { case none, some, all }

  /// The words a screen reader says. The host gives them in the reader's language.
  public struct Labels: Hashable, Sendable {
    public var tick: String
    public var tickAll: String
    public var footing: String

    public init(tick: String, tickAll: String, footing: String) {
      self.tick = tick
      self.tickAll = tickAll
      self.footing = footing
    }
  }

  public var headings: [Heading]
  /// One for each column, or none at all for a table without that line.
  public var footings: [Footing]
  public var labels: Labels
  public var ticks: Ticks
  /// How narrow and how wide a column can be dragged.
  public var widths: ClosedRange<CGFloat>
  let isTicked: (Int) -> Bool
  let onHeading: (Int, CGRect) -> Void
  let onTick: ((Int?) -> Void)?
  let onFooting: ((Int, CGRect) -> Void)?

  /// `onHeading` and `onFooting` also get where the name or the total stands in the grid, for a menu to point at.
  /// `onTick` gets a row, or nil for the box over all of them. Leave it out where nothing can be done with
  /// ticked rows; the boxes are not drawn then.
  public init(
    headings: [Heading], labels: Labels, footings: [Footing] = [], widths: ClosedRange<CGFloat> = 60...2_000,
    ticks: Ticks = .none, isTicked: @escaping (Int) -> Bool = { _ in false },
    onHeading: @escaping (Int, CGRect) -> Void, onTick: ((Int?) -> Void)? = nil,
    onFooting: ((Int, CGRect) -> Void)? = nil
  ) {
    self.headings = headings
    self.labels = labels
    self.footings = footings
    self.widths = widths
    self.ticks = ticks
    self.isTicked = isTicked
    self.onHeading = onHeading
    self.onTick = onTick
    self.onFooting = onFooting
  }

  func heading(_ column: Int) -> Heading? { headings.indices.contains(column - 1) ? headings[column - 1] : nil }
  func footing(_ column: Int) -> Footing? { footings.indices.contains(column - 1) ? footings[column - 1] : nil }
}

/// A field laid over one cell while its value is changed. The grid places it, keeps it with its cell while the
/// sheet scrolls, and says under it why a value was refused.
public struct NessieSheetEditor {
  let cell: NessieSheetCell
  let error: String?
  let content: AnyView

  public init<Content: View>(cell: NessieSheetCell, error: String? = nil, @ViewBuilder content: () -> Content) {
    self.cell = cell
    self.error = error
    self.content = AnyView(content())
  }
}

/// Where a cell is on the screen, and the part of the sheet that clips it.
struct SheetPlace: Equatable {
  let frame: CGRect
  let clip: CGRect

  /// A field is never narrower than this, however narrow its column is.
  static let narrowestField = NessieSize.touchTarget * 5

  /// The field over the cell: at least as wide as the cell, and moved in from the edge it would cross.
  var field: CGRect {
    let width = min(max(frame.width, SheetPlace.narrowestField), max(clip.width, frame.width))
    let left = min(frame.minX, max(clip.minX, clip.maxX - width))
    return CGRect(x: left, y: frame.minY, width: width, height: frame.height)
  }

  /// In the lower half the field grows upwards, so what is under it stays on the screen.
  var growsUp: Bool { frame.midY > clip.midY }
}

struct SheetEditorFrame: View {
  @Environment(\.nessiePalette) private var palette
  let editor: NessieSheetEditor
  let place: SheetPlace

  var body: some View {
    let field = place.field
    ZStack(alignment: place.growsUp ? .bottomLeading : .topLeading) {
      Color.clear.allowsHitTesting(false)
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        if place.growsUp { refusal }
        editor.content
          .frame(maxWidth: .infinity, minHeight: field.height, alignment: .leading)
          .nessieElevation(.floating)
        if !place.growsUp { refusal }
      }
      .frame(width: field.width)
      .offset(
        x: field.minX - place.clip.minX,
        y: place.growsUp ? field.maxY - place.clip.maxY : field.minY - place.clip.minY)
    }
    .frame(width: place.clip.width, height: place.clip.height)
    .clipped()
    .offset(x: place.clip.minX, y: place.clip.minY)
    .environment(\.layoutDirection, .leftToRight)
  }

  @ViewBuilder private var refusal: some View {
    if let error = editor.error {
      NessieNotice(error, tone: .danger)
        .background(palette.surface, in: RoundedRectangle.nessie(NessieRadius.md))
        .nessieElevation(.floating)
    }
  }
}
