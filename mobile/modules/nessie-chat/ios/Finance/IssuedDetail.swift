import NessieUI
import SwiftUI

struct IssuedDetail: View {
  let read: IssuedRead
  let data: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  @State private var check = 0
  private var session: FinanceSession { read.session }
  private var books: FinanceBooks { read.books }
  private var record: ChatValue { data["document"] }
  private var value: ChatValue { record["value"] }
  private var kind: String { read.route.kind }
  private var point: ChatValue { data["coverage"]["point"] }
  private var cutoff: String { IssuedAddress.boundaryKeys.map { point[$0].text }.joined(separator: "/") }

  var body: some View {
    NessieSection(documentCopy(kind + ".title", ["number": value["number"].text])) {
      DocumentCoverage(point: point)
      NessieValueRow(documentCopy("documentDate"), value: financeDate(value["issueDate"].text))
      if kind == "invoice" {
        let date = record["dueDate"].text
        NessieValueRow(documentCopy("dueDate"), value: date.isEmpty ? documentCopy("missingDate") : financeDate(date))
      }
    }
    if kind == "credit" {
      NessieSection(documentCopy("credit.correction")) {
        NessieNotice(value["reason"].text)
        if books.allows("invoice") {
          NessieButton(documentCopy("credit.original")) {
            let invoice = "/finance/live/invoices/" + value["originalInvoiceId"].text
            if current() { session.open(books.entities.path(financePath(invoice, issuedBounds(point)))) }
          }
        }
      }
    }
    IssuedEvidence(value: value)
    if kind == "credit" && read.route.live {
      SettlementWorkspace(session: session, books: books, current: current) { book, valid, journal in
        SettlementDetail(source: PaymentSource(book: book, id: value.id, credit: value),
                         journal: journal, current: valid)
      }
    } else { amounts.id(cutoff) }
    if read.route.live {
      DebtProposals(read: read, value: value, current: current, refresh: refresh)
    }
    if kind == "invoice" {
      let firstDay = String(record["event"]["effectiveAt"].text.prefix(10))
      DisputeSection(owner: InvoiceDisputes(read: read, invoice: value, firstDay: firstDay), current: current)
      let source = CommercialSource(session: session, books: books, record: value, credit: true)
      CommercialDoorway(source: source, current: current, refresh: refresh)
    }
    let artifact = FinanceArtifact(ledger: books.ledger, kind: kind, documentID: value.id, format: "pdf")
    FinanceDownload(session: session, title: documentCopy("artifacts.pdf"), name: value["number"].text + ".pdf",
                    path: "", current: current, artifact: artifact)
    NessieNotice(documentCopy("artifacts.note")).nessiePageMargin()
    NessieSection(documentCopy("recovery.title")) {
      NessieButton(documentCopy("recovery.check")) { if current() { check += 1 } }
      if check > 0 {
        let load = { try await read.receipt(value, point: point) }
        FinanceRead(session: session, failureKey: issuedFailure, load: load) { result, _, _ in
          NessieNotice(documentCopy(result ? "recovery.committed" : "recovery.unknown"))
        }.id(cutoff + "/" + String(check))
      }
      NessieNotice(documentCopy("recovery.readOnly"))
    }
  }

  private var amounts: some View {
    NessieSection(documentCopy(kind + ".balance")) {
      let load = { try await read.amounts(value, point: point) }
      FinanceRead(session: session, failureKey: issuedFailure, load: load) { result, _, _ in
        if kind == "invoice" {
          NessieValueRow(documentCopy("invoice.payments"), value: financeAmount(result["activePayments"]))
          NessieValueRow(documentCopy("invoice.credits"), value: financeAmount(result["activeCredits"]))
          NessieValueRow(documentCopy("invoice.due"), value: financeAmount(result["outstanding"]))
        } else {
          NessieValueRow(documentCopy("credit.allocated"), value: financeAmount(result["activeAllocated"]))
          NessieValueRow(documentCopy("credit.refunds"), value: financeAmount(result["recordedRefunds"]))
          NessieValueRow(documentCopy("credit.available"), value: financeAmount(result["available"]))
        }
      }
      NessieNotice(documentCopy(kind + ".balanceNote"))
    }
  }
}

