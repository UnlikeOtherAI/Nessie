import NessieUI
import SwiftUI

struct NessiePickedDocument: Identifiable, Hashable, Codable {
  let id: String
  let spaceID: String
  let title: String
  let kind: String

  /// Only a stored file or a spreadsheet can travel as an attachment.
  var attaches: Bool { kind == "file" || kind == "spreadsheet" }

  /// What an email links to on the web: a document or a file.
  var links: Bool { kind == "document" || kind == "file" }
}

/// Picks something from Nessie Documents for an email: as a copy, or as a link where the mailbox can share one.
struct NessieDocumentPickerSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  /// Already on the email. They are not offered twice.
  let attached: Set<String>
  let onAttachCopy: (NessiePickedDocument) -> Void
  /// Nil where an email cannot share a document by link: the web offers it only for mail sent by its own server.
  var onInsertLink: ((NessiePickedDocument) -> Void)?

  @State private var spaces: [NessieOption<String>]?
  @State private var space: String?
  /// Nil while they are read.
  @State private var documents: [NessiePickedDocument]?
  @State private var query = ""
  @State private var failed = false
  @State private var attempt = 0
  @State private var chosen: NessiePickedDocument?

  private struct Request: Equatable {
    let space: String?
    let query: String
    let attempt: Int
  }

  private var written: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NessieSheetScaffold(mailText("compose.attachFromDocuments"), onClose: { dismiss() }, content: {
      NessieSearchField(text: $query, placeholder: L("Search documents")).nessiePageMargin()
      if onInsertLink != nil {
        Text(L("Live Document links require recipient access unless shared publicly."))
          .nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
      if written.isEmpty, let spaces, !spaces.isEmpty {
        NessieFormField(mailText("attachments.selectSpace")) {
          NessieSelect(mailText("documentPicker.chooseSpace"), selection: $space, options: spaces)
        }
        .nessiePageMargin()
      }
      results
    })
    .task(id: attempt) { await readSpaces() }
    .task(id: Request(space: space, query: written, attempt: attempt)) { await readDocuments() }
    .nessieActions(
      chosen?.title ?? "", isPresented: Binding(get: { chosen != nil }, set: { if !$0 { chosen = nil } }),
      items: chosen.map(ways) ?? [], cancelTitle: L("Cancel"))
    .nessieAppearance(palette)
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .presentationBackground { palette.surface }
  }

  @ViewBuilder private var results: some View {
    if failed {
      NessieErrorState(mailText("documentPicker.loadError"), layout: .inline) { attempt += 1 }
    } else if let documents {
      if documents.isEmpty {
        NessieEmptyState(L(written.isEmpty ? "No documents in this space" : "No matching documents"), icon: .fileText)
      } else {
        ForEach(documents) { document in
          let added = attached.contains(document.id)
          NessieListRow(
            document.title, subtitle: added ? mailText("compose.documentAlreadyAttached") : nil,
            leading: .icon(document.kind == "spreadsheet" ? .fileSpreadsheet : .fileText),
            accessory: added ? .check : .none
          ) { choose(document) }
        }
      }
    } else { NessieSkeleton(.list, count: 5) }
  }

  /// With one thing that can be done there is nothing to ask.
  private func choose(_ document: NessiePickedDocument) {
    let ways = ways(document)
    if ways.count == 1 { ways[0].action() } else if !ways.isEmpty { chosen = document }
  }

  private func ways(_ document: NessiePickedDocument) -> [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if document.attaches && !attached.contains(document.id) {
      items.append(NessieMenuItem(L("Attach file copy"), icon: .paperclip) {
        onAttachCopy(document)
        dismiss()
      })
    }
    if let onInsertLink, document.links {
      items.append(NessieMenuItem(L("Insert live Document link"), icon: .link) {
        onInsertLink(document)
        dismiss()
      })
    }
    return items
  }

  private func readSpaces() async {
    guard spaces == nil else { return }
    failed = false
    do {
      let found = try await DocsAPI.everyRow(api, "/api/v1/knowledge/spaces", ["includePersonal": "true"])
        .map { NessieOption($0.id, $0.label) }
      spaces = found
      if space == nil { space = found.first?.value }
      if found.isEmpty { documents = [] }
    } catch { if !Task.isCancelled { failed = true } }
  }

  private func readDocuments() async {
    let words = written
    guard !words.isEmpty || space != nil else { return }
    documents = nil
    failed = false
    do {
      if !words.isEmpty { try await Task.sleep(for: .milliseconds(250)) }
      let rows = try await words.isEmpty
        ? DocsAPI.pages(api, spaceID: space ?? "").map(\.value)
        : api.get("/api/v1/knowledge/search", "POST", ["query": words, "limit": 40]).items
          .map { $0["page"] == .null ? $0 : $0["page"] }
      guard !Task.isCancelled else { return }
      documents = rows.compactMap(document)
    } catch { if !Task.isCancelled { failed = true } }
  }

  private func document(_ page: ChatValue) -> NessiePickedDocument? {
    let place = page["spaceId"].text.isEmpty ? space ?? "" : page["spaceId"].text
    let title = page["title"].text
    guard !page.id.isEmpty, !place.isEmpty else { return nil }
    let found = NessiePickedDocument(
      id: page.id, spaceID: place, title: title.isEmpty ? L("Untitled document") : title, kind: page["kind"].text)
    return found.attaches || (onInsertLink != nil && found.links) ? found : nil
  }
}
