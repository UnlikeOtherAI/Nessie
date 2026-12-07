import SwiftUI

struct MenuColumnSnapshot: Decodable {
  let revision: Int
  let model: MenuColumn
  /// The page's publisher of these rows, where one view shows several in turn. Each publisher
  /// counts its own revisions from one, and each has to hear that its rows are on screen.
  var owner: String? = nil
}

final class MenuColumnState: ObservableObject {
  @Published var snapshot: MenuColumnSnapshot?
}

struct CatalogueTitle: View {
  let value: String
  var emphasis = false
  /// A row with something unread, as the web sets it: heavier than an emphasised one.
  var bold = false
  var body: some View {
    Text(value).fontWeight(bold ? .bold : emphasis ? .semibold : .regular).lineLimit(2)
  }
}

struct CataloguePreview: View {
  let value: String
  var body: some View { Text(value).font(.subheadline).lineLimit(3) }
}

struct CatalogueRelativeTime: View {
  let timestamp: String
  var body: some View {
    if let date = chatDate(timestamp) {
      Text(date, style: .relative).font(.caption).foregroundStyle(.secondary)
    }
  }
}

struct CatalogueUnreadBadge: View {
  let value: String
  var body: some View {
    Text(value).font(.caption.bold()).monospacedDigit()
      .padding(.horizontal, 7).padding(.vertical, 2)
      .background(.tint.opacity(0.15), in: Capsule())
  }
}

/// One action in a row's long-press menu, for a list that composes its own rows (the Channels home).
struct MenuContextItem: Identifiable {
  let id: String
  let label: String
  let symbol: String
}

/// A row's long-press menu, present only on a row that offers something.
private struct MenuRowContext: ViewModifier {
  let items: [MenuContextItem]
  let actions: [MenuAction]
  let run: (String) -> Void
  func body(content: Content) -> some View {
    if items.isEmpty && actions.isEmpty {
      content
    } else {
      content.contextMenu {
        ForEach(items) { item in
          Button { run(item.id) } label: { Label(item.label, systemImage: item.symbol) }
        }
        MenuActionButtons(items: actions, press: run)
      }
    }
  }
}

