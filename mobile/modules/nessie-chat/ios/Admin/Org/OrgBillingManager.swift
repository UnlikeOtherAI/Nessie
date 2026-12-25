import NessieUI
import SwiftUI

/// The organisation's bill, credits and plan. This app sells nothing (App Store rules): it shows what there
/// is, cancels what can be cancelled, and points to support for the rest.
struct OrgBillingManager: View {
  let session: AdminSession

  var body: some View {
    OrgLoaded(
      session: session, path: OrgBillings.path("/overview"), failure: adminText("billing.overview.unavailable")
    ) { answer, reload in
      let data = answer["data"]
      let parts = data["sections"]
      let scope = data["financial_scope"]
      if ["checkout_complete", "checkout_cancelled"].contains(session.query["uoa_billing"] ?? "") {
        OrgCheckoutReturn(session: session, reload: reload)
      }
      OrgBillingRegion(session: session, changed: reload)
      attention(parts["attention"])
      balance(parts["credits"], reload)
      bill(parts["accrued_bill"], OrgBillings.mode(scope["mode"].text) ?? "", reload)
      OrgBillingPart(title: adminText("billing.credits.buyCredits"), part: parts["funding"], reload: reload) { _ in
        OrgButton(title: adminText("billing.recovery.contactSupport")) {
          session.openExternal("mailto:support@nessie.works")
        }
      }
      OrgBillingPart(
        title: adminText("billing.statement.yourPlan"), part: parts["subscription"], reload: reload
      ) { offer in
        OrgPlan(session: session, offer: offer, reload: reload)
      }
      OrgAddons(session: session, scope: scope, reload: reload)
      OrgBillingPart(title: adminText("billing.overview.history"), part: parts["history"], reload: reload) { history in
        links(history, current: scope["mode"].text)
      }
    }
  }

  @ViewBuilder private func attention(_ part: ChatValue) -> some View {
    if part["state"].text == "confirmed" {
      ForEach(part["data"].items, id: \.self) { entry in
        let kind = entry["kind"].text
        OrgNote(adminText("billing.credits.attention.\(kind)"), tone: .warning)
      }
    }
  }

  private func balance(_ part: ChatValue, _ reload: @escaping () -> Void) -> some View {
    OrgBillingPart(title: adminText("billing.credits.balance"), part: part, reload: reload) { credits in
      let reserved = credits["reserved_credits"]
      NessieSection(
        adminText("billing.credits.balance"),
        footer: [part["message"].text, OrgBillings.asOf(credits["as_of"].text)].joined(separator: " ")
      ) {
        NessieListRow(
          credits["spendable_balance"]["display"].text,
          subtitle: reserved["credits"].text == "0"
            ? nil : adminText("billing.overview.reserved", ["amount": reserved["display"].text]),
          leading: .icon(.credits, tone: .accent), isEmphasized: true)
      }
      if credits["billing_status"]["settlement_state"].text != "current" {
        OrgNote(credits["billing_status"]["message"].text, tone: .warning)
      }
    }
  }

  private func bill(_ part: ChatValue, _ mode: String, _ reload: @escaping () -> Void) -> some View {
    OrgBillingPart(title: adminText("billing.overview.billToday"), part: part, reload: reload) { bill in
      let totals = bill["totals"].items.map { $0["total_due"]["display"].text }.joined(separator: " · ")
      NessieSection(
        adminText("billing.overview.billToday"),
        footer: [part["message"].text, OrgBillings.asOf(bill["as_of"].text)].joined(separator: " ")
      ) {
        NessieListRow(
          totals.isEmpty ? adminText("billing.statement.totalUnavailable") : totals,
          subtitle: adminText("billing.overview.organisation") + " · " + mode, isEmphasized: true)
        ForEach(bill["lines"].items, id: \.id) { line in
          NessieValueRow(line["label"].text, value: line["amount"]["display"].text)
        }
      }
    }
  }

