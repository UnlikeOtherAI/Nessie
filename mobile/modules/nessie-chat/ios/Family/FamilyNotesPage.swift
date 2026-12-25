import NessieUI
import SwiftUI
import UIKit

/// `/family/notes` and one note at `/family/notes/:pageId`.
struct FamilyNotesPage: View {
  let screen: FamilyScreen

  var body: some View {
    let noteID = screen.route.value(2)
    if noteID.isEmpty {
      FamilyNotesShelves(screen: screen)
    } else {
      FamilyNotesView(screen: screen, noteID: noteID).id(noteID)
    }
  }
}

/// Family notes, then My notes, each newest first, with one search field over both.
struct FamilyNotesShelves: View {
  let screen: FamilyScreen
  /// The address open beside this list, when it stands in the iPad's list column.
  var current: String?
  @Environment(\.nativeListColumn) private var listColumn

  private struct Shelves {
    var spaces: FamilyNotesSpaces
    var family: [DocsPage]
    var mine: [DocsPage]
    func notes(_ shelf: FamilyNotesShelf) -> [DocsPage] { shelf == .family ? family : mine }
  }

  @State private var shelves: NessieLoadPhase<Shelves> = .loading
  @State private var query = ""
  @State private var choosing = false
  @State private var creating: FamilyNotesShelf?
  @State private var failed = false
  @State private var revision = 0

  private var api: ChatAPI { screen.api }
  @Environment(\.horizontalSizeClass) private var sizeClass

  /// The screen beside the list column has no shelves of its own to show: it asks for a note.
  private var picksOne: Bool {
    !listColumn && sizeClass == .regular && UIDevice.current.userInterfaceIdiom == .pad
  }

  var body: some View {
    NessieScreen(
      surface: .grouped, width: sizeClass == .regular ? .full : .readable, onRefresh: { await load(force: true) },
      content: {
      if picksOne {
        NessieEmptyState(familyHouseText("notes.title"), message: familyHouseText("notes.pick"), icon: .document)
      } else {
        NessieLoadState(shelves, retry: { revision += 1 }, content: { loaded in shelfList(loaded) })
      }
    })
    .navigationTitle(familyHouseText("notes.title"))
    .toolbar {
      NessieBarItems {
        NessieIconButton(.plus, label: familyHouseText("notes.newNote"), variant: .plain, size: .compact) {
          choose()
        }
      }
    }
    .nessieSheet(familyHouseText("notes.new.title"), isPresented: $choosing) { choices }
    .modifier(ClientsInboxLive(api: api, key: "family-notes", interval: 60, events: ["directory.updated"]) {
      await load(force: true)
    })
    // A note renamed or moved beside the list changes its row, so the shelves are read again.
    .task(id: "\(revision) \(current ?? "")") {
      if !picksOne { await load(force: revision > 0 || listColumn) }
    }
  }

  @ViewBuilder private func shelfList(_ loaded: Shelves) -> some View {
    // The column's bar is the host's, so New note is a row of the list there.
    if listColumn {
      NessieSection {
        NessieListRow(familyHouseText("notes.newNote"), leading: .icon(.plus)) { choose() }
      }
    }
    NessieTextField(familyHouseText("notes.search.placeholder"), text: $query, icon: .search)
      .accessibilityLabel(familyHouseText("notes.search.label"))
      .nessiePageMargin()
    if listColumn {
      ForEach(FamilyNotesShelf.allCases) { shelf in section(shelf, loaded) }
    } else {
      FamilyCardGrid {
        ForEach(FamilyNotesShelf.allCases) { shelf in section(shelf, loaded) }
      }
    }
  }

  private func choose() {
    failed = false
    choosing = true
  }

  private func isOpen(_ note: DocsPage) -> Bool {
    current.map(ChatPath.pathname) == FamilyRoute.note(note.id)
  }

  private func section(_ shelf: FamilyNotesShelf, _ loaded: Shelves) -> some View {
    let notes = loaded.notes(shelf).filter { FamilyNotes.matches($0, query) }
    let searching = !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    return NessieSection(shelf.word("title"), footer: shelf.word("who")) {
      if notes.isEmpty {
        NessieListRow(searching ? familyHouseText("notes.search.none") : shelf.word("empty"))
      }
      ForEach(notes, id: \.id) { note in
        NessieListRow(
          note.title, subtitle: note.summary.isEmpty ? nil : note.summary, meta: FamilyNotes.changed(note),
          accessory: .chevron, isSelected: isOpen(note)
        ) { screen.navigate(FamilyRoute.note(note.id)) }
      }
    }
  }

  private var choices: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        ForEach(FamilyNotesShelf.allCases) { shelf in
          NessieListRow(shelf.word("title"), subtitle: shelf.word("who"), accessory: .chevron) {
            Task { await create(shelf) }
          }
        }
      }
      .disabled(creating != nil)
      if failed { FamilyRefusalLine(text: familyHouseText("notes.new.failed")) }
    }
  }

  @MainActor private func create(_ shelf: FamilyNotesShelf) async {
    guard creating == nil, case .loaded(let loaded) = shelves else { return }
    failed = false
    guard let space = loaded.spaces.space(shelf) else {
      failed = true
      return
    }
    creating = shelf
    defer { creating = nil }
    do {
      let page = try await DocsAPI.createPage(
        api, spaceID: space, parentID: nil, kind: "document", title: familyHouseText("notes.untitled"))
      guard api.isActive else { return }
      choosing = false
      screen.navigate(FamilyRoute.note(page.id))
    } catch {
      guard api.isActive else { return }
      failed = true
    }
  }

  /// The kept copy of each shelf is painted first, then the server's answer.
  @MainActor private func load(force: Bool) async {
    do {
      let spaces = try await FamilyNotesSpaces.load(api)
      let kept: (String?) -> [DocsPage]? = { space in
        guard let space else { return [] }
        return api.cachedGet(FamilyNotes.path(space)).map(FamilyNotes.list)
      }
      if case .loading = shelves, let family = kept(spaces.family), let mine = kept(spaces.mine) {
        shelves = .loaded(Shelves(spaces: spaces, family: family, mine: mine))
      }
      var family: [DocsPage] = []
      if let space = spaces.family {
        family = FamilyNotes.list(try await api.get(FamilyNotes.path(space), forceNetwork: force))
      }
      let mine = FamilyNotes.list(try await api.get(FamilyNotes.path(spaces.mine), forceNetwork: force))
      guard !Task.isCancelled, api.isActive else { return }
      shelves = .loaded(Shelves(spaces: spaces, family: family, mine: mine))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = shelves, !DocsAPI.withdrawn(error) { return }
      shelves = .failed(familyHouseText("notes.error"))
    }
  }
}