private struct IssuedEvidence: View {
  let value: ChatValue
  private var content: ChatValue { value["content"] }
  private var calc: ChatValue { value["calculation"] }

  var body: some View {
    NessieSection(documentCopy("commercial")) {
      NessieNotice(documentCopy("historical"))
      NessieValueRow(documentCopy("issuer"), value: issuerDetails(value["issuerConfiguration"]["business"]))
      NessieValueRow(documentCopy("customer"), value: buyerDetails(content["billTo"]["commercial"]))
      if content["payer"]["commercial"] != .null {
        let name = content.atField("payer.commercial.legalName.value").text
        NessieValueRow(documentCopy("documentPayer"), value: name.isEmpty ? documentCopy("missingName") : name)
        NessieNotice(documentCopy("payerNote"))
      }
      if value["association"]["client"] != value["economicDebtor"] {
        NessieNotice(documentCopy("associationChanged"))
      }
    }
    NessieSection(documentCopy("lines")) {
      if value["kind"].text == "credit" { NessieNotice(documentCopy("credit.lineNote")) }
      let lines = calc["lines"].items
      ForEach(lines.indices, id: \.self) { index in line(lines[index]) }
      ForEach(["netAmount", "taxAmount", "grossAmount"], id: \.self) { field in
        NessieValueRow(documentCopy("totals." + field), value: money(calc[field].text))
      }
      if !content["terms"]["value"].text.isEmpty { NessieNotice(content["terms"]["value"].text) }
    }
  }

  @ViewBuilder private func line(_ row: ChatValue) -> some View {
    let input = content["lines"].items.first { $0["lineId"] == row["lineId"] }
    let name = input?["description"]["value"].text ?? ""
    let taxes = row["taxComponents"].items.map { money($0["amount"].text) }
    NessieValueRow(documentCopy("description"), value: name.isEmpty ? documentCopy("missingDescription") : name)
    NessieValueRow(documentCopy("net"), value: money(row["netAmount"].text))
    NessieValueRow(documentCopy("tax"), value: taxes.isEmpty ? documentCopy("noTax") : taxes.joined(separator: "\n"))
    NessieValueRow(documentCopy(value["kind"].text + ".gross"), value: money(row["grossAmount"].text))
  }

  private func money(_ text: String) -> String { financeAmount(calc, amount: text) }

  private func address(_ value: ChatValue, wrapped: Bool) -> String {
    let parts = value["lines"].items + ["locality", "region", "postalCode", "countryCode"].map { value[$0] }
    return parts.map { wrapped ? $0["value"].text : $0.text }.filter { !$0.isEmpty }.joined(separator: ", ")
  }

  private func issuerDetails(_ row: ChatValue) -> String {
    let name = row["legalName"].text
    let numbers = row["registrations"].items + row["taxRegistrations"].items
    let lines = [name.isEmpty ? documentCopy("missingName") : name, address(row["postalAddress"], wrapped: false)]
      + numbers.map { $0["scheme"].text + " · " + $0["value"].text }
    return lines.filter { !$0.isEmpty }.joined(separator: "\n")
  }

  private func buyerDetails(_ row: ChatValue) -> String {
    let name = row["legalName"]["value"].text
    var lines = [name.isEmpty ? documentCopy("missingName") : name, address(row["address"], wrapped: true)]
    for key in ["registration", "taxIdentifier"] where !row[key]["value"].text.isEmpty {
      lines.append(documentCopy(key, ["value": row[key]["value"].text]))
    }
    return lines.filter { !$0.isEmpty }.joined(separator: "\n")
  }
}
