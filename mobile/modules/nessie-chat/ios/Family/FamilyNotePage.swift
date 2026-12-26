import NessieFamilyUI
import NessieUI
import SwiftUI

/// One note. It is written in the document editor, which saves as a person types; a note this app
/// cannot write back without loss is read only and says so.
struct FamilyNotePage: View {
  let api: ChatAPI
  let noteID: String
  let navigate: (String) -> Void
  let back: () -> Void

  @State private var page: DocsPage?
  @State private var content: DocsContent?
  @State private var spaces: FamilyNotesSpaces?
  @State private var shelf: FamilyNotesShelf?
  @State private var writable = false
  @State private var editor: DocsEditorSession?
  @State private var held: DocsDraft?
  @State private var failure: String?
  @State private var problem: String?
  @State private var revision = 0
  @State private var files = false
  @State private var moving = false
  @State private var removing = false
  @State private var busy = false
  @StateObject private var presence = DocsPresence()
  @Environment(\.scenePhase) private var phase

  var body: some View {
    Group {
      if let editor, let shelf {
        VStack(spacing: NessieSpace.s8) {
          header(shelf)
          DocsPresenceSection(peers: presence.peers)
          FamilyNotesWriter(session: editor, actions: actions) { finished(editor) }.id(ObjectIdentifier(editor))
        }
      } else {
        reading
      }
    }
    .navigationTitle(shelf?.word("one") ?? familyText("notes.title"))
    .task(id: revision) { await reload(force: revision > 0) }
    .task(id: phase == .active) {
      guard phase == .active else { return }
      await presence.run(api: api, pageID: noteID) { revision += 1 }
    }
    .onChange(of: editor == nil) { _, reading in presence.became(editing: !reading) }
    .modifier(ClientsInboxLive(
      api: api, key: "family-note:" + noteID, interval: 60, events: ["directory.updated"]
    ) { await reload(force: true) })
    .nessieSheet(familyText("notes.note.files"), isPresented: $files, size: .large) {
      FamilyNotesFiles(api: api, pageID: noteID, writable: writable)
    }
    .nessieConfirm(
      familyText("notes.move.title." + other), isPresented: $moving,
      message: familyText("notes.move.body." + other, ["note": title]),
      confirmTitle: familyText("notes.move.confirm." + other),
      cancelTitle: familyText("notes.move.cancel"), destructive: false
    ) { Task { await move() } }
    .nessieConfirm(
      familyText("notes.remove.title", ["note": title]), isPresented: $removing,
      message: familyText("notes.remove.body." + (shelf?.rawValue ?? "mine")),
      confirmTitle: familyText("notes.remove.confirm"),
      cancelTitle: familyText("notes.remove.cancel")
    ) { Task { await remove() } }
  }

  private var other: String { (shelf?.other ?? .family).rawValue }
  private var title: String { editor?.title ?? page?.title ?? "" }

