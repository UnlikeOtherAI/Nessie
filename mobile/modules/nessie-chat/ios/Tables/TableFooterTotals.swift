import NessieUI
import SwiftUI

/// The totals under the list of records (`GridFooter.tsx` on the web). In the grid each one stands
/// under its own column instead.
struct TableFooterTotals: View {
  @ObservedObject var model: TablePageModel
  @ObservedObject var layout: TableLayoutModel
  let client: TablesClient
  let tableID: String
  let failed: (String) -> Void

  @State private var choosing = false

  var body: some View {
    let totals = layout.totals(model)
    NessieSection(title(totals)) {
      ForEach(totals, id: \.field.key) { total in
        NessieListRow(
          total.field.name, subtitle: TableLayoutModel.choiceName(total.field.type, total.summary),
          meta: layout.text(total)
        ) { choosing = true }
      }
      NessieListRow(tablesText("footer.addTotal"), leading: .icon(.plus, tone: .neutral)) { choosing = true }
    }
    .nessieSheet(tablesText("footer.addTotal"), isPresented: $choosing, size: .large) { choiceFields }
  }

  private func title(_ totals: [TableLayoutModel.Total]) -> String? {
    guard !totals.isEmpty, let total = model.total else { return nil }
    return tablesCount("footer.of", total, ["formatted": tableCount(total)])
  }

  private var choiceFields: some View {
    let footer = layout.layout(model).footer
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      ForEach(layout.columns(model), id: \.key) { field in
        NessieFormField(field.name) {
          NessieSelect(
            tablesText("footer.menu", ["name": field.name]),
            selection: Binding<String?>(
              get: { footer[field.key] ?? "none" },
              set: { summary in Task { await choose(field.key, summary ?? "none") } }),
            options: TableLayoutModel.choices(field.type).map {
              NessieOption($0, TableLayoutModel.choiceName(field.type, $0))
            })
        }
      }
    }
    .nessiePageMargin()
  }

  private func choose(_ column: String, _ summary: String) async {
    let refusal = await layout.choose(column, summary, page: model, client: client, tableID: tableID)
    guard let refusal else { return }
    choosing = false
    failed(refusal)
  }
}
