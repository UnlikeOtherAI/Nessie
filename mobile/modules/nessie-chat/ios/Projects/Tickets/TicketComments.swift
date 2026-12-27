import NessieUI
import OSLog
import SwiftUI
import UniformTypeIdentifiers

/// A file chosen for a comment: its bytes are up, and it is linked when the comment posts.
private struct TicketStagedFile: Identifiable {
  let id: String
  let name: String
}

/// The ticket's discussion, oldest first, with the composer last (ui.md §5.6). Edit and Delete are
/// offered only where the server said this viewer may; a comment on a ticket that mirrors a connected
/// board is told where it goes.
struct TicketCommentsSection: View {
  @ObservedObject var store: TicketStore
  @State private var drafting = ""
  @State private var staged: [TicketStagedFile] = []
  @State private var choosing = false
  @State private var editing: String?
  @State private var editingText = ""
  @State private var deleting: String?
  @State private var opened: ChatValue?
  @State private var owner: String?
  @State private var paging: NessiePagingState = .finished

  private static let limit = 20_000
  private static let maxFiles = 10
  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")

  /// The connected board a mirrored ticket came from, when it has one.
  private var external: ChatValue { store.held["externalLink"] }
  private var mirrored: Bool { external != .null }
  private var canComment: Bool { store.editable }
  private var canPost: Bool {
    !drafting.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !store.writing
  }

