import NessieUI
import SwiftUI

func connectionCopy(_ key: String, _ fields: [String: String] = [:]) -> String {
  financeCopy("bankSettings." + key, fields)
}

struct BankConnections: View {
  let session: FinanceSession
  @Environment(\.openURL) private var openURL
  @State private var picker = false
  @State private var activity = false
  @State private var selected = ""
  @State private var attempted = false
  @State private var confirm = false
  @State private var busy = false
  @State private var notice = ""
  @State private var keys = [String: String]()
  private let path = "/api/v1/finance/bank-connections"

  var body: some View {
    FinanceRead(session: session, load: load) { data, valid, reload in
      let rows = data["connections"].items
      let add = BankConsent.allows("add", row: .null, data: data)
      let execute: (String, String) -> Void = { action, id in
        let row = rows.first { $0.id == id } ?? .null
        if valid() && !busy && BankConsent.allows(action, row: row, data: data) {
          run(action, target: id, current: valid, reload: reload)
        }
      }
      FinanceScreen(refresh: { if !busy { reload() } }, content: {
        FinanceSettingsTabs(session: session, section: "banks", current: valid)
        if !notice.isEmpty { NessieNotice(connectionCopy(notice)).nessiePageMargin() }
        if busy { NessieSpinner(cashCopy("loading")) }
        if picker && add {
          BankPicker(session: session, select: { execute("add", $0) }, cancel: { picker = false })
        } else if let row = rows.first(where: { $0.id == selected }) {
          detail(row, data: data, execute: execute)
        } else {
          list(data, rows: rows, add: add)
        }
        NessieButton(financeCopy("common.helpRail.guide")) {
          if let url = URL(string: "https://nessie.works/docs/clients#finance-bank-reconciliation") { openURL(url) }
        }.nessiePageMargin()
      })
      .disabled(busy)
      .onChange(of: selected) { _, _ in activity = false }
      .onAppear {
        guard !attempted, let id = session.route.recordID else { return }
        attempted = true
        if rows.contains(where: { $0.id == id && $0["own"].yes }) {
          selected = id
          execute("finish", id)
        }
      }
    }
  }

  private func load() async throws -> ChatValue {
    let data = try await session.scoped("bank-connections")
    guard case .array = data["providers"], case .array = data["connections"],
      data["connections"].items.allSatisfy({ UUID(uuidString: $0.id) != nil }) else {
      throw URLError(.badServerResponse)
    }
    return data
  }

  private func list(_ data: ChatValue, rows: [ChatValue], add: Bool) -> some View {
    NessieSection(connectionCopy("tabs.banks")) {
      NessieNotice(connectionCopy("intro"))
      if add {
        let first = !rows.contains { ["connected", "disconnecting"].contains($0["status"].text) }
        NessieButton(connectionCopy(first ? "first" : "add"), variant: .primary, fullWidth: true) {
          notice = ""
          picker = true
        }
      } else if !data["providers"].items.contains(where: { $0.id == "finapi" }) {
        NessieNotice(connectionCopy("unavailable"))
      }
      if rows.isEmpty { NessieNotice(connectionCopy("empty")) }
      ForEach(rows, id: \.id) { row in
        let state = connectionCopy("status." + row["status"].text)
        let suffix = row["environment"].text == "sandbox" ? " · " + connectionCopy("sandbox") : ""
        NessieListRow(name(row), subtitle: state + suffix, accessory: .chevron) {
          selected = row.id
          confirm = false
          notice = ""
        }
      }
    }
  }

  private func name(_ row: ChatValue) -> String {
    row["institution"] == .null ? connectionCopy("bank") : row["institution"].text
  }

