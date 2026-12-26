import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// A file on its way onto the ticket, named from the moment it is chosen.
private struct TicketUpload: Identifiable {
  let id = UUID()
  let name: String
  var failed = false
}

/// What a connected board is called. Its name is a brand's own, the same in every language.
func ticketsProvider(_ provider: String) -> String {
  switch provider {
  case "jira": return "Jira"
  case "linear": return "Linear"
  case "trello": return "Trello"
  case "github": return "GitHub"
  default: return provider
  }
}

/// The picture of a file, by what it holds.
func ticketsFileIcon(_ mime: String, _ name: String) -> NessieIconName {
  let type = (UTType(mimeType: mime) ?? UTType(filenameExtension: (name as NSString).pathExtension)) ?? .data
  if type.conforms(to: .image) { return .fileImage }
  if type.conforms(to: .spreadsheet) { return .fileSpreadsheet }
  if type.conforms(to: .movie) || type.conforms(to: .video) { return .fileVideo }
  if type.conforms(to: .audio) { return .fileAudio }
  if type.conforms(to: .sourceCode) || type.conforms(to: .script) { return .fileCode }
  if type.conforms(to: .archive) || type.conforms(to: .zip) { return .fileArchive }
  if type.conforms(to: .text) || type.conforms(to: .pdf) || type.conforms(to: .rtf) { return .fileText }
  return .file
}

/// What the comment-delete path writes as the reason, so it is read as a system note, not a quote.
enum TicketAttachments {
  static let removedWithComment = "Removed with the comment."
}

/// Files on the ticket. An upload lands the moment its bytes are up; a removal is a mark, not a
/// delete: the row stays and says who removed it, when and why.
struct TicketAttachmentsSection: View {
  @ObservedObject var store: TicketStore
  @Environment(\.openURL) private var openURL
  @State private var choosing = false
  @State private var uploads: [TicketUpload] = []
  @State private var removing: ChatValue?
  @State private var opened: ChatValue?

  private var files: [ChatValue] { store.attachments ?? [] }
  private var editable: Bool { store.editable && !store.writing }
  private var worn: [ChatValue] { files.filter { $0["removed"] == .null } }
  private var removed: [ChatValue] { files.filter { $0["removed"] != .null } }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(ticketsText("attachments.title"))
        .padding(.horizontal, NessieSpace.s16)
      if store.attachments == nil {
        NessieSection {
          if store.readFailed("attachments") {
            NessieErrorState(ticketsText("attachments.loadError"), layout: .inline) {
              Task { await store.readAttachments() }
            }
          } else {
            NessieSpinner()
          }
        }
      } else {
        cards
        controls
      }
    }
    .padding(.horizontal, NessieSpace.s16)
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      Task { await upload(result) }
    }
    .nessieSheet(
      removing.map { ticketsText("attachments.removeTitle", ["name": $0["filename"].text]) }
        ?? ticketsText("attachments.removeFileTitle"),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      size: .medium,
      confirm: NessieSheetAction(ticketsText("attachments.remove"), disabled: store.writing, isLoading: store.writing) {
        Task { await remove() }
      }
    ) {
      if let removing { TicketAttachmentRemoval(store: store, file: removing) }
    }
    .nessieSheet(
      opened?["filename"].text ?? "", isPresented: Binding(get: { opened != nil }, set: { if !$0 { opened = nil } }),
      size: .large, scrolls: false
    ) {
      if let opened { TicketAttachmentPreview(api: store.api, file: opened) }
    }
  }

  @ViewBuilder private var cards: some View {
    if files.isEmpty, uploads.isEmpty {
      NessieSection {
        NessieListRow(
          projectsText("attachments.empty"), leading: .icon(.paperclip))
      }
    }
    ForEach(worn, id: \.id) { file in
      NessieAttachmentPill(
        name: file["filename"].text, detail: detail(file),
        icon: ticketsFileIcon(file["mime"].text, file["filename"].text),
        action: { open(file) }, onRemove: editable ? { removing = file; store.removalReason = "" } : nil
      )
    }
    ForEach(removed, id: \.id) { file in
      NessieAttachmentPill(
        name: ticketsText("attachments.removed") + " · " + file["filename"].text, detail: removal(file["removed"]),
        icon: ticketsFileIcon(file["mime"].text, file["filename"].text), action: { open(file) })
    }
  }

  /// The way to add a file, and each file on its way up.
  @ViewBuilder private var controls: some View {
    NessieSection {
      if store.editable, uploads.isEmpty {
        NessieListRow(ticketsText("attachments.uploadFile"), leading: .icon(.upload, tone: .accent)) {
          choosing = true
        }
      }
      ForEach(uploads) { upload in
        NessieListRow(
          upload.name,
          subtitle: upload.failed ? ticketsText("attachments.uploadFailed") : L("Uploading…"),
          leading: .icon(upload.failed ? .circleAlert : .upload, tone: upload.failed ? .danger : .neutral),
          destructive: upload.failed
        ) { uploads.removeAll { $0.id == upload.id } }
      }
    }
  }

  /// The size, where it came from, who put it here and when.
  private func detail(_ file: ChatValue) -> String {
    let size = Int64(file["sizeBytes"].text) ?? 0
    var parts = [ByteCountFormatter.string(fromByteCount: size, countStyle: .file)]
    if file["external"] != .null, !file["external"]["externalUrl"].text.isEmpty {
      parts.append(ticketsText("attachments.fromProvider",
                                ["provider": ticketsProvider(file["external"]["provider"].text)]))
    }
    if !file["uploaderUserId"].text.isEmpty { parts.append(store.name(file["uploaderUserId"].text)) }
    if chatDate(file["createdAt"].text) != nil { parts.append(DevTime.relative(file["createdAt"].text)) }
    return parts.filter { !$0.isEmpty }.joined(separator: " · ")
  }

  /// Who removed it, when, and why (docs: `board-labels-and-attachment-removal.md` §9).
  private func removal(_ removal: ChatValue) -> String {
    var who = ticketsText("attachments.someone")
    if removal["delegatedOwner"] != .null {
      who = TicketWorkWords.delegatedName(removal["delegatedOwner"])
    } else if !removal["byUserId"].text.isEmpty {
      who = store.name(removal["byUserId"].text)
    } else if !removal["byAgentId"].text.isEmpty {
      who = store.name(removal["byAgentId"].text)
    }
    var line = ticketsText("attachments.removedBy") + " " + who
    if chatDate(removal["at"].text) != nil { line += " · " + DevTime.relative(removal["at"].text) }
    let reason = removal["reason"].text
    if reason == TicketAttachments.removedWithComment {
      line += " · " + ticketsText("attachments.removedWithComment")
    } else if !reason.isEmpty {
      line += " · “" + reason + "”"
    }
    return line
  }

  private func open(_ file: ChatValue) {
    let path = file["downloadPath"].text
    if file["external"]["status"].text == "link" {
      if let url = URL(string: path), ["https", "http"].contains(url.scheme ?? "") { openURL(url) }
      return
    }
    opened = file
  }

  /// Chosen files go up one after another, each named while it does.
  private func upload(_ result: Result<[URL], Error>) async {
    let chosen: [URL]
    do {
      chosen = try result.get()
    } catch {
      // Leaving the system's picker with nothing chosen is a choice; anything else is said.
      if (error as NSError).code != NSUserCancelledError { store.refusal = error.localizedDescription }
      return
    }
    for url in chosen {
      let upload = TicketUpload(name: url.lastPathComponent)
      uploads.append(upload)
      defer { uploads.removeAll { $0.id == upload.id && !$0.failed } }
      let access = url.startAccessingSecurityScopedResource()
      defer { if access { url.stopAccessingSecurityScopedResource() } }
      let data: Data
      do {
        data = try Data(contentsOf: url, options: .mappedIfSafe)
      } catch {
        markFailed(upload.id)
        continue
      }
      let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
      let attached = await store.attach(data, name: upload.name, mime: mime)
      if !attached { markFailed(upload.id) }
    }
  }

  private func markFailed(_ id: UUID) {
    if let index = uploads.firstIndex(where: { $0.id == id }) { uploads[index].failed = true }
  }

  private func remove() async {
    guard let file = removing else { return }
    if await store.removeAttachment(file, reason: store.removalReason) { removing = nil }
  }
}

