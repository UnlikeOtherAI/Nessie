import NessieUI
import SwiftUI

/// What one person is told about their organisation's access: one title, one sentence or two, at most one
/// action. The app core decides what, and what this app may say about payment (`AccessNotice` in
/// mobile/src/core/services/access.ts). It sends the keys of the texts, and here they become words.
struct BillingNotice: Equatable {
  let title: String
  let body: String
  let action: String?
  let dismissible: Bool
  /// The kinds of billing alert that say the same.
  let covers: [String]

  /// Nil when there is nothing to say. `sent` comes with the colours.
  init?(_ sent: String?, locale: Locale) {
    guard let sent, !sent.isEmpty,
      let notice = try? JSONDecoder().decode(ChatValue.self, from: Data(sent.utf8)) else { return nil }
    let deadline = Self.moment(notice["deadline"].text, in: locale)
    func say(_ key: String) -> String { requiredAppsText("access." + key, ["deadline": deadline]) }
    title = say(notice["title"].text)
    body = notice["body"].items.map { say($0.text) }.joined(separator: " ")
    action = notice["action"].text.isEmpty ? nil : say(notice["action"].text)
    dismissible = notice["dismissible"].yes
    covers = notice["covers"].items.map(\.text)
  }

  /// The reader's own zone, named: a deadline read by a spread-out team is otherwise ambiguous.
  static func moment(_ text: String, in locale: Locale) -> String {
    guard let date = chatDate(text) else { return "" }
    let style = Date.FormatStyle(locale: locale).day().month(.abbreviated)
      .hour(.twoDigits(amPM: .abbreviated)).minute(.twoDigits).timeZone(.specificName(.short))
    return date.formatted(style)
  }
}

enum BillingHold {
  /// `GET /api/v1/billing-platform/billing/access` — no balance, card or invoice information.
  static func access(api: ChatAPI) async -> ChatValue? {
    guard !api.teamID.isEmpty else { return nil }
    return try? await api.get("/api/v1/billing-platform/billing/access")
  }
}

/// A trial that ends, a payment that is due or credits that have run out, above the alerts.
struct BillingReminder: View {
  let notice: BillingNotice
  let action: ChatAction

  var body: some View {
    NessieNotice(notice.body, title: notice.title, tone: .warning, onDismiss: dismiss) {
      if let label = notice.action {
        NessieButton(label, variant: .primary, size: .compact) { action("navigate", "/admin/billing") }
      }
    }
    .accessibilityIdentifier("nessie.native.billing.reminder")
  }

  private var dismiss: (() -> Void)? { notice.dismissible ? { action("dismiss-billing", "") } : nil }
}

/// What the app core puts in front of every screen but billing while access is held
/// (mobile/src/core/navigation/hold.ts). What it says comes with the colours, so nothing is read here.
struct BillingHoldPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let action: ChatAction

  var body: some View {
    ZStack {
      palette.surface.ignoresSafeArea()
      if let notice = BillingNotice(palette.values["billingAccess"], locale: palette.contentLocale) {
        BillingHoldScreen(
          api: api, view: notice, navigate: { action("navigate", $0) },
          switchTeam: api.teams.count > 1 ? { action("team-picker", "") } : nil,
          signOut: { action("logout", "") }, recovered: { action("check-access", "") })
      }
    }
    .foregroundStyle(palette.text)
    .environment(\.colorScheme, palette.contentScheme)
    .nessieTheme(palette.conversationTheme)
    .environment(\.nessieStrings, palette.conversationStrings)
    .background(NativeChatStatusInkObserver())
  }
}

/// The held-access screen: title, body, the billing manager's one action (everyone else
/// checks again and asks an admin), another team if there is one, and sign out.
struct BillingHoldScreen: View {
  let api: ChatAPI
  let view: BillingNotice
  let navigate: (String) -> Void
  let switchTeam: (() -> Void)?
  let signOut: () -> Void
  let recovered: () -> Void
  @State private var checking = false

  var body: some View {
    VStack(spacing: 16) {
      Spacer()
      Text(view.title).font(.title2.weight(.semibold)).multilineTextAlignment(.center)
      Text(view.body).foregroundStyle(.secondary).multilineTextAlignment(.center)
      VStack(spacing: 10) {
        if let action = view.action {
          NessieButton(action, variant: .primary) { navigate("/admin/billing") }
        } else {
          NessieButton(requiredAppsText("access.retry"), variant: .primary, isLoading: checking) { checkAgain() }
        }
        if let switchTeam { NessieButton(L("Switch team"), action: switchTeam) }
        NessieButton(requiredAppsText("access.signOut"), action: signOut)
      }
      Spacer()
    }
    .padding(24)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.native.billing.hold")
  }

  /// Once access is back the core asks for itself, and takes the hold away.
  private func checkAgain() {
    guard !checking else { return }
    checking = true
    Task {
      defer { checking = false }
      guard let state = await BillingHold.access(api: api), state["access"]["allowed"].yes else { return }
      recovered()
    }
  }
}
