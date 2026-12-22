import NessieUI
import SwiftUI

struct IssuerAppearance: View {
  let read: IssuerRead
  @ObservedObject var journal: IssuerJournal
  let errors: Set<String>
  let current: () -> Bool

  var body: some View {
    IssuerLogo(read: read, journal: journal, current: current)
    NessieSection(issuerCopy("appearance.layoutTitle")) {
      NessieNotice(issuerCopy("appearance.layoutHint"))
      IssuerFields(read: read, journal: journal, keys: [
        "template", "accentColor", "paperSize", "documentLocale", "logoPlacement", "logoSize"
      ] + IssuerForm.switches, errors: errors)
    }
    NessieSection(issuerCopy("appearance.paymentDetails")) {
      NessieNotice(issuerCopy("appearance.paymentHint"))
      IssuerFields(read: read, journal: journal, keys: IssuerForm.payment + ["defaultDueDays"] + IssuerForm.notes,
                   errors: errors)
    }
    if read.view {
      IssuerSample(read: read, model: journal.model, current: current)
    }
  }
}

extension IssuerForm {
  func sample() -> ChatValue {
    let code = invoiceCountries.first { $0.code == text("country") }?.code ?? "GB"
    let spec = invoiceCountries.first { $0.code == code }
    let treatment = text("vatStatus") == "non_registered" ? "non_registered_domestic" : "domestic_standard"
    var data: [String: ChatValue] = [
      "countryCode": .string(code), "format": .string("pdf"), "appearance": appearance(),
      "currency": .string(text("currency").isEmpty ? spec?.currency ?? "GBP" : text("currency")),
      "locale": .string(text("documentLocale").isEmpty ? spec?.locale ?? "en-GB" : text("documentLocale")),
      "taxTreatment": .string(treatment),
      "legalForm": .string(text("legalForm").isEmpty ? "eu_private_limited" : text("legalForm"))
    ]
    if !text("legalName").isEmpty { data["legalName"] = .string(text("legalName")) }
    if !text("contact").isEmpty { data["issuerContact"] = .string(text("contact")) }
    let lines = (1...4).map { text("address" + String($0)) }.filter { !$0.isEmpty }
    if !lines.isEmpty {
      var address = ["lines": ChatValue.array(lines.map(ChatValue.string)), "countryCode": .string(code)]
      for (key, field) in Self.address where !text(key).isEmpty { address[field] = .string(text(key)) }
      data["address"] = .object(address)
    }
    for key in ["registrations", "taxRegistrations"] {
      let rows = form[key].items.filter { !$0["scheme"].text.isEmpty && !$0["value"].text.isEmpty }
      if !rows.isEmpty { data[key] = .array(rows) }
    }
    return .object(data)
  }
}

private struct IssuerSample: View {
  let read: IssuerRead
  let model: IssuerForm
  let current: () -> Bool
  @State private var showing = false
  @State private var version = 0
  @State private var file: ReceiptSource?
  @State private var shared: CompanionFile?
  @State private var failed = false
  @State private var rendered = ChatValue.null
  @State private var temporary: CompanionFile?

  var body: some View {
    let sample = model.sample()
    let country = sample["countryCode"].text
    let title = issuerCopy("appearance.previewTitle")
    NessieSection(title) {
      NessieNotice(issuerCopy("appearance.previewMeta", [
        "paper": model.text("paperSize"), "country": issuerRegion(country)
      ]))
      if !showing {
        NessieButton(title) { showing = true }
      } else if failed {
        NessieErrorState(issuerCopy("appearance.previewFailed"), layout: .inline, retry: { version += 1 })
      } else if let file, rendered == sample {
        FinanceOriginalPreview(file: file).id(rendered)
        NessieButton(issuerCopy("appearance.downloadSamplePdf")) { share(file) }
      } else { NessieSpinner(issuerCopy("loading")) }
    }
    .task(id: [sample, .number(Double(version)), .flag(showing)]) {
      if showing { await render(sample) }
    }
    .sheet(item: $shared, onDismiss: cleanup) { CompanionShareSheet(url: $0.url) }
    .onDisappear(perform: cleanup)
  }

  private func render(_ sample: ChatValue) async {
    failed = false
    file = nil
    do {
      try await Task.sleep(for: .milliseconds(650))
      guard current(), model.errors.isEmpty else { throw URLError(.badURL) }
      let path = read.books.entities.path("/api/v1/finance/native/issuer/preview")
      let data = try await read.session.api.previewBytes(path, body: sample.documentData())
      guard current(), !Task.isCancelled else { return }
      let name = "sample-invoice-" + sample["countryCode"].text.lowercased() + ".pdf"
      let source = try ReceiptSource(name: name, data: data)
      guard source.mime == "application/pdf" else { throw URLError(.badServerResponse) }
      rendered = sample
      file = source
    } catch { if !Task.isCancelled { failed = true } }
  }

  private func share(_ source: ReceiptSource) {
    guard current() else { return }
    do {
      let file = try CompanionFile.destination(name: source.filename)
      temporary = file
      try source.bytes.write(to: file.url, options: .completeFileProtection)
      shared = file
    } catch { cleanup(); failed = true }
  }

  private func cleanup() {
    temporary?.remove()
    temporary = nil
  }
}
