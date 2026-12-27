import NessieUI
import SwiftUI
import UIKit

/// A channel opened lately on this device, newest first in `saved(scope:)`.
struct RecentChannel: Hashable {
  let id: String
  let title: String

  static func scope(of api: ChatAPI) -> String {
    [api.userID, api.drafts.scope.organization, api.teamID].joined(separator: ":")
  }

  private static func key(_ scope: String) -> String { "nessie.channels.recent." + scope }

  static func saved(scope: String) -> [RecentChannel] {
    (UserDefaults.standard.array(forKey: key(scope)) as? [[String]] ?? []).compactMap {
      $0.count == 2 ? RecentChannel(id: $0[0], title: $0[1]) : nil
    }
  }

  static func save(_ recents: [RecentChannel], scope: String) {
    UserDefaults.standard.set(recents.map { [$0.id, $0.title] }, forKey: key(scope))
  }
}

/// Alerts and the recent channels, which the web's header has on every tab root. With no history
/// there is one Alerts button; otherwise both share a menu.
struct ShellAttentionControl: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.displayScale) private var displayScale
  let recents: [RecentChannel]
  let alertCount: Int
  let open: (String) -> Void

  /// A reminder about billing keeps the bell marked when every alert has been read.
  static func count(unread: Int, reminder: String?) -> Int {
    max(unread, reminder?.isEmpty == false ? 1 : 0)
  }

  static func badge(_ count: Int, palette: ChatPalette) -> some View {
    Text(verbatim: count > 99 ? "99+" : String(count))
      .font(.caption2.bold()).monospacedDigit()
      .foregroundStyle(ChatPalette.readableInk(on: palette.danger))
      .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16)
      .background(palette.danger, in: Capsule())
  }

  var body: some View {
    if recents.isEmpty {
      Button { open("/alerts") } label: { glyph("bell") }
        .accessibilityLabel(L("Alerts")).accessibilityValue(alertCount > 0 ? String(alertCount) : "")
    } else {
      Menu {
        Menu {
          ForEach(recents, id: \.id) { recent in
            Button(recent.title, systemImage: "number") { open("/channels/" + recent.id) }
          }
        } label: { Label(L("Recent channels"), systemImage: "clock.arrow.circlepath") }
        Button { open("/alerts") } label: {
          Label {
            Text(L("Alerts"))
          } icon: {
            if alertCount > 0 {
              Image(uiImage: menuBadge).renderingMode(.original)
            } else {
              Image(systemName: "bell")
            }
          }
        }.accessibilityValue(alertCount > 0 ? String(alertCount) : "")
      } label: { glyph("ellipsis") }
      .accessibilityLabel(L("More actions"))
      .accessibilityValue(alertCount > 0 ? L("Alerts") + ", " + String(alertCount) : "")
    }
  }

  private func glyph(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 19, weight: .medium)).foregroundStyle(palette.railInk)
      .frame(width: 40, height: 44).contentShape(Rectangle())
      .overlay(alignment: .topTrailing) {
        if alertCount > 0 { Self.badge(alertCount, palette: palette).accessibilityHidden(true) }
      }
  }

  // A system menu row displays a title and an image. Draw the same badge as its image.
  private var menuBadge: UIImage {
    let renderer = ImageRenderer(content: Self.badge(alertCount, palette: palette))
    renderer.scale = displayScale
    return renderer.uiImage ?? UIImage()
  }
}

/// The same control on a tab root that has no directory of its own: the count the app core reads,
/// and the history the Channels list keeps.
struct ShellRootAttention: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject private var sessions = ChatSessions.shared
  let open: (String) -> Void
  @State private var recents: [RecentChannel] = []

  private var scope: String? {
    sessions.sessions.values.first { $0.isActive && !$0.userID.isEmpty }.map(RecentChannel.scope(of:))
  }

  var body: some View {
    ShellAttentionControl(
      recents: recents,
      alertCount: ShellAttentionControl.count(
        unread: Int(palette.values["unreadAlerts"] ?? "") ?? 0, reminder: palette.values["billingReminder"]),
      open: open)
      .buttonStyle(.plain)
      .onChange(of: scope, initial: true) { _, _ in read() }
      .onReceive(NotificationCenter.default.publisher(for: UserDefaults.didChangeNotification)
        .receive(on: DispatchQueue.main)) { _ in read() }
  }

  private func read() {
    let next = scope.map(RecentChannel.saved(scope:)) ?? []
    if next != recents { recents = next }
  }
}

struct ShellFocusControl: View {
  @EnvironmentObject private var palette: ChatPalette
  let toggle: () -> Void

  var body: some View {
    Button(action: toggle) {
      Image(systemName: palette.focused ? "moon.fill" : "moon")
        .font(.system(size: 19, weight: .medium))
        .foregroundStyle(palette.railInk)
        .frame(width: 40, height: 44)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(L("Focus mode"))
    .accessibilityValue(L(palette.focused ? "On" : "Off"))
  }
}

/// The controls in the bar of a tab's root page on a phone.
struct ShellTabToolbar: ViewModifier {
  let path: String
  let open: (String) -> Void
  let press: (String) -> Void

  private static let roots: Set<String> = [
    "/projects", "/knowledge-base", "/search", "/finance"
  ]

  private var draws: Bool {
    UIDevice.current.userInterfaceIdiom == .phone && Self.roots.contains(ChatPath.pathname(path))
  }

  func body(content: Content) -> some View {
    content.toolbar {
      if draws {
        ToolbarItem(placement: .topBarLeading) {
          StackTeamControl(availableWidth: StackTeamControl.phoneWidth) { press("team-picker") }
        }.reachPlainBarItem()
        // As on the Channels home, the team stands where the title would: the tab bar names the section.
        ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) }
          .reachPlainBarItem()
        ToolbarItem(placement: .topBarTrailing) {
          StackTabControls(accountLabel: L("Account"), open: open,
                           focus: { press("focus") }, account: { press("account") })
        }.reachPlainBarItem()
      }
    }
  }
}
