import NessieUI
import SwiftUI

/// The sessions of T3 Code, laid out as T3's own list: filters, what is open, then folded shelves at the foot.
/// The app core works out the rows (`mobile/src/core/navigation/menus/dev-t3.ts`).
struct T3SessionList: View {
  @Environment(\.t3Look) private var look
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let entries: [MenuEntry]
  let clearance: CGFloat
  let command: (_ id: String, _ value: String) -> Void
  @State private var heights: [String: CGFloat] = [:]
  @State private var room: CGFloat = 0

  /// The first folded shelf stands at the foot of a short list.
  private var foot: String? { entries.first { $0.kind != "row" && $0.expanded != nil }?.id }
  private var slack: CGFloat {
    guard entries.count <= 24, heights.count >= entries.count else { return 0 }
    return max(0, room - clearance - entries.reduce(0) { $0 + (heights[$1.id] ?? 0) })
  }

  var body: some View {
    let slim = Self.slim(entries)
    List {
      ForEach(entries, id: \.id) { entry in
        if entry.id == foot, slack > 1 {
          look[.screen].frame(height: slack).modifier(T3ListRow()).accessibilityHidden(true)
        }
        view(entry, slim: slim.contains(entry.id))
          .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { heights[entry.id] = $0 }
          .modifier(T3ListRow())
      }
      if clearance > 0 { Color.clear.frame(height: clearance).modifier(T3ListRow()).accessibilityHidden(true) }
    }
    .listStyle(.plain).scrollContentBackground(.hidden).environment(\.defaultMinListRowHeight, 1)
    .animation(reduceMotion ? nil : .easeInOut(duration: 0.2), value: entries.map(\.id))
    .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { room = $0 }
    .onChange(of: entries.map(\.id)) { _, now in heights = heights.filter { now.contains($0.key) } }
    .background(look[.screen].ignoresSafeArea())
  }

  /// Rows on the Snoozed, Settled and Archived shelves take one line.
  static func slim(_ entries: [MenuEntry]) -> Set<String> {
    let shelves = ["dev-t3-snoozed", "dev-t3-settled", "dev-t3-archived"]
    var inside = false
    return Set(entries.compactMap { entry in
      if entry.kind != "row" || entry.expanded != nil { inside = shelves.contains(entry.id) }
      return inside && entry.kind == "row" && entry.expanded == nil ? entry.id : nil
    })
  }

  @ViewBuilder private func view(_ entry: MenuEntry, slim: Bool) -> some View {
    if entry.kind == "filters" {
      T3ListFilters(entry: entry, choose: command)
    } else if entry.kind == "more", let next = entry.commands.first {
      Button { command(next.id, entry.count ?? "") } label: {
        Text(entry.title).t3Text(.small, .medium, .muted).frame(maxWidth: .infinity, minHeight: 36)
          .contentShape(Rectangle())
      }.buttonStyle(.nessieFade)
    } else if entry.expanded != nil {
      shelf(entry)
    } else if entry.kind == "row" {
      T3SessionListRow(entry: entry, slim: slim) { command($0, "") }
    } else {
      VStack(spacing: 12) {
        Text(entry.title).t3Text(.label, .regular, .muted).multilineTextAlignment(.center)
        ForEach(entry.commands.filter { !$0.label.isEmpty }, id: \.id) { next in
          Button { command(next.id, "") } label: {
            Text(next.label).t3Text(.label, .medium).padding(.horizontal, 20).frame(minHeight: 44)
              .background(look[.grouped], in: Capsule())
          }.buttonStyle(.nessieFade)
        }
      }.frame(maxWidth: .infinity).padding(32)
    }
  }

