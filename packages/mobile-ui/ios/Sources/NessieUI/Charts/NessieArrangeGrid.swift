import SwiftUI

/// The arrangement for one width of the grid. `oneColumn` draws every tile across the whole width, where
/// only order and height can be changed.
public struct NessieArrangeLayout {
  let minWidth: CGFloat
  let columns: Int
  let oneColumn: Bool
  let items: [NessieArrangeItem]

  public init(minWidth: CGFloat, columns: Int, oneColumn: Bool = false, items: [NessieArrangeItem]) {
    self.minWidth = minWidth
    self.columns = columns
    self.oneColumn = oneColumn
    self.items = items
  }
}

/// The host's words for the controls of an arrange grid.
public struct NessieArrangeLabels {
  let move: String
  let resize: String
  let moveUp: String
  let moveDown: String
  let moveLeft: String
  let moveRight: String
  let wider: String
  let narrower: String
  let taller: String
  let shorter: String

  public init(
    move: String, resize: String, moveUp: String, moveDown: String, moveLeft: String, moveRight: String,
    wider: String, narrower: String, taller: String, shorter: String
  ) {
    self.move = move
    self.resize = resize
    self.moveUp = moveUp
    self.moveDown = moveDown
    self.moveLeft = moveLeft
    self.moveRight = moveRight
    self.wider = wider
    self.narrower = narrower
    self.taller = taller
    self.shorter = shorter
  }
}

private struct ArrangeDrag: Equatable {
  let id: String
  let resizing: Bool
  var offset: CGSize = .zero
}

/// Tiles on a grid of columns that a person moves and resizes, by dragging or from each tile's menu.
/// While it is not being edited each tile is as tall as what it holds. The layout is chosen by width;
/// `onChange` hands back the chosen layout's place in the list and its new items.
public struct NessieArrangeGrid<Content: View>: View {
  private let layouts: [NessieArrangeLayout]
  private let isEditing: Bool
  private let labels: NessieArrangeLabels
  private let actions: (String) -> [NessieMenuItem]
  private let onChange: (Int, [NessieArrangeItem]) -> Void
  private let content: (String) -> Content

  @State private var width: CGFloat = 0
  @State private var drag: ArrangeDrag?
  @Environment(\.nessiePalette) private var palette

  /// `actions` are the host's own entries in a tile's menu, after the moves.
  public init(
    layouts: [NessieArrangeLayout], isEditing: Bool, labels: NessieArrangeLabels,
    actions: @escaping (String) -> [NessieMenuItem] = { _ in [] },
    onChange: @escaping (Int, [NessieArrangeItem]) -> Void, @ViewBuilder content: @escaping (String) -> Content
  ) {
    self.layouts = layouts
    self.isEditing = isEditing
    self.labels = labels
    self.actions = actions
    self.onChange = onChange
    self.content = content
  }

  private var chosen: Int? {
    let fitting = layouts.indices.filter { layouts[$0].minWidth <= width }
    return fitting.max { layouts[$0].minWidth < layouts[$1].minWidth }
      ?? layouts.indices.min { layouts[$0].minWidth < layouts[$1].minWidth }
  }

  public var body: some View {
    if let chosen {
      let layout = layouts[chosen]
      let items = shown(layout)
      // The order of the views is the order a person reads them in.
      let order = arrangeOrder(items).map { items[$0] }
      ArrangeFrames(items: order, columns: layout.columns, oneColumn: layout.oneColumn, exact: isEditing) {
        ForEach(order) { item in
          tile(item, chosen)
        }
      }
      .frame(maxWidth: .infinity)
      .environment(\.nessieCardFills, true)
      .onGeometryChange(for: CGFloat.self, of: \.size.width) { width = $0 }
    }
  }

  /// A resize is drawn as it is dragged; a move follows the finger and lands when it is let go.
  private func shown(_ layout: NessieArrangeLayout) -> [NessieArrangeItem] {
    guard let drag, drag.resizing, let item = layout.items.first(where: { $0.id == drag.id }) else {
      return layout.items
    }
    let size = resized(item, layout, drag.offset)
    return arrangeResized(layout.items, id: item.id, width: size.0, height: size.1, columns: layout.columns)
  }

  private func cell(_ columns: Int) -> CGFloat {
    (width - NessieSpace.s12 * CGFloat(columns - 1)) / CGFloat(columns) + NessieSpace.s12
  }

  private var unit: CGFloat { NessieSize.gridRow + NessieSpace.s12 }

  private func resized(_ item: NessieArrangeItem, _ layout: NessieArrangeLayout, _ offset: CGSize) -> (Int, Int) {
    let across = layout.oneColumn ? 0 : Int((offset.width / cell(layout.columns)).rounded())
    return (item.width + across, item.height + Int((offset.height / unit).rounded()))
  }

  private func finish(_ item: NessieArrangeItem, _ index: Int) {
    let layout = layouts[index]
    guard let drag else { return }
    self.drag = nil
    let next: [NessieArrangeItem]
    if drag.resizing {
      let size = resized(item, layout, drag.offset)
      next = arrangeResized(layout.items, id: item.id, width: size.0, height: size.1, columns: layout.columns)
    } else {
      let across = layout.oneColumn ? 0 : Int((drag.offset.width / cell(layout.columns)).rounded())
      next = arrangeDropped(
        layout.items, id: item.id, column: item.column + across,
        row: item.row + Int((drag.offset.height / unit).rounded()), columns: layout.columns)
    }
    if next != layout.items { onChange(index, next) }
  }

