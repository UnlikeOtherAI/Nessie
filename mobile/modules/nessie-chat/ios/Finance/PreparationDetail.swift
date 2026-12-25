import NessieUI
import SwiftUI

struct PreparationDetail: View {
  let session: FinanceSession
  let books: FinanceBooks
  let document: NumberedDocument
  let current: () -> Bool
  let refresh: () -> Void
  @State private var selected = ""
  @State private var confirming = ChatValue.null
  @State private var busy = false
  @State private var failed = false
  private var canManage: Bool { !document.issued && books.allows(document.kind, "create") }
  private var candidates: [ChatValue] { canManage ? document.records.filter { document.candidate($0) != nil } : [] }

  var body: some View {
    let data = document.detail
    let artifact = FinanceArtifact(ledger: document.ledger, kind: document.kind, documentID: document.id, format: "pdf")
    NessieSection(preparationCopy("detailTitle", ["number": document.number])) {
      NessieNotice(preparationCopy("lifecycle." + document.state["lifecycle"].text))
      NessieValueRow(commercialCopy("fields.issueDate"), value: financeDate(data["issueDate"].text))
      if document.issued {
        NessieButton(preparationCopy("openIssued")) {
          let path = "/finance/live/" + document.kind + "s/" + document.id
          if current() { session.open(books.entities.path(path)) }
        }
      }
    }
    FinanceDownload(session: session, title: preparationCopy("downloadPdf"), name: document.number + ".pdf",
                    path: "", current: current, artifact: artifact, saved: refresh)
    DocumentProposals(session: session, books: books, kind: document.kind, subject: document.id,
                      current: current, refresh: refresh, eligible: document.issued ? [] : document.currentPDFs)
    if !document.files.isEmpty {
      DeliveryProposals(session: session, books: books, document: document, current: current, refresh: refresh)
    }
    if canManage && session.route.params["mailProposal"] == nil, let pdf = document.currentPDFs.last {
      PreparationDelivery(session: session, document: document, artifact: pdf, current: current, refresh: refresh)
        .id(pdf["artifactId"].text)
    }
    EvidenceProposals(session: session, books: books, document: document, current: current, refresh: refresh)
    if canManage && session.route.params["evidenceProposal"] == nil {
      PreparationEvidence(session: session, document: document, current: current, refresh: refresh)
    }
    history
    if canManage && session.route.params["proposal"] == nil { finalization }
  }

  @ViewBuilder private var history: some View {
    let rows = document.records + document.state["preparationRecords"].items
    if !rows.isEmpty {
      NessieSection(preparationCopy("recordedEvidence")) {
        ForEach(rows, id: \.id) { row in
          EvidenceSummary(statement: row["statement"])
          if candidates.count > 1 && document.candidate(row) != nil {
            NessieSwitchRow(preparationCopy("useObservation"), isOn: Binding(get: { selected == row.id }, set: {
              selected = $0 ? row.id : ""
              confirming = .null
            })).disabled(busy)
          }
        }
      }
    }
  }

  @ViewBuilder private var finalization: some View {
    let choice = candidates.count == 1 ? candidates.first : candidates.first { $0.id == selected }
    NessieSection {
      if failed {
        NessieNotice(preparationCopy("finalizeFailed"), tone: .warning)
        NessieButton(commercialCopy("checkOutcome"), action: refresh)
      } else if let choice, let intent = document.candidate(choice) {
        if confirming == intent {
          NessieNotice(preparationCopy("confirmDetails", ["number": document.number]))
          EvidenceSummary(statement: choice["statement"])
          NessieButton(preparationCopy("confirmIssue"), variant: .primary) { finalize(intent) }
          NessieButton(commercialCopy("back")) { confirming = .null }
        } else {
          NessieButton(preparationCopy("finalize"), variant: .primary) { confirming = intent }
        }
      } else if candidates.isEmpty {
        let missing = document.detail["issuingCountryCode"].text == "CZ"
          && document.state["responsibilities"]["status"].text != "recorded"
        NessieNotice(preparationCopy(missing ? "responsibilityRequired" : "finalizationRequired"))
      } else {
        NessieNotice(preparationCopy("useObservation"))
      }
    }.disabled(busy)
  }

  private func finalize(_ intent: ChatValue) {
    guard current(), canManage, !busy, confirming == intent else { return }
    busy = true
    Task {
      defer { busy = false; confirming = .null }
      do {
        try await document.commit(session, action: document.kind + ".issue", intent: intent,
                                  final: true, current: current)
        if current() { refresh() }
      } catch { failed = true }
    }
  }
}

struct EvidenceSummary: View {
  let statement: ChatValue

  var body: some View {
    switch statement["kind"].text {
    case "availability":
      let planned = statement["occurredAt"] == .null
      fact("method", preparationCopy("methods." + statement["method"].text))
      fact("outcome", preparationCopy("outcomes." + statement["outcome"].text))
      fact("destination", statement["recipient"]["destination"].text)
      fact(planned ? "plannedFor" : "occurredAt", statement[planned ? "plannedFor" : "occurredAt"].text)
      fact("statement", statement["observation"].text)
    case "responsibility":
      fact("role", preparationCopy("roles." + statement["role"].text))
      fact("statement", statement["statement"].text)
    case "retention":
      NessieValueRow(commercialCopy("fields.reason"),
                     value: preparationCopy("retentionReasons." + statement["reason"].text))
      fact("occurredAt", statement["occurredAt"].text)
      if statement["retainThrough"] != .null {
        NessieValueRow(commercialCopy("fields.retentionExtensionThrough"), value: statement["retainThrough"].text)
      }
      if statement["settlementPeriodEnd"] != .null {
        NessieValueRow(commercialCopy("fields.accountingPeriodEnd"), value: statement["settlementPeriodEnd"].text)
      }
      fact("statement", statement["explanation"].text)
    default: NessieNotice(preparationCopy("unavailable"))
    }
  }

  private func fact(_ key: String, _ text: String) -> some View {
    NessieValueRow(preparationCopy(key), value: text.isEmpty ? commercialCopy("notRecorded") : text)
  }
}
