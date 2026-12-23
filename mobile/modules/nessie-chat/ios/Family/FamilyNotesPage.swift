import NessieUI
import SwiftUI

/// The two shelves of notes, from reads the work interface already makes: Family notes are the
/// documents space of the family's own project, which everyone in the family reads and writes;
/// My notes are the person's own space, which only they can read
/// (`admin/src/family/notes/useFamilyNotes.ts`).
enum FamilyNotes {
  enum Shelf: String { case family, mine }

  struct Spaces: Equatable {
    /// Nil when the family has no chat yet, and so no project of its own.
    let family: String?
    let mine: String

    func id(_ shelf: Shelf) -> String? { shelf == .family ? family : mine }

    func shelf(of space: String) -> Shelf? {
      space.isEmpty ? nil : space == family ? .family : space == mine ? .mine : nil
    }
  }

  static func spaces(_ api: ChatAPI) async throws -> Spaces {
    async let project = FamilyHousehold.projectID(api)
    let mine = try await api.get("/api/v1/knowledge/my-docs", "POST", [:])["spaceId"].text
    var family: String?
    if let id = try await project {
      family = try await api.get(
        "/api/v1/knowledge/projects/" + ClientsLink.segment(id) + "/documents", "POST", [:]).id
    }
    return Spaces(family: family, mine: mine)
  }

  /// A note is a live document of its space; folders, files and spreadsheets are not notes.
  /// Newest change first.
  static func notes(_ api: ChatAPI, space: String) async throws -> [ChatValue] {
    try await api.get("/api/v1/knowledge/spaces/" + ClientsLink.segment(space) + "/page-summaries").items
      .filter { $0["kind"].text == "document" && $0["status"].text != "archived" && $0["deletedAt"].text.isEmpty }
      .sorted { ($1["updatedAt"].text, $0.id) < ($0["updatedAt"].text, $1.id) }
  }

  /// Every word typed must appear in the title or the line, in any order and any case.
  static func matches(_ note: ChatValue, _ query: String) -> Bool {
    let words = query.lowercased().split(whereSeparator: \.isWhitespace)
    let text = (note["title"].text + " " + note["summary"].text).lowercased()
    return words.allSatisfy { text.contains($0) }
  }

  /// "Changed today at 09:30", "Changed on Thursday", "Changed on 3 Dec".
  static func changed(_ instant: String, now: Date = Date()) -> String? {
    guard let moment = FamilyDay.instant(instant) else { return nil }
    let days = FamilyDay.calendar.dateComponents(
      [.day], from: FamilyDay.startOfDay(moment), to: FamilyDay.startOfDay(now)).day ?? 0
    if days <= 0 { return familyText("notes.changed.today", ["time": FamilyDay.time(moment)]) }
    if days < 7 {
      let day = moment.formatted(Date.FormatStyle(locale: chatLocale()).weekday(.wide))
      return familyText("notes.changed.day", ["day": day])
    }
    return familyText("notes.changed.date", ["date": FamilyDay.dayAndMonth(moment)])
  }
}

/// `/family/notes` — both shelves on one screen, a search over what their rows show, and New
/// note, which asks where the note should go.
struct FamilyNotesPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  private struct Loaded {
    let spaces: FamilyNotes.Spaces
    let family: [ChatValue]
    let mine: [ChatValue]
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
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
        NessieSearchField(text: $query, placeholder: familyText("notes.search.placeholder"))
          .accessibilityLabel(familyText("notes.search.label"))
          .nessiePageMargin()
        if let refusal { FamilyRefusalLine(text: refusal) }
        let family = loaded.family.filter { FamilyNotes.matches($0, query) }
        let mine = loaded.mine.filter { FamilyNotes.matches($0, query) }
        let searching = !query.trimmingCharacters(in: .whitespaces).isEmpty
        if searching, family.isEmpty, mine.isEmpty {
          Text(familyText("notes.search.none")).nessieText(.body, .inkMuted).nessiePageMargin()
        } else {
          if loaded.spaces.family != nil, !searching || !family.isEmpty { shelf(.family, family) }
          if !searching || !mine.isEmpty { shelf(.mine, mine) }
        }
      })
    })
    .navigationTitle(familyText("notes.title"))
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        NessieIconButton(.plus, label: familyText("notes.newNote"), variant: .plain, size: .compact) {
          if loaded?.spaces.family == nil { make(.mine) } else { choosing = true }
        }
        .disabled(making || loaded == nil)
      }
    }
    .nessieActions(
      familyText("notes.new.title"), isPresented: $choosing,
      items: [
        NessieMenuItem(familyText("notes.shelf.family.title"), icon: .users) { make(.family) },
        NessieMenuItem(familyText("notes.shelf.mine.title"), icon: .lock) { make(.mine) }
      ],
      cancelTitle: familyText("notes.new.cancel"))
    .task(id: revision) { await load() }
  }

  private func shelf(_ shelf: FamilyNotes.Shelf, _ notes: [ChatValue]) -> some View {
    let key = "notes.shelf." + shelf.rawValue
    return NessieSection(familyText(key + ".title"), footer: familyText(key + ".who")) {
      if notes.isEmpty {
        Text(familyText(key + ".empty")).nessieText(.body, .inkMuted).nessiePageMargin()
      }
      ForEach(notes, id: \.id) { note in
        let title = note["title"].text
        NessieListRow(
          title.isEmpty ? familyText("notes.untitled") : title,
          subtitle: note["summary"].text.isEmpty ? nil : note["summary"].text,
          meta: FamilyNotes.changed(note["updatedAt"].text), leading: .icon(.note, tone: .neutral),
          accessory: .chevron, titleLines: 1, subtitleLines: 2
        ) { navigate(FamilyRoute.note(note.id)) }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.notes." + shelf.rawValue)
  }

  private func make(_ shelf: FamilyNotes.Shelf) {
    guard !making, let space = loaded?.spaces.id(shelf) else { return }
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
      let spaces = try await FamilyNotes.spaces(api)
      async let mine = FamilyNotes.notes(api, space: spaces.mine)
      var family: [ChatValue] = []
      if let space = spaces.family { family = try await FamilyNotes.notes(api, space: space) }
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
