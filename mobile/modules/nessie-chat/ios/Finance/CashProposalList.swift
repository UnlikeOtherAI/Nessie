import NessieUI
import SwiftUI

struct CashProposalList: View {
  let session: FinanceSession
  let area: String
  let open: (String) -> Void

  var body: some View {
    FinanceRead(session: session, load: load) { rows, current, _ in
      if !rows.isEmpty {
        NessieSection(financeCopy("cashEffects.approvals")) {
          ForEach(rows, id: \.id) { row in
            let command = row["review"]["command"]
            let label = command["action"].text == "account" ? command["name"].text : command["description"].text
            NessieListRow(cashCopy("action." + command["action"].text), subtitle: label, accessory: .chevron) {
              if current() { open("/finance/live/cash/" + area + "?proposal=" + row.id) }
            }
          }
        }
      }
    }
  }

  private func load() async throws -> [ChatValue] {
    let reader = FinanceTeamRead(session: session)
    let response: ChatValue
    do {
      response = try await reader.read("/api/v1/finance/cash/effect-proposals?kind=" + area, nil)
    } catch let error as ChatFailure where error.status == 403 {
      return []
    }
    let allowed = area == "accounts" ? ["account"] : ["entry", "transfer"]
    guard case .array(let rows) = response, Set(rows.map(\.id)).count == rows.count,
      rows.allSatisfy({ reader.selected($0) && UUID(uuidString: $0.id) != nil &&
        allowed.contains($0["review"]["command"]["action"].text) })
    else { throw URLError(.badServerResponse) }
    return rows
  }
}