  var body: some View {
    NessieSection(projectsText("comments.title"), footer: audience) {
      if store.readFailed("comments"), store.comments.isEmpty {
        NessieErrorState(ticketsText("comments.loadError"), layout: .inline) { Task { await store.readComments() } }
      } else {
        if store.comments.isEmpty, store.commentsUnread {
          NessieSpinner().padding(NessieSpace.s16)
        } else if store.comments.isEmpty {
          NessieListRow(projectsText("comments.empty"), leading: .icon(.message))
        }
        ForEach(store.comments, id: \.id) { comment in
          if comment.id == editing, store.editable {
            editingForm(comment)
          } else {
            row(comment)
          }
        }
        if store.commentsNext != nil {
          NessieLoadMore(paging, title: ticketsText("comments.showMore")) { Task { await more() } }
        }
      }
      if canComment {
        composer
      } else {
        NessieListRow(ticketsText("comments.readOnly"), leading: .icon(.lock))
      }
    }
    .task(id: external["sourceId"].text) { await readOwner() }
    .onDisappear { discardStaged() }
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
      Task { await stage(result) }
    }
    .nessieConfirm(
      ticketsText("comments.deleteTitle"),
      isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      message: ticketsText("comments.deleteBody"), confirmTitle: ticketsText("comments.delete"),
      cancelTitle: ticketsText("comments.cancel")
    ) {
      if let deleting { Task { await store.deleteComment(deleting) } }
    }
    .nessieSheet(
      opened?["filename"].text ?? "", isPresented: Binding(get: { opened != nil }, set: { if !$0 { opened = nil } }),
      size: .large, scrolls: false
    ) {
      if let opened { TicketAttachmentPreview(api: store.api, file: opened) }
    }
  }

  // MARK: A comment

  private func row(_ comment: ChatValue) -> some View {
    var menu: [NessieMenuItem] = []
    if comment["viewerCanEdit"].yes, store.editable {
      menu.append(NessieMenuItem(id: "comments.edit", ticketsText("comments.edit"), icon: .pencil) {
        editingText = comment["body"].text
        editing = comment.id
      })
    }
    if comment["viewerCanDelete"].yes, store.editable {
      menu.append(NessieMenuItem(
        id: "comments.delete", ticketsText("comments.delete"), icon: .trash, destructive: true) {
        deleting = comment.id
      })
    }
    return HStack(alignment: .top, spacing: NessieSpace.s12) {
      NessieAvatar(
        name: authorName(comment), icon: authorIcon(comment), size: .sm,
        shape: comment["author"]["kind"].text == "agent" ? .tile : .circle)
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
          Text(authorName(comment)).nessieText(.labelStrong, .ink)
          if chatDate(comment["createdAt"].text) != nil {
            Text(DevTime.relative(comment["createdAt"].text)).nessieText(.caption, .inkSubtle)
          }
          if !comment["editedAt"].text.isEmpty {
            Text(ticketsText("comments.edited")).nessieText(.caption, .inkSubtle)
          }
          if mirrored, comment["external"] == .null {
            Text(ticketsText("comments.nessieOnly")).nessieText(.caption, .inkSubtle)
          }
          Spacer(minLength: NessieSpace.s0)
          if !menu.isEmpty { NessieMoreButton(items: menu) }
        }
        TicketMarkdown(api: store.api, markdown: comment["body"].text)
        files(comment)
      }
    }
    .padding(NessieSpace.s16)
    .accessibilityIdentifier("nessie.native.ticket.comment." + comment.id)
  }

  private func editingForm(_ comment: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(ticketsText("comments.editComment")) {
        NessieTextArea(projectsText("comments.writePlaceholder"), text: $editingText, minLines: 2, maxLines: 8)
          .accessibilityIdentifier("nessie.native.ticket.comment.edit")
      }
      NessieButtonRow {
        NessieButton(ticketsText("comments.cancel"), size: .compact) { editing = nil }
        NessieButton(ticketsText("comments.save"), variant: .primary, size: .compact, isLoading: store.writing) {
          Task { if await store.saveComment(comment.id, body: editingText) { editing = nil } }
        }
        .disabled(editingText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || store.writing)
      }
    }
    .padding(NessieSpace.s16)
  }

  /// A comment's files, the ones not shown inside its words.
  private func files(_ comment: ChatValue) -> some View {
    let shown = comment["attachments"].items.filter { !$0["inline"].yes }
    return ForEach(shown, id: \.id) { file in
      NessieAttachmentPill(
        name: file["filename"].text,
        detail: ByteCountFormatter.string(fromByteCount: Int64(UInt64(file["sizeBytes"].text) ?? 0), countStyle: .file),
        icon: ticketsFileIcon(file["mime"].text, file["filename"].text),
        action: { opened = file })
    }
  }

  private func authorName(_ comment: ChatValue) -> String {
    let author = comment["author"]
    switch author["kind"].text {
    case "user": return store.name(author["userId"].text)
    case "agent": return store.name(author["agentId"].text)
    case "delegated": return TicketWorkWords.delegatedName(author["owner"])
    case "external": return author["displayName"].text + " · " + ticketsProvider(author["provider"].text)
    default: return projectsText("comments.person")
    }
  }

  private func authorIcon(_ comment: ChatValue) -> NessieIconName? {
    switch comment["author"]["kind"].text {
    case "agent": return .bot
    case "external": return .globe
    default: return nil
    }
  }

  /// Where a comment made here goes, on a ticket that mirrors a connected board.
  private var audience: String? {
    guard mirrored else { return nil }
    let provider = ticketsProvider(external["provider"].text)
    if external["writeMode"].text == "read_only" {
      return ticketsText("comments.readOnlyAudience", ["provider": provider])
    }
    let named = owner ?? ticketsText("comments.connectionOwner")
    return ticketsText("comments.writeAudience", ["provider": provider, "owner": named])
  }

  /// Whose account at the provider a comment is posted under.
  private func readOwner() async {
    let source = external["sourceId"].text
    guard !source.isEmpty, external["writeMode"].text != "read_only" else {
      owner = nil
      return
    }
    do {
      let read = try await store.api.get(
        store.projectPath + "/sources/" + ClientsLink.segment(source), forceNetwork: true)
      guard !Task.isCancelled, store.api.isActive else { return }
      owner = read["connectionOwnerDisplayName"].text
    } catch {
      // The sentence goes on naming "the connection owner"; the name is a nicety, not the fact.
      if !(error is CancellationError), store.api.isActive {
        Self.log.notice("A source's owner was not read: \(error.localizedDescription, privacy: .public)")
      }
    }
  }

  // MARK: Writing one

  private var composer: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieTextArea(projectsText("comments.writePlaceholder"), text: $drafting, minLines: 2, maxLines: 8)
        .accessibilityIdentifier("nessie.native.ticket.comment.draft")
        .onChange(of: drafting) { _, next in
          if next.count > Self.limit { drafting = String(next.prefix(Self.limit)) }
        }
      ForEach(staged) { file in
        NessieAttachmentPill(name: file.name, onRemove: { removeStaged(file) })
      }
      NessieButtonRow {
        NessieButton(ticketsText("comments.attach"), icon: .paperclip, size: .compact) { choosing = true }
          .disabled(!canComment || store.writing || staged.count >= Self.maxFiles)
        NessieButton(ticketsText("comments.post"), variant: .primary, size: .compact,
                     isLoading: store.writing) { post() }
          .disabled(!canPost)
          .accessibilityIdentifier("nessie.native.ticket.comment.post")
      }
    }
    .padding(NessieSpace.s16)
  }

  private func post() {
    let body = drafting.trimmingCharacters(in: .whitespacesAndNewlines)
    guard canPost else { return }
    let ids = staged.map(\.id)
    Task {
      if await store.postComment(body, attachments: ids) {
        drafting = ""
        staged = []
      }
    }
  }

  private func stage(_ result: Result<[URL], Error>) async {
    let chosen: [URL]
    do {
      chosen = try result.get()
    } catch {
      if (error as NSError).code != NSUserCancelledError { store.refusal = error.localizedDescription }
      return
    }
    for url in chosen.prefix(Self.maxFiles - staged.count) {
      let access = url.startAccessingSecurityScopedResource()
      defer { if access { url.stopAccessingSecurityScopedResource() } }
      do {
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let uploaded = try await store.api.upload(data, name: url.lastPathComponent, mime: mime)
        guard store.api.isActive, !Task.isCancelled, !uploaded.id.isEmpty else { return }
        staged.append(TicketStagedFile(id: uploaded.id, name: url.lastPathComponent))
      } catch {
        if error is CancellationError || !store.api.isActive { return }
        store.refusal = ticketsText("attachments.uploadFailed")
        return
      }
    }
  }

  private func removeStaged(_ file: TicketStagedFile) {
    staged.removeAll { $0.id == file.id }
    Task { await discard(file.id) }
  }

  /// Files chosen for a comment that was never posted are taken out of storage again.
  private func discardStaged() {
    for file in staged { Task { await discard(file.id) } }
  }

  private func discard(_ id: String) async {
    do {
      _ = try await store.api.get("/api/attachments/" + ClientsLink.segment(id), "DELETE")
    } catch {
      if error is CancellationError || !store.api.isActive { return }
      Self.log.notice("An unposted comment file was not removed: \(error.localizedDescription, privacy: .public)")
    }
  }

  private func more() async {
    paging = .loading
    let before = store.comments.count
    await store.readOlderComments()
    paging = store.commentsNext == nil || store.comments.count == before ? .finished : .more
  }
}