private let menuSymbols = [
  "channel": "number", "lock": "lock", "computer": "desktopcomputer", "code": "chevron.left.forwardslash.chevron.right",
  "plus": "plus", "document": "doc", "archive": "archivebox", "calendar": "calendar", "clock": "clock",
  "mail": "envelope", "list": "list.bullet", "bank": "building.columns", "chart": "chart.bar",
  "threads": "bubble.left.and.bubble.right", "check": "checkmark", "settings2": "slider.horizontal.3",
  "folder": "folder", "folderOpen": "folder", "folderPlus": "folder.badge.plus", "users": "person.2",
  "settings": "gearshape", "star": "star", "hash": "number", "messageSquare": "bubble.left",
  "search": "magnifyingglass", "fileText": "doc.text", "activity": "waveform.path.ecg", "bell": "bell",
  "inbox": "tray", "circleAlert": "exclamationmark.circle", "home": "house", "layers": "square.3.layers.3d",
  "credits": "creditcard", "pieChart": "chart.pie", "refresh": "arrow.clockwise", "trash": "trash",
  "team": "person.2", "contacts": "person.crop.rectangle", "dashboard": "square.grid.2x2",
  "rows": "line.3.horizontal", "fileImage": "photo", "spreadsheet": "tablecells", "fileSpreadsheet": "tablecells",
  "fileArchive": "doc.zipper", "fileAudio": "waveform", "fileCode": "chevron.left.forwardslash.chevron.right",
  "fileImport": "square.and.arrow.down", "fileVideo": "video", "file": "doc", "organisation": "building.2",
  "calendarClock": "calendar.badge.clock", "barChart": "chart.bar", "person": "person", "notifications": "bell",
  "appearance": "paintbrush", "smile": "face.smiling", "connections": "link", "security": "lock.shield",
  "shieldCheck": "checkmark.shield", "shieldAlert": "exclamationmark.shield", "book": "book", "bot": "bolt",
  "checklist": "checklist", "database": "cylinder", "phone": "phone", "message": "bubble.left",
  "sliders": "slider.horizontal.3", "automations": "arrow.triangle.branch", "apps": "square.grid.2x2",
  "aiModels": "cpu", "google": "globe", "apple": "apple.logo", "microsoft": "square.grid.2x2",
  "ellipsis": "ellipsis.circle", "more": "ellipsis.circle", "cloudUpload": "icloud.and.arrow.up",
  "upload": "square.and.arrow.up", "download": "arrow.down.circle", "pencil": "pencil", "pencilLine": "pencil",
  "penTool": "paintbrush.pointed", "copy": "doc.on.doc", "link": "link", "share": "square.and.arrow.up",
  "circleInfo": "info.circle", "circleHelp": "questionmark.circle", "arrowLeftRight": "arrow.left.arrow.right",
  "arrowRightLeft": "arrow.left.arrow.right", "arrowUpRight": "arrow.up.right", "userMinus": "person.badge.minus",
  "unassigned": "person.crop.circle.badge.xmark", "history": "clock.arrow.circlepath", "eye": "eye",
  "shapes": "square.on.circle", "sparkles": "sparkles", "accessRules": "doc.text", "agentStore": "bag",
  "announcements": "megaphone", "mailboxes": "tray.full", "savedReplies": "text.bubble", "mobilePush": "iphone",
  "pricing": "tag", "telemetry": "chart.xyaxis.line", "tools": "wrench.and.screwdriver", "zap": "bolt",
  "rocket": "paperplane", "note": "note.text", "paperclip": "paperclip", "bookmark": "bookmark",
  "filter": "line.3.horizontal.decrease.circle", "gauge": "gauge.medium",
  "arrowDown": "arrow.down", "arrowLeft": "arrow.left", "arrowRight": "arrow.right", "arrowUp": "arrow.up",
  "arrowDownAZ": "arrow.up.arrow.down", "arrowDownWideNarrow": "line.3.horizontal.decrease",
  "chevronDown": "chevron.down", "chevronLeft": "chevron.left", "chevronRight": "chevron.right", "chevronUp": "chevron.up",
  "columns": "rectangle.split.2x1", "columnsTwo": "rectangle.split.2x1", "conversations": "bubble.left.and.bubble.right",
  "debug": "ladybug", "expand": "arrow.up.left.and.arrow.down.right", "flaskConical": "testtube.2",
  "grip": "line.3.horizontal", "reorder": "line.3.horizontal", "hand": "hand.raised", "health": "waveform.path.ecg",
  "lifecycleStage": "flag", "listTree": "list.bullet.indent", "loader": "arrow.triangle.2.circlepath",
  "merge": "arrow.triangle.merge", "minus": "minus", "moon": "moon",
  "button": "capsule", "heading": "textformat.size", "image": "photo", "newsletter": "newspaper",
  "spacer": "arrow.up.and.down", "textBlock": "text.alignleft",
  "play": "play", "packageCheck": "shippingbox", "pointer": "cursorarrow", "redo": "arrow.uturn.forward",
  "reply": "arrowshape.turn.up.left", "ruler": "ruler", "squareCheck": "checkmark.square",
  "thumbsUp": "hand.thumbsup", "trendingUp": "chart.line.uptrend.xyaxis", "x": "xmark",
  "flag": "flag", "user": "person", "handshake": "hands.sparkles", "heart": "heart",
  "circle-check": "checkmark.circle", "bolt": "bolt", "seedling": "leaf", "trophy": "trophy",
  "briefcase": "briefcase", "box-archive": "archivebox", "tag": "tag",
  "face-smile": "face.smiling", "face-meh": "face.dashed", "face-grin-wink": "face.smiling",
  "face-grin-beam": "face.smiling", "face-frown": "exclamationmark.circle", "face-sad-tear": "drop",
  "face-meh-blank": "circle.dashed", "facebook-messenger": "message", "facebook": "message",
  "instagram": "camera", "whatsapp": "phone.bubble", "icloud": "icloud",
]

private func menuHasLeading(_ entry: MenuEntry) -> Bool {
  if entry.glyph != nil { return true }
  if let avatar = entry.avatar, !avatar.isEmpty { return true }
  if let icon = entry.icon, menuSymbols[icon] != nil { return true }
  return false
}

