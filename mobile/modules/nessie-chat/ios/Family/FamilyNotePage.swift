import NessieUI
import SwiftUI

/// `/family/notes/:id` — one note: its title on top and its text below, saved as it is typed
/// and sealed as a version when the person leaves, exactly as a document saves elsewhere. Each
/// save names the revision it was read at; a save another change beat reloads the note. Move
/// puts it on the other shelf, and Remove asks first.
struct FamilyNotePage: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let pageID: String
  let back: () -> Void

  private struct Loaded {
    let spaces: FamilyNotes.Spaces
    let shelf: FamilyNotes.Shelf?
    /// The note is stored as rich text blocks, and is written back as them.
    let rich: Bool
    /// The app's editor can hold everything in it.
    let editable: Bool
  }

  private struct Draft: Equatable {
    var title: String
    var text: String
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var missing = false
  @State private var revision = 0
  @State private var draft = Draft(title: "", text: "")
  @State private var saved = Draft(title: "", text: "")
  @State private var readAt: Double?
  @State private var status = NessieSaveState.idle
  @State private var saving = false
  @State private var confirmMove = false
  @State private var confirmRemove = false
  @State private var refusal: String?

  private var loaded: Loaded? {
    if case .loaded(let value) = phase { return value }
    return nil
  }

  private var path: String { "/api/v1/knowledge/pages/" + ClientsLink.segment(pageID) }
  private var name: String { draft.title.isEmpty ? familyText("notes.untitled") : draft.title }
  private var other: FamilyNotes.Shelf { loaded?.shelf == .family ? .mine : .family }

  var body: some View {
    NessieScreen(content: {
      if missing {
        NessieEmptyState(familyText("notes.missing"), icon: .note) {
          NessieButton(familyText("notes.backToNotes")) { back() }
        }
      } else {
        NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { loaded in note(loaded) })
      }
    })
    .navigationTitle(familyText("notes.title"))
    .toolbar {
      if let loaded, let shelf = loaded.shelf {
        ToolbarItem(placement: .topBarTrailing) {
          NessieMoreButton(items: manageItems(loaded, shelf)).accessibilityLabel(familyText("notes.note.manage"))
        }
      }
    }
    .nessieConfirm(
      familyText("notes.move.title." + other.rawValue), isPresented: $confirmMove,
      message: familyText("notes.move.body." + other.rawValue, ["note": name]),
      confirmTitle: familyText("notes.move.confirm." + other.rawValue),
      cancelTitle: familyText("notes.move.cancel"), destructive: false
    ) { Task { await move() } }
    .nessieConfirm(
      familyText("notes.remove.title", ["note": name]), isPresented: $confirmRemove,
      message: familyText("notes.remove.body." + (loaded?.shelf ?? .mine).rawValue),
      confirmTitle: familyText("notes.remove.confirm"), cancelTitle: familyText("notes.remove.cancel")
    ) { Task { await remove() } }
    .task(id: revision) { await load() }
    // Saved once typing rests: sooner for the title, which is one short line.
    .task(id: draft) {
      guard loaded?.editable == true, draft != saved else { return }
      try? await Task.sleep(for: .milliseconds(draft.title != saved.title ? 800 : 2000))
      guard !Task.isCancelled else { return }
      await save(sealing: false)
    }
    .onDisappear { Task { await save(sealing: true) } }
  }

  @ViewBuilder private func note(_ loaded: Loaded) -> some View {
    if let shelf = loaded.shelf {
      Text(familyText("notes.shelf." + shelf.rawValue + ".whoOne")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
    if let refusal { FamilyRefusalLine(text: refusal) }
    if loaded.editable {
      NessieTextField(familyText("notes.untitled"), text: $draft.title)
        .accessibilityLabel(familyText("notes.title"))
        .nessiePageMargin()
      NessieRichTextEditor(familyText("notes.title"), text: $draft.text, labels: .reach, style: .page)
        .nessiePageMargin()
      NessieSaveStatus(status) { Task { await save(sealing: false) } }.nessiePageMargin()
    } else {
      Text(name).nessieText(.title, .ink).nessiePageMargin()
      NessieNotice(familyText("app.notes.readOnly"), tone: .info).nessiePageMargin()
      Text(AttributedString(NessieRichMarkdown(draft.text, ink: UIColor(palette.text)).rendered))
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
        .nessiePageMargin()
    }
  }

  private func manageItems(_ loaded: Loaded, _ shelf: FamilyNotes.Shelf) -> [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if loaded.spaces.id(other) != nil {
      items.append(NessieMenuItem(familyText("notes.move.to." + other.rawValue), icon: .folder) {
        confirmMove = true
      })
    }
    items.append(NessieMenuItem(familyText("notes.note.remove"), icon: .trash, destructive: true) {
      confirmRemove = true
    })
    return items
  }

  /// The whole note with the revision last read. A note nobody has named keeps the name it was
  /// made with, so what is written under it is saved all the same.
  @MainActor private func save(sealing: Bool) async {
    guard let loaded, loaded.editable, !saving else { return }
    let sent = draft
    let typed = sent.title.trimmingCharacters(in: .whitespacesAndNewlines)
    let title = typed.isEmpty ? familyText("notes.untitled") : typed
    guard sent != saved || (sealing && status == .saved) else { return }
    saving = true
    status = .saving
    defer { saving = false }
    var fields: [String: Any] = [
      "title": title, "body": loaded.rich ? FamilyNoteText.html(fromMarkdown: sent.text) : sent.text,
      "version": sealing
    ]
    fields["summary"] = FamilyNoteText.line(sent.text) ?? NSNull()
    do {
      let answer = try await api.page(
        path, "PATCH", fields, headers: readAt.map { ["If-Match": String(Int($0))] } ?? [:])["data"]
      readAt = answer["revision"].familyNumber ?? readAt
      saved = sent
      status = .saved
    } catch {
      guard api.isActive else { return }
      if (error as? ChatFailure)?.code == "KNOWLEDGE_PAGE_REVISION_CONFLICT" {
        // Somebody else's change got there first: what the server holds replaces what was typed.
        revision += 1
      } else {
        status = .failed
      }
    }
  }

  @MainActor private func move() async {
    guard let target = loaded?.spaces.id(other) else { return }
    await save(sealing: false)
    refusal = nil
    let moved = try? await api.page("/api/v1/knowledge/transfers", "POST", [
      "acknowledged": true, "operation": "move", "pageIds": [pageID],
      "target": ["parentPageId": NSNull(), "spaceId": target] as [String: Any]
    ])
    guard api.isActive else { return }
    if moved == nil { refusal = familyText("notes.move.failed") } else { revision += 1 }
  }

  @MainActor private func remove() async {
    refusal = nil
    let removed = try? await api.page(path, "DELETE")
    guard api.isActive else { return }
    if removed == nil { refusal = familyText("notes.remove.failed") } else { back() }
  }

  @MainActor private func load() async {
    do {
      async let shelves = FamilyNotes.spaces(api)
      let page = try await api.get(path)
      let spaces = try await shelves
      guard !Task.isCancelled, api.isActive else { return }
      if page.id.isEmpty || page["status"].text == "archived" || !page["deletedAt"].text.isEmpty {
        missing = true
        return
      }
      let latest = page["latestVersion"]["body"].text
      let stored = latest.isEmpty ? page["publishedVersion"]["body"].text : latest
      let rich = stored.isEmpty || FamilyNoteText.isHTML(stored)
      let text = rich ? FamilyNoteText.markdown(fromHTML: stored) : stored
      // A note made a moment ago is called "New note": its name is asked for, not typed over.
      let given = page["title"].text
      let read = Draft(title: given == familyText("notes.untitled") ? "" : given, text: text)
      draft = read
      saved = read
      readAt = page["revision"].familyNumber
      status = .idle
      phase = .loaded(Loaded(
        spaces: spaces, shelf: spaces.shelf(of: page["spaceId"].text), rich: rich,
        editable: !page["publishedReadOnly"].yes && (!rich || FamilyNoteText.editable(stored))))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if (error as? ChatFailure)?.status == 404 {
        missing = true
      } else if case .loading = phase {
        phase = .failed(familyText("notes.error"))
      }
    }
  }
}
