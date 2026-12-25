import NessieUI
import SwiftUI

struct IssuerProposals: View {
  let read: IssuerRead
  let current: () -> Bool
  let refresh: () -> Void
  private var session: FinanceSession { read.session }
  private let configure = "finance.native.issuer.configure"

  var body: some View {
    let target = session.route.params["proposal"]?.lowercased()
    FinanceProposalFeed(session: session, path: "native/issuer/proposals", title: issuerCopy("title"),
                        target: target, current: current, refresh: refresh, accepts: accepts,
                        canApprove: { read.admin && ($0["operation"].text == configure || read.reference != .null) },
                        label: { issuerCopy($0["operation"].text == configure ? "save" : "createSeries") },
                        open: { id in
      let path = financePath("/admin/finance", ["section": "issuer", "proposal": id])
      if current() { session.open(read.books.entities.path(path)) }
    }, refusal: { _ in issuerCopy("unavailable") }, review: { row, _ in
      let review = row["review"]
      let command = review["command"]
      if row["operation"].text == configure {
        details(IssuerForm.fields(command))
      } else {
        value("legalName", review["issuerName"].text)
        value("kind", issuerOption("kind", command["kind"].text))
        let prefix = command["prefix"].text
        value("prefix", prefix.isEmpty ? issuerCopy("noPrefix") : prefix)
        value("firstNumber", command["firstNumber"].text)
      }
    })
  }

  private func accepts(_ row: ChatValue) -> Bool {
    let operation = row["operation"].text
    let review = row["review"]
    let command = review["command"]
    let ref = operation == configure ? command.atField("configuration.reference") : command["issuer"]
    guard FinanceTeamRead(session: session).selected(ref), UUID(uuidString: ref["issuerId"].text) != nil,
      UUID(uuidString: command["ledgerId"].text) != nil, UUID(uuidString: command["key"].text) != nil,
      command["contractVersion"].count == 1 else { return false }
    if operation == configure {
      let hash = review["previousVersionHash"]
      return (hash == .null || hash.text.count == 64) && command["configuration"]["business"] != .null
        && ref["configurationVersion"].count == command["expectedConfigurationVersion"].count + 1
    }
    return operation == "finance.native.series.create" && UUID(uuidString: command["seriesId"].text) != nil
      && review["issuerConfigurationHash"].text.count == 64 && IssuerForm.seriesErrors(command).isEmpty
  }

  private func value(_ key: String, _ text: String) -> some View {
    NessieValueRow(issuerLabel(key), value: text.isEmpty ? issuerCopy("missing") : text)
  }

  @ViewBuilder private func details(_ fields: ChatValue) -> some View {
    let plain = ["legalName", "tradingName", "address1", "address2", "address3", "address4",
                 "locality", "region", "postalCode", "vatFrom", "vatUntil", "contact", "ukFrom", "ukUntil"]
    let choices = ["addressCountry", "country", "currency", "rules", "legalForm", "establishedCountry",
                   "territory", "regime", "vatStatus", "vatEnd", "ukMethod", "ukEnd",
                   "enterpriseSizeTier", "ukVatFxMethod"]
    ForEach(plain + Array(IssuerForm.disclosures.dropFirst()) + IssuerForm.payment, id: \.self) { key in
      if !fields[key].text.isEmpty || key == "legalName" { value(key, fields[key].text) }
    }
    ForEach(choices, id: \.self) { key in
      if !fields[key].text.isEmpty { value(key, issuerOption(key, fields[key].text)) }
    }
    ForEach(["registrations", "taxRegistrations"], id: \.self) { key in
      let numbers = fields[key].items.map { $0["scheme"].text + " " + $0["value"].text }
      value(key, numbers.joined(separator: ", "))
    }
  }
}
