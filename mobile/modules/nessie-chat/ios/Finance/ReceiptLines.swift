import NessieUI
import SwiftUI

private func lineText(_ key: String) -> String { cashCopy("receiptLines." + key) }

private struct ReceiptItem: Identifiable {
  let id = UUID()
  var name = ""
  var quantity = "1"
  var unitPrice = ""
  var treatment = "unknown"
  var basis = "exclusive"
  var rate = ""

  init(_ row: ChatValue = .null) {
    guard row != .null else { return }
    name = row["description"].text
    quantity = row["quantity"].text
    unitPrice = row["unitPrice"].text
    treatment = row["treatment"].text
    basis = row["priceBasis"].text == "inclusive" ? "inclusive" : "exclusive"
    rate = row["rate"].text
  }

  var typed: String { [name, quantity, unitPrice, treatment, basis, rate].joined(separator: "\u{1f}") }

  var command: [String: Any]? {
    let text = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (1...240).contains(text.utf16.count), let units = financeDecimal(quantity, scale: 6),
      units.prefix(while: { $0 != "." }).count <= 12, units.contains(where: { "123456789".contains($0) }),
      let price = financeDecimal(unitPrice, scale: 8) else { return nil }
    var result: [String: Any] = ["description": text, "quantity": units, "unitPrice": price,
                                "treatment": treatment, "priceBasis": "exclusive", "rate": NSNull()]
    if treatment == "standard" {
      guard let value = financeDecimal(rate, scale: 6),
        let number = Decimal(string: value, locale: Locale(identifier: "en_US_POSIX")), number > 0, number <= 100
      else { return nil }
      result["rate"] = value
      result["priceBasis"] = basis
    }
    return result
  }
}

struct ReceiptLineEditor: View {
  let session: FinanceSession
  let access: CashReceiptAccess
  let current: () -> Bool
  let refresh: () -> Void
  @State private var rows = [ReceiptItem]()
  @State private var loaded = false

  private var saved: [String] { access.row["lines"]["rows"].items.map { ReceiptItem($0).typed } }

  private var command: [String: Any]? {
    let lines = rows.compactMap(\.command)
    guard loaded, rows.count == lines.count, rows.count <= 25 else { return nil }
    var data = access.command("setReceiptLines")
    data["lines"] = lines
    return data
  }

  var body: some View {
    ForEach($rows) { $item in
      let id = item.id
      NessieSection(lineText("title")) {
        field(cashCopy("description"), $item.name)
        field(lineText("quantity"), $item.quantity)
        field(lineText("unitPriceLabel"), $item.unitPrice)
        let kinds = ["standard", "zero", "exempt", "reverse", "unknown"]
        NessieFormField(lineText("taxTreatment")) {
          NessieSelect(cashCopy("choose"), selection: $item.treatment, options: kinds.map {
            NessieOption($0, lineText("tax." + $0))
          })
        }
        if item.treatment == "standard" {
          field(lineText("rate"), $item.rate)
          NessieFormField(lineText("priceBasis")) {
            NessieSelect(cashCopy("choose"), selection: $item.basis, options: ["exclusive", "inclusive"].map {
              NessieOption($0, lineText("price." + $0))
            })
          }
        }
        NessieButton(lineText("remove")) { rows.removeAll { $0.id == id } }
      }
    }
    NessieButton(lineText("add")) { rows.append(ReceiptItem()) }.disabled(rows.count >= 25).nessiePageMargin()
    CashSave(session: session, title: financeCopy("common.save"), command: command, current: current) { _ in refresh() }
      .nessiePageMargin()
      .financeUnsaved(loaded && rows.map(\.typed) != saved)
      .onAppear {
        if !loaded {
          rows = access.row["lines"]["rows"].items.map(ReceiptItem.init)
          loaded = true
        }
      }
  }

  private func field(_ name: String, _ value: Binding<String>) -> some View {
    NessieFormField(name, isRequired: true) { NessieTextField(name, text: value) }
  }
}

struct ReceiptLines: View {
  let evidence: ChatValue
  let money: ChatValue

  var body: some View {
    let rows = evidence["rows"].items
    if !rows.isEmpty {
      NessieSection(lineText("title")) {
        ForEach(rows.indices, id: \.self) { index in
          let row = rows[index]
          let basis = row["priceBasis"].text == "inclusive" ? "inclusive" : "exclusive"
          let price = row["quantity"].text + " × " + row["unitPrice"].text + " · " + lineText("price." + basis)
          let tax = lineText("tax." + row["treatment"].text)
          let rate = row["rate"] == .null ? "" : " · " + row["rate"].text + "%"
          NessieListRow(row["description"].text, subtitle: price + " · " + tax + rate)
          NessieValueRow(cashCopy("net"), value: financeAmount(money, amount: row["netAmount"].text))
          if row["taxAmount"] != .null {
            NessieValueRow(cashCopy("vatAmount"), value: financeAmount(money, amount: row["taxAmount"].text))
          }
          NessieValueRow(cashCopy("amount"), value: financeAmount(money, amount: row["grossAmount"].text))
        }
        if evidence["total"] != .null {
          NessieValueRow(statementCopy("total"), value: financeAmount(money, amount: evidence["total"].text))
        }
      }
    }
  }
}
