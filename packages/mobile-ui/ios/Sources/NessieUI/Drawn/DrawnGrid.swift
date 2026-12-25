import CoreGraphics

/// The cells one box of a grid takes.
private struct DrawnCell {
  let place: DrawnPlace
  let column: Int
  let span: Int
  let row: Int
  let rows: Int
}

extension DrawnLayout {
  /// How wide a grid wants to be.
  func gridWanted(_ place: DrawnPlace, narrow: Bool) -> CGFloat {
    let box = place.box
    let gap = box.gaps?.last ?? 0
    if let columns = box.columns {
      let least = columns.least.value(of: nil) ?? 0
      let count = narrow ? 1 : max(1, place.flow.count)
      return least * CGFloat(count) + gap * CGFloat(count - 1)
    }
    let tracks = self.tracks(box, inner: 0)
    let cells = self.cells(place, columns: tracks.count)
    var widths = contentWidths(cells, count: tracks.count, gap: gap, narrow: narrow)
    var share: CGFloat = 0
    for (index, track) in tracks.enumerated() {
      if let size = track.size?.value(of: nil) { widths[index] = size }
      if let least = track.least?.value(of: nil) { widths[index] = max(widths[index], least) }
      if let own = track.share, own > 0 { share = max(share, widths[index] / own) }
    }
    if !narrow {
      for (index, track) in tracks.enumerated() where (track.share ?? 0) > 0 {
        widths[index] = share * (track.share ?? 0)
      }
    }
    return widths.reduce(0, +) + gap * CGFloat(max(0, tracks.count - 1))
  }

  /// Returns the height of the content. Rows share out what a known height, or the least one, leaves over.
  func grid(_ place: DrawnPlace, inner: CGFloat, room: CGFloat?, least: CGFloat) -> CGFloat {
    let box = place.box
    let across = box.gaps?.last ?? 0
    let down = box.gaps?.first ?? 0
    let tracks = self.tracks(box, inner: inner)
    let cells = self.cells(place, columns: tracks.count)
    let widths = columnWidths(box, tracks, cells, inner: inner, gap: across)
    var lefts: [CGFloat] = []
    var left: CGFloat = 0
    for width in widths {
      lefts.append(left)
      left += width + across
    }
    func span(_ cell: DrawnCell) -> CGFloat {
      widths[cell.column..<(cell.column + cell.span)].reduce(0, +) + across * CGFloat(cell.span - 1)
    }
    // `align` is about the height only; a box that goes by its content says so itself.
    func own(_ cell: DrawnCell) -> CGFloat { width(cell.place, in: span(cell)) }
    var heights = [CGFloat](repeating: 0, count: cells.map { $0.row + $0.rows }.max() ?? 0)
    for (index, height) in (box.rowHeights ?? []).enumerated() where index < heights.count { heights[index] = height }
    for cell in cells.sorted(by: { $0.rows < $1.rows }) {
      let wide = own(cell)
      let asked = height(cell.place, width: wide, room: nil, whole: span(cell))
      let content = asked ?? self.tall(cell.place, width: wide, whole: span(cell))
      let tall = content + cell.place.margins(span(cell)).down
      let have = heights[cell.row..<(cell.row + cell.rows)].reduce(0, +) + down * CGFloat(cell.rows - 1)
      if tall > have { heights[cell.row + cell.rows - 1] += tall - have }
    }
    let sum = heights.reduce(0, +) + down * CGFloat(max(0, heights.count - 1))
    let goal = room ?? least
    if goal > sum, !heights.isEmpty, box.rowHeights == nil {
      heights = heights.map { $0 + (goal - sum) / CGFloat(heights.count) }
    }
    var tops: [CGFloat] = []
    var top: CGFloat = 0
    for height in heights {
      tops.append(top)
      top += height + down
    }
    for cell in cells {
      let child = cell.place
      let whole = span(cell)
      let margin = child.margins(whole)
      let wide = own(cell)
      let space = heights[cell.row..<(cell.row + cell.rows)].reduce(0, +) + down * CGFloat(cell.rows - 1)
      var asked = height(child, width: wide, room: space, whole: whole)
      let stand = self.stands(child, box)
      if asked == nil, stand == .stretch { asked = child.clampedDown(space - margin.down, space, padding: whole) }
      settle(child, width: wide, height: asked, whole: whole)
      let spare = space - child.size.height - margin.down
      let low = stand == .center ? spare / 2 : stand == .end ? spare : 0
      let free = max(0, whole - wide - margin.across)
      let side = child.springs(3) ? (child.springs(1) ? free / 2 : free) : 0
      child.origin = CGPoint(x: lefts[cell.column] + margin.left + side, y: tops[cell.row] + margin.top + low)
    }
    return max(0, top - down)
  }

  private func stands(_ child: DrawnPlace, _ box: DrawnBox) -> DrawnAlign {
    child.box.stand ?? box.align ?? .stretch
  }

  // MARK: Columns

