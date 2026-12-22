import NessieUI
import SwiftUI

func planAction(_ key: String) -> String { cashCopy(key == "use" ? "template.use" : "action." + key) }

struct CashPlans: View {
  let session: FinanceSession
  @State private var search = ""
  private var route: FinanceRoute { session.route }

  var body: some View {
    if let address = CashPlanAddress(path: route.path, params: route.params) {
      FinanceRead(session: session, load: { try await load(address) }, content: { data, valid, refresh in
        NessieScreen(surface: .grouped, onRefresh: { await MainActor.run { refresh() } }, content: {
          let record = address.id == nil ? ChatValue.null : data["rows"].items.first ?? .null
          let actions = address.actions(record, write: data["write"].yes)
          let open: (String) -> Void = { if valid() { session.open($0) } }
          if let edit = address.edit {
            if actions.contains(edit) {
              CashPlanEditor(session: session, address: address, action: edit, row: record,
                             account: data["selectedAccount"], valid: valid, refresh: refresh)
            } else { NessieErrorState(cashCopy(data["write"].yes ? "conflict" : "denied"), retry: refresh) }
          } else if address.id != nil && record == .null {
            NessieNotice(cashCopy("recordMissing")).nessiePageMargin()
          } else {
            if record != .null { facts(record, template: address.template) }
            ForEach(actions, id: \.self) { action in
              NessieButton(planAction(action), fullWidth: true) {
                open(financePath(address.path + "/edit/" + action, route.params))
              }.nessiePageMargin()
            }
            if address.id == nil {
              list(address, data: data, open: open)
            } else if !address.template {
              ScheduleProposals(session: session, row: record, permitted: actions.contains("postScheduled"),
                                current: valid, refresh: refresh)
              history(data["scheduleHistory"], open: open)
            }
          }
        })
      })
    }
  }

  private func load(_ address: CashPlanAddress) async throws -> ChatValue {
    var fields = [String: String]()
    if let id = address.id {
      fields[address.template ? "templateId" : "scheduleId"] = id
    } else {
      fields["search"] = route.params["search"]
      fields["accountId"] = route.params["account"]
    }
    let value = try await session.cashPage(address.area, page: route.page, filters: fields)
    if address.edit == "schedule", let account = fields["accountId"] {
      return try await session.cashPage("transactions", filters: ["accountId": account])
    }
    let key = address.template ? "template" : "schedule"
    guard value["rows"].items.allSatisfy({ row in
      (address.id ?? row.id) == row.id && row[key] != .null && UUID(uuidString: row["accountId"].text) != nil
    }) else { throw URLError(.badServerResponse) }
    return value
  }

  @ViewBuilder private func list(_ address: CashPlanAddress, data: ChatValue,
                                 open: @escaping (String) -> Void) -> some View {
    let detail = financeFilterDetail(data["selectedAccount"]["title"].text, route.params["search"])
    NessieDisclosure(financeCopy("financeHelp.terms.filters"), detail: detail, isExpanded: $showing) {
      NessieFormField(cashCopy("search")) { NessieTextField(cashCopy("search"), text: $search) }
      if data["selectedAccount"] != .null {
        NessieValueRow(cashCopy("account"), value: data["selectedAccount"]["title"].text)
      }
      NessieButton(cashCopy("search")) {
        var params = route.params
        params["search"] = search
        params["page"] = nil
        open(financePath(route.path, params))
      }.disabled(search.utf16.count > 160)
      NessieButton(financeCopy("operations.audit.clearFilters")) {
        open(financePath(route.path, route.params.filter { $0.key == "entityId" }))
      }
    }.nessiePageMargin().onAppear {
      search = route.params["search"] ?? ""
    }
    let rows = data["rows"].items
    if rows.isEmpty {
      let empty = route.params["search"] != nil || route.params["account"] != nil
        ? "schedule.inventoryEmpty" : "schedule.firstEmpty"
      NessieNotice(cashCopy(address.template ? "template.empty" : empty)).nessiePageMargin()
    }
    NessieSection {
      ForEach(rows, id: \.id) { row in
        let amount = row["amount"] == .null ? "" : financeAmount(row)
        let parts = [row["account"].text, amount, row["nextDate"].text, status(row)]
        NessieListRow(row["title"].text, subtitle: parts.filter { !$0.isEmpty }.joined(separator: " · "),
                      accessory: .chevron) { open(address.path + "/" + row.id) }
      }
    }
    pager(data, open: open)
  }

  @State private var showing = false

  private func status(_ row: ChatValue) -> String {
    let saved = row["template"]
    if saved != .null {
      if row["archived"].yes { return cashCopy("template.archived") }
      if saved["unavailable"].yes { return cashCopy("template.unavailableDefaults") }
      return cashCopy("template." + saved["kind"].text)
    }
    let schedule = row["schedule"]
    let state = schedule["state"].text
    let due = state == "active" && row["nextDate"] != .null && row["nextDate"].text <= schedule["today"].text
    return cashCopy("schedule." + (due ? "due" : state))
  }

