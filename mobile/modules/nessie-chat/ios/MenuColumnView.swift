import NessieUI
import SwiftUI

struct MenuColumnSnapshot {
  let revision: Int
  let model: MenuColumn
  /// Each publisher counts its own revisions from one.
  var owner: String?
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
    Text(value).font(.caption2.weight(.bold)).monospacedDigit()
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
    Text(value).font(.caption2.weight(.semibold)).monospacedDigit().foregroundStyle(danger)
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
      case "online", "active", "unavailable", "computer-offline":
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
          if entry.glyph != nil || !(entry.avatar ?? "").isEmpty {
            let spec = ChatAvatarSpec(decoding: entry.avatar)
            let defaultBG = palette.color("navControlSurface", default: palette.muted.opacity(0.16))
            let hasCustomBG = spec?.background.isEmpty == false
            let tileBG = hasCustomBG ? ChatPalette.css(spec?.background, default: defaultBG) : defaultBG
            let tileFG: Color? = hasCustomBG ? nil : palette.ink
            ChatAvatar(
              name: entry.title, photo: entry.avatar ?? "", glyph: entry.glyph ?? "", size: 26,
              background: tileBG, foreground: tileFG
            )
            .overlay(alignment: .bottomTrailing) { presenceDot }
          } else if let mark = entry.mark.flatMap(NessieMarkName.init(rawValue:)) {
            NessieBrandMark(mark).nessieScope(.navigation).nessieTheme(palette.conversationTheme)
              .frame(width: 24).accessibilityHidden(true)
              .overlay(alignment: .bottomTrailing) { presenceDot }
          } else if let stage = menuStage(entry) {
            NessieStageMark(stage).nessieScope(.navigation).nessieTheme(palette.conversationTheme)
              .frame(width: 24).accessibilityHidden(true)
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
              MenuListTitle(
                value: entry.title, listsNames: entry.id.hasPrefix("group:") || entry.id.hasPrefix("starred:group:"),
                emphasis: entry.selected == true || entry.ancestor == true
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
      case "computer-offline": L("Computer offline")
      case "computer-unknown": L("Computer availability unknown")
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
            if snapshot.model.id == "dev", entry.kind == "filters" {
              DevT3Filters(entry: entry) { command(snapshot.revision, $0, $1) }
                .nessieScope(.navigation).nessieTheme(palette.conversationTheme)
            } else if entry.kind == "more", let next = entry.commands.first, next.role == "more" {
              NessieLoadMore(.more, title: entry.title) { command(snapshot.revision, next.id, entry.count ?? "") }
            } else if entry.kind == "row", entry.id.hasPrefix("dev-t3-") {
              DevT3MenuRow(entry: entry) { command(snapshot.revision, $0, "") }
                .nessieScope(.navigation).nessieTheme(palette.conversationTheme)
            } else if let group = entry.reorderGroup {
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
      // Animate changed rows while keeping selection and badge updates instant.
      .animation(reduceMotion ? nil : disclosureAnimation, value: snapshot.model.entries.map(\.id))
      .listStyle(.plain).scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 38)
        .listRowSpacing(2)
        .foregroundStyle(palette.ink).background(palette.list.ignoresSafeArea(edges: .bottom))
        .accessibilityLabel(snapshot.model.label)
        .accessibilityIdentifier("nessie.interface.menu." + snapshot.model.id)
        .task(id: (snapshot.owner ?? "") + "#" + String(snapshot.revision)) {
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
