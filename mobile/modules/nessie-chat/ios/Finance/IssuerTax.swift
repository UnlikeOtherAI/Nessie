import NessieUI
import SwiftUI

struct IssuerLaw {
  let code: String
  private let permission: String
  let rate: String
  let reduced: String
  let example: String
  let register: String
  let years: String
  let note: String
  let basis: String
  let deadline: String

  /// "eInvoicingPdfAllowed 2027-01-01" becomes a mandate on that day.
  var mandate: String {
    let terms = permission.split(separator: " ").map(String.init)
    let ended = terms.count > 1 && terms[1] <= DateFormatter.financeDay.string(from: Date())
    return ended ? "eInvoicingMandate" : terms[0]
  }

  init(_ fields: [String]) {
    code = fields[0]
    permission = fields[1]
    rate = fields[2]
    reduced = fields[3]
    example = fields[4]
    register = fields[5]
    years = fields[6]
    note = fields[7]
    basis = fields[8]
    deadline = fields[9]
  }
}

struct IssuerTax: View {
  let read: IssuerRead
  @ObservedObject var journal: IssuerJournal
  let errors: Set<String>
  private var code: String { journal.form["country"].text }

  private var rules: [String] {
    var keys = ["country", "currency", "establishedCountry", "territory", "rules", "regime"]
    if code == "FR" || !journal.form["enterpriseSizeTier"].text.isEmpty { keys.append("enterpriseSizeTier") }
    if code == "GB" || !journal.form["ukVatFxMethod"].text.isEmpty { keys.append("ukVatFxMethod") }
    return keys
  }

  var body: some View {
    if let law = issuerLaws.first(where: { $0.code == code }),
      let spec = invoiceCountries.first(where: { $0.code == code }) {
      guidance(law, spec)
    }
    NessieSection(issuerCopy("countryAndRules")) {
      NessieNotice(issuerCopy("countryHint"))
      IssuerFields(read: read, journal: journal, keys: rules, errors: errors)
      NessieNotice(issuerCopy("supportedBounds"))
    }
    NessieSection(issuerCopy("vat")) {
      NessieNotice(issuerCopy("datedHint"))
      let dated = journal.form["vatEnd"].text == "dated"
      let fields = ["vatStatus", "vatFrom", "vatEnd"] + (dated ? ["vatUntil"] : [])
      IssuerFields(read: read, journal: journal, keys: fields, errors: errors)
    }
    if code == "GB" || !journal.form["ukMethod"].text.isEmpty {
      NessieSection(issuerCopy("ukTaxPoint")) {
        NessieNotice(issuerCopy("ukHint"))
        IssuerFields(read: read, journal: journal, keys: ["ukMethod"], errors: errors)
        if !journal.form["ukMethod"].text.isEmpty {
          let dated = journal.form["ukEnd"].text == "dated"
          let fields = ["ukFrom", "ukEnd"] + (dated ? ["ukUntil"] : [])
          IssuerFields(read: read, journal: journal, keys: fields, errors: errors)
        }
        let basis = journal.state.atField("base.commercialProfile.ukTaxPointBasis")
        NessieNotice(issuerCopy(basis["evidenceReference"] == .null ? "evidenceMissing" : "evidenceRetained"))
      }
    }
  }

  private func guidance(_ law: IssuerLaw, _ spec: InvoiceCountry) -> some View {
    let title = issuerCopy("jurisdiction.title", ["country": issuerRegion(code), "code": code])
    let reduced = law.reduced.isEmpty ? issuerCopy("jurisdiction.none") : law.reduced
    return NessieSection(title) {
      NessieNotice(issuerCopy("jurisdiction." + law.mandate))
      NessieValueRow(issuerCopy("jurisdiction.currency"), value: spec.currency)
      NessieValueRow(issuerCopy("jurisdiction.standardVat"), value: law.rate + "%")
      NessieValueRow(issuerCopy("jurisdiction.reducedVat"), value: reduced)
      NessieValueRow(issuerCopy("jurisdiction.vatIdentifier"), value: law.example)
      NessieValueRow(issuerCopy("jurisdiction.register"), value: law.register)
      let years = issuerCopy("jurisdiction.retentionYears", ["years": law.years])
      NessieValueRow(issuerCopy("jurisdiction.retention"), value: years)
      NessieNotice(law.note)
      NessieNotice(issuerCopy("jurisdiction.legalBasis", [
        "vatAct": law.basis, "deadline": law.deadline, "fx": spec.rateSource
      ]))
    }
  }
}

struct IssuerSeries: View {
  let read: IssuerRead
  @ObservedObject var journal: IssuerJournal
  let errors: Set<String>

  var body: some View {
    NessieSection(issuerCopy("seriesTitle")) {
      NessieNotice(issuerCopy("seriesCoverage"))
      if read.setup.series.isEmpty { NessieEmptyState(issuerCopy("noSeries")) }
      ForEach(read.setup.series, id: \.id) { row in
        let kind = issuerOption("kind", row["kind"].text)
        let prefix = row["prefix"].text
        NessieValueRow(kind, value: prefix.isEmpty ? issuerCopy("noPrefix") : prefix)
        if read.setup.issuer.atField("configuration.issuingCountryCode").text == "BG" {
          let next = Int64(row["nextNumber"].text)
          let first = Int64(row["firstNumber"].text)
          if let next, let first, first > 0, next >= first {
            NessieValueRow(issuerCopy("seriesIssuedCount"), value: String(next - first))
          }
        } else { NessieValueRow(issuerCopy("nextNumber"), value: row["nextNumber"].text) }
      }
    }
    NessieSection(issuerCopy("createSeries")) {
      if read.reference == .null {
        NessieNotice(issuerCopy("configureFirst"))
      } else if !read.admin {
        NessieNotice(issuerCopy("seriesDenied"))
      } else {
        NessieNotice(issuerCopy("seriesHint"))
        IssuerFields(read: read, journal: journal, keys: ["kind", "prefix", "firstNumber"],
                     errors: errors, series: true)
      }
    }
  }
}
