import Combine
import SwiftUI
import UIKit

/// What the header every tab shares says.
struct TabHeaderContent: Equatable {
  var teamName = ""
  var teamPhoto = ""
  var userName = ""
  var userPhoto = ""
  var presence = ""
  var alerts = 0
  var recents: [RecentChannel] = []
  /// Whose pictures these are: another session reads them again.
  var session = ""
}

/// The one source of that header. The controls of every tab draw from it, so going to another tab
/// changes nothing in them: they say what the Channels home knows, or what the shell does while there
/// is no home yet.
@MainActor
final class TabHeader: ObservableObject {
  /// A team the person chose, before anything of it is here.
  struct Team: Equatable { let name, photo: String }

  @Published private(set) var content = TabHeaderContent()
  /// Hears that the content changed: what stands beside the controls can depend on it.
  var changed: (() -> Void)?
  let palette: ChatPalette
  private var store: ChannelsHomeStore?
  private var team: Team?
  private var following: AnyCancellable?
  private var appearance: AnyCancellable?
  private var textSize: AnyCancellable?

  init(palette: ChatPalette) {
    self.palette = palette
    // The team's name takes another width with another text size.
    textSize = NotificationCenter.default.publisher(for: UIContentSizeCategory.didChangeNotification)
      .receive(on: DispatchQueue.main).sink { [weak self] _ in self?.changed?() }
    appearance = palette.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] _ in self?.read() }
    read()
  }

  /// The session the pictures are read with.
  var api: ChatAPI? { store?.api }

  /// Say what this home knows. Until it knows the team's name, `team` is the one the person chose.
  func follow(_ store: ChannelsHomeStore?, team: Team?) {
    guard store !== self.store || team != self.team else { return }
    self.store = store
    self.team = team
    following = store?.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] _ in self?.read() }
    read()
  }

  private func read() {
    func shell(_ key: String) -> String { palette.values[key] ?? "" }
    var next = TabHeaderContent()
    if let store {
      let bar = store.data?.bar ?? store.cachedBar ?? ChannelsHomeData.Bar()
      let ofTeam = shell("teamContextId") == store.cachedScope.teamID
      let ofPerson = shell("photoUserId") == store.cachedScope.userID
      let named = store.api.flatMap { api in api.teams.first { $0["id"].text == api.teamID } }?["label"].text
      next.teamName = bar.teamName.nilIfEmpty ?? named?.nilIfEmpty ?? (ofTeam ? shell("teamName").nilIfEmpty : nil)
        ?? team?.name ?? ""
      next.teamPhoto = (ofTeam ? shell("teamPhoto").nilIfEmpty : nil)
        ?? (bar.teamName.isEmpty ? team?.photo : nil) ?? bar.teamPhoto
      next.userName = bar.userName.nilIfEmpty ?? (ofPerson ? shell("userName") : "")
      next.userPhoto = (ofPerson ? shell("userPhoto").nilIfEmpty : nil) ?? bar.userPhoto
      next.presence = bar.presence
      next.alerts = store.data?.attention["unreadCount"].count ?? 0
      next.recents = store.recents
      next.session = store.api?.generation ?? ""
    } else {
      next.teamName = team?.name ?? shell("teamName")
      next.teamPhoto = team?.photo ?? shell("teamPhoto")
      next.userName = shell("userName")
      next.userPhoto = shell("userPhoto")
      next.presence = shell("presence")
    }
    guard next != content else { return }
    content = next
    changed?()
  }
}

/// The team, and the way to another one.
private struct TabHeaderTeam: View {
  @ObservedObject var header: TabHeader
  let open: () -> Void

  var body: some View {
    ChannelsTeamLabel(name: header.content.teamName, photo: header.content.teamPhoto)
      .frame(minWidth: 44, maxWidth: .infinity, minHeight: 44, maxHeight: 44, alignment: .leading)
      .accessibilityHidden(true)
      .overlay { TeamPickerHitTarget(name: header.content.teamName, open: open) }
      .environment(\.chatAPI, header.api)
  }
}

/// The label sets the control's size. UIKit receives touches anywhere inside it.
private struct TeamPickerHitTarget: UIViewRepresentable {
  let name: String
  let open: () -> Void