  /// Who can see the note.
  private func header(_ shelf: FamilyNotesShelf) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(shelf.word("whoOne")).famText(.note, \.inkMuted).fixedSize(horizontal: false, vertical: true)
      if let problem { FamilyRefusal(problem) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.top, NessieSpace.s8)
    .nessiePageMargin()
  }

  /// What can be done with the note as a whole, behind the bar's More.
  private var actions: [NessieMenuItem] {
    guard let shelf, !busy else { return [] }
    var items = [NessieMenuItem(familyText("notes.note.files"), icon: .paperclip) { files = true }]
    guard writable else { return items }
    if spaces?.space(shelf.other) != nil {
      items.append(NessieMenuItem(
        familyText("notes.move.to." + shelf.other.rawValue), icon: shelf.other == .family ? .users : .lock
      ) { moving = true })
    }
    items.append(NessieMenuItem(familyText("notes.note.remove"), icon: .trash, destructive: true) { removing = true })
    return items
  }

  private var reading: some View {
    NessieScreen(onRefresh: { await reload(force: true) }, content: {
      if let page, let content {
        if let shelf { header(shelf) }
        DocsPresenceSection(peers: presence.peers)
        if let held {
          DocsDraftOffer(
            api: api, draft: held, page: page, restorable: writable,
            restore: { edit(page, content, restoring: held) }, discard: discard)
        }
        NessieCardHeader(page.title).nessiePageMargin()
        if !content.editable, writable, held == nil { DocsLossyNotice { edit(page, content) } }
        DocsBlocksView(blocks: content.blocks, api: api, open: follow).nessiePageMargin()
      } else if let failure {
        NessieErrorState(failure, retry: { revision += 1 })
        NessieLink(familyText("notes.backToNotes")) { navigate(FamilyRoute.notes) }
          .nessiePageMargin()
      } else {
        NessieSkeleton(.detail)
      }
    })
    .toolbar {
      if !actions.isEmpty { NessieBarItems { NessieMoreButton(items: actions) } }
    }
  }

  private func follow(_ destination: DocsDestination) {
    if case .address(let address) = destination { navigate(address) }
  }

  private func edit(_ page: DocsPage, _ content: DocsContent, restoring draft: DocsDraft? = nil) {
    held = nil
    editor = DocsEditorSession(api: api, page: page, content: content, restoring: draft)
  }

  /// Done leaves the note. A save somebody else beat closes the editor and offers the held words.
  private func finished(_ session: DocsEditorSession) {
    guard session.beaten else {
      back()
      return
    }
    editor = nil
    revision += 1
  }

  private func discard() {
    do {
      try DocsDraftStore(api: api, pageID: noteID).clear()
      held = nil
      if let page, let content, writable, content.editable { edit(page, content) }
    } catch {
      problem = docsText("error.actionFailed")
    }
  }

  /// Words this device still holds are offered back before anything is written over them.
  @MainActor private func offered(_ page: DocsPage, _ content: DocsContent) -> DocsDraft? {
    let store = DocsDraftStore(api: api, pageID: noteID)
    do {
      let draft = try store.read()
      if let draft, draft.isStored(in: page, content: content) {
        try store.clear()
        return nil
      }
      return draft
    } catch {
      problem = docsText("held.notRead")
      return nil
    }
  }

  @MainActor private func reload(force: Bool) async {
    // Nothing is read over words being typed: the next save is fenced on the revision.
    if let editor, editor.unsaved { return }
    // The kept copy is painted first, read only until the server says who may write it.
    if page == nil, let cached = DocsAPI.cachedPage(api, id: noteID), cached.kind == "document" {
      let parsed = await DocsAPI.content(of: cached)
      guard !Task.isCancelled, api.isActive else { return }
      page = cached
      content = parsed
    }
    do {
      let known: FamilyNotesSpaces
      if let spaces {
        known = spaces
      } else {
        known = try await FamilyNotesSpaces.load(api)
      }
      if force { api.noteMutation() }
      let loaded = try await DocsAPI.page(api, id: noteID)
      guard let found = known.shelf(of: loaded.spaceID), loaded.kind == "document",
        loaded.status != "archived"
      else {
        gone(familyText("notes.missing"))
        return
      }
      let parsed = await DocsAPI.content(of: loaded)
      let allowed = try await DocsAPI.canEdit(api, page: loaded)
      guard !Task.isCancelled, api.isActive else { return }
      if let editor, editor.unsaved || editor.page.revision == loaded.revision {
        writable = allowed
        return
      }
      spaces = known
      shelf = found
      page = loaded
      content = parsed
      writable = allowed
      failure = nil
      editor = nil
      held = offered(loaded, parsed)
      if held == nil, allowed, parsed.editable { edit(loaded, parsed) }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if DocsAPI.withdrawn(error) {
        gone(familyText("notes.missing"))
      } else if shelf == nil {
        page = nil
        content = nil
        failure = familyText("notes.error")
      }
    }
  }

  private func gone(_ reason: String) {
    editor = nil
    page = nil
    content = nil
    held = nil
    writable = false
    failure = reason
  }

  /// Leave nothing typed behind on the shelf the note is leaving.
  @MainActor private func move() async {
    guard let shelf, let target = spaces?.space(shelf.other), !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      if let editor, !(await editor.save(seal: true)) {
        problem = familyText("notes.move.failed")
        return
      }
      _ = try await DocsAPI.transfer(api, operation: "move", pageIDs: [noteID], spaceID: target, parentID: nil)
      guard api.isActive else { return }
      back()
    } catch {
      guard api.isActive else { return }
      problem = familyText("notes.move.failed")
    }
  }

  @MainActor private func remove() async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      if let editor { await editor.save() }
      try await DocsAPI.delete(api, pageID: noteID)
      guard api.isActive else { return }
      back()
    } catch {
      guard api.isActive else { return }
      problem = familyText("notes.remove.failed")
    }
  }
}

/// The document editor, keeping the page's `summary` as the note's first line for the shelves.
private struct FamilyNotesWriter: View {
  @ObservedObject var session: DocsEditorSession
  let actions: [NessieMenuItem]
  let done: () -> Void
  /// Nobody has named the note yet: "New note" stands there as a hint, and writing takes its place.
  @State private var unnamed = true

  var body: some View {
    DocsEditorView(session: session, more: actions, title: AnyView(title), done: done)
      .onChange(of: session.blocks) { _, blocks in
        session.summarise(FamilyNotes.line(DocsHTMLWriter.document(blocks)))
      }
  }

  private var title: some View {
    let hint = familyText("notes.untitled")
    return FamTitleField(
      hint,
      text: Binding(
        get: { unnamed && session.title == hint ? "" : session.title },
        set: { typed in
          unnamed = typed.isEmpty
          session.rename(typed.isEmpty ? hint : typed)
        }),
      label: docsText("field.title"))
  }
}
