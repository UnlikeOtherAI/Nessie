import NessieUI
import SwiftUI

struct CashLabels: View {
  let session: FinanceSession
  @State private var selected = ""
  @State private var group = ""

  var body: some View {
    FinanceRead(session: session, load: load) { data, current, refresh in
      FinanceScreen(refresh: { refresh() }, content: {
        FinanceSettingsTabs(session: session, section: "labels", current: current)
        let rows = data["labels"].items
        if data["write"].yes && !group.isEmpty {
          let row = rows.first { $0.id == selected }
          if selected.isEmpty || row != nil {
            CashLabelEdit(session: session, group: group, row: row, current: current,
                          cancel: reset, refresh: { reset(); refresh() })
          } else {
            NessieErrorState(cashLabel("labelConflict"), retry: { reset(); refresh() })
          }
        } else {
          ForEach(["category", "tag"], id: \.self) { kind in
            list(kind, rows: rows.filter { $0["group"].text == kind }, write: data["write"].yes, current: current)
          }
          if !rows.isEmpty && data["write"].yes {
            NessieNotice(cashLabel("archiveHelp")).nessiePageMargin()
          }
        }
      })
    }
  }

  private func reset() {
    group = ""
    selected = ""
  }

  private func load() async throws -> ChatValue {
    let data = try await session.scoped("cash/labels")
    guard case .flag = data["write"], case .array(let rows) = data["labels"],
      Set(rows.map(\.id)).count == rows.count, rows.allSatisfy({
        UUID(uuidString: $0.id) != nil && (1...Int(Int32.max)).contains($0["revision"].count)
      }) else { throw URLError(.badServerResponse) }
    return data
  }

  private func list(_ kind: String, rows: [ChatValue], write: Bool, current: @escaping () -> Bool) -> some View {
    let category = kind == "category"
    return NessieSection(cashLabel(category ? "categories" : "tags")) {
      if write {
        NessieListRow(cashLabel(category ? "addCategory" : "addTag"), accessory: .chevron) {
          if current() { group = kind }
        }
      }
      if rows.isEmpty { NessieNotice(cashLabel(category ? "noCategories" : "noTags")) }
      ForEach(rows, id: \.id) { row in
        let name = cashLabelName(row)
        NessieListRow(name, subtitle: category ? cashLabel(row["kind"].text) : nil, accessory: .chevron) {
          if current() {
            if write {
              group = kind
              selected = row.id
            } else { session.open("/finance/live/cash/transactions?" + kind + "Id=" + row.id) }
          }
        }
      }
    }
  }
}

private struct CashLabelEdit: View {
  let session: FinanceSession
  let group: String
  let row: ChatValue?
  let current: () -> Bool
  let cancel: () -> Void
  let refresh: () -> Void
  @State private var initial: ChatValue?
  @State private var name = ""
  @State private var kind = "expense"
  @State private var confirm = false
  @Environment(\.financeLeave) private var leave

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let row {
        NessieButton(cashLabel("viewTransactions", ["name": row["name"].text])) {
          let open = { if current() { session.open("/finance/live/cash/transactions?" + group + "Id=" + row.id) } }
          if let leave { leave.go(open) } else { open() }
        }
      }
      if initial != row {
        NessieNotice(cashLabel("labelConflict"), tone: .warning)
        NessieButton(cashLabel("reload"), action: refresh)
      } else if confirm, let row {
        let action = row["archived"].yes ? "restore" : "archive"
        NessieNotice(cashLabel("archiveHelp"))
        CashSave(session: session, title: cashLabel(action + "Named", ["name": row["name"].text]), path: "cash/labels",
                 command: ["action": action, "id": row.id, "expectedRevision": row["revision"].count],
                 current: current, saved: { _ in refresh() })
      } else {
        NessieFormField(cashCopy("name"), isRequired: true) {
          NessieTextField(cashCopy("name"), text: $name)
        }
        if !name.isEmpty && command == nil { NessieNotice(cashLabel("checkName"), tone: .warning) }
        if group == "category", row == nil {
          NessieFormField(cashLabel("kind"), isRequired: true) {
            NessieSelect(cashCopy("choose"), selection: $kind,
                         options: ["expense", "income", "transferFee"].map { NessieOption($0, cashLabel($0)) })
          }
        }
        CashSave(session: session, title: cashLabel("saveName"), path: "cash/labels", command: command,
                 current: current, saved: { _ in refresh() })
        if let row {
          NessieButton(cashLabel(row["archived"].yes ? "restore" : "archive")) { confirm = true }
        }
      }
      NessieButton(financeCopy("cancel"), action: cancel)
    }.nessiePageMargin()
    .financeUnsaved(initial != nil && (row.map { name != $0["name"].text } ?? (!name.isEmpty || kind != "expense")))
    .onAppear {
      initial = row
      name = row?["name"].text ?? ""
    }
  }

  private var command: [String: Any]? {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (1...100).contains(trimmed.utf16.count),
      trimmed.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
    if let row {
      return ["action": "rename", "id": row.id, "expectedRevision": row["revision"].count, "name": trimmed]
    }
    var result = ["action": "create", "name": trimmed, "group": group]
    if group == "category" { result["kind"] = kind }
    return result
  }
}