  func makeUIView(context: Context) -> UIButton {
    let button = UIButton(type: .custom)
    button.accessibilityIdentifier = "nessie.channels.team"
    return button
  }

  func updateUIView(_ button: UIButton, context: Context) {
    button.addAction(UIAction(identifier: UIAction.Identifier("open-team-picker")) { _ in open() },
                     for: .primaryActionTriggered)
    button.accessibilityLabel = L("Switch team")
    button.accessibilityValue = name
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UIButton, context: Context) -> CGSize? {
    proposal.replacingUnspecifiedDimensions(by: CGSize(width: 44, height: 44))
  }
}

/// Alerts, Focus and the account: in the same place, looking the same, on every tab.
private struct TabHeaderControls: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var header: TabHeader
  let press: (String) -> Void

  private var alerts: Int { header.content.alerts }

  var body: some View {
    HStack(spacing: 8) {
      HStack(spacing: 0) {
        Button { press("alerts") } label: {
          glyph("bell").overlay(alignment: .topTrailing) {
            if alerts > 0 { badge.accessibilityHidden(true) }
          }
        }
        .accessibilityLabel(L("Alerts")).accessibilityValue(alerts > 0 ? String(alerts) : "")
        Button { press("focus") } label: { glyph(palette.focused ? "moon.fill" : "moon") }
          .accessibilityLabel(L("Focus mode"))
          .accessibilityValue(L(palette.focused ? "On" : "Off"))
      }
      .padding(.horizontal, 4)
      // The account picture fills its whole round control.
      Button { press("account") } label: {
        ChatAvatar(
          name: header.content.userName, photo: header.content.userPhoto, size: 44, background: palette.accent,
          foreground: palette.onAccent, border: palette.rail, presence: header.content.presence, round: true)
          // A bar otherwise applies vibrancy separately to the fill and initials.
          .drawingGroup()
      }
      .accessibilityLabel(header.content.userName)
      .accessibilityIdentifier("nessie.channels.account")
    }
    .buttonStyle(.plain)
    .fixedSize()
    .environment(\.chatAPI, header.api)
  }

  private func glyph(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 19, weight: .medium)).foregroundStyle(palette.railInk)
      .frame(width: 40, height: 44).contentShape(Rectangle())
  }

  private var badge: some View {
    Text(verbatim: alerts > 99 ? "99+" : String(alerts))
      .font(.caption2.bold()).monospacedDigit()
      .foregroundStyle(ChatPalette.readableInk(on: palette.danger))
      .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16)
      .background(palette.danger, in: Capsule())
  }
}

/// A tab's controls, made once for its screen. What the tab adds stands to the left of the shared ones,
/// so those never move.
final class TabHeaderBar {
  fileprivate let controls: HostedBarItem
  fileprivate var more: UIBarButtonItem?
  fileprivate var direct: [StackBar.Item] = []
  fileprivate var folded: [StackBar.Item] = []
  fileprivate var measured = ""

  fileprivate init(controls: HostedBarItem) { self.controls = controls }
}

extension StackBarBuilder {
  /// What the team's name leaves to the rest of the bar: its margins, the shared controls and one control of
  /// the tab's own. Past that UIKit takes the team, or controls, off the bar whatever the text size; these are
  /// the widths at which it still keeps all of them on phones from 375 to 440 points.
  private static var reserved: CGFloat {
    if #available(iOS 27.0, *) { return 255 }
    return 275
  }
  /// Room for each further control of a tab's own.
  private static let slot: CGFloat = 60

  static func isTab(_ screen: UIViewController) -> Bool {
    (screen.navigationItem.leftBarButtonItem as? HostedBarItem)?.tab != nil
  }

