import NessieUI
import SwiftUI

struct FinanceJSONExport: View {
  let name: String
  let title: String
  let current: () -> Bool
  let bytes: () async throws -> Data
  @State private var shared: CompanionFile?
  @State private var temporary: CompanionFile?
  @State private var failed = false
  @State private var busy = false

  var body: some View {
    NessieButton(title) {
      guard current(), !busy else { return }
      busy = true
      failed = false
      Task {
        defer { busy = false }
        do {
          let data = try await bytes()
          guard current() else { return }
          let file = try CompanionFile.make(data, name: name)
          temporary = file
          shared = file
        } catch { failed = true }
      }
    }
    .disabled(busy)
    .sheet(item: $shared, onDismiss: cleanup) { file in CompanionShareSheet(url: file.url) }
    .onDisappear(perform: cleanup)
    if failed { NessieNotice(preparationCopy("downloadFailed"), tone: .warning) }
  }

  private func cleanup() {
    temporary?.remove()
    temporary = nil
  }
}

struct PreparationEvidence: View {
  let session: FinanceSession
  let document: NumberedDocument
  let current: () -> Bool
  let refresh: () -> Void
  var proposed: String?
  var signed: (ChatValue?) -> Void = { _ in }
  @State private var picking = false
  @State private var role = ""
  @State private var text = ""
  @State private var file: LegalEvidence?
  @State private var error = ""
  @State private var busy = false
  private var roles: [String] { proposed.map { [$0] } ?? document.missingRoles }
  private var selected: String { roles.contains(role) ? role : roles.first ?? "" }
  private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var canSign: Bool {
    document.detail["issuingCountryCode"].text == "CZ" && !selected.isEmpty
      && document.detail["responsibilityReference"] != .null
  }

  var body: some View {
    NessieSection(preparationCopy("addEvidence")) {
      if proposed == nil {
        if let artifact = document.currentPDFs.last {
          NessieNotice(preparationCopy("templateHint"), title: preparationCopy("templateTitle"))
          NessieNotice(preparationCopy("templateFields"))
          FinanceJSONExport(name: "availability-template.json", title: preparationCopy("downloadTemplate"),
                            current: current) { try document.template(artifact).documentData() }
        } else { NessieNotice(preparationCopy("artifactRequired")) }
      }
      if canSign { declaration }
      if proposed == nil || canSign {
        if picking {
          FinanceEvidencePicker(session: session, allowed: current, link: choose)
          NessieButton(commercialCopy("close")) { picking = false }
        } else {
          NessieButton(financeCopy("evidence.chooseFile")) {
            signed(nil)
            file = nil
            error = ""
            picking = true
          }.disabled(proposed != nil && !(1...2000).contains(words.utf16.count))
        }
      }
      if let file {
        NessieNotice(preparationCopy("reviewFile", ["name": file.filename]))
        EvidenceSummary(statement: file.statement)
        if proposed == nil {
          NessieButton(preparationCopy("recordEvidence"), variant: .primary) { record(file) }
        }
      }
      if !error.isEmpty { NessieNotice(preparationCopy(error), tone: .warning) }
    }
    .disabled(busy)
    .financeUnsaved(!text.isEmpty || file != nil)
    .onChange(of: text) { _, _ in signed(nil); file = nil }
    .onChange(of: role) { _, _ in signed(nil); file = nil }
    .onDisappear { signed(nil) }
  }

  @ViewBuilder private var declaration: some View {
    NessieNotice(preparationCopy("declarationHint"), title: preparationCopy("responsibilityTitle"))
    NessieFormField(preparationCopy("role"), isRequired: true) {
      NessieSelect(commercialCopy("choose"), selection: Binding(get: { selected }, set: { role = $0 }),
                   options: roles.map { NessieOption($0, preparationCopy("roles." + $0)) })
    }
    NessieTextArea(preparationCopy("statement"), text: $text)
    FinanceJSONExport(name: "responsibility-statement.json", title: preparationCopy("downloadDeclaration"),
                      current: current) {
      try document.declaration(selected, text: words).documentData()
    }.disabled(!(1...2000).contains(words.utf16.count))
  }

  private func choose(_ ticket: String, _ row: ChatValue) async throws {
    do {
      let evidence = try await LegalEvidence.read(session, document: document, ticket: ticket, file: row,
                                                  signed: proposed != nil)
      guard current(), picking else { return }
      if let proposed {
        guard evidence.statement == document.declaration(proposed, text: words)
        else { throw DraftStateError("mismatch") }
        signed(.object(["text": .string(words), "source": evidence.source]))
      }
      file = evidence
      picking = false
      error = ""
    } catch { self.error = "invalidFile" }
  }

  private func record(_ selected: LegalEvidence) {
    guard !busy, current(), proposed == nil else { return }
    busy = true
    error = ""
    Task {
      defer { busy = false }
      do {
        try await document.record(selected, session: session, current: current)
        if current() { refresh() }
      } catch { self.error = "recordFailed" }
    }
  }
}

struct EvidenceProposals: View {
  let session: FinanceSession
  let books: FinanceBooks
  let document: NumberedDocument
  let current: () -> Bool
  let refresh: () -> Void
  @State private var declaration: ChatValue?
  @State private var intent = ""
  private var canManage: Bool { books.allows(document.kind, "create") }

  var body: some View {
    let query = ["kind": document.kind, "documentId": document.id]
    let path = financePath("native/document-evidence-proposals", query)
    let target = session.route.params["evidenceProposal"]?.lowercased()
    FinanceProposalFeed(session: session, path: path, title: preparationCopy("addEvidence"), target: target,
                        current: current, refresh: refresh, accepts: accepts, canApprove: { row in
      canManage && (row["review"]["statement"] != .null || payload(row) != nil)
    }, label: { row in
      let subject = row["review"]["subject"].text
      let key = subject == "availability" ? "observationTitle"
        : subject == "retention" ? "retention" : "responsibilityTitle"
      return preparationCopy(key)
    }, open: { id in
      session.open(books.entities.path(financePath(session.route.path, ["evidenceProposal": id])))
    }, declaration: payload, refusal: { _ in preparationCopy("unavailable") }, review: { row, valid in
      let review = row["review"]
      let evidence = review["evidence"]
      NessieSection(review["documentNumber"].text) {
        if review["statement"] != .null { EvidenceSummary(statement: review["statement"]) }
        if evidence["source"]["kind"].text == "ticket" {
          FinanceJSONExport(name: "evidence.json", title: preparationCopy("downloadOriginal"), current: valid) {
            try await LegalEvidence.original(session, source: evidence)
          }
        }
      }
      if canManage && row["status"].text == "pending" && !review["role"].text.isEmpty {
        PreparationEvidence(session: session, document: document, current: valid, refresh: refresh,
                            proposed: review["role"].text, signed: { input in
          intent = row["intentHash"].text
          declaration = input
        }).id(row["intentHash"].text)
      }
    })
  }

  private func accepts(_ row: ChatValue) -> Bool {
    let review = row["review"]
    let subject = review["subject"].text
    let suffix = subject == "retention" ? ".extend" : ".record"
    return ["availability", "responsibility", "retention"].contains(subject)
      && row["operation"].text == "finance.native." + document.kind + "." + subject + suffix
      && review["ledgerId"].text == document.ledger && review["target"] == document.target
      && review["documentNumber"].text == document.number
  }

  private func payload(_ row: ChatValue) -> ChatValue? {
    guard intent == row["intentHash"].text, row["review"]["statement"] == .null,
      !row["review"]["role"].text.isEmpty else { return nil }
    return declaration
  }
}
