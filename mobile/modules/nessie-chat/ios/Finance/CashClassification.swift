import NessieUI
import SwiftUI

func cashLabel(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("cashLabels." + key, values)
}

func cashLabelName(_ row: ChatValue) -> String {
  row["name"].text + (row["archived"].yes ? " · " + cashLabel("archived") : "")
}

struct CashClassification: View {
  let session: FinanceSession
  let id: String
  let allowed: () -> Bool
  @State private var history = false
  @State private var trail: [Int] = []
  @State private var editing = false
  @State private var saved = false
  private var path: String { "cash/transactions/" + id + "/classification" }

  var body: some View {
    FinanceRead(session: session, load: load) { data, current, refresh in
      if history {
        ForEach(data["history"].items, id: \.self) { row in
          facts(row, money: data["money"], labels: [], past: true)
        }
        NessieSection {
          if !trail.isEmpty { NessieListRow(cashLabel("newer"), accessory: .chevron) { trail.removeLast() } }
          if data["nextBefore"] != .null {
            NessieListRow(cashLabel("older"), accessory: .chevron) { trail.append(data["nextBefore"].count) }
          }
          NessieListRow(cashLabel("backToCurrent"), accessory: .chevron) { history = false; trail = [] }
        }
      } else if editing && data["write"].yes {
        CashClassificationEditor(session: session, data: data, path: path, current: { allowed() && current() },
                                 cancel: { editing = false }, saved: {
                                   saved = true
                                   editing = false
                                   refresh()
                                 })
      } else {
        facts(data["current"], money: data["money"], labels: data["labels"].items, past: false)
        if saved { NessieNotice(cashLabel("savedClassification"), tone: .success).nessiePageMargin() }
        NessieSection {
          if editable(data) {
            NessieListRow(cashLabel("edit"), accessory: .chevron) {
              if allowed() && current() { editing = true; saved = false }
            }
          }
          if !data["history"].items.isEmpty {
            NessieListRow(cashLabel("history"), accessory: .chevron) { history = true }
          }
          NessieListRow(financeCopy("bankSettings.tabs.labels"), accessory: .chevron) {
            if allowed() && current() { session.open("/admin/finance?section=labels") }
          }
        }
      }
    }.id(trail)
  }

  private func editable(_ data: ChatValue) -> Bool {
    let present = data["current"]
    let available = data["labels"].items.contains {
      !$0["archived"].yes && ($0["group"].text == "tag" || !data["transfer"].yes)
    }
    return data["write"].yes && (available || !present["splits"].items.isEmpty || !present["tags"].items.isEmpty)
  }

  private func facts(_ row: ChatValue, money: ChatValue, labels: [ChatValue], past: Bool) -> some View {
    func name(_ id: String, _ part: ChatValue) -> String {
      labels.first { $0.id == id }.map(cashLabelName) ?? part["name"].text
    }
    let stamp = workDate(row["savedAt"].text)?.formatted(
      Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
    return NessieSection(past ? stamp ?? row["savedAt"].text : cashLabel("classification")) {
      let splits = row["splits"].items
      if splits.isEmpty { NessieValueRow(cashLabel("category"), value: cashLabel("uncategorized")) }
      ForEach(splits, id: \.self) { part in
        NessieValueRow(name(part["categoryId"].text, part), value: financeAmount(money, amount: part["amount"].text))
      }
      let tags = row["tags"].items.map { name($0.id, $0) }.joined(separator: ", ")
      NessieValueRow(cashLabel("tags"), value: tags.isEmpty ? cashCopy("none") : tags)
      if past {
        let actor = row["actorName"].text
        NessieValueRow(cashLabel("actor"), value: actor.isEmpty ? cashLabel("actorUnavailable") : actor)
      }
    }
  }

  private func load() async throws -> ChatValue {
    let data = try await session.scoped(financePath(path, ["attribution": "names",
                                                          "before": trail.last.map(String.init) ?? ""]))
    guard data["entryId"].text == id, case .flag = data["write"], case .flag = data["transfer"],
      case .array(let rows) = data["labels"], case .array = data["history"],
      rows.allSatisfy({ UUID(uuidString: $0.id) != nil }),
      data["current"] == .null || (1...Int(Int32.max)).contains(data["current"]["revision"].count)
    else { throw URLError(.badServerResponse) }
    return data
  }
}

private struct CashClassificationEditor: View {
  let session: FinanceSession
  let data: ChatValue
  let path: String
  let current: () -> Bool
  let cancel: () -> Void
  let saved: () -> Void
  @State private var draft: CashAllocation?
  private var money: ChatValue { data["money"] }
  private var labels: [ChatValue] { data["labels"].items }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let draft = Binding($draft) {
        if draft.wrappedValue.revision == data["current"]["revision"].count {
          editor(draft)
        } else { NessieNotice(cashLabel("classificationConflict"), tone: .warning) }
      }
      NessieButton(financeCopy("cancel"), action: cancel)
    }.nessiePageMargin()
    .financeUnsaved(draft.map { $0 != CashAllocation(data["current"]) } ?? false)
    .onAppear {
      if draft == nil { draft = CashAllocation(data["current"]) }
    }
  }

  @ViewBuilder private func editor(_ draft: Binding<CashAllocation>) -> some View {
    let value = draft.wrappedValue
    let categories = labels.filter { $0["group"].text == "category" }
    let tags = labels.filter { $0["group"].text == "tag" }
    ForEach(draft.splits) { $part in
      let available = categories.filter {
        $0.id == part.category || (!$0["archived"].yes && !value.used.contains($0.id))
      }
      NessieFormField(cashLabel("category"), isRequired: true) {
        NessieSelect(cashCopy("choose"), selection: $part.category,
                     options: available.map { NessieOption($0.id, cashLabelName($0)) })
      }
      let amount = cashCopy("amount") + " · " + money["currency"].text
      NessieFormField(amount, isRequired: true) { NessieTextField(amount, text: $part.amount) }
      NessieButton(cashLabel("removeCategory")) {
        draft.wrappedValue.splits.removeAll { $0.id == part.id }
      }
    }
    if !data["transfer"].yes, value.splits.count < 20, !value.used.contains(""),
      categories.contains(where: { !$0["archived"].yes && !value.used.contains($0.id) }) {
      NessieButton(cashLabel(value.splits.isEmpty ? "assignCategory" : "addSplit")) {
        let amount = value.splits.isEmpty ? money["amount"].text : ""
        draft.wrappedValue.splits.append(CashPart(category: "", amount: amount))
      }
    }
    if value.splits.count > 1 { NessieNotice(cashLabel("splitHelp", ["total": financeAmount(money)])) }
    let free = tags.filter { !$0["archived"].yes && !value.tags.contains($0.id) }
    if value.tags.count < 30 && !free.isEmpty {
      NessieFormField(cashLabel("tags")) {
        NessieSelect(cashLabel("addTag"), selection: Binding(get: { "" }, set: {
          if !value.tags.contains($0) { draft.wrappedValue.tags.append($0) }
        }), options: free.map { NessieOption($0.id, cashLabelName($0)) })
      }
    }
    ForEach(tags.filter { value.tags.contains($0.id) }, id: \.id) { row in
      NessieButton(cashLabel("removeTagNamed", ["name": cashLabelName(row)])) {
        draft.wrappedValue.tags.removeAll { $0 == row.id }
      }
    }
    let command = value.command(data)
    if command == nil { NessieNotice(cashLabel("checkSplit"), tone: .warning) }
    CashSave(session: session, title: cashLabel("saveClassification"), path: path, command: command,
             current: current, saved: { _ in saved() })
  }
}