  /// Draw the shared header on a tab's first screen. `own` is what this tab adds to it.
  static func applyTab(
    _ own: [StackBar.Item], header: TabHeader, width: CGFloat, to screen: UIViewController, actions: StackBarActions
  ) {
    let item = screen.navigationItem
    let palette = header.palette
    let kept = (item.leftBarButtonItem as? HostedBarItem).flatMap { $0.tab == nil ? nil : $0 }
    let team = kept ?? teamControl(header, actions: actions)
    guard let bar = team.tab else { return }
    if kept == nil {
      item.backButtonDisplayMode = .minimal
      item.title = nil
      item.titleView = nil
      if #available(iOS 26.0, *) { item.subtitle = nil }
      item.hidesBackButton = true
      item.leftBarButtonItem = team
      // Pinned, they stay on the bar when it is crowded: what the tab adds folds away first.
      item.pinnedTrailingGroup = UIBarButtonItemGroup(barButtonItems: [bar.controls], representativeItem: nil)
    }
    let direct = own.filter(\.primary)
    let folded = recents(header.content.recents) + own.filter { !$0.primary }
    let free = width - reserved - slot * CGFloat(direct.count)
    fit(team, name: header.content.teamName, room: max(44, min((width - 56) / 2, free)), palette: palette)
    defer { tint(item, palette: palette) }
    guard kept == nil || bar.direct != direct || bar.folded != folded else { return }
    let shape = bar.direct == direct && bar.folded.isEmpty == folded.isEmpty
    bar.direct = direct
    bar.folded = folded
    let menu = folded.isEmpty ? nil : plain(more(folded, actions))
    if kept != nil, shape, let shown = bar.more, let menu {
      // The control on screen stays; only what it opens is new.
      shown.menu = menu.menu
      shown.accessibilityValue = menu.accessibilityValue
      return
    }
    bar.more = menu
    let trailing = direct.map { plain(control($0, palette, actions)) } + (menu.map { [$0] } ?? [])
    // UIKit lists the trailing-most control first.
    item.rightBarButtonItems = trailing.reversed()
  }

  /// The team's control, which leads the header and keeps the rest of it.
  private static func teamControl(_ header: TabHeader, actions: StackBarActions) -> HostedBarItem {
    let team = hosted(TabHeaderTeam(header: header) { actions.perform("team", "16") }, palette: header.palette)
    let controls = hosted(TabHeaderControls(header: header) { actions.perform($0, nil) }, palette: header.palette)
    team.tab = TabHeaderBar(controls: controls)
    return team
  }

  /// A system control off the shared glass does not always take the bar's colour, so it is given its own.
  private static func tint(_ item: UINavigationItem, palette: ChatPalette) {
    let ink = UIColor(palette.railInk)
    for control in item.rightBarButtonItems ?? [] where control.customView == nil && control.tintColor != ink {
      control.tintColor = ink
    }
  }

  /// Give the team its name's width, or as much of it as there is room for.
  private static func fit(_ team: HostedBarItem, name: String, room: CGFloat, palette: ChatPalette) {
    let key = [name, String(Double(room)), UIApplication.shared.preferredContentSizeCategory.rawValue]
      .joined(separator: "\u{1f}")
    guard let bar = team.tab, bar.measured != key else { return }
    bar.measured = key
    let label = UIHostingController(rootView: ChannelsTeamLabel(name: name, photo: "").environmentObject(palette))
    let size = label.sizeThatFits(in: CGSize(width: room, height: 44))
    team.fittedWidth?.constant = min(room, max(44, size.width.rounded(.up)))
  }

  private static func recents(_ channels: [RecentChannel]) -> [StackBar.Item] {
    guard !channels.isEmpty else { return [] }
    let entries = channels.map {
      StackBar.Entry(
        kind: "item", id: $0.id, label: $0.title, symbol: "number", checked: nil, disabled: nil, detail: nil)
    }
    return [StackBar.Item(
      id: "recents", kind: "menu", label: L("Recent channels"), symbol: "clock.arrow.circlepath", primary: false,
      disabled: false, selected: false, checked: false, danger: false, badge: 0, entries: entries)]
  }

  /// A system control drawn as the shared ones are: the same size, on the bar itself.
  private static func plain(_ item: UIBarButtonItem) -> UIBarButtonItem {
    item.image = item.image?.applyingSymbolConfiguration(UIImage.SymbolConfiguration(pointSize: 19, weight: .medium))
    if #available(iOS 26.0, *) { item.hidesSharedBackground = true }
    return item
  }
}
