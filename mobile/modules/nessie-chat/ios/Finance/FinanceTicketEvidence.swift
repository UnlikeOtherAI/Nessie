import NessieUI
import SwiftUI

private func evidence(_ name: String) -> String { financeCopy("evidence." + name) }

struct FinanceEvidenceFiles {
  let task: ChatValue
  let rows: [ChatValue]

  static func read(_ session: FinanceSession, ticket: String) async throws -> Self {
    guard UUID(uuidString: ticket) != nil else { throw URLError(.badURL) }
    let path = "/api/v1/tasks/" + ticket
    let task = try await session.api.get(path)
    guard task.id == ticket, task["organizationId"].text == session.api.organizationID else {
      throw URLError(.badServerResponse)
    }
    let data = try await session.api.get(path + "/attachments")
    guard case .array(let rows) = data["attachments"],
      rows.allSatisfy({ $0["taskId"].text == ticket && UUID(uuidString: $0.id) != nil })
    else { throw URLError(.badServerResponse) }
    return Self(task: task, rows: rows.filter {
      !$0["removed"].yes && ($0["external"] == .null || $0["external"]["status"].text == "stored")
        && !$0["filename"].text.isEmpty
    })
  }
}

struct FinanceTicketEvidence: View {
  let session: FinanceSession
  let month: String
  let current: () -> Bool
  @State private var showing = false
  @State private var saved = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieDisclosure(reportCopy("linkPeriodEvidence"), isExpanded: $showing) {
        if showing {
          FinanceEvidencePicker(session: session, allowed: current) { ticket, file in
            let data = try await session.scoped("cash/reports/month-end/" + month + "/evidence",
                                                body: ["ticketId": ticket, "attachmentId": file.id])
            guard data["month"].text == month, data["attachmentId"].text == file.id, current()
            else { throw URLError(.badServerResponse) }
            saved = file["filename"].text
            showing = false
          }
        }
      }
      if !saved.isEmpty && !showing {
        NessieNotice(financeCopy("cashReports.periodEvidenceSaved", ["filename": saved]), tone: .success)
      }
    }.nessiePageMargin()
  }
}

/// The ticket a piece of evidence comes from. A ticket with no project opens on its own page.
struct FinanceTicketDoorway: View {
  let session: FinanceSession
  let task: ChatValue
  let current: () -> Bool

  var body: some View {
    let project = task["projectId"].text
    if UUID(uuidString: task.id) != nil, project.isEmpty || UUID(uuidString: project) != nil {
      FinanceLeaveRow(label: financeCopy("evidence.openSource")) {
        if current() {
          session.open(project.isEmpty ? "/dev/work/" + task.id : "/projects/" + project + "/board?task=" + task.id)
        }
      }
    }
  }
}

struct FinanceEvidencePicker: View {
  let session: FinanceSession
  let allowed: () -> Bool
  var review = false
  let link: (String, ChatValue) async throws -> Void
  @State private var query = ""
  @State private var ticket = ""
  @State private var attachment = ""
  @State private var fileSearch = ""
  @State private var filePage = 1
  @State private var busy = false
  @State private var failed = false

  var body: some View {
    let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
    NessieFormField(evidence("chooseTicket"), isRequired: true) {
      NessieTextField(cashCopy("search"), text: Binding(get: { query }, set: {
        query = $0
        ticket = ""
        attachment = ""
        failed = false
      })).disabled(busy)
      if (2...160).contains(text.utf16.count) {
        FinanceRead(session: session, load: { try await search(text) }, content: { rows, valid, _ in
          if rows.isEmpty {
            NessieNotice(evidence("noTickets"))
          } else {
            NessieSelect(cashCopy("choose"), selection: Binding(get: { ticket }, set: {
              if valid() && allowed() {
                ticket = $0
                attachment = ""
                fileSearch = ""
                filePage = 1
                failed = false
              }
            }), options: rows.map { row in
              let title = row["title"].text
              return NessieOption(row.id, title.isEmpty ? row["purpose"].text : title)
            }).disabled(busy)
            if rows.contains(where: { $0.id == ticket }) {
              files(ticket, valid: valid).id(ticket)
            }
          }
        }).id(text)
      }
    }
    if failed { NessieErrorState(evidence("selectionFailed"), layout: .inline) }
  }

  private func search(_ text: String) async throws -> [ChatValue] {
    try await Task.sleep(for: .milliseconds(250))
    let path = financePath("/api/v1/tasks/search", ["query": text, "limit": "25", "includeArchived": "true"])
    let data = try await session.api.get(path)
    guard case .array(let rows) = data, rows.count <= 25,
      rows.allSatisfy({ $0["organizationId"].text == session.api.organizationID && UUID(uuidString: $0.id) != nil })
    else { throw URLError(.badServerResponse) }
    return rows
  }

  private func files(_ id: String, valid: @escaping () -> Bool) -> some View {
    let load = { try await FinanceEvidenceFiles.read(session, ticket: id) }
    return FinanceRead(session: session, load: load) { data, live, _ in
      FinanceTicketDoorway(session: session, task: data.task, current: { live() && valid() && allowed() })
      if data.rows.isEmpty {
        NessieNotice(evidence("noTicketFiles"))
      } else {
        let file = data.rows.first { $0.id == attachment }
        fileChoice(data.rows)
        if review {
          if let file {
            DraftFileReview(session: session, ticket: id, file: file, current: {
              live() && valid() && allowed() && ticket == id && attachment == file.id
            }, link: link).id(file.id)
          }
        } else { linkButton(id, file: file, current: { live() && valid() && allowed() }) }
      }
    }
  }

  @ViewBuilder private func fileChoice(_ rows: [ChatValue]) -> some View {
    let text = fileSearch.trimmingCharacters(in: .whitespacesAndNewlines)
    let found = text.isEmpty ? rows : rows.filter { $0["filename"].text.localizedCaseInsensitiveContains(text) }
    NessieTextField(evidence("search"), text: Binding(get: { fileSearch }, set: {
      fileSearch = $0
      filePage = 1
      attachment = ""
    })).disabled(busy)
    if found.isEmpty {
      NessieNotice(evidence("empty"))
    } else {
      NessieFormField(cashCopy("original"), isRequired: true) {
        NessieSelect(cashCopy("choose"), selection: $attachment,
                     options: found.dropFirst((filePage - 1) * 25).prefix(25).map {
          NessieOption($0.id, $0["filename"].text)
        }).disabled(busy)
      }
    }
    if found.count > 25 {
      NessiePager(page: filePage, hasNext: filePage * 25 < found.count,
                  onPrevious: { filePage -= 1; attachment = "" }, onNext: { filePage += 1; attachment = "" })
    }
  }

  private func linkButton(_ id: String, file: ChatValue?, current: @escaping () -> Bool) -> some View {
    NessieButton(evidence("linkFile"), variant: .primary, fullWidth: true) {
      guard let file, !busy, current(), ticket == id else { return }
      busy = true
      failed = false
      Task {
        defer { busy = false }
        do { try await link(id, file) } catch { failed = true }
      }
    }.disabled(file == nil || busy)
  }
}
