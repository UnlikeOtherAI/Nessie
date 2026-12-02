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
  var body: some View {
    Text(value).fontWeight(emphasis ? .semibold : .regular).lineLimit(2)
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
  /// The chevron drawn right after the title, when the row itself is the disclosure.
  var inlineChevron: Bool? = nil
  private static let symbols = [
    "channel": "number", "lock": "lock", "computer": "desktopcomputer", "code": "chevron.left.forwardslash.chevron.right",
    "plus": "plus", "document": "doc", "archive": "archivebox", "calendar": "calendar", "clock": "clock",
    "mail": "envelope", "list": "list.bullet", "bank": "building.columns", "chart": "chart.bar",
    "threads": "bubble.left.and.bubble.right", "check": "checkmark", "settings2": "slider.horizontal.3",
    "folder": "folder", "users": "person.2", "settings": "gearshape", "star": "star",
    "hash": "number", "messageSquare": "bubble.left", "search": "magnifyingglass",
    "fileText": "doc.text", "activity": "waveform.path.ecg", "bell": "bell", "inbox": "tray",
    "circleAlert": "exclamationmark.circle", "home": "house", "layers": "square.3.layers.3d",
    "credits": "creditcard", "pieChart": "chart.pie", "refresh": "arrow.clockwise", "trash": "trash",
    "team": "person.2", "contacts": "person.crop.rectangle", "dashboard": "square.grid.2x2",
    "rows": "line.3.horizontal", "fileImage": "photo", "spreadsheet": "tablecells",
    "fileSpreadsheet": "tablecells", "organisation": "building.2", "calendarClock": "calendar.badge.clock",
    "barChart": "chart.bar", "person": "person", "notifications": "bell", "appearance": "paintbrush",
    "smile": "face.smiling", "connections": "link", "security": "lock.shield", "shieldCheck": "checkmark.shield",
    "book": "book", "bot": "bolt", "checklist": "checklist", "database": "cylinder", "phone": "phone",
    "message": "bubble.left", "sliders": "slider.horizontal.3", "automations": "arrow.triangle.branch",
    "apps": "square.grid.2x2", "aiModels": "cpu",
  ]
  /// Whether the person is around, or the computer an agent runs on answers. A person who is
  /// away from the app and a state nobody knows are a quiet ring, never a colour.
  @ViewBuilder private var presenceDot: some View {
    if let state = entry.presence {
      let quiet = state == "offline" || state == "unknown"
      Circle().fill(quiet ? palette.list : palette.presence(state))
        .frame(width: 9, height: 9)
        .overlay(Circle().stroke(quiet ? palette.muted : palette.list, lineWidth: 1.5))
        .offset(x: 2, y: 2)
        .accessibilityHidden(true)
    }
  }
  var body: some View {
    HStack(spacing: 8) {
      ForEach(MenuRowContentSlot.allCases, id: \.self) { slot in
        switch slot {
        case .leading:
          if let glyph = entry.glyph {
            ChatAvatar(name: entry.title, photo: entry.avatar ?? "", glyph: glyph, size: 26, background: .clear, foreground: palette.ink)
              .overlay(alignment: .bottomTrailing) { presenceDot }
          } else if let icon = entry.icon, let symbol = Self.symbols[icon] {
            Image(systemName: symbol).frame(width: 24).accessibilityHidden(true)
              .overlay(alignment: .bottomTrailing) { presenceDot }
          }
        case .title:
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
              CatalogueTitle(
                value: entry.title, emphasis: entry.selected == true || entry.ancestor == true
                  || entry.emphasized == true || entry.unread != nil)
                .textCase(entry.kind == "header" || entry.kind == "heading" ? .uppercase : nil)
              if let inlineChevron {
                DisclosureChevron(expanded: inlineChevron).font(.footnote.weight(.semibold))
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
          if palette.values["focus"] != "true", let unread = entry.unread { CatalogueUnreadBadge(value: unread) }
        case .badge:
          if let badge = entry.badge { CatalogueUnreadBadge(value: badge).foregroundStyle(palette.color("navDanger", default: palette.danger)) }
        case .trailing:
          ForEach(Array((entry.accessories ?? []).enumerated()), id: \.offset) { _, accessory in
            HStack(spacing: 4) {
              if let icon = accessory.icon, let symbol = Self.symbols[icon] {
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
  let press: (String) -> Void
  let move: (String) -> Void
  @ScaledMetric(relativeTo: .body) private var rowHeight: CGFloat = 38
  private var primary: MenuCommand? {
    entry.commands.first { $0.role == "select" }
      ?? entry.commands.first { $0.role == "disclosure" && (inline || entry.kind != "row") }
  }
  private var accessibilityState: String {
    let expansion = entry.expanded.map { L($0 ? "Expanded" : "Collapsed") }
    let presence: String? = entry.presence.flatMap {
      $0 == "online" ? L("Online") : $0 == "away" ? L("Away")
        : $0 == "offline" || $0 == "unavailable" ? L("Offline") : nil
    }
    let details = [entry.hint, presence, entry.countLabel ?? entry.count, entry.unreadLabel ?? entry.unread,
      entry.badgeLabel ?? entry.badge, expansion].compactMap { $0 }
    return (details + (entry.accessories ?? []).map(\.label)).joined(separator: ", ")
  }
  private var heading: Bool { entry.kind == "heading" || entry.kind == "header" }
  private func mark(_ role: String) -> String {
    switch role {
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
        MenuEntryContents(entry: entry)
          .accessibilityElement(children: .ignore)
          .accessibilityLabel(entry.title)
          .accessibilityValue(accessibilityState)
          .accessibilityAddTraits(heading ? .isHeader : [])
      }
      ForEach(entry.commands.filter { $0.id != primary?.id }, id: \.id) { command in
        Button {
          press(command.id)
        } label: {
          if entry.kind == "note" || entry.kind == "error" {
            Text(command.label)
          } else if command.role == "disclosure" {
            DisclosureChevron(expanded: entry.expanded == true).frame(minWidth: 44, minHeight: rowHeight)
          } else {
            Image(systemName: mark(command.role)).frame(minWidth: 44, minHeight: rowHeight)
          }
        }.disabled(command.disabled).accessibilityLabel(command.label)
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
    .font(
      entry.kind == "header" || entry.kind == "heading" ? .subheadline.weight(.semibold) : .body)
  }
}

struct MenuColumnView: View {
  @ObservedObject var state: MenuColumnState
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var pendingMove: (id: String, position: String)?
  var additionalBottomClearance: CGFloat = 0
  let command: (Int, String, String) -> Void
  var body: some View {
    if let snapshot = state.snapshot {
      List {
        ForEach(snapshot.model.entries, id: \.id) { entry in
          let selected = palette.color("selection", default: palette.accent.opacity(0.16))
          let fill = entry.selected == true ? selected : entry.ancestor == true ? selected.opacity(0.5) : .clear
          let row = MenuColumnEntry(entry: entry,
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
          }.listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 12))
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
