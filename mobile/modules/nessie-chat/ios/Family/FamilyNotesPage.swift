import NessieFamilyUI
import NessieUI
import SwiftUI

/// `/family/notes` — both shelves on one screen, a search over what their rows show, and New
/// note, which asks where the note should go.
struct FamilyNotesPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  private struct Loaded {
    let spaces: FamilyNotesSpaces
    let family: [DocsPage]
    let mine: [DocsPage]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var query = ""
  @State private var choosing = false
  @State private var making = false
  @State private var refusal: String?

  private var loaded: Loaded? {
    if case .loaded(let value) = phase { return value }
    return nil
  }

  var body: some View {
    FamilyScreen(
      familyText("notes.title"), onRefresh: { await load() },
      actions: {
        FamilyHeaderAction(familyText("notes.newNote")) {
          if loaded?.spaces.family == nil { make(.mine) } else { choosing = true }
        }
        .disabled(making || loaded == nil)
        // On a tablet the question points at what asked it.
        .nessieActions(
          familyText("notes.new.title"), isPresented: $choosing,
          items: [
            NessieMenuItem(familyText("notes.shelf.family.title"), icon: .users) { make(.family) },
            NessieMenuItem(familyText("notes.shelf.mine.title"), icon: .lock) { make(.mine) }
          ],
          cancelTitle: familyText("notes.new.cancel"))
      }, content: { FamilyLoad(phase: phase, rows: 6, retry: { revision += 1 }, content: shelves).nessiePageMargin() })
    .task(id: revision) { await load() }
  }

  @ViewBuilder private func shelves(_ loaded: Loaded) -> some View {
    FamField(
      familyText("notes.search.placeholder"), text: $query, label: familyText("notes.search.label"), icon: .search,
      submit: .search)
    if let refusal { FamilyRefusal(refusal) }
    let family = loaded.family.filter { FamilyNotes.matches($0, query) }
    let mine = loaded.mine.filter { FamilyNotes.matches($0, query) }
    let searching = !query.trimmingCharacters(in: .whitespaces).isEmpty
    if searching, family.isEmpty, mine.isEmpty {
      FamQuiet(familyText("notes.search.none"))
    } else {
      if loaded.spaces.family != nil, !searching || !family.isEmpty { shelf(.family, family) }
      if !searching || !mine.isEmpty { shelf(.mine, mine) }
    }
  }

  private func shelf(_ shelf: FamilyNotesShelf, _ notes: [DocsPage]) -> some View {
    FamSection(shelf.word("title")) {
      Text(shelf.word("who")).famText(.note, \.inkMuted)
      if notes.isEmpty { FamQuiet(shelf.word("empty")).padding(.top, FamSpace.small) }
      FamRows {
        ForEach(notes, id: \.id) { note in
          FamRow(
            note.title.isEmpty ? familyText("notes.untitled") : note.title, line: note.summary,
            action: { navigate(FamilyRoute.note(note.id)) },
            mark: { FamRowIcon(.note) },
            trailing: {
              Text(FamilyNotes.changed(note)).famText(.small, \.inkMuted)
                .multilineTextAlignment(.trailing).frame(maxWidth: 110)
            })
        }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.notes." + shelf.rawValue)
  }

  private func make(_ shelf: FamilyNotesShelf) {
    guard !making, let space = loaded?.spaces.space(shelf) else { return }
    making = true
    refusal = nil
    Task { @MainActor in
      defer { making = false }
      let made = try? await api.get(
        "/api/v1/knowledge/spaces/" + ClientsLink.segment(space) + "/pages", "POST",
        ["kind": "document", "title": familyText("notes.untitled")])
      guard api.isActive else { return }
      if let made, !made.id.isEmpty {
        navigate(FamilyRoute.note(made.id))
      } else {
        refusal = familyText("notes.new.failed")
      }
    }
  }

  @MainActor private func load() async {
    do {
      let spaces = try await FamilyNotesSpaces.load(api)
      async let mine = FamilyNotes.list(api.get(FamilyNotes.path(spaces.mine)))
      var family: [DocsPage] = []
      if let space = spaces.family { family = FamilyNotes.list(try await api.get(FamilyNotes.path(space))) }
      let own = try await mine
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(spaces: spaces, family: family, mine: own))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("notes.error"))
    }
  }
}