  private func tracks(_ box: DrawnBox, inner: CGFloat) -> [DrawnTrack] {
    guard let columns = box.columns else {
      return box.tracks.flatMap { $0.isEmpty ? nil : $0 } ?? [DrawnTrack(share: 1)]
    }
    let gap = box.gaps?.last ?? 0
    let least = max(1, columns.least.value(of: inner) ?? inner)
    let fits = max(1, Int((inner + gap) / (least + gap)))
    let used = columns.keep == true ? fits : min(fits, max(1, box.children?.count ?? 1))
    return Array(repeating: DrawnTrack(share: 1), count: used)
  }

  /// Puts every box in the first free cells after the one before it, unless it names its own.
  private func cells(_ place: DrawnPlace, columns count: Int) -> [DrawnCell] {
    var taken: Set<[Int]> = []
    var column = 0
    var row = 0
    return place.flow.map { child in
      let span = max(1, min(count, child.box.span ?? 1))
      let rows = max(1, min(1000, child.box.rows ?? 1))
      let named = child.box.column.map { max(0, min(count - span, $0 - 1)) }
      func free(_ atRow: Int, _ atColumn: Int) -> Bool {
        for down in atRow..<(atRow + rows) {
          for across in atColumn..<(atColumn + span) where taken.contains([down, across]) { return false }
        }
        return true
      }
      if let asked = child.box.row {
        row = max(0, asked - 1)
        column = named ?? 0
        while named == nil, column + span < count, !free(row, column) { column += 1 }
      } else {
        if let named {
          if named < column { row += 1 }
          column = named
          while !free(row, column) { row += 1 }
        } else {
          while column + span > count || !free(row, column) {
            column += 1
            if column + span > count {
              column = 0
              row += 1
            }
          }
        }
      }
      let cell = DrawnCell(place: child, column: column, span: span, row: row, rows: rows)
      for down in row..<(row + rows) {
        for across in column..<(column + span) { taken.insert([down, across]) }
      }
      column += span
      return cell
    }
  }

  private func contentWidths(_ cells: [DrawnCell], count: Int, gap: CGFloat, narrow: Bool) -> [CGFloat] {
    var widths = [CGFloat](repeating: 0, count: count)
    for cell in cells.sorted(by: { $0.span < $1.span }) {
      let own = (narrow ? least(cell.place) : wanted(cell.place, narrow: false)) + cell.place.margins(nil).across
      let range = cell.column..<(cell.column + cell.span)
      let have = widths[range].reduce(0, +) + gap * CGFloat(cell.span - 1)
      if own > have { for index in range { widths[index] += (own - have) / CGFloat(cell.span) } }
    }
    return widths
  }

  private func columnWidths(
    _ box: DrawnBox, _ tracks: [DrawnTrack], _ cells: [DrawnCell], inner: CGFloat, gap: CGFloat
  ) -> [CGFloat] {
    let count = tracks.count
    let room = inner - gap * CGFloat(count - 1)
    let least = contentWidths(cells, count: count, gap: gap, narrow: true)
    let most = contentWidths(cells, count: count, gap: gap, narrow: false)
    var widths = tracks.map { $0.size?.value(of: inner) ?? 0 }
    let loose = tracks.indices.filter { tracks[$0].size == nil && tracks[$0].share == nil }
    let shared = tracks.indices.filter { tracks[$0].share != nil }
    let fixed = widths.reduce(0, +)
    let free = room - fixed
    // Columns that go by their content: all of it when it fits, else between the narrowest and the widest.
    let narrow = loose.reduce(0) { $0 + least[$1] }
    let wide = loose.reduce(0) { $0 + most[$1] }
    let share = shared.isEmpty ? free : free - shared.reduce(0) { $0 + least[$1] }
    let ease = wide > narrow ? max(0, min(1, (share - narrow) / (wide - narrow))) : 1
    for index in loose { widths[index] = least[index] + (most[index] - least[index]) * ease }
    let left = free - loose.reduce(0) { $0 + widths[$1] }
    if shared.isEmpty {
      if left > 0, !loose.isEmpty {
        for index in loose {
          widths[index] += box.table == true && wide > 0 ? left * most[index] / wide : left / CGFloat(loose.count)
        }
      }
      return widths
    }
    var open = shared
    var remaining = left
    while !open.isEmpty {
      let total = open.reduce(0) { $0 + (tracks[$1].share ?? 0) }
      func floor(_ index: Int) -> CGFloat { tracks[index].least?.value(of: inner) ?? least[index] }
      // A share smaller than what stands in it grows to that, and the others divide the rest.
      let tight = open.filter { floor($0) > max(0, remaining) * (tracks[$0].share ?? 0) / max(total, 0.0001) + 0.01 }
      if tight.isEmpty {
        for index in open { widths[index] = max(0, remaining) * (tracks[index].share ?? 0) / max(total, 0.0001) }
        break
      }
      for index in tight {
        widths[index] = floor(index)
        remaining -= widths[index]
      }
      open.removeAll { tight.contains($0) }
    }
    return widths
  }
}
