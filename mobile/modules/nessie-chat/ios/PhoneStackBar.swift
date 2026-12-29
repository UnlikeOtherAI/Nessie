import SwiftUI
import UIKit

/// What the app core says stands in the bar over a list (`mobile/src/lib/native-stack.ts`).
struct StackBar: Decodable, Equatable {
  enum Leading: String, Decodable { case team, back, beside }

  let title: String
  /// The team where the list is a tab's root, Back where another screen opened it, nothing beside a sidebar.
  let leading: Leading
  let teamLabel, accountLabel: String
}

/// A bar control drawn by SwiftUI keeps its hosting controller alive with the item.
private final class HostedBarItem: UIBarButtonItem {
  var host: UIViewController?
}

@MainActor
enum StackBarBuilder {
  /// Draw `bar` over a list in the stack, with `extras` beside the account, the nearest first.
  /// `press` names the control: `team` or `account`.
  static func apply(
    _ bar: StackBar, to screen: UIViewController, attention: ((String) -> Void)?,
    extras: [UIBarButtonItem], palette: ChatPalette,
    press: @escaping (_ id: String) -> Void
  ) {
    let item = screen.navigationItem
    let team = bar.leading == .team
    // The team stands where the title would; elsewhere the system's own Back leads.
    item.title = team ? "" : bar.title
    item.hidesBackButton = team
    let phone = UIDevice.current.userInterfaceIdiom == .phone
    item.leftBarButtonItem = team ? teamItem(
      label: bar.teamLabel, palette: palette, availableWidth: phone ? StackTeamControl.phoneWidth : 190
    ) { press("team") } : nil
    // The sidebar has the account and Alerts.
    if bar.leading == .beside {
      item.rightBarButtonItems = extras
      return
    }
    // UIKit lists the trailing-most control first.
    let controls: UIBarButtonItem = team && phone
      ? hosted(StackTabControls(accountLabel: bar.accountLabel, open: attention,
                               focus: { press("focus") }, account: { press("account") }), palette: palette)
      : accountItem(label: bar.accountLabel, palette: palette) { press("account") }
    let columnAttention = team && !phone
      ? attention.map { attentionItem(palette, open: $0) } : nil
    item.rightBarButtonItems = [controls] + [columnAttention].compactMap { $0 } + extras
  }

  /// The bar over a list in a column of its own: the sections, or a section's list.
  static func applyColumn(
    _ bar: StackBar?, title: String?, team: Bool, extra: UIBarButtonItem?, to screen: UIViewController,
    palette: ChatPalette, press: @escaping (_ id: String) -> Void
  ) {
    let item = screen.navigationItem
    item.backButtonDisplayMode = .minimal
    item.title = title
    item.leftBarButtonItem = team
      ? bar.map { teamItem(label: $0.teamLabel, palette: palette) { press("team") } } : nil
    item.rightBarButtonItems = [
      bar.map { accountItem(label: $0.accountLabel, palette: palette) { press("account") } }, extra
    ].compactMap { $0 }
  }

  private static func hosted<Content: View>(_ content: Content, palette: ChatPalette) -> HostedBarItem {
    let host = UIHostingController(rootView: LocalizedChatRoot(palette: palette, content: content))
    host.view.backgroundColor = .clear
    host.sizingOptions = .intrinsicContentSize
    // The bar gives a custom view the room its constraints ask for. Without them the control
    // drew at its full width but took presses only on its first few points.
    let size = host.sizeThatFits(in: CGSize(width: 260, height: 44))
    host.view.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
      host.view.widthAnchor.constraint(equalToConstant: max(36, size.width.rounded(.up))),
      host.view.heightAnchor.constraint(equalToConstant: max(36, size.height.rounded(.up)))
    ])
    let item = HostedBarItem(customView: host.view)
    item.host = host
    // The team mark and the account picture are whole controls, not glyphs on shared glass.
    if #available(iOS 26.0, *) { item.hidesSharedBackground = true }
    return item
  }

  static func attentionItem(_ palette: ChatPalette, open: @escaping (String) -> Void) -> UIBarButtonItem {
    hosted(ShellRootAttention(open: open), palette: palette)
  }

  private static func teamItem(
    label: String, palette: ChatPalette, availableWidth: CGFloat = 190, open: @escaping () -> Void
  ) -> UIBarButtonItem {
    let item = hosted(StackTeamControl(availableWidth: availableWidth, open: open), palette: palette)
    item.accessibilityLabel = label
    return item
  }

  private static func accountItem(label: String, palette: ChatPalette, open: @escaping () -> Void) -> UIBarButtonItem {
    let item = hosted(StackAccountControl(label: label, open: open), palette: palette)
    item.accessibilityLabel = label
    return item
  }
}

/// The team switcher, as the Channels home draws it, from the identity the shell publishes.
struct StackTeamControl: View {
  @EnvironmentObject private var palette: ChatPalette
  let availableWidth: CGFloat
  let open: () -> Void

  /// Half of a phone's bar, as on the Channels home, which leaves the controls beside it their place.
  @MainActor static var phoneWidth: CGFloat {
    let screen = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.screen.bounds
    return max(126, min(screen?.width ?? 390, screen?.height ?? 390) / 2 - 28)
  }

  var body: some View {
    ChannelsTeamButton(
      name: palette.values["teamName"] ?? "", photo: palette.values["teamPhoto"] ?? "",
      availableWidth: availableWidth, open: open)
  }
}

struct StackTabControls: View {
  let accountLabel: String
  let open: ((String) -> Void)?
  let focus: () -> Void
  let account: () -> Void

  var body: some View {
    HStack(spacing: 0) {
      if let open { ShellRootAttention(open: open) }
      ShellFocusControl(toggle: focus)
      StackAccountControl(label: accountLabel, open: account)
    }
    .fixedSize()
  }
}

private struct StackAccountControl: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject private var sessions = ChatSessions.shared
  let label: String
  let open: () -> Void

  private var activeAPI: ChatAPI? {
    sessions.sessions.values.first { $0.isActive && !$0.userID.isEmpty }
  }

  private var resolvedPhoto: String {
    if let published = palette.values["userPhoto"], !published.isEmpty {
      return published
    }
    guard let api = activeAPI else { return "" }
    let me = (api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation))?.me["user"] ?? .null
    return ChatAvatarSpec.person(
      id: api.userID, uoaSub: me["uoaSub"].text,
      attachment: me["avatarAttachmentId"].text, remote: me["avatarUrl"].text) ?? ""
  }

  var body: some View {
    Button(action: open) {
      ChatAvatar(
        name: palette.values["userName"] ?? label, photo: resolvedPhoto, size: 36,
        background: palette.accent, foreground: palette.onAccent, border: palette.rail,
        presence: palette.values["presence"], status: palette.values["statusEmoji"] ?? "", round: true
      )
      .environment(\.chatAPI, activeAPI)
      .drawingGroup()
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}