/// Reserve the icon lane for sibling rows in a group that contains at least one leading icon/avatar.
private func menuIconLanes(_ entries: [MenuEntry]) -> Set<String> {
  var sections: [String: (ids: [String], withIcon: Bool)] = [:]
  var order: [String] = []
  var parents: [String] = []
  var group = ""
  for entry in entries {
    if entry.kind == "header" {
      parents.removeAll()
      group = entry.id
      continue
    }
    let depth = min(12, max(0, entry.depth))
    if parents.count > depth { parents.removeSubrange(depth..<parents.count) }
    while parents.count < depth { parents.append("") }
    let key = ([group] + parents).joined(separator: "\u{1f}")
    parents.append(entry.id)
    guard entry.kind == "row" else { continue }
    var section = sections[key] ?? {
      order.append(key)
      return (ids: [], withIcon: false)
    }()
    section.ids.append(entry.id)
    if menuHasLeading(entry) { section.withIcon = true }
    sections[key] = section
  }
  var lanes = Set<String>()
  for key in order {
    if let section = sections[key], section.withIcon {
      lanes.formUnion(section.ids)
    }
  }
  return lanes
}

private struct MenuActionButtons: View {
  let items: [MenuAction]
  let press: (String) -> Void
  var body: some View {
    ForEach(items, id: \.id) { item in
      if let nested = item.items, !nested.isEmpty {
        Menu {
          MenuActionButtons(items: nested, press: press)
        } label: {
          actionLabel(item)
        }.disabled(item.disabled)
      } else {
        Button(role: item.danger == true ? .destructive : nil) {
          press(item.id)
        } label: {
          actionLabel(item)
        }.disabled(item.disabled)
      }
    }
  }

  @ViewBuilder
  private func actionLabel(_ item: MenuAction) -> some View {
    if let icon = item.icon, let symbol = menuSymbols[icon] {
      Label(item.label, systemImage: symbol)
    } else {
      Text(item.label)
    }
  }
}

/// The unread count a menu row carries: the accent pill the web draws, in the list's own colours.
private struct MenuUnreadBadge: View {
  @EnvironmentObject private var palette: ChatPalette
  let value: String
  var body: some View {
    Text(value).font(.system(size: 11, weight: .bold)).monospacedDigit()
      .foregroundStyle(palette.onAccent)
      .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18)
      .background(palette.accent, in: Capsule())
  }
}

/// What needs attention on a row, as the web's red-tinted pill: the danger colour on its soft fill.
private struct MenuAttentionBadge: View {
  @EnvironmentObject private var palette: ChatPalette
  let value: String
  var body: some View {
    let danger = palette.color("navDanger", default: palette.danger)
    Text(value).font(.system(size: 11, weight: .semibold)).monospacedDigit().foregroundStyle(danger)
      .padding(.horizontal, 7).padding(.vertical, 2)
      .background(palette.color("navDangerSoft", default: danger.opacity(0.14)), in: Capsule())
  }
}

/// The two strokes the web's away and unknown marks are drawn with, on a 10-point grid.
private struct PresenceMark: Shape {
  let away: Bool
  func path(in rect: CGRect) -> Path {
    func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      CGPoint(x: rect.minX + rect.width * x / 10, y: rect.minY + rect.height * y / 10)
    }
    var path = Path()
    if away {
      path.move(to: point(3, 3.4))
      path.addLine(to: point(7, 3.4))
      path.addLine(to: point(3, 6.6))
      path.addLine(to: point(7, 6.6))
    } else {
      path.move(to: point(5, 2.5))
      path.addLine(to: point(5, 5.7))
      path.move(to: point(5, 7.5))
      path.addLine(to: point(5.01, 7.5))
    }
    return path
  }
}