  private func links(_ history: ChatValue, current: String) -> some View {
    let captured = history["captured_sources"].items.map { $0["mode"].text }.filter { $0 != current }
    let modes = [current] + (captured.isEmpty ? [] : [captured[0]])
    return NessieSection(adminText("billing.overview.history")) {
      ForEach(modes, id: \.self) { mode in
        let other = mode == current ? nil : OrgBillings.mode(mode)
        NessieListRow(
          adminText("billing.cycles.view"), subtitle: other, leading: .icon(.calendar), accessory: .chevron
        ) { session.open("/admin/billing/cycles?billing_mode=" + orgQuery(mode)) }
        NessieListRow(
          adminText("billing.invoices.view"), subtitle: other, leading: .icon(.file), accessory: .chevron
        ) { session.open("/admin/billing/invoices?billing_mode=" + orgQuery(mode)) }
      }
    }
  }
}

/// Back from a checkout opened elsewhere. An address never proves a payment, so the balance is read a few times.
private struct OrgCheckoutReturn: View {
  private enum Phase { case checking, checked, failed }

  private static let delays = [0, 1.5, 3, 6, 12]

  let session: AdminSession
  let reload: () -> Void
  @State private var phase = Phase.checking
  @State private var attempt = 0

  var body: some View {
    let text: String = {
      switch phase {
      case .checking: return adminText("billing.checkout.refreshing")
      case .checked: return adminText("billing.checkout.refreshed")
      case .failed: return adminText("billing.checkout.refreshFailed")
      }
    }()
    NessieNotice(text, title: adminText("billing.checkout.title"), tone: phase == .failed ? .warning : .info) {
      NessieButton(adminText("billing.checkout.refresh"), size: .compact) { attempt += 1 }
        .disabled(phase == .checking)
    }
    .nessiePageMargin()
    .task(id: attempt) { await check() }
  }

  @MainActor private func check() async {
    phase = .checking
    do {
      for delay in Self.delays {
        try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
        let overview = try await session.get(OrgBillings.path("/overview"))
        guard overview["sections"]["credits"]["state"].text == "confirmed" else {
          phase = .failed
          return
        }
      }
      phase = .checked
      reload()
    } catch {
      if !Task.isCancelled { phase = .failed }
    }
  }
}

/// The currency an organisation is billed in, chosen once by an owner or admin.
struct OrgBillingRegion: View {
  /// The European Union, the other EEA members and Switzerland.
  private static let europe: Set<String> = [
    "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU",
    "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "IS", "LI", "NO", "CH",
  ]

  let session: AdminSession
  let changed: () -> Void
  /// Leaves out the currency once it is chosen, where it would only be noise.
  var asksOnly = false
  @StateObject private var action = OrgAction()

  var body: some View {
    OrgLoaded(
      session: session, path: OrgBillings.base + "/region", failure: adminText("billing.region.loadFailed")
    ) { answer, reload in
      let region = answer["data"]
      if !region["region"].text.isEmpty {
        if !asksOnly {
          NessieSection {
            NessieValueRow(
              adminText("billing.region.title"),
              value: Self.name(region["region"].text) + " · " + region["currency"].text)
          }
        }
      } else if region["can_set"].yes {
        choice(region, reload)
      } else {
        OrgNote(adminText("billing.region.managerChooses"))
      }
    }
  }

  @ViewBuilder private func choice(_ region: ChatValue, _ reload: @escaping () -> Void) -> some View {
    if session.query["billing_region"] == "unset" {
      NessieNotice(
        adminText("billing.region.unsetBody"), title: adminText("billing.region.unsetTitle"), tone: .warning
      )
      .nessiePageMargin()
    }
    OrgNote(adminText("billing.region.explanation") + " " + adminText("billing.region.permanent"))
    ForEach(["UK", "US", "EUROPE"], id: \.self) { option in
      OrgButton(
        title: adminText("billing.region.billIn.\(option)"), primary: option == detected(region),
        disabled: action.busy
      ) {
        action.run(message: { OrgBillings.message(session, $0) }) {
          try await session.post(OrgBillings.base + "/region", ["region": option])
          reload()
          changed()
        }
      }
    }
    OrgProblem(action: action)
  }

  static func name(_ region: String) -> String { adminText("billing.region.names.\(region)") }

  /// The region that leads: the billing country's, then where this session was seen, then the phone's own.
  private func detected(_ region: ChatValue) -> String {
    if region["suggested_from"].text == "billing_country" { return region["suggested_region"].text }
    let seen = session.viewer.raw["detectedCountry"].text
    let country = seen.isEmpty ? Locale.current.region?.identifier ?? "" : seen
    return country == "GB" ? "UK" : Self.europe.contains(country) ? "EUROPE" : "US"
  }
}
