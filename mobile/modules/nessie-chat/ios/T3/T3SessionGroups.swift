import NessieUI
import SwiftUI

/// Where a row stands in its T3 group, for the line that joins the group's rows.
struct T3GroupPlace: Equatable {
  /// The last row its heading lists.
  var ends = false
  /// The group holds the session that is open beside the list.
  var active = false

  /// The place of each heading and row of a group, by its id.
  static func all(_ entries: [MenuEntry]) -> [String: T3GroupPlace] {
    var places: [String: T3GroupPlace] = [:]
    var group: [MenuEntry] = []
    func close() {
      let active = group.contains { $0.selected == true }
      for entry in group { places[entry.id] = T3GroupPlace(ends: entry.id == group.last?.id, active: active) }
      group = []
    }
    for entry in entries {
      if entry.kind == "fold" || entry.depth == 0 { close() }
      if entry.kind == "fold" || entry.depth > 0 { group.append(entry) }
    }
    close()
    return places
  }
}

/// The name over a T3 group's sessions. It folds them, and a dot says what a closed group holds.
struct T3GroupHeading: View {
  @Environment(\.t3Look) private var look
  let entry: MenuEntry
  let active: Bool
  let press: (String) -> Void

  private var dot: T3Look.Ink? {
    switch entry.tone {
    case "attention": .warning
    case "failed": .danger
    case "working": .sky
    case "done": .emerald
    default: nil
    }
  }

  var body: some View {
    Button { if let first = entry.commands.first, !first.disabled { press(first.id) } } label: {
      HStack(spacing: 7) {
        // As wide as a row's project icon, so the name starts where the titles do.
        ZStack(alignment: .leading) {
          Color.clear
          if !entry.commands.isEmpty { T3Chevron(open: entry.expanded == true, size: 12, sideways: true) }
        }.frame(width: 20 * look.scale, height: 20 * look.scale)
        if entry.glyph?.isEmpty == false { T3ProjectIcon(entry: entry, points: 18) }
        name.frame(maxWidth: .infinity, alignment: .leading)
        if let dot { Circle().fill(look[dot]).frame(width: 5.25, height: 5.25) }
        if let count = entry.count {
          Text(count).t3Text(.tiny, .regular, .muted).monospacedDigit().frame(minWidth: 10.5)
        }
      }
      .padding(.horizontal, T3SessionList.inset).frame(minHeight: 44).contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade).padding(.top, 3.5)
    .accessibilityLabel(entry.title)
    .accessibilityValue([entry.countLabel, entry.badgeLabel].compactMap(\.self).joined(separator: ", "))
    .accessibilityHint(entry.commands.first?.label ?? "").accessibilityAddTraits(.isHeader)
  }

  /// T3 lays a quarter of the text colour over the muted one until the group holds the open session.
  private var name: some View {
    Text(entry.title).t3Text(.label, .medium, active ? .foreground : .muted).lineLimit(1)
      .overlay {
        if !active { Text(entry.title).t3Text(.label, .medium, .foreground).lineLimit(1).opacity(0.25) }
      }
  }
}

/// The line under a heading's chevron: it turns into the middle of each row and ends at the last one.
struct T3GroupRail: View {
  @Environment(\.t3Look) private var look
  let place: T3GroupPlace

  var body: some View {
    Line(ends: place.ends).stroke(look[.foreground], lineWidth: 1).frame(width: 8)
      .opacity(place.active ? 0.4 : 0.2).padding(.leading, T3SessionList.inset + 6)
      .allowsHitTesting(false).accessibilityHidden(true)
  }

  private struct Line: Shape {
    let ends: Bool

    func path(in rect: CGRect) -> Path {
      let turn: CGFloat = 4
      return Path { path in
        path.move(to: CGPoint(x: 0.5, y: 0))
        path.addLine(to: CGPoint(x: 0.5, y: rect.midY - turn))
        path.addQuadCurve(to: CGPoint(x: 0.5 + turn, y: rect.midY), control: CGPoint(x: 0.5, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        if !ends {
          path.move(to: CGPoint(x: 0.5, y: rect.midY - turn))
          path.addLine(to: CGPoint(x: 0.5, y: rect.maxY))
        }
      }
    }
  }
}

/// A project's letters on their colour, its emoji, or a folder.
struct T3ProjectIcon: View {
  @Environment(\.t3Look) private var look
  let entry: MenuEntry
  var points: CGFloat = 20

  var body: some View {
    let project = entry.accessories?.first { $0.icon == "folder" }?.label ?? ""
    let side = points * look.scale
    Group {
      if let glyph = entry.glyph, !glyph.isEmpty {
        let ink = entry.color.flatMap { devT3ProjectInk($0, project: project, dark: look.dark) }
        T3ProjectMark(glyph: glyph, ink: ink, side: side)
      } else {
        T3Symbol("folder.fill", points, scales: true).foregroundStyle(look[.muted]).frame(width: side, height: side)
      }
    }.accessibilityLabel(project)
  }
}

/// The same project artwork can sit in a session list or within a line of Markdown.
struct T3ProjectMark: View {
  let glyph: String
  let ink: Color?
  let side: CGFloat

  var body: some View {
    Text(glyph).font(.system(size: side * (ink == nil ? 0.75 : 0.48), weight: .bold))
      .foregroundStyle(ink ?? .primary).lineLimit(1).minimumScaleFactor(0.6)
      .frame(width: side, height: side)
      .background(ink?.opacity(0.15) ?? .clear, in: .rect(cornerRadius: 5))
  }
}
