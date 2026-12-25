import NessieUI
import SwiftUI

struct DraftFileReview: View {
  let session: FinanceSession
  let ticket: String
  let file: ChatValue
  let current: () -> Bool
  let link: (String, ChatValue) async throws -> Void
  @State private var previewed: ChatValue?
  @State private var busy = false
  @State private var failed = false

  var body: some View {
    FinanceRead(session: session, load: read) { metadata, valid, _ in
      let path = "drafts/evidence/ticket/" + ticket + "/files/" + file.id
      FinanceDownload(session: session, title: financeCopy("evidence.previewFile"),
                      name: metadata["filename"].text, path: path, current: { current() && valid() },
                      previewed: { previewed = metadata })
      NessieButton(financeCopy("evidence.linkFile"), variant: .primary, fullWidth: true, isLoading: busy) {
        guard !busy, current(), valid(), metadata == previewed else { return }
        busy = true
        Task {
          defer { busy = false }
          do {
            let fresh = try await read()
            guard current(), valid(), fresh == metadata else { throw URLError(.badServerResponse) }
            try await link(ticket, fresh)
          } catch { failed = true; previewed = nil }
        }
      }.disabled(metadata != previewed || busy)
      if failed { NessieNotice(financeCopy("evidence.selectionFailed"), tone: .warning) }
    }
  }

  private func read() async throws -> ChatValue {
    try await session.evidenceMetadata(ticket: ticket, file: file)
  }
}

extension FinanceSession {
  func evidenceMetadata(ticket: String, file: ChatValue) async throws -> ChatValue {
    let session = self
    let id = UUID().uuidString.lowercased()
    let request: [String: Any] = [
      "requestId": id, "source": ["kind": "ticket", "id": ticket], "attachmentIds": [file.id],
      "search": "", "page": 0, "pageSize": 25
    ]
    let value = try await session.api.get("/api/v1/finance/drafts/evidence/query", "POST", request)
    guard value["requestId"].text == id, FinanceTeamRead(session: session).selected(value["scope"]),
      value["scope"]["actorId"].text == session.api.userID, value["source"].id == ticket,
      value["source"]["kind"].text == "ticket", value["search"] == .string(""),
      value["page"] == .number(0), value["pageSize"] == .number(25),
      value["coverage"].text == "provided_source_files", value["files"].items.count == 1,
      let match = value["files"].items.first, match.id == file.id, match["filename"] == file["filename"]
    else { throw URLError(.badServerResponse) }
    return match
  }
}

struct DraftFiles: View {
  let workspace: DraftWorkspace
  @Binding var buffer: DraftBuffer
  let record: ChatValue
  let editable: Bool
  let current: () -> Bool
  @State private var choosing = false
  @State private var failure = false
  private var items: [ChatValue] { buffer.content.raw["evidence"].items }
  private var saved: [String] { record["content"]["evidence"].items.map { $0["attachmentId"].text } }

  var body: some View {
    NessieSection(draftCopy("files")) {
      if editable && items.count < 20 {
        NessieButton(financeCopy("evidence.chooseFile")) {
          Task {
            do {
              try await workspace.persist(buffer)
              failure = false
              if current() { choosing = true }
            } catch { failure = true }
          }
        }
      }
      if failure { NessieNotice(draftCopy("states.storage"), tone: .warning) }
      if items.isEmpty { NessieNotice(draftCopy("noFiles")) }
    }
    if choosing && editable {
      NessieSection(financeCopy("evidence.title")) {
        FinanceEvidencePicker(session: workspace.session, allowed: current, review: true) { _, file in
          guard !items.contains(where: { $0["attachmentId"].text == file.id }), items.count < 20, current()
          else { throw URLError(.badServerResponse) }
          let link: ChatValue = .object(["attachmentId": .string(file.id), "purpose": .string("supporting")])
          buffer.content.raw = buffer.content.raw.settingField("evidence", .array(items + [link]))
          choosing = false
        }
        NessieButton(draftCopy("cancel")) { choosing = false }
      }
    }
    ForEach(items.indices, id: \.self) { index in
      let id = items[index]["attachmentId"].text
      if saved.contains(id), UUID(uuidString: id) != nil {
        linked(id).id(id)
      } else { NessieNotice(draftCopy("states.local")) }
      if editable {
        NessieButton(financeCopy("evidence.removeLink")) { buffer.content.remove("evidence", at: index) }
          .nessiePageMargin()
      }
    }
  }

  private func linked(_ id: String) -> some View {
    let path = "drafts/" + workspace.id + "/files/" + id
    let session = workspace.session
    let entity = workspace.books.entities.path
    return FinanceRead(session: session, load: {
      let base = "/api/v1/finance/" + path
      let file = try await session.api.get(entity(base + "/metadata"))
      let source = try await session.api.get(entity(base + "/source"))
      guard file.id == id, UUID(uuidString: source.id) != nil else { throw URLError(.badServerResponse) }
      return (file, source)
    }, content: { value, valid, _ in
      let (file, source) = value
      if source["kind"].text == "ticket" {
        FinanceRead(session: session, load: {
          try await FinanceEvidenceFiles.read(session, ticket: source.id)
        }, content: { data, live, _ in
          if data.rows.contains(where: { $0.id == id }) {
            NessieSection(financeCopy("evidence.source")) {
              NessieValueRow(financeCopy("evidence.chooseTicket"), value: data.task.label)
              FinanceTicketDoorway(session: session, task: data.task, current: { current() && valid() && live() })
            }
            preview(file, path: entity(path), valid: { valid() && live() })
          }
        })
      } else { preview(file, path: entity(path), valid: valid) }
      FinanceDownload(session: session,
                      title: draftCopy("downloadFile", ["number": String((saved.firstIndex(of: id) ?? 0) + 1)]),
                      name: file["filename"].text,
                      path: entity(path), current: { current() && valid() })
    })
  }

  private func preview(_ file: ChatValue, path: String, valid: @escaping () -> Bool) -> some View {
    FinanceDownload(session: workspace.session, title: financeCopy("evidence.previewFile"),
                    name: file["filename"].text, path: path, current: { current() && valid() }, previewed: {})
  }
}
