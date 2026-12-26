import NessieUI
import SwiftUI

extension FinanceSession {
  func suggestReceipt(_ id: String, retry: Bool) async throws {
    guard active else { throw CancellationError() }
    _ = try await api.get(booked("/api/v1/finance/cash/receipts/" + id + "/category-suggestion"), "POST",
                          ["retry": retry, "allowImageProcessing": true])
  }
}

private func categoryText(_ key: String, _ args: [String: String] = [:]) -> String {
  financeCopy("cash.receiptCategory." + key, args)
}

struct ReceiptCategory: View {
  let session: FinanceSession
  let row: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  @State private var choice: String?
  @State private var busy = false
  @State private var failed = false

  var body: some View {
    FinanceRead(session: session, load: load) { data, valid, reload in
      let applied = data["applied"]
      let allowed = { valid() && current() }
      let suggestion = data["suggestion"]["current"].yes && applied == .null ? data["suggestion"] : ChatValue.null
      if data["split"].yes || data["editable"].yes || applied != .null || suggestion["category"] != .null {
        NessieSection(categoryText("title")) {
          if applied != .null {
            let suffix = applied["archived"].yes ? " · " + financeCopy("cashLabels.archived") : ""
            NessieValueRow(cashCopy("category"), value: applied["name"].text + suffix)
            if data["entryId"] == .null && data["editable"].yes { NessieNotice(categoryText("carried")) }
          }
          if data["split"].yes {
            NessieNotice(categoryText("split"))
          } else {
            if applied == .null {
              suggestionView(data, suggestion: suggestion, allowed: allowed, reload: reload)
            }
            if data["editable"].yes && data["write"].yes && !data["categories"].items.isEmpty {
              picker(data, allowed: allowed)
            }
          }
        }.disabled(busy).financeUnsaved(command(data) != nil)
      }
    }
  }

  private func load() async throws -> ChatValue {
    let data = try await session.scoped("cash/receipts/" + row.id + "/category")
    guard data["receiptId"].text == row.id, data["revision"] == row["revision"],
      case .array(let categories) = data["categories"], categories.allSatisfy({ UUID(uuidString: $0.id) != nil })
    else { throw URLError(.badServerResponse) }
    return data
  }

  @ViewBuilder private func picker(_ data: ChatValue, allowed: @escaping () -> Bool) -> some View {
    let applied = data["applied"]
    let original = applied["archived"].yes ? "" : applied.id
    let selection = Binding(get: { choice ?? original }, set: { choice = $0 })
    let blank = applied == .null ? cashCopy("choose") : financeCopy("cashLabels.uncategorized")
    let options = data["categories"].items.map { NessieOption($0.id, $0["name"].text) }
    NessieFormField(categoryText("choose")) {
      NessieSelect(blank, selection: selection, options: [NessieOption("", blank)] + options)
    }
    CashSave(session: session, title: categoryText("save"), command: command(data), current: allowed) { _ in refresh() }
  }

  private func command(_ data: ChatValue) -> [String: Any]? {
    guard let choice, choice != data["applied"].id, choice.isEmpty || data["categories"].items.contains(where: {
      $0.id == choice
    }) else { return nil }
    var fields = CashReceiptAccess(row: row).command("categoriseReceipt")
    if choice.isEmpty { fields["categoryId"] = NSNull() } else { fields["categoryId"] = choice }
    if data["entryId"] == .null { fields["entryId"] = NSNull() } else { fields["entryId"] = data["entryId"].text }
    return fields
  }

  @ViewBuilder private func suggestionView(_ data: ChatValue, suggestion: ChatValue,
                                           allowed: @escaping () -> Bool, reload: @escaping () -> Void) -> some View {
    let category = suggestion["category"]
    let state = suggestion["state"].text
    let blocked = data["blocked"].text
    let messages = ["no_categories": "noCategories", "manual_xml": "manualXml", "no_model": "noModel",
                    "model_cannot_read_images": "noPictures", "failed": "failed", "no_match": "noMatch",
                    "unreadable": "unreadable", "running": "reading"]
    if let key = messages[blocked.isEmpty ? state : blocked] { NessieNotice(categoryText(key)) }
    if blocked == "no_categories" && data["editable"].yes {
      NessieListRow(categoryText("addCategories"), accessory: .chevron) {
        if allowed() { session.open("/admin/finance?section=labels") }
      }
    }
    if category != .null {
      let args = ["category": category["name"].text]
      NessieListRow(categoryText("suggested", args), subtitle: suggestion["reason"].text)
      if data["editable"].yes && data["categories"].items.contains(where: { $0.id == category.id }) {
        NessieButton(categoryText("use", args)) { choice = category.id }
      }
    }
    let facts = suggestion["read"]
    if facts["money"] != .null && facts["money"] != row["money"] {
      NessieNotice(categoryText("amountDiffers", ["read": financeAmount(facts["money"]),
                                                  "entered": financeAmount(row["money"])]), tone: .warning)
    }
    if facts["date"] != .null && facts["date"] != row["date"] {
      NessieNotice(categoryText("dateDiffers", ["read": facts["date"].text, "entered": row["date"].text]),
                   tone: .warning)
    }
    if failed { NessieNotice(categoryText("failed")) }
    if data["editable"].yes && blocked.isEmpty && (state.isEmpty || state == "failed") {
      NessieNotice(categoryText("readNotice"))
      NessieButton(categoryText(state == "failed" ? "again" : "suggest")) {
        guard allowed() else { return }
        busy = true
        failed = false
        Task {
          defer { busy = false }
          do {
            try await session.suggestReceipt(row.id, retry: state == "failed")
            if allowed() { reload() }
          } catch { failed = true }
        }
      }
    }
  }
}