  private func shelf(_ entry: MenuEntry) -> some View {
    Button { if let first = entry.commands.first, !first.disabled { command(first.id, "") } } label: {
      HStack(spacing: 8) {
        Text(entry.title).t3Text(.small, .medium, .muted).lineLimit(1)
          .frame(maxWidth: .infinity, alignment: .leading)
        if let badge = entry.badge {
          Text(badge).t3Text(.small, .medium, .indigo).monospacedDigit().accessibilityLabel(entry.badgeLabel ?? badge)
        }
        if let count = entry.count { Text(count).t3Text(.small, .medium, .muted).monospacedDigit() }
        if !entry.commands.isEmpty { T3Chevron(open: entry.expanded == true, size: 12, sideways: true) }
      }
      .padding(.horizontal, 20).frame(minHeight: 40).contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade).accessibilityAddTraits(.isHeader)
  }
}

private struct T3ListRow: ViewModifier {
  func body(content: Content) -> some View {
    content.listRowInsets(EdgeInsets()).listRowBackground(Color.clear).listRowSeparator(.hidden).listRowSpacing(0)
  }
}

private struct T3SessionListRow: View {
  @Environment(\.t3Look) private var look
  let entry: MenuEntry
  let slim: Bool
  let press: (String) -> Void
  @State private var choosingTime = false

  private func accessory(_ icon: String) -> MenuAccessory? { entry.accessories?.first { $0.icon == icon } }
  private var status: MenuAccessory? { entry.accessories?.first { $0.icon == nil || $0.icon == "circleAlert" } }
  private var snooze: MenuAction? {
    entry.context?.first { $0.icon == "clock" && !$0.disabled && $0.items?.isEmpty == false }
  }
  private var busy: Bool { ["preparing", "working", "waiting"].contains(entry.tone ?? "") && entry.selected != true }

  var body: some View {
    Button {
      if let first = entry.commands.first, !first.disabled { press(first.id) }
    } label: {
      if slim { short } else { full }
    }
    .buttonStyle(.nessieFade)
    .background(entry.selected == true ? look[.grouped] : .clear)
    .overlay(alignment: .bottom) {
      if !slim { Rectangle().fill(look[.hairline]).frame(height: 1).padding(.leading, 20) }
    }
    .accessibilityLabel(entry.title)
    .accessibilityValue(([entry.hint ?? ""] + (entry.accessories ?? []).map(\.label)).joined(separator: ", "))
    .accessibilityAddTraits(entry.selected == true ? .isSelected : [])
    .contextMenu { T3ListActions(items: entry.context ?? [], press: press) }
    .nessieSwipeActions(trailing: swipes)
    .nessieActions(snooze?.label ?? "", isPresented: $choosingTime, items: (snooze?.items ?? []).map { item in
      NessieMenuItem(id: item.id, item.label, disabled: item.disabled) { press(item.id) }
    }, cancelTitle: L("Cancel"))
  }

  private var full: some View {
    HStack(alignment: .top, spacing: 8) {
      T3ProjectIcon(entry: entry).padding(.top, 1)
      VStack(alignment: .leading, spacing: 4) {
        HStack(alignment: .top, spacing: 8) {
          Text(entry.title).t3Text(.body, entry.emphasized == true ? .medium : .regular).lineLimit(2)
            .multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
          HStack(spacing: 5) {
            if let pin = accessory("pin") {
              Image(systemName: "pin").font(look.symbol(11)).foregroundStyle(look[.muted])
                .accessibilityLabel(pin.label)
            }
            standing
          }.padding(.top, 2).layoutPriority(1)
        }
        HStack(spacing: 5) {
          Image(systemName: "macmini").font(look.symbol(11)).foregroundStyle(look[.muted])
          Text(entry.hint ?? "").t3Text(.small, .regular, .muted).lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
          if let pulls = accessory("merge")?.text {
            Image(systemName: "arrow.triangle.pull").font(look.symbol(12)).foregroundStyle(look[.emerald])
            Text(pulls).t3Text(.small, .regular, .emerald).monospacedDigit().padding(.trailing, 4)
          }
          if let provider = accessory("bot")?.label {
            T3ProviderIcon(mark: T3Mark(driver: provider, label: provider), size: 14)
          }
        }
      }
    }
    .padding(.horizontal, 20).padding(.vertical, 10).opacity(busy ? 0.55 : 1).contentShape(Rectangle())
  }