  private func gesture(_ item: NessieArrangeItem, _ index: Int, resizing: Bool) -> some Gesture {
    DragGesture(minimumDistance: NessieSpace.s4, coordinateSpace: .global)
      .onChanged { value in drag = ArrangeDrag(id: item.id, resizing: resizing, offset: value.translation) }
      .onEnded { _ in finish(item, index) }
  }

  private func moves(_ item: NessieArrangeItem, _ index: Int) -> [NessieMenuItem] {
    let layout = layouts[index]
    var entries: [NessieMenuItem] = []
    func add(_ title: String, _ icon: NessieIconName, _ next: [NessieArrangeItem]) {
      entries.append(NessieMenuItem(title, icon: icon, disabled: next == layout.items) { onChange(index, next) })
    }
    func step(_ step: NessieArrangeStep) -> [NessieArrangeItem] {
      arrangeStepped(layout.items, id: item.id, step: step, columns: layout.columns)
    }
    func size(_ across: Int, _ down: Int) -> [NessieArrangeItem] {
      arrangeResized(
        layout.items, id: item.id, width: item.width + across, height: item.height + down, columns: layout.columns)
    }
    add(labels.moveUp, .arrowUp, step(.up))
    add(labels.moveDown, .arrowDown, step(.down))
    if !layout.oneColumn {
      add(labels.moveLeft, .arrowLeft, step(.left))
      add(labels.moveRight, .arrowRight, step(.right))
      add(labels.wider, .plus, size(1, 0))
      add(labels.narrower, .minus, size(-1, 0))
    }
    add(labels.taller, .plus, size(0, 1))
    add(labels.shorter, .minus, size(0, -1))
    return entries
  }

  @ViewBuilder private func tile(_ item: NessieArrangeItem, _ index: Int) -> some View {
    if isEditing {
      let entries = moves(item, index)
      let moving = drag?.id == item.id && drag?.resizing == false
      VStack(spacing: NessieSpace.s0) {
        HStack(spacing: NessieSpace.s4) {
          NessieIcon(.grip, role: .inkMuted)
            .frame(width: NessieSize.touchTarget, height: NessieSize.touchTarget)
            .contentShape(Rectangle())
            .highPriorityGesture(gesture(item, index, resizing: false))
            .accessibilityLabel(labels.move + ", " + item.title)
            .accessibilityActions {
              ForEach(entries.filter { !$0.disabled }) { entry in Button(entry.title, action: entry.action) }
            }
          Text(item.title).nessieText(.captionStrong, .inkMuted).lineLimit(1)
          Spacer(minLength: NessieSpace.s0)
          NessieMoreButton(sections: [entries, actions(item.id)])
        }
        // No taller than its cells, or it would draw past the tile and the page would end too early.
        content(item.id)
          .frame(maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: .top)
          .clipped()
      }
      .overlay(alignment: .bottomTrailing) {
        NessieIcon(.expand, size: .sm, role: .inkMuted)
          .frame(width: NessieSize.touchTarget, height: NessieSize.touchTarget)
          .contentShape(Rectangle())
          .highPriorityGesture(gesture(item, index, resizing: true))
          .accessibilityLabel(labels.resize + ", " + item.title)
          .accessibilityActions {
            ForEach(entries.filter { !$0.disabled }) { entry in Button(entry.title, action: entry.action) }
          }
      }
      .clipped()
      .background(palette.surface)
      .offset(moving ? drag?.offset ?? .zero : .zero)
      .zIndex(moving ? 1 : 0)
    } else {
      // One view per tile, whatever the host's content is made of.
      VStack(spacing: NessieSpace.s0) { content(item.id) }
    }
  }
}

/// Places the tiles, given in reading order. While edited every tile has exactly its cells; otherwise a tile
/// is as tall as what it holds and sits under the tiles already in its columns.
private struct ArrangeFrames: Layout {
  let items: [NessieArrangeItem]
  let columns: Int
  let oneColumn: Bool
  let exact: Bool

  private func frames(_ width: CGFloat, _ subviews: Subviews) -> [CGRect] {
    let gap = NessieSpace.s12
    let unit = NessieSize.gridRow + gap
    let cell = (width - gap * CGFloat(columns - 1)) / CGFloat(columns)
    var bottoms = [CGFloat](repeating: 0, count: max(columns, 1))
    return zip(items, subviews).map { item, subview in
      let left = oneColumn ? 0 : min(max(item.column, 0), columns - 1)
      let span = oneColumn ? columns : min(max(item.width, 1), columns - left)
      let wide = cell * CGFloat(span) + gap * CGFloat(span - 1)
      let x = CGFloat(left) * (cell + gap)
      let under = bottoms[left..<(left + span)].max() ?? 0
      let y = exact && !oneColumn ? CGFloat(item.row) * unit : under
      let tall = exact
        ? CGFloat(item.height) * unit - gap
        : subview.sizeThatFits(ProposedViewSize(width: wide, height: nil)).height
      for column in left..<(left + span) { bottoms[column] = y + tall + gap }
      return CGRect(x: x, y: y, width: wide, height: tall)
    }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.replacingUnspecifiedDimensions().width
    return CGSize(width: width, height: frames(width, subviews).map(\.maxY).max() ?? 0)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for (frame, subview) in zip(frames(bounds.width, subviews), subviews) {
      subview.place(
        at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
        proposal: ProposedViewSize(width: frame.width, height: exact ? frame.height : nil))
    }
  }
}
