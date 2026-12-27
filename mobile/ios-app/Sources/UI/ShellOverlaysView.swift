import NessieUI
import SwiftUI

/// Full-screen SwiftUI overlay rendered only when signed out or inside an `EntranceCoordinator` flow.
public struct ModalEntryOverlayView: View {
  @ObservedObject var core: AppCore
  let showSignedOut: Bool

  public var body: some View {
    let theme = NessieThemeBridge.theme(for: core.chrome.state, locale: core.copy.currentLocale)
    ZStack {
      if showSignedOut {
        SignedOutView(core: core)
      }
      if core.entrance.view != nil {
        EntryOverlayView(core: core)
      }
    }
    .nessieTheme(theme)
  }
}

/// Floating compose `+` button and expanded creation sheet on iPhone Channels root.
public struct CreationMenuOverlay: View {
  @ObservedObject var core: AppCore
  let expanded: Bool
  let bottomClearance: Double
  let onToggle: (Bool) -> Void
  let onSelect: (String) -> Void

  private struct Option: Identifiable {
    let id: String
    let icon: NessieIconName
    let title: String
    let detail: String
  }

  public var body: some View {
    let theme = NessieThemeBridge.theme(for: core.chrome.state, locale: core.copy.currentLocale)
    Group {
      if expanded {
        expandedSheet
      } else {
        collapsedButton
      }
    }
    .nessieTheme(theme)
  }

  private var collapsedButton: some View {
    Button { onToggle(true) } label: {
      NessieIcon(.plus, size: .lg, role: .onAccent, label: core.copy.native("creation.openMenu"))
        .frame(width: NessieSize.fab, height: NessieSize.fab)
        .background(NessieColor.css(core.chrome.state.strongAccent) ?? Color.accentColor, in: Circle())
        .nessieElevation(.floating)
    }
    .buttonStyle(.nessieFade)
  }

  private var expandedSheet: some View {
    ZStack(alignment: .bottomTrailing) {
      Color.black.opacity(0.28)
        .ignoresSafeArea()
        .onTapGesture { onToggle(false) }

      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        ForEach(options) { item in
          NessieListRow(
            item.title,
            subtitle: item.detail,
            leading: .icon(item.icon, tone: .accent),
            action: { onSelect(item.id) }
          )
        }
        NessieButton(
          core.copy.native("creation.message"),
          icon: .message,
          variant: .primary,
          fullWidth: true,
          action: { onSelect("message") }
        )
        .padding(.horizontal, NessieSpace.s8)
        .padding(.bottom, NessieSpace.s4)
      }
      .padding(.vertical, NessieSpace.s8)
      .background(.ultraThinMaterial, in: RoundedRectangle.nessie(NessieRadius.xl))
      .nessieElevation(.modal)
      .padding(.horizontal, NessieSpace.s16)
      .padding(.bottom, CGFloat(bottomClearance) + NessieSpace.s12)
    }
  }

  private var options: [Option] {
    let offers = core.chrome.state.creationOffers
    var rows: [Option] = [
      Option(
        id: "channel", icon: .channel,
        title: core.copy.native("creation.channel"),
        detail: core.copy.native("creation.channelDescription")
      ),
    ]
    if offers.project {
      rows.append(Option(
        id: "project", icon: .folderPlus,
        title: core.copy.native("creation.project"),
        detail: core.copy.native("creation.projectDescription")
      ))
    }
    if offers.agent {
      rows.append(Option(
        id: "agent", icon: .bot,
        title: core.copy.native("creation.agent"),
        detail: core.copy.native("creation.agentDescription")
      ))
    }
    if offers.ticket {
      rows.append(Option(
        id: "ticket", icon: .ticket,
        title: core.copy.native("creation.ticket"),
        detail: core.copy.native("creation.ticketDescription")
      ))
    }
    return rows
  }
}

/// Vertical side tab rail for foldable Duo inner displays.
public struct DuoTabRailView: View {
  @ObservedObject var core: AppCore

  public var body: some View {
    let theme = NessieThemeBridge.theme(for: core.chrome.state, locale: core.copy.currentLocale)
    let tabs = core.currentTabs
    VStack(spacing: NessieSpace.s8) {
      ForEach(tabs) { tab in
        let selected = tab.key == core.selectedTabKey
        let badge = core.chrome.state.attentionBadges[tab.key] ?? 0
        Button { core.selectTab(key: tab.key, path: tab.path) } label: {
          ZStack(alignment: .topTrailing) {
            Image(systemName: tab.sfSymbol)
              .font(.system(size: 20, weight: selected ? .semibold : .regular))
              .frame(width: NessieSize.touchTarget, height: NessieSize.touchTarget)
              .foregroundStyle(selected ? theme.bar.onAccent : theme.bar.inkMuted)
              .background(selected ? theme.bar.accent : Color.clear, in: RoundedRectangle.nessie(NessieRadius.md))
            if badge > 0 {
              NessieBadge(badge, tone: .danger).offset(x: NessieSpace.s4, y: -NessieSpace.s2)
            }
          }
        }
        .buttonStyle(.nessieFade)
        .accessibilityLabel(tab.title)
      }
      Spacer(minLength: 0)
    }
    .padding(.vertical, NessieSpace.s8)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(theme.bar.surface, in: RoundedRectangle.nessie(NessieRadius.lg))
    .nessieTheme(theme)
  }
}

/// Hosts announcement banner (`NessieNotice`) and transient toast (`NessieToast`).
public struct BannerToastOverlayView: View {
  @ObservedObject var core: AppCore
  let showBanner: Bool
  let extraAbove: CGFloat

  public var body: some View {
    let theme = NessieThemeBridge.theme(for: core.chrome.state, locale: core.copy.currentLocale)
    let toastBinding = Binding<NessieToast?>(
      get: {
        core.toast.map { item in
          let text = item.body.isEmpty ? item.title : "\(item.title)\n\(item.body)"
          return NessieToast(text, actionTitle: item.actionLabel, action: item.onAction)
        }
      },
      set: { if $0 == nil { core.dismissToast() } }
    )
    VStack {
      Spacer(minLength: 0)
      if showBanner, let banner = core.accessAnnouncements.banner {
        NessieNotice(
          banner.text,
          tone: .info,
          onDismiss: { core.accessAnnouncements.dismissAnnouncement() }
        ) {
          if let link = banner.link, !link.isEmpty {
            NessieLink(core.copy.nav("news.open")) {
              core.links.follow(urlString: link)
            }
          }
        }
        .nessiePageMargin()
        .padding(.bottom, extraAbove + NessieSpace.s8)
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .nessieToast(toastBinding)
    .nessieTheme(theme)
  }
}