  private func facts(_ row: ChatValue, template: Bool) -> some View {
    NessieSection(row["title"].text) {
      NessieValueRow(cashCopy("status"), value: status(row))
      NessieValueRow(cashCopy("account"), value: row["account"].text)
      if row["destinationId"] != .null { NessieValueRow(cashCopy("destination"), value: row["transferAccount"].text) }
      if row["amount"] != .null { NessieValueRow(cashCopy("amount"), value: financeAmount(row)) }
      if template {
        let saved = row["template"]
        NessieValueRow(cashCopy("description"), value: saved["description"].text)
        if saved["supplier"] != .null { NessieValueRow(cashCopy("supplier"), value: saved["supplier"].text) }
        if row["reference"] != .null { NessieValueRow(cashCopy("category"), value: row["reference"].text) }
      } else {
        let schedule = row["schedule"]
        let dates = schedule["nextDates"].items.map(\.text)
        NessieValueRow(cashCopy("unit"), value: String(row["interval"].count) + " · " + cashCopy(row["unit"].text))
        NessieValueRow(cashCopy("schedule.timeZone"), value: schedule["timeZone"].text)
        if !dates.isEmpty { NessieValueRow(cashCopy("schedule.occurrences"), value: dates.joined(separator: " · ")) }
        if row["nextDate"] != .null && schedule["remaining"] != .null {
          NessieValueRow(cashCopy("schedule.remaining"), value: String(schedule["remaining"].count))
        }
        if schedule["endsOn"] != .null { NessieValueRow(cashCopy("endsOn"), value: schedule["endsOn"].text) }
        if row["receivedAmount"] != .null {
          let money = ChatValue.object(["currency": row["destinationCurrency"], "amount": row["receivedAmount"]])
          NessieValueRow(cashCopy("receivedAmount"), value: financeAmount(money))
        }
        if row["feeAmount"] != .null {
          NessieValueRow(cashCopy("feeAmount"), value: financeAmount(row, amount: row["feeAmount"].text))
        }
      }
    }
  }

  @ViewBuilder private func history(_ data: ChatValue, open: @escaping (String) -> Void) -> some View {
    let rows = data["rows"].items
    NessieSection(cashCopy("schedule.history")) {
      if rows.isEmpty { NessieNotice(cashCopy("schedule.historyEmpty")) }
      ForEach(rows.indices, id: \.self) { index in
        let item = rows[index]
        let detail = item["date"].text + " · " + financeAmount(item)
        if UUID(uuidString: item["entryId"].text) != nil {
          NessieListRow(item["title"].text, subtitle: detail, accessory: .chevron) {
            open(CashPlanAddress.root + "transactions/" + item["entryId"].text)
          }
        } else {
          NessieListRow(item["title"].text, subtitle: detail + " · " + cashCopy("schedule.skipped"))
        }
      }
    }
    pager(data, open: open)
  }

  private func pager(_ data: ChatValue, open: @escaping (String) -> Void) -> some View {
    let jump: (Int) -> Void = { next in
      var params = route.params
      params["page"] = String(next)
      open(financePath(route.path, params))
    }
    return NessiePager(page: route.page, hasNext: route.page * 25 < data["total"].count,
                       onPrevious: { jump(route.page - 1) }, onNext: { jump(route.page + 1) }).nessiePageMargin()
  }
}

private struct ScheduleProposals: View {
  let session: FinanceSession
  let row: ChatValue
  let permitted: Bool
  let current: () -> Bool
  let refresh: () -> Void

  var body: some View {
    FinanceProposalFeed(session: session, path: "cash/schedules/" + row.id + "/proposals",
                        title: cashCopy("action.postScheduled"), target: session.route.params["proposal"],
                        current: current, refresh: refresh, accepts: accepts, canApprove: canApprove,
                        label: { $0["review"]["description"].text },
                        open: { session.open(session.route.path + "?proposal=" + $0) }, review: review)
  }

  private func accepts(_ item: ChatValue) -> Bool {
    item["operation"].text == "finance.cash.post_scheduled" && item["review"]["scheduleId"].text == row.id
      && !item["review"]["money"]["amount"].text.isEmpty && LedgerAddress.day(item["review"]["dueDate"].text)
  }

  private func canApprove(_ item: ChatValue) -> Bool {
    permitted && item["review"]["revision"] == row["schedule"]["revision"]
      && item["review"]["dueDate"] == row["nextDate"]
  }

  @ViewBuilder private func review(_ item: ChatValue, valid: @escaping () -> Bool) -> some View {
    let review = item["review"]
    let transfer = review["transfer"]
    NessieSection(review["description"].text) {
      NessieValueRow(cashCopy("date"), value: review["dueDate"].text)
      NessieValueRow(review["accountName"].text, value: financeAmount(review["money"]))
      if transfer != .null {
        NessieValueRow(transfer["accountName"].text, value: financeAmount(transfer["received"]))
        if transfer["fee"] != .null { NessieValueRow(cashCopy("feeAmount"), value: financeAmount(transfer["fee"])) }
      }
      if item["status"].text == "completed", UUID(uuidString: item["receipt"]["resultId"].text) != nil {
        NessieListRow(cashCopy("schedule.transactions"), accessory: .chevron) {
          if valid() { session.open(CashPlanAddress.root + "transactions/" + item["receipt"]["resultId"].text) }
        }
      } else if item["status"].text == "pending" && !canApprove(item) {
        NessieNotice(cashCopy("conflict"))
      }
    }
  }
}