/// The dot on a row's picture, drawn as the web's `PresenceBadge` draws it: solid green online,
/// amber with a mark away, a hollow ring offline, a solid red dot for the computer of a local
/// agent that does not answer, and a muted mark where nobody knows. Its fills come from the
/// list's own palette, so each theme keeps its own green, amber and red.
private struct MenuPresenceDot: View {
  @EnvironmentObject private var palette: ChatPalette
  let state: String
  private let size: CGFloat = 10
  private var mark: some View {
    let away = state == "away"
    let ink = away ? ChatPalette.readableInk(on: palette.presence(state, onList: true)) : palette.muted
    return PresenceMark(away: away)
      .stroke(ink, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
      .frame(width: size * 0.66, height: size * 0.66)
  }
  var body: some View {
    ZStack {
      switch state {
      case "online", "active", "unavailable":
        Circle().fill(palette.presence(state, onList: true))
      case "away":
        Circle().fill(palette.presence(state, onList: true))
        mark
      case "offline":
        Circle().fill(palette.list)
        Circle().strokeBorder(palette.muted, lineWidth: 1.5)
      default:
        Circle().fill(palette.color("navControlSurface", default: palette.muted.opacity(0.2)))
        Circle().strokeBorder(palette.muted, lineWidth: 1.5)
        mark
      }
    }
    .frame(width: size, height: size)
    // The separating ring takes the colour of the list the dot sits on.
    .padding(1.5).background(palette.list, in: Circle())
    .accessibilityHidden(true)
  }
}

/// Where a group's chevron sits: right after its title, with the whole row opening and closing it.
private struct MenuDisclosureInline: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  var menuDisclosureInline: Bool {
    get { self[MenuDisclosureInline.self] }
    set { self[MenuDisclosureInline.self] = newValue }
  }
}

private struct MenuEntryContents: View {
  @EnvironmentObject private var palette: ChatPalette
  let entry: MenuEntry
  var iconLane = false
  /// The chevron drawn right after the title, when the row itself is the disclosure.
  var inlineChevron: Bool? = nil
  /// Whether the person is around, or the computer an agent runs on answers.
  @ViewBuilder private var presenceDot: some View {
    if let state = entry.presence { MenuPresenceDot(state: state).offset(x: 3, y: 3) }
  }
  private var heading: Bool { entry.kind == "header" || entry.kind == "heading" }
  /// What the web's row colours say: a row nobody is waiting on is quiet; one with something
  /// unread, the one on screen and a group's heading take the full ink.
  private var titleColor: Color {
    let quiet = entry.kind == "row" && entry.selected != true && entry.ancestor != true
      && entry.emphasized != true && entry.unread == nil
    return quiet ? palette.muted : palette.ink
  }
  var body: some View {
    HStack(spacing: 8) {
      ForEach(MenuRowContentSlot.allCases, id: \.self) { slot in
        switch slot {
        case .leading:
          if let glyph = entry.glyph {
            ChatAvatar(name: entry.title, photo: entry.avatar ?? "", glyph: glyph, size: 26, background: .clear, foreground: palette.ink)
              .overlay(alignment: .bottomTrailing) { presenceDot }
          } else if let avatar = entry.avatar, !avatar.isEmpty {
            ChatAvatar(name: entry.title, photo: avatar, glyph: "", size: 26, background: .clear, foreground: palette.ink)
              .overlay(alignment: .bottomTrailing) { presenceDot }
          } else if let icon = entry.icon, let symbol = menuSymbols[icon] {
            Image(systemName: symbol).frame(width: 24).accessibilityHidden(true)
              .overlay(alignment: .bottomTrailing) { presenceDot }
          } else if iconLane {
            Color.clear.frame(width: 24, height: 20).accessibilityHidden(true)
          }
        case .title:
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
              CatalogueTitle(
                value: entry.title, emphasis: entry.selected == true || entry.ancestor == true
                  || entry.emphasized == true || entry.unread != nil,
                bold: heading || entry.unread != nil)
                .foregroundStyle(titleColor)
                .textCase(heading ? .uppercase : nil)
              if let inlineChevron {
                DisclosureChevron(expanded: inlineChevron).font(.footnote.weight(.bold))
                  .foregroundStyle(palette.muted).accessibilityHidden(true)
              }
            }
            if let hint = entry.hint { Text(hint).font(.caption).foregroundStyle(.secondary) }
            ForEach(Array((entry.accessories ?? []).enumerated()), id: \.offset) { _, accessory in
              if accessory.warning == true && accessory.text == nil {
                Text(accessory.label).font(.caption).foregroundStyle(.secondary)
              }
            }
          }.frame(maxWidth: .infinity, alignment: .leading)
        case .count:
          if let count = entry.count { Text(count).monospacedDigit().foregroundStyle(.secondary) }
        case .unread:
          if palette.values["focus"] != "true", let unread = entry.unread { MenuUnreadBadge(value: unread) }
        case .badge:
          if let badge = entry.badge { MenuAttentionBadge(value: badge) }
        case .trailing:
          ForEach(Array((entry.accessories ?? []).enumerated()), id: \.offset) { _, accessory in
            HStack(spacing: 4) {
              if let icon = accessory.icon, let symbol = menuSymbols[icon] {
                Image(systemName: symbol)
              }
              if let text = accessory.text { Text(text).lineLimit(2) }
              if accessory.progress == true { ProgressView() }
            }
            .font(.caption)
            .foregroundStyle(accessory.warning == true ? palette.color("navWarning", default: palette.warning) : palette.muted)
            .accessibilityHidden(true)
          }
          if entry.selected == true { Image(systemName: "checkmark").accessibilityHidden(true) }
        }
      }
    }.contentShape(Rectangle())
  }
}

