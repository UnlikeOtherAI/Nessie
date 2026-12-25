import NessieUI
import SwiftUI

func deliveryCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("financeNativeDelivery." + key, values)
}

struct PreparationDelivery: View {
  let session: FinanceSession
  let document: NumberedDocument
  let artifact: ChatValue
  let current: () -> Bool
  let refresh: () -> Void
  @State private var showing = false
  @State private var sender = ""
  @State private var message: String?
  @State private var reviewed = ChatValue.null
  @State private var busy = false
  @State private var failed = false

  private var path: String { "/api/v1/finance/native/preparations/" + document.id + "/email" }
  private var query: [String: String] { ["ledgerId": document.ledger, "documentKind": document.kind] }
  private var address: String {
    financePath(path, query.merging(["artifactId": artifact["artifactId"].text]) { _, new in new })
  }
  private var text: String { message ?? deliveryCopy("defaultBody", ["number": document.number]) }

  var body: some View {
    if showing {
      FinanceRead(session: session, load: read) { status, valid, reload in
        NessieSection(deliveryCopy("title")) {
          content(status, valid: { current() && valid() }, reload: reload)
        }.disabled(busy)
          .financeUnsaved(status["attempt"] == .null
            && (!sender.isEmpty || text != deliveryCopy("defaultBody", ["number": document.number])))
      }
      NessieButton(deliveryCopy("close")) { showing = false; reviewed = .null }.disabled(busy).nessiePageMargin()
    } else {
      NessieButton(deliveryCopy("open")) { if current() { showing = true } }.nessiePageMargin()
    }
  }

  @ViewBuilder private func content(_ status: ChatValue, valid: @escaping () -> Bool, reload: @escaping () -> Void)
    -> some View {
    let attempt = status["attempt"]
    let state = attempt["state"].text
    let blocked = status["blocked"].text
    let review = envelope(status)
    let exact = reviewed != .null && review == reviewed
    if failed { NessieNotice(deliveryCopy("failed"), tone: .warning) }
    if busy { NessieSpinner(deliveryCopy("working")) }
    if !state.isEmpty { NessieNotice(deliveryCopy("state." + state)) }
    if !blocked.isEmpty && (attempt == .null || state == "ready") {
      NessieNotice(deliveryCopy("blocked." + blocked))
    }
    if exact || attempt != .null {
      DeliveryEnvelope(message: exact ? reviewed : attempt, filename: status["filename"].text)
    }
    if blocked.isEmpty && ((attempt == .null && status["senders"].items.isEmpty)
      || (state == "ready" && !attempt["canRetry"].yes)) {
      NessieNotice(deliveryCopy(attempt == .null ? "noMailboxes" : "retryUnavailable"))
      NessieButton(deliveryCopy("openMail")) { if valid() { session.open("/mail") } }
    } else if attempt == .null && blocked.isEmpty && !exact {
      compose(status)
    }
    if failed || ["sending", "unknown"].contains(state) {
      NessieButton(deliveryCopy("check")) { failed = false; reviewed = .null; reload() }
    } else if state == "accepted" {
      NessieButton(deliveryCopy("record")) { request(.null, valid: valid, reload: reload) }
    } else if exact {
      NessieButton(deliveryCopy("back")) { reviewed = .null }
      NessieButton(deliveryCopy(state == "ready" ? "retry" : "send"), variant: .primary) {
        request(review, valid: valid, reload: reload)
      }
    } else if review != .null {
      NessieButton(deliveryCopy("review")) { if valid() { reviewed = review } }
    }
  }

  @ViewBuilder private func compose(_ status: ChatValue) -> some View {
    NessieFormField(deliveryCopy("from"), isRequired: true) {
      let title = deliveryCopy("chooseMailbox")
      NessieSelect(title, selection: $sender, options: [NessieOption("", title)] + status["senders"].items.map {
        NessieOption($0.id, $0["address"].text)
      })
    }
    NessieValueRow(deliveryCopy("to"), value: status["recipient"].text)
    NessieValueRow(deliveryCopy("subject"), value: document.number)
    NessieValueRow(deliveryCopy("attachment"), value: status["filename"].text)
    NessieTextArea(deliveryCopy("message"), text: Binding(get: { text }, set: { message = $0 }))
  }

  private func read() async throws -> ChatValue {
    let data = try await session.api.get(address)
    try verify(data)
    return data
  }

  private func verify(_ data: ChatValue) throws {
    guard session.active, data["ledgerId"].text == document.ledger, data["documentId"].text == document.id,
      data["artifactId"] == artifact["artifactId"], data["number"].text == document.number,
      !data["filename"].text.isEmpty, case .array(let rows) = data["senders"], rows.count <= 100,
      Set(rows.map(\.id)).count == rows.count,
      rows.allSatisfy({ UUID(uuidString: $0.id) != nil && !$0["address"].text.isEmpty }),
      data.documentFields["blocked"] != nil && data.documentFields["attempt"] != nil,
      data["attempt"] == .null || ["ready", "sending", "unknown", "accepted", "recorded"]
        .contains(data["attempt"]["state"].text) else { throw URLError(.badServerResponse) }
  }

