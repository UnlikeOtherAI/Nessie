import NessieUI
import SwiftUI

/// A document as it is read: what it is called, where it stands, and its body drawn from what is stored.
struct DocsDocumentScreen: View {
  let api: ChatAPI
  let pageID: String
  var open: (DocsDestination) -> Void = { _ in }

  @State private var page: DocsPage?
  @State private var mayTell = false
  @State private var content: DocsContent?
  @State private var failure: String?
  @State private var revision = 0
  /// Counts up whenever the notes on the document may have changed.
  @State private var noted = 0
  @State private var request: DocsRequest?
  @Environment(\.dismiss) private var dismiss
  @State private var toast: NessieToast?
  @State private var writable = false
  @State private var editor: DocsEditorSession?
  @State private var held: DocsDraft?
  /// Set once the document has been read, so only the first sight of an empty one opens the editor.
  @State private var met = false
  @StateObject private var presence = DocsPresence()
  @Environment(\.scenePhase) private var phase

  var body: some View {
    Group {
      if let editor {
        VStack(spacing: 0) {
          DocsPresenceSection(peers: presence.peers)
          DocsEditorView(session: editor) {
            self.editor = nil
            revision += 1
          }
        }
      } else {
        reading
      }
    }
    .navigationTitle(page?.title ?? projectsText("navigation.tileLabels.docs"))
    .interactiveDismissDisabled(editor != nil)
    .task(id: revision) { await reload() }
    .task(id: page?.spaceID ?? "") {
      if let page { mayTell = await DocsAPI.mayTellAgents(api, spaceID: page.spaceID) }
    }
    .task(id: phase == .active) {
      guard phase == .active else { return }
      await presence.run(api: api, pageID: pageID) {
        // What another person saved is read now, but never over words being typed here.
        if editor == nil { revision += 1 }
      }
    }
    .onChange(of: editor == nil) { _, reading in presence.became(editing: !reading) }
  }

  private var reading: some View {
    NessieScreen(onRefresh: refresh) {
      if let page, let content {
        DocsPresenceSection(peers: presence.peers)
        if let held {
          DocsDraftOffer(
            api: api, draft: held, page: page, restorable: writable,
            restore: { edit(page, content, restoring: held) }, discard: discard)
        }
        DocsReviewNotices(api: api, page: page, writable: writable, open: open, discussed: discussed) {
          Task { await publish(page) }
        }
        DocsImportNotice(api: api, page: page)
        reader(page, content)
        DocsBacklinks(api: api, pageID: page.id, open: open)
        DocsLinkedTickets(api: api, page: page, open: open)
        DocsAttachments(api: api, page: page, writable: writable)
        DocsBodySharing(api: api, page: page, writable: writable, open: open)
        DocsExtras(api: api, page: page, writable: writable, open: open, discussed: discussed) { revision += 1 }
      } else if let failure {
        NessieErrorState(failure, retry: { revision += 1 })
      } else {
        NessieSkeleton(.detail)
      }
    }
    .toolbar {
      NessieBarItems {
        if let page { NessieMoreButton(items: actions(page)) }
      }
    }
    // Only the reading view is live: a change made elsewhere never writes over what is being typed.
    .modifier(ClientsInboxLive(
      api: api, key: "docs-document:" + pageID, interval: 60, events: ["directory.updated"]
    ) { await reload() })
    .modifier(DocsActions(api: api, request: $request) { gone in
      if gone { dismiss() } else { revision += 1 }
    })
    .nessieToast($toast)
  }

  private func actions(_ page: DocsPage) -> [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    // Held words are restored or discarded first, so a later save cannot drop them unasked.
    if writable, held == nil, page.kind == "document", let content, content.editable {
      items.append(NessieMenuItem(docsText("action.edit"), icon: .pencilLine) { edit(page, content) })
    }
    let tell = { open(.address(DocsAPI.tellAgentAddress(page))) }
    return items + page.rowActions(writable: writable, tell: mayTell ? tell : nil) { request = $0 }
  }

  private func edit(_ page: DocsPage, _ content: DocsContent, restoring draft: DocsDraft? = nil) {
    held = nil
    editor = DocsEditorSession(api: api, page: page, content: content, restoring: draft)
  }