/// Opening and closing a group uses one duration for the rows and the chevron.
private let disclosureAnimation = Animation.easeInOut(duration: 0.22)

/// One chevron that turns, so expanding reads as the same control changing state.
private struct DisclosureChevron: View {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let expanded: Bool
  var body: some View {
    Image(systemName: "chevron.right")
      .rotationEffect(.degrees(expanded ? 90 : 0))
      .animation(reduceMotion ? nil : disclosureAnimation, value: expanded)
  }
}

private struct MenuColumnEntry: View {
  @Environment(\.menuDisclosureInline) private var inline
  let entry: MenuEntry
  var iconLane = false
  let press: (String) -> Void
  let move: (String) -> Void
  @ScaledMetric(relativeTo: .body) private var rowHeight: CGFloat = 38
  @ScaledMetric(relativeTo: .subheadline) private var headerFontSize: CGFloat = 14
  private var primary: MenuCommand? {
    entry.commands.first { $0.role == "select" }
      ?? entry.commands.first { $0.role == "disclosure" && (inline || entry.kind != "row") }
  }
  private var accessibilityState: String {
    let expansion = entry.expanded.map { L($0 ? "Expanded" : "Collapsed") }
    let presence: String? = entry.presence.flatMap { state in
      switch state {
      case "online", "active": L("Online")
      case "away": L("Away")
      case "offline": L("Offline")
      case "unavailable": L("Local model offline")
      case "unknown": L("Local model availability unknown")
      default: nil
      }
    }
    let details = [entry.hint, presence, entry.countLabel ?? entry.count, entry.unreadLabel ?? entry.unread,
      entry.badgeLabel ?? entry.badge, expansion].compactMap { $0 }
    return (details + (entry.accessories ?? []).map(\.label)).joined(separator: ", ")
  }
  private var heading: Bool { entry.kind == "heading" || entry.kind == "header" }
  private func mark(_ command: MenuCommand) -> String {
    if let icon = command.icon, !(command.role == "menu" && icon == "ellipsis"), let symbol = menuSymbols[icon] {
      return symbol
    }
    switch command.role {
    case "disclosure": return "chevron.right"
    case "star": return entry.starred == true ? "star.fill" : "star"
    case "menu": return "ellipsis.circle"
    default: return "plus.circle"
    }
  }
  var body: some View {
    HStack(spacing: 4) {
      if let primary {
        Button {
          press(primary.id)
        } label: {
          HStack {
            MenuEntryContents(entry: entry,
              iconLane: iconLane,
              inlineChevron: inline && primary.role == "disclosure" ? entry.expanded == true : nil)
            if primary.role == "disclosure" && !inline { DisclosureChevron(expanded: entry.expanded == true) }
          }.frame(minHeight: rowHeight).contentShape(Rectangle())
        }
        .disabled(primary.disabled)
        .accessibilityLabel(primary.label)
        .accessibilityValue(accessibilityState)
        .accessibilityAddTraits(entry.selected == true ? .isSelected : [])
        .accessibilityAddTraits(heading ? .isHeader : [])
      } else {
        MenuEntryContents(entry: entry, iconLane: iconLane)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(entry.title)
          .accessibilityValue(accessibilityState)
          .accessibilityAddTraits(heading ? .isHeader : [])
      }
      ForEach(entry.commands.filter { $0.id != primary?.id }, id: \.id) { command in
        if command.role == "menu", let items = command.items, !items.isEmpty {
          Menu {
            MenuActionButtons(items: items, press: press)
          } label: {
            Image(systemName: mark(command)).frame(minWidth: 44, minHeight: rowHeight)
          }
          .disabled(command.disabled)
          .accessibilityLabel(command.label)
        } else {
          Button(role: command.danger == true ? .destructive : nil) {
            press(command.id)
          } label: {
            if entry.kind == "note" || entry.kind == "error" {
              Text(command.label)
            } else if command.role == "disclosure" {
              DisclosureChevron(expanded: entry.expanded == true).frame(minWidth: 44, minHeight: rowHeight)
            } else {
              Image(systemName: mark(command)).frame(minWidth: 44, minHeight: rowHeight)
            }
          }.disabled(command.disabled).accessibilityLabel(command.label)
        }
      }
      if let reorder = entry.reorder, !reorder.actions.isEmpty {
        Menu {
          ForEach(reorder.actions, id: \.target) { action in
            Button(action.label) { move(action.target) }
          }
        } label: {
          Image(systemName: "line.3.horizontal").frame(minWidth: 44, minHeight: rowHeight)
        }
        .accessibilityLabel(reorder.label)
        .accessibilityValue(reorder.position)
      }
    }.buttonStyle(.plain).padding(
      .leading, CGFloat(min(12, max(0, entry.depth))) * 14 + (entry.kind == "row" ? 8 : 0)
    )
    .font(heading ? .system(size: headerFontSize, weight: .bold) : .body)
  }
}

