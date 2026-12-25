import NessieUI
import SwiftUI

/// `/family/help` — how Nessie Family works, as the chapters of the family website's help page
/// (`admin/src/family/help`). Each row opens the page at its chapter, in the person's language.
struct FamilyHelpPage: View {
  let screen: FamilyScreen

  private struct Chapter: Identifiable {
    /// The site's stable heading id.
    let id: String
    let key: String
    var reach: Reach = .everyone
  }

  /// Who a chapter is about: what that person can open.
  private enum Reach { case everyone, parents, safe, grownUps, beyondYoung }

  private static let chapters = [
    Chapter(id: "starting", key: "starting", reach: .parents),
    Chapter(id: "who-is-in-a-family", key: "who"),
    Chapter(id: "what-parents-can-see", key: "parents"),
    Chapter(id: "about-helpers", key: "helpers"),
    Chapter(id: "home", key: "home"),
    Chapter(id: "chat", key: "chat"),
    Chapter(id: "lists", key: "lists", reach: .beyondYoung),
    Chapter(id: "calendar", key: "calendar", reach: .beyondYoung),
    Chapter(id: "notes", key: "notes", reach: .beyondYoung),
    Chapter(id: "the-safe", key: "safe", reach: .safe),
    Chapter(id: "keeping-children-safe", key: "safety", reach: .grownUps),
    Chapter(id: "me", key: "me"),
    Chapter(id: "plans", key: "plans", reach: .parents),
  ]

  private struct Reader {
    let viewer: FamilyViewer
    let keepsSafe: Bool
  }

  @Environment(\.openURL) private var openURL
  @State private var phase: NessieLoadPhase<Reader> = .loading
  @State private var attempt = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .list, retry: { attempt += 1 }, content: { rows($0) })
    })
    .navigationTitle(familyHomeText("help.title"))
    .task(id: attempt) { await load() }
  }

  @ViewBuilder private func rows(_ reader: Reader) -> some View {
    Text(familyHomeText("help.subtitle")).nessieText(.label, .inkMuted).nessiePageMargin()
    NessieSection(footer: familyHomeText("help.opensSite")) {
      ForEach(Self.chapters.filter { reaches($0.reach, reader) }) { chapter in
        NessieListRow(
          familyHomeText("help.chapters." + chapter.key + ".title"),
          subtitle: familyHomeText("help.chapters." + chapter.key + ".line"),
          leading: .icon(.externalLink), subtitleLines: 3
        ) { open(chapter) }
      }
    }
  }

  private func reaches(_ reach: Reach, _ reader: Reader) -> Bool {
    let viewer = reader.viewer
    switch reach {
    case .everyone: return true
    case .parents: return viewer.parent && !viewer.supervised
    case .safe: return !viewer.supervised && (viewer.parent || reader.keepsSafe)
    case .grownUps: return !viewer.supervised
    case .beyondYoung: return viewer.presentation != .young
    }
  }

  private func open(_ chapter: Chapter) {
    let page = chatLocale().language.languageCode?.identifier == "cs" ? "/cs/napoveda" : "/help"
    guard let url = URL(string: "https://family.nessie.works" + page + "#" + chapter.id) else { return }
    openURL(url)
  }

  @MainActor private func load() async {
    do {
      let viewer = try await FamilyViewer.load(api)
      // When it cannot be asked, only the Safe's chapter is left out, as on the web.
      let keepsSafe = (try? await keepsSafe(viewer)) ?? false
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Reader(viewer: viewer, keepsSafe: keepsSafe))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, (error as? ChatFailure)?.refusedDefinitively != true { return }
      phase = .failed(familyHomeText("me.loadFailed"))
    }
  }

  /// Only a grown-up who is not a parent has to be asked about: a member of the parents'
  /// project keeps the Safe, and the API lists that project only to its members.
  @MainActor private func keepsSafe(_ viewer: FamilyViewer) async throws -> Bool {
    guard !viewer.parent, !viewer.supervised, let home = try await FamilyHousehold.projectID(api) else {
      return false
    }
    return try await api.get("/api/v1/tasks/projects").items.contains {
      $0.id != home && $0["visibility"].text == "protected" && $0["archivedAt"].text.isEmpty
        && $0["deletedAt"].text.isEmpty
    }
  }

  private var api: ChatAPI { screen.api }
}