/// Why a file is taken off. Said first when it is also shown in the description or a comment.
private struct TicketAttachmentRemoval: View {
  @ObservedObject var store: TicketStore
  let file: ChatValue

  private var inside: String {
    file["commentId"].text.isEmpty ? ticketsText("attachments.description") : ticketsText("attachments.comment")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(ticketsText("attachments.removeBody")).nessieText(.body, .ink).fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, NessieSpace.s16)
      if file["inline"].yes {
        Text(ticketsText("attachments.inlineBody", ["where": inside])).nessieText(.body, .inkMuted)
          .fixedSize(horizontal: false, vertical: true)
          .padding(.horizontal, NessieSpace.s16)
      }
      NessieFormField(ticketsText("attachments.reason"), help: ticketsText("attachments.optionalReason")) {
        NessieTextArea(ticketsText("attachments.optionalReason"), text: $store.removalReason)
      }
      .nessiePageMargin()
    }
  }
}

extension TicketStore {
  /// Puts a file on the ticket: its bytes go up first, then the upload is linked to the ticket.
  /// An upload that is not linked is left to the server's own sweep of unlinked uploads.
  func attach(_ data: Data, name: String, mime: String) async -> Bool {
    let uploaded: ChatValue
    do {
      uploaded = try await api.upload(data, name: name, mime: mime)
    } catch {
      guard api.isActive, !(error is CancellationError) else { return false }
      refusal = ticketsText("attachments.uploadFailed")
      return false
    }
    guard api.isActive, !uploaded.id.isEmpty else { return false }
    return await write(ticketsText("attachments.uploadFailed")) {
      attachments = try await api.get(taskPath + "/attachments", "POST", ["attachmentIds": [uploaded.id]])[
        "attachments"].items
    }
  }

  /// A removal is a mark: the answer is the file as it now stands, put back among the others.
  func removeAttachment(_ file: ChatValue, reason: String?) async -> Bool {
    let trimmed = reason?.trimmingCharacters(in: .whitespacesAndNewlines)
    let fallback = ticketsText("attachments.removeError", ["name": file["filename"].text])
    let body: [String: Any]? = trimmed.flatMap { $0.isEmpty ? nil : ["reason": $0] }
    let saved = await write(fallback) {
      let marked = try await api.get(taskPath + "/attachments/" + ClientsLink.segment(file.id), "DELETE", body)
      if let index = attachments?.firstIndex(where: { $0.id == marked.id }) { attachments?[index] = marked }
    }
    return saved
  }
}