  /// An empty document has nothing to read, so it opens where a person who may write it can start.
  private func begin(_ page: DocsPage, _ content: DocsContent) {
    defer { met = true }
    guard !met, writable, held == nil, editor == nil, page.kind == "document" else { return }
    if content.editable, content.blocks.isEmpty { edit(page, content) }
  }

  private func discard() {
    do {
      try DocsDraftStore(api: api, pageID: pageID).clear()
      held = nil
    } catch {
      toast = NessieToast(docsText("error.actionFailed"))
    }
  }

  /// Looks for words held for this document, and drops them once the server has sent them back.
  @MainActor private func offer(_ page: DocsPage, _ content: DocsContent) {
    guard editor == nil, page.kind == "document" else { return }
    let store = DocsDraftStore(api: api, pageID: pageID)
    do {
      let draft = try store.read()
      if let draft, draft.isStored(in: page, content: content) {
        try store.clear()
        held = nil
      } else {
        held = draft
      }
    } catch {
      toast = NessieToast(docsText("held.notRead"))
    }
  }

  @MainActor private func publish(_ current: DocsPage) async {
    do {
      page = try await DocsAPI.publish(api, page: current)
      toast = NessieToast(docsText("toast.published"))
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("error.actionFailed"))
    }
  }

  private func reader(_ page: DocsPage, _ content: DocsContent) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieCardHeader(
        page.title, status: docsText("status." + page.status), tone: page.tone
      )
      .nessiePageMargin()
      if !page.labels.isEmpty { labels(page.labels) }
      if !page.summary.isEmpty { NessieNotice(page.summary, tone: .info).nessiePageMargin() }
      if !content.editable, writable, held == nil, page.kind == "document" {
        DocsLossyNotice { edit(page, content) }
      }
      if content.blocks.isEmpty {
        NessieEmptyState(docsText(page.kind == "document" ? "state.noContent" : "state.cannotOpen"), icon: .document)
      } else {
        written(page, content, DocsCitations.linked(content.blocks, metadata: page.value["metadata"]))
          .nessiePageMargin()
      }
    }
  }

  /// Only rich text takes notes, and what another team published is read without them, as on the web.
  @ViewBuilder
  private func written(_ page: DocsPage, _ content: DocsContent, _ blocks: [DocsBlock]) -> some View {
    if content.source == .html, !page.publishedReadOnly {
      DocsNotesReader(api: api, page: page, blocks: blocks, writable: writable, revision: noted, open: open)
    } else {
      DocsBlocksView(blocks: blocks, api: api, open: open)
    }
  }

  private func discussed() { noted += 1 }

  private func labels(_ labels: [String]) -> some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: NessieSpace.s8) {
        ForEach(labels, id: \.self) { NessiePill($0, tone: .neutral) }
      }
      .nessiePageMargin()
    }
  }

  /// A pull asks the server, not the few seconds of memory behind a read.
  @MainActor private func refresh() async {
    api.noteMutation()
    await reload()
  }

  @MainActor private func reload() async {
    if page == nil, let cached = DocsAPI.cachedPage(api, id: pageID) {
      let parsed = await DocsAPI.content(of: cached)
      guard !Task.isCancelled, api.isActive else { return }
      offer(cached, parsed)
      page = cached
      content = parsed
    }
    do {
      let loaded = try await DocsAPI.page(api, id: pageID)
      let parsed = await DocsAPI.content(of: loaded)
      guard !Task.isCancelled, api.isActive else { return }
      offer(loaded, parsed)
      page = loaded
      content = parsed
      noted += 1
      failure = nil
      let allowed = try await DocsAPI.canEdit(api, page: loaded)
      guard !Task.isCancelled, api.isActive else { return }
      writable = allowed
      begin(loaded, parsed)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      let reason = (error as? ChatFailure)?.message ?? docsText("error.documentLoad")
      if DocsAPI.withdrawn(error) {
        page = nil
        content = nil
        writable = false
      }
      if page == nil { failure = reason } else { toast = NessieToast(reason) }
    }
  }
}