  @ViewBuilder private var standing: some View {
    if let status {
      let (symbol, ink) = T3Standing.look(entry.tone ?? "")
      Image(systemName: symbol).font(look.symbol(13, .semibold)).foregroundStyle(look[ink])
      Text(status.label).t3Text(.small, .bold, ink).monospacedDigit().lineLimit(1)
    } else if let time = accessory("clock")?.label {
      Text(time).t3Text(.small, .regular, .muted).monospacedDigit().lineLimit(1)
    }
  }

  private var short: some View {
    let woken = entry.accessories?.first { $0.icon == "clock" }?.label ?? ""
    return HStack(spacing: 8) {
      T3ProjectIcon(entry: entry).opacity(0.4)
      Text(entry.title).t3Text(.body, .regular, .muted).lineLimit(1)
        .frame(maxWidth: .infinity, alignment: .leading)
      Text(woken).font(.system(size: 14 * look.scale)).monospacedDigit().foregroundStyle(look[.tertiary]).lineLimit(1)
    }
    .padding(.horizontal, 20).padding(.vertical, 8).frame(minHeight: 44).contentShape(Rectangle())
  }

  private var swipes: [NessieSwipeAction] {
    let actions = entry.context ?? []
    let wake = actions.first { $0.icon == "clock" && $0.items == nil && !$0.disabled }
    let first = wake ?? actions.first { !$0.disabled && ["check", "refresh"].contains($0.icon ?? "") }
    var buttons: [NessieSwipeAction] = []
    if let first {
      let icon = first.icon.flatMap(NessieIconName.init(rawValue:)) ?? .check
      buttons.append(NessieSwipeAction(first.label, icon: icon) { press(first.id) })
    }
    if let snooze {
      buttons.append(NessieSwipeAction(snooze.label, icon: .clock, tone: .warning) { choosingTime = true })
    }
    return buttons
  }
}

/// The symbol and colour T3 gives each way a session can stand.
enum T3Standing {
  static func look(_ status: String) -> (symbol: String, ink: T3Look.Ink) {
    switch status {
    case "approval": ("exclamationmark.shield.fill", .warning)
    case "input": ("questionmark.circle.fill", .indigo)
    case "action": ("person.crop.circle.badge.exclamationmark.fill", .indigo)
    case "request": ("person.fill", .fuchsia)
    case "waiting": ("circle.dashed.inset.filled", .muted)
    case "failed": ("exclamationmark.circle.fill", .danger)
    case "limited": ("exclamationmark.circle.fill", .warning)
    case "done": ("checkmark.circle.fill", .emerald)
    case "woke": ("alarm.fill", .sky)
    default: ("circle.dashed", .sky)
    }
  }
}

/// A project's letters on their colour, its emoji, or a folder.
private struct T3ProjectIcon: View {
  @Environment(\.t3Look) private var look
  let entry: MenuEntry

  var body: some View {
    let project = entry.accessories?.first { $0.icon == "folder" }?.label ?? ""
    let side = 20 * look.scale
    Group {
      if let glyph = entry.glyph, !glyph.isEmpty {
        let ink = entry.color.flatMap { devT3ProjectInk($0, project: project, dark: look.dark) }
        Text(glyph).font(.system(size: side * (ink == nil ? 0.75 : 0.48), weight: .bold))
          .foregroundStyle(ink ?? look[.foreground]).lineLimit(1).minimumScaleFactor(0.6)
          .frame(width: side, height: side)
          .background(ink?.opacity(0.15) ?? .clear, in: .rect(cornerRadius: 5))
      } else {
        Image(systemName: "folder.fill").font(look.symbol(14)).foregroundStyle(look[.muted])
          .frame(width: side, height: side)
      }
    }.accessibilityLabel(project)
  }
}

