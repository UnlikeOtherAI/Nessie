import NessieUI
import SwiftUI

struct CompliancePortal: View {
  let address: String
  let current: () -> Bool
  @Environment(\.openURL) private var openURL
  @State private var failed = false

  var body: some View {
    if let url = URL(string: address), url.scheme == "https", url.host != nil, url.user == nil, url.password == nil {
      NessieButton(complianceCopy("actions.openPortal")) {
        guard current() else { return }
        openURL(url) { failed = !$0 }
      }
      if failed { NessieNotice(complianceCopy("errors.fetchFailed"), tone: .warning) }
    }
  }
}

struct ComplianceCatalogue: View {
  let session: FinanceSession
  let current: () -> Bool
  @State private var country = ""
  @State private var showing = false
  @State private var expanded = Set<String>()

  var body: some View {
    let load = { try await ComplianceRead.catalogue(session) }
    FinanceRead(session: session, failureKey: complianceFailure, load: load) { rows, valid, _ in
      let filtered = rows.filter { country.isEmpty || $0["countryCode"].text == country }
      let all = complianceCopy("catalogue.allCountries", ["count": String(rows.count)])
      NessieSection {
        let name = country.isEmpty ? nil : filtered.first?["countryName"].text
        NessieDisclosure(financeCopy("financeHelp.terms.filters"), detail: name, isExpanded: $showing) {
          NessieFormField(complianceCopy("catalogue.countryFilter")) {
            NessieSelect(all, selection: $country, options: [NessieOption("", all)] + rows.map {
              NessieOption($0["countryCode"].text, $0["countryName"].text)
            })
          }
          NessieNotice(complianceCopy("catalogue.showingCount", ["count": String(filtered.count)]))
        }
      }
      ForEach(filtered.indices, id: \.self) { index in
        let row = filtered[index]
        let name = row["countryName"].text + " · " + row["currency"].text
        let code = row["countryCode"].text
        NessieSection {
          NessieDisclosure(name, isExpanded: Binding(get: { expanded.contains(code) }, set: { open in
            if open { expanded.insert(code) } else { expanded.remove(code) }
          })) {
            NessieValueRow(complianceCopy("fields.authority"), value: row["taxAuthority"].text)
            exports(row["exports"].items)
            registers(row["registers"].items, active: { current() && valid() })
          }
        }.id(code)
      }
    }.onChange(of: country) { _, code in if !code.isEmpty { expanded.insert(code) } }
  }

  @ViewBuilder private func exports(_ rows: [ChatValue]) -> some View {
    NessieNotice(complianceCopy("catalogue.exportsHeading"))
    ForEach(rows.indices, id: \.self) { index in
      let row = rows[index]
      NessieValueRow(row["title"].text, value: complianceCopy("categories." + row["category"].text))
      let format = complianceCopy("formats." + row["exportFormat"].text)
      let cadence = complianceCopy("cadences." + row["cadence"].text)
      NessieValueRow(row["authority"].text, value: format + " · " + row["exportDialect"].text)
      NessieValueRow(cadence, value: row["dueRuleSummary"].text)
    }
  }

  @ViewBuilder private func registers(_ rows: [ChatValue], active: @escaping () -> Bool) -> some View {
    NessieNotice(complianceCopy("catalogue.registersHeading"))
    ForEach(rows.indices, id: \.self) { index in
      let row = rows[index]
      let kind = complianceCopy("apiKinds." + row["apiKind"].text)
      let signals = row["publishedSignals"].items.map { complianceCopy("signals." + $0.text) }
      NessieValueRow(row["registerName"].text, value: kind)
      NessieNotice(row["lookupHelp"].text)
      NessieNotice(complianceCopy("catalogue.signals", ["signals": signals.joined(separator: ", ")]))
      let url = row["portalUrlTemplate"].text.replacingOccurrences(of: "{id}", with: "")
      CompliancePortal(address: url, current: active).id(url)
    }
  }
}