  private func envelope(_ data: ChatValue) -> ChatValue {
    let attempt = data["attempt"]
    let id = attempt == .null ? sender : attempt["senderId"].text
    let recipient = data["recipient"].text
    let subject = attempt == .null ? document.number : attempt["subject"].text
    let body = (attempt == .null ? text : attempt["body"].text).trimmingCharacters(in: .whitespacesAndNewlines)
    guard data["blocked"] == .null, !recipient.isEmpty, (1...4000).contains(body.utf16.count),
      (1...500).contains(subject.utf16.count), !subject.contains(where: \.isNewline),
      let mailbox = data["senders"].items.first(where: { $0.id == id }),
      attempt == .null || (attempt["canRetry"].yes && attempt["state"].text == "ready"
        && mailbox["address"] == attempt["from"] && recipient == attempt["to"].text) else { return .null }
    return .reference(["senderId": id, "sender": mailbox["address"].text, "recipient": recipient,
                       "subject": subject, "body": body, "pdfSha256": artifact["sha256"].text])
  }

  private func request(_ value: ChatValue, valid: @escaping () -> Bool, reload: @escaping () -> Void) {
    guard valid(), !busy, !failed, value == .null || value == reviewed else { return }
    let url = value == .null ? financePath(path + "/record", query) : address
    let data = value == .null ? ["artifactId": artifact["artifactId"].text] : value.documentJSON as? [String: Any]
    guard let data else { return }
    busy = true
    Task {
      defer { busy = false; reviewed = .null }
      do {
        let result = try await session.api.get(url, "POST", data)
        try verify(result)
        guard valid() else { return }
        if result["attempt"]["state"].text == "recorded" { refresh() } else { reload() }
      } catch { failed = true }
    }
  }
}

struct DeliveryEnvelope: View {
  let message: ChatValue
  let filename: String
  var observed = ""

  var body: some View {
    let attempt = message["sender"] == .null
    NessieValueRow(deliveryCopy("from"), value: message[attempt ? "from" : "sender"].text)
    NessieValueRow(deliveryCopy("to"), value: message[attempt ? "to" : "recipient"].text)
    NessieValueRow(deliveryCopy("subject"), value: message["subject"].text)
    if !filename.isEmpty { NessieValueRow(deliveryCopy("attachment"), value: filename) }
    NessieValueRow(deliveryCopy("message"), value: message["body"].text)
    if let date = workDate(observed.isEmpty ? message["observedAt"].text : observed) {
      NessieValueRow(deliveryCopy("acceptedAt"), value: date.formatted())
    }
  }
}

struct DeliveryProposals: View {
  let session: FinanceSession
  let books: FinanceBooks
  let document: NumberedDocument
  let current: () -> Bool
  let refresh: () -> Void

  var body: some View {
    let target = session.route.params["mailProposal"]?.lowercased()
    let path = "native/preparations/" + document.id + "/email/proposals?documentKind=" + document.kind
    FinanceProposalFeed(session: session, path: path, title: deliveryCopy("title"), target: target,
                        current: current, refresh: refresh, accepts: accepts, canApprove: { row in
      !document.issued && books.allows(document.kind, "create")
        && exact(row)?["renderVersion"].text == FinanceArtifact.renderVersion
    }, label: { row in row.atField("review.message.subject").text }, open: { id in
      session.open(books.entities.path(financePath(session.route.path, ["mailProposal": id])))
    }, mail: true, refusal: { _ in deliveryCopy("failed") }, review: { row, valid in
      NessieSection(deliveryCopy("title")) {
        DeliveryEnvelope(message: row["review"]["message"], filename: "", observed: row["receipt"]["observedAt"].text)
      }
      if let file = exact(row) {
        let artifact = FinanceArtifact(ledger: document.ledger, kind: document.kind, documentID: document.id,
                                       format: "pdf", exact: file)
        FinanceDownload(session: session, title: deliveryCopy("attachment"), name: document.number + ".pdf",
                        path: "", current: valid, artifact: artifact)
      }
    })
  }

  private func accepts(_ row: ChatValue) -> Bool {
    let selection = row["review"]["selection"]
    return row["operation"].text == "finance.native." + document.kind + ".email.send"
      && selection["ledgerId"].text == document.ledger && selection["documentId"].text == document.id
      && selection["documentKind"].text == document.kind && !row.atField("review.message.subject").text.isEmpty
  }

  private func exact(_ row: ChatValue) -> ChatValue? {
    let review = row["review"]
    return document.files.first {
      $0["artifactId"] == review["selection"]["artifactId"] && $0["sha256"] == review["message"]["pdfSha256"]
    }
  }
}