private struct T3ListActions: View {
  let items: [MenuAction]
  let press: (String) -> Void

  var body: some View {
    ForEach(items, id: \.id) { item in
      if let nested = item.items, !nested.isEmpty {
        Menu { T3ListActions(items: nested, press: press) } label: { words(item) }.disabled(item.disabled)
      } else {
        Button(role: item.danger == true ? .destructive : nil) { press(item.id) } label: { words(item) }
          .disabled(item.disabled)
      }
    }
  }

  @ViewBuilder private func words(_ item: MenuAction) -> some View {
    if let symbol = item.icon.flatMap({ menuSymbols[$0] }) {
      Label(item.label, systemImage: symbol)
    } else { Text(item.label) }
  }
}

/// "All environments", "All projects", and the round search button that becomes a field.
private struct T3ListFilters: View {
  @Environment(\.t3Look) private var look
  let entry: MenuEntry
  let choose: (String, String) -> Void
  @State private var query: String?
  @State private var searching = false
  @FocusState private var writing: Bool

  private var words: String { query ?? entry.hint ?? "" }

  var body: some View {
    HStack(spacing: 8) {
      if searching || !words.isEmpty {
        field
      } else {
        ScrollView(.horizontal) {
          HStack(spacing: 8) {
            ForEach(entry.commands.filter { $0.role == "menu" }, id: \.id) { chip($0) }
          }.padding(.vertical, 4)
        }.scrollIndicators(.hidden).scrollClipDisabled()
        Button {
          searching = true
          writing = true
        } label: {
          Image(systemName: "magnifyingglass").font(look.symbol(18, .medium)).foregroundStyle(look[.foreground])
            .frame(width: 44, height: 44).t3Glass(look, in: Circle())
        }.buttonStyle(.nessieFade).accessibilityLabel(entry.title)
      }
    }
    .padding(.horizontal, 16).padding(.vertical, 6)
  }

  private var field: some View {
    HStack(spacing: 8) {
      Image(systemName: "magnifyingglass").font(look.symbol(15)).foregroundStyle(look[.muted])
      TextField(entry.title, text: Binding(get: { words }, set: { text in
        query = text
        if let search = entry.commands.first(where: { $0.role == "search" }) { choose(search.id, text) }
      }), prompt: Text(entry.title).foregroundStyle(look[.muted]))
        .font(look.font(.body)).foregroundStyle(look[.foreground]).focused($writing)
        .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.search)
        .onAppear { writing = searching }
      Button {
        query = ""
        searching = false
        writing = false
        if let search = entry.commands.first(where: { $0.role == "search" }) { choose(search.id, "") }
      } label: {
        Image(systemName: "xmark").font(look.symbol(14, .medium)).foregroundStyle(look[.muted])
          .frame(minWidth: 32, minHeight: 44).contentShape(Rectangle())
      }.buttonStyle(.nessieFade).accessibilityLabel(L("Cancel"))
    }
    .padding(.leading, 16).padding(.trailing, 6).frame(minHeight: 44).t3Glass(look, in: Capsule())
  }

  private func chip(_ filter: MenuCommand) -> some View {
    Menu {
      ForEach(filter.items ?? [], id: \.id) { item in
        Button { choose(item.id, "") } label: {
          if item.icon == "check" { Label(item.label, systemImage: "checkmark") } else { Text(item.label) }
        }
      }
    } label: {
      HStack(spacing: 6) {
        Text(filter.label).t3Text(.label, .medium, .muted).lineLimit(1)
        Image(systemName: "chevron.down").font(look.symbol(10, .medium)).foregroundStyle(look[.muted])
      }
      .padding(.horizontal, 12).frame(minHeight: 34).t3Glass(look, in: Capsule())
    }
  }
}
