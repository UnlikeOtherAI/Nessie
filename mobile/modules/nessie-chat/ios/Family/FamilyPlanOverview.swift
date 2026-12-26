import NessieUI
import SwiftUI

/// The organisation's billing as the billing service writes it. Every amount and every state line
/// is the server's; nothing is added up or worded here.
struct FamilyPlanOverview: View {
  @ObservedObject var store: FamilyPlanStore
  let navigate: (String) -> Void
  @Environment(\.openURL) private var openURL

  var body: some View {
    NessieLoadState(store.overview, skeleton: .detail, retry: reload, content: { data in
      let sections = data["sections"]
      // A family is one team, so only a trial billing account is worth a line.
      if data["financial_scope"]["mode"].text == "sandbox" {
        Text(familyBillingText("overview.sandbox")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
      attention(sections["attention"])
      confirmed(sections["accrued_bill"], title: familyBillingText("overview.billToday")) { bill($0, sections) }
      confirmed(sections["credits"], title: familyBillingText("credits.balance")) { credits($0, sections) }
      confirmed(sections["subscription"], title: familyBillingText("statement.yourPlan")) {
        FamilyPlanSubscription(api: store.api, plan: $0, changed: reload)
      }
      FamilyPlanAddons(store: store)
      confirmed(sections["history"], title: familyBillingText("overview.history")) {
        history($0, mode: data["financial_scope"]["mode"].text)
      }
      noPayments
    })
  }

  private func reload() { Task { await store.load() } }

  /// The rows the team billing page lists. Both open its own screens, where an invoice is saved
  /// or opened by the system.
  private func history(_ history: ChatValue, mode: String) -> some View {
    let others = history["captured_sources"].items.map { $0["mode"].text }.filter { $0 != mode }
    return NessieSection(familyBillingText("overview.history")) {
      historyRows(mode: mode, suffix: "")
      ForEach(others, id: \.self) { other in
        historyRows(mode: other, suffix: " · " + familyBillingText("overview." + other))
      }
    }
  }

  @ViewBuilder
  private func historyRows(mode: String, suffix: String) -> some View {
    NessieListRow(familyBillingText("cycles.view") + suffix, accessory: .chevron) {
      navigate("/admin/billing/cycles?billing_mode=" + mode)
    }
    NessieListRow(familyBillingText("invoices.view") + suffix, accessory: .chevron) {
      navigate("/admin/billing/invoices?billing_mode=" + mode)
    }
  }

  private var noPayments: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieNotice(requiredAppsText("access.appStore"))
      NessieButton(familyBillingText("recovery.contactSupport")) {
        if let support = URL(string: "mailto:support@nessie.works") { openURL(support) }
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder
  private func confirmed<Content: View>(
    _ section: ChatValue, title: String, @ViewBuilder content: (ChatValue) -> Content
  ) -> some View {
    if section["state"].text == "confirmed" {
      content(section["data"])
    } else {
      NessieSection(title) {
        FamilyPlanFacts {
          FamilyPlanLine(section["message"].text)
          if section["state"].text == "unavailable" {
            NessieButton(familyBillingText("cycles.retry"), action: reload)
          }
        }
      }
    }
  }

  @ViewBuilder
  private func attention(_ section: ChatValue) -> some View {
    if section["state"].text == "confirmed", !section["data"].items.isEmpty {
      NessieNotice(
        section["data"].items.map { familyBillingText("credits.attention." + $0["kind"].text) }
          .joined(separator: "\n"),
        tone: .warning
      )
      .nessiePageMargin()
    }
  }

  private func bill(_ bill: ChatValue, _ sections: ChatValue) -> some View {
    NessieSection(familyBillingText("overview.billToday")) {
      FamilyPlanFacts {
        if bill["totals"].items.isEmpty {
          Text(familyBillingText("statement.totalUnavailable")).nessieText(.body)
        }
        ForEach(Array(bill["totals"].items.enumerated()), id: \.offset) { _, total in
          Text(total["total_due"]["display"].text).nessieText(.title)
        }
        FamilyPlanLine(familyBillingText("overview.asOf", ["time": familyBillingTime(bill["as_of"].text)]))
        FamilyPlanLine(sections["accrued_bill"]["message"].text)
      }
      ForEach(bill["lines"].items, id: \.id) { line in
        NessieListRow(line["label"].text, meta: line["amount"]["display"].text, titleLines: 3)
      }
    }
  }

  private func credits(_ credits: ChatValue, _ sections: ChatValue) -> some View {
    NessieSection(familyBillingText("credits.balance")) {
      FamilyPlanFacts {
        Text(credits["spendable_balance"]["display"].text).nessieText(.title)
        FamilyPlanLine(familyBillingText("overview.asOf", ["time": familyBillingTime(credits["as_of"].text)]))
        FamilyPlanLine(sections["credits"]["message"].text)
        if credits["reserved_credits"]["credits"].text != "0" {
          FamilyPlanLine(
            familyBillingText("overview.reserved", ["amount": credits["reserved_credits"]["display"].text]))
        }
        if credits["billing_status"]["settlement_state"].text != "current" {
          FamilyPlanLine(credits["billing_status"]["message"].text)
        }
      }
    }
  }
}