  @ViewBuilder private func detail(_ row: ChatValue, data: ChatValue,
                                   execute: @escaping (String, String) -> Void) -> some View {
    NessieSection(name(row)) {
      NessieValueRow(connectionCopy("state"), value: connectionCopy("status." + row["status"].text))
      if row["environment"].text == "sandbox" { NessieNotice(connectionCopy("sandbox")) }
      if row["refreshedAt"] != .null {
        NessieNotice(connectionCopy("asOf", ["date": financeInstant(row["refreshedAt"].text)]))
      }
      let labels = ["start": "resume", "finish": "check", "refresh": "refresh"]
      ForEach(["start", "finish", "refresh"], id: \.self) { action in
        if BankConsent.allows(action, row: row, data: data) {
          NessieButton(connectionCopy(labels[action] ?? action)) { execute(action, row.id) }
        }
      }
      if BankConsent.allows("disconnect", row: row, data: data) {
        if confirm { NessieNotice(connectionCopy("confirm"), tone: .warning) }
        NessieButton(connectionCopy("disconnect")) {
          if confirm { execute("disconnect", row.id) } else { confirm = true }
        }
      }
      NessieButton(financeCopy("cancel")) {
        if confirm { confirm = false } else { selected = ""; notice = "" }
      }
    }
    if row["snapshot"] != .null { snapshot(row["snapshot"]) }
  }

  @ViewBuilder private func snapshot(_ data: ChatValue) -> some View {
    let accounts = data["accounts"].items
    NessieSection(connectionCopy("accounts")) {
      ForEach(accounts.indices, id: \.self) { index in
        let row = accounts[index]
        let suffix = row["mask"] == .null ? "" : " ··" + row["mask"].text
        NessieValueRow(row["name"].text + suffix, value: money(row, key: "current"))
      }
    }
    let rows = data["transactions"].items
    NessieSection {
      NessieDisclosure(connectionCopy("activity"), isExpanded: $activity) {
        if !data["transactionsReady"].yes { NessieNotice(connectionCopy("preparing")) } else {
          if rows.isEmpty { NessieNotice(connectionCopy("noActivity")) }
          ForEach(rows.indices, id: \.self) { index in
            let row = rows[index]
            let parts = [financeDate(row["date"].text), row["account"].text, money(row, key: "amount")]
            let pending = row["pending"].yes ? " · " + connectionCopy("pendingPayment") : ""
            NessieListRow(row["description"].text, subtitle: parts.joined(separator: " · ") + pending)
          }
        }
      }
    }
  }

  private func money(_ row: ChatValue, key: String) -> String {
    let amount = row[key].text
    return amount.isEmpty ? "—" : [amount, row["currency"].text].filter { !$0.isEmpty }.joined(separator: " ")
  }

  private func run(_ action: String, target: String, current: @escaping () -> Bool, reload: @escaping () -> Void) {
    busy = true
    notice = ""
    Task {
      defer { busy = false; reload() }
      do {
        guard current() else { return }
        if action == "start" || action == "add" {
          let id = action == "add" ? keys[target] ?? UUID().uuidString.lowercased() : target
          var request = ["id": id, "provider": "finapi"]
          if action == "add" {
            keys[target] = id
            request["bankId"] = target
          }
          let data = try await session.api.get(session.booked(path), "POST", request)
          guard current(), data.id == id, let link = BankConsent.link(data["url"].text) else {
            throw URLError(.badServerResponse)
          }
          let opened: Bool = await withCheckedContinuation { result in
            openURL(link) { result.resume(returning: $0) }
          }
          guard opened else { throw URLError(.cannotConnectToHost) }
          keys[target] = nil
          picker = false
          selected = id
        } else {
          let status = try await send(action, id: target)
          if action == "finish" && status == "pending" { notice = "waiting" }
          if action == "finish" && status == "connected" && current() { _ = try await send("refresh", id: target) }
          if action == "disconnect" { selected = ""; confirm = false }
        }
      } catch { notice = "retry" }
    }
  }

  private func send(_ action: String, id: String) async throws -> String {
    guard UUID(uuidString: id) != nil else { throw URLError(.badURL) }
    let data = try await session.api.get(path + "/" + id + "/" + action, "POST", [:])
    guard data.id == id, ["pending", "connected", "disconnected"].contains(data["status"].text) else {
      throw URLError(.badServerResponse)
    }
    return data["status"].text
  }
}
