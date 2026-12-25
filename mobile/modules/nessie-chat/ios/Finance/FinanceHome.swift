import NessieUI
import SwiftUI

struct FinanceHome: View {
  let session: FinanceSession
  @State private var showingEntities = false

  var body: some View {
    FinanceRead(session: session, accessDoorway: true, load: load) { home, current, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        if home.entities.visible { entityStrip(home.entities, current: current) }
        if home.failed { NessieErrorState(financeSummaryCopy("state.unavailable"), layout: .inline, retry: refresh) }
        if home.entities.invalid {
          NessieErrorState(financeSummaryCopy("state.invalid"), layout: .inline)
        } else {
          dashboard(home, current: current)
        }
      })
    }
  }

  private func load() async throws -> FinanceHomeData { try await FinanceHomeData.load(session) }

  @ViewBuilder private func entityStrip(_ entities: FinanceEntities, current: @escaping () -> Bool) -> some View {
    let manage = "/admin/finance?section=entities"
    if entities.rows.isEmpty {
      NessieButton(financeCopy("entities.actions.add")) { if current() { session.open(manage) } }.nessiePageMargin()
    } else {
      let options = entities.rows.map {
        NessieOption($0.id, $0.label + " · " + $0["countryCode"].text + " · " + $0["currency"].text)
      }
      let detail = options.first { $0.id == entities.id }?.title
      NessieSection {
        NessieDisclosure(financeCopy("entities.title"), detail: detail, isExpanded: $showingEntities) {
          if entities.rows.count > 1 || entities.id == nil {
            NessieSelect(financeCopy("cash.choose"), selection: Binding(
              get: { entities.id ?? "" },
              set: { id in
                guard current() else { return }
                FinanceBusiness.choose(id, session)
                session.open("/finance/live?entityId=" + id)
              }
            ), options: options)
          }
          if entities.id != nil {
            link(financeCopy("entities.actions.invoiceSettings"),
                 entities.path("/admin/finance?section=issuer"), current)
            link(financeCopy("compliance.actions.openCompliance"), entities.path("/finance/live/compliance"), current)
          }
          link(financeCopy("entities.actions.manage"), entities.path(manage), current)
        }
      }
    }
  }

  private func link(_ label: String, _ path: String, _ current: @escaping () -> Bool) -> some View {
    NessieListRow(label, accessory: .chevron) { if current() { session.open(path) } }
  }

  @ViewBuilder private func dashboard(_ home: FinanceHomeData, current: @escaping () -> Bool) -> some View {
    let path = home.entities.path
    let add = path("/finance/live/cash/receipts/edit/receipt")
    if home.drafts["actions"]["create"].yes, home.settings != .null || home.context["ledger"] != .null {
      NewFinanceDraft(session: session, entities: home.entities, context: home.context, current: current)
    }
    if home.first {
      if home.settings["write"].yes {
        NessieSection(financeSummaryCopy("setup.account")) {
          link(financeCopy("cash.action.account"), path("/finance/live/cash/accounts/edit/account"), current)
        }
      }
      if home.settings["write"].yes || home.settings["reconcile"].yes {
        NessieSection(financeSummaryCopy("setup.expense")) {
          if home.settings["write"].yes { link(financeCopy("cash.action.receipt"), add, current) }
          if home.settings["reconcile"].yes {
            link(financeCopy("cash.action.import"), path("/finance/live/cash/reconciliation/import"), current)
          }
        }
      }
      if home.canSetIssuer {
        NessieSection(financeSummaryCopy("setup.invoice")) {
          link(financeSummaryCopy("settingsDoor"), path("/admin/finance?section=issuer"), current)
        }
      }
    } else if home.own {
      if !home.failed { NessieNotice(financeSummaryCopy("ownOnly")).nessiePageMargin() }
      NessieSection { link(financeSummaryCopy("myDesk"), path("/finance/live/me"), current) }
    } else {
      if home.settings["write"].yes {
        NessieButton(financeCopy("cash.action.receipt"), fullWidth: true) {
          if current() { session.open(add) }
        }.nessiePageMargin()
      }
      cash(home, current: current)
      if home.settings == .null, home.context["ledger"] == .null {
        NessieSection {
          if home.drafts != .null {
            link(financeSummaryCopy("drafts"), path("/finance/live/invoices?tab=drafts"), current)
          }
          if home.ledger != .null { link(financeCopy("ledger.title"), path("/finance/live/general-ledger"), current) }
          if home.drafts == .null, home.ledger == .null { NessieNotice(financeSummaryCopy("state.noLedger")) }
        }
      }
      if home.balances { balances(home) }
    }
  }

  @ViewBuilder private func cash(_ home: FinanceHomeData, current: @escaping () -> Bool) -> some View {
    let path = home.entities.path
    if home.cash != .null {
      let receipts = home.cash["awaitingEntry"].count
      let bank = home.cash["unmatchedLines"].count
      if receipts + bank == 0 {
        NessieNotice(financeSummaryCopy("cashClear")).nessiePageMargin()
      } else {
        NessieSection(financeSummaryCopy("toDo")) {
          if receipts > 0 {
            link(financeSummaryCopy("awaitingEntry", ["count": String(receipts)]),
                 path("/finance/live/cash/receipts?status=unposted"), current)
          }
          if bank > 0 {
            link(financeSummaryCopy("unmatchedLines", ["count": String(bank)]),
                 path("/finance/live/cash/reconciliation?tab=unmatched"), current)
          }
        }
      }
    }
    if home.overview != .null {
      FinanceCashBalances(overview: home.overview)
      NessieSection { link(financeCopy("menu.reports"), path("/finance/live/cash/reports"), current) }
    }
  }

  private func balances(_ home: FinanceHomeData) -> some View {
    let ledger = home.context["ledger"].id
    let schedule = home.allows("forecast") && home.allows("issuer")
    return FinanceRead(session: session, accessDoorway: true, load: {
      try await FinanceTeamRead(session: session).summary(nil, ledgerId: ledger, canSchedule: schedule)
    }, content: { result, _, _ in FinanceBalances(value: result, team: true) })
      .id(home.context)
  }
}

struct FinanceCashBalances: View {
  let overview: ChatValue

  var body: some View {
    let rows = overview["balances"].items
    NessieSection(financeCopy("cashReports.cashBalances")) {
      NessieNotice(financeCopy("cashReports.balanceDate", ["date": financeDate(overview["through"].text)]))
      if rows.isEmpty { NessieNotice(financeCopy("cashReports.noAccounts")) }
      ForEach(rows.indices, id: \.self) { index in
        NessieValueRow(rows[index]["currency"].text, value: financeAmount(rows[index]))
      }
    }
  }
}