struct MenuColumnView: View {
  @ObservedObject var state: MenuColumnState
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var pendingMove: (id: String, position: String)?
  var additionalBottomClearance: CGFloat = 0
  /// A long press on a row, where the list composes its own rows and says what each offers.
  var context: [String: [MenuContextItem]] = [:]
  let command: (Int, String, String) -> Void
  var body: some View {
    if let snapshot = state.snapshot {
      let lanes = menuIconLanes(snapshot.model.entries)
      List {
        ForEach(snapshot.model.entries, id: \.id) { entry in
          let selected = palette.color("selection", default: palette.accent.opacity(0.16))
          let fill = entry.selected == true ? selected : entry.ancestor == true ? selected.opacity(0.5) : .clear
          let row = MenuColumnEntry(entry: entry,
            iconLane: lanes.contains(entry.id),
            press: { command(snapshot.revision, $0, "") },
            move: { target in
              if let position = entry.reorder?.position { pendingMove = (entry.id, position) }
              command(snapshot.revision, entry.id, target)
            })
          Group {
            if let group = entry.reorderGroup {
              row.draggable(entry.id)
                .dropDestination(for: String.self) { values, _ in
                  guard let source = values.first, source != entry.id,
                    snapshot.model.entries.contains(where: {
                      $0.id == source && $0.reorderGroup == group
                    })
                  else { return false }
                  command(snapshot.revision, source, entry.id)
                  return true
                }
            } else {
              row
            }
          }
          .modifier(MenuRowContext(items: context[entry.id] ?? [], actions: entry.context ?? []) {
            command(snapshot.revision, $0, "")
          })
          .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12))
            .listRowBackground(ZStack { palette.list; fill }).listRowSeparator(.hidden)
        }
        let clearance = palette.clearance + additionalBottomClearance
        if clearance > 0 {
          Color.clear.frame(height: clearance).listRowBackground(Color.clear)
            .listRowSeparator(.hidden).accessibilityHidden(true)
        }
      }
      // Expanding or collapsing a group adds or removes rows. Keyed on the row
      // ids so selection and badge updates stay instant.
      .animation(reduceMotion ? nil : disclosureAnimation, value: snapshot.model.entries.map(\.id))
      .listStyle(.plain).scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 38)
        .listRowSpacing(2)
        .foregroundStyle(palette.ink).background(palette.list)
        .accessibilityLabel(snapshot.model.label)
        .accessibilityIdentifier("nessie.interface.menu." + snapshot.model.id)
        .task(id: (snapshot.owner ?? "") + "#" + String(snapshot.revision)) {
          command(snapshot.revision, "presented", "")
          if let pendingMove {
            self.pendingMove = nil
            if let moved = snapshot.model.entries.first(where: { $0.id == pendingMove.id }),
              let position = moved.reorder?.position, position != pendingMove.position
            {
              AccessibilityNotification.Announcement(position).post()
            }
          }
        }
    }
  }
}
