import NessieUI
import SwiftUI

/// What everyone using this Nessie is told: the strip above the app and the articles in News.
struct AdvancedAnnouncementsScreen: View {
  static let path = "/api/v1/billing-platform/platform/announcements"

  let session: AdminSession
  @StateObject private var actions = AdvancedActions()
  @State private var tab: String

  init(session: AdminSession) {
    self.session = session
    let news = session.query["tab"] == "news" || session.query["article"] != nil
    _tab = State(initialValue: news ? "news" : "strip")
  }

  var body: some View {
    AdminScreen(
      title: adminText("announcements.title"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      NessieTabStrip(selection: $tab, tabs: [
        NessieTab("strip", adminText("announcements.stripTab")),
        NessieTab("news", adminText("announcements.newsTab"))
      ])
      AdvancedRead(
        key: "announcements", version: actions.version, failure: adminText("announcements.loadFailed"),
        load: { try await session.get(Self.path) },
        content: { found in
          if tab == "news" {
            AdvancedNews(session: session, actions: actions, articles: found["articles"].items)
          } else {
            AdvancedStrip(session: session, banner: found["banner"]) { actions.refresh() }
          }
        })
    }
  }
}

/// The message above the app. It saves as it changes, and is never saved empty.
private struct AdvancedStrip: View {
  let session: AdminSession
  let changed: () -> Void
  @StateObject private var autosave = AdvancedAutosave()
  @State private var text: String
  @State private var link: String
  @State private var active: Bool
  @State private var touched = false

  init(session: AdminSession, banner: ChatValue, changed: @escaping () -> Void) {
    self.session = session
    self.changed = changed
    _text = State(initialValue: banner["text"].text)
    _link = State(initialValue: banner["linkUrl"].text)
    _active = State(initialValue: banner["active"].yes)
  }

  private var missing: Bool { touched && text.advancedTrimmed.isEmpty }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedText(adminText("announcements.stripDescription"))
      AdvancedLongInput(
        label: adminText("announcements.stripText"), text: typed($text, most: 240), required: true,
        error: missing ? adminText("announcements.stripTextRequired") : nil, lines: 2)
      AdvancedInput(
        label: adminText("announcements.linkOptional"), text: typed($link, most: 2_000),
        help: adminText("announcements.linkHelp"), code: true)
      NessieSection {
        NessieSwitchRow(
          adminText("announcements.showEveryone"),
          isOn: Binding(get: { active }, set: { next in
            touched = true
            guard !missing else { return }
            active = next
            save(now: true)
          }))
      }
      AdvancedSaveLine(autosave: autosave)
    }
    .onDisappear { autosave.flush() }
  }

  private func typed(_ value: Binding<String>, most: Int) -> Binding<String> {
    Binding(get: { value.wrappedValue }, set: { next in
      let kept = String(next.prefix(most))
      guard kept != value.wrappedValue else { return }
      value.wrappedValue = kept
      touched = true
      save(now: false)
    })
  }

  private func save(now: Bool) {
    guard !text.advancedTrimmed.isEmpty else { return autosave.forget() }
    let body: [String: Any] = [
      "text": text.advancedTrimmed, "linkUrl": advancedOrNull(link.advancedTrimmed.advancedFilled),
      "active": active
    ]
    autosave.save(
      now: now, refused: { _ in autosave.refusal = adminText("announcements.stripSaveFailed") },
      work: {
        try await session.put(AdvancedAnnouncementsScreen.path + "/banner", body)
        changed()
      })
  }
}

/// The articles, published ones and drafts. An article opens where it is edited.
private struct AdvancedNews: View {
  let session: AdminSession
  @ObservedObject var actions: AdvancedActions
  let articles: [ChatValue]
  @State private var creating = false
  @State private var editing: ChatValue?
  @State private var arrived = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedButton(adminText("announcements.newArticle"), variant: .primary) { creating = true }
      AdvancedOutcome(actions: actions)
      if articles.isEmpty {
        NessieEmptyState(adminText("announcements.noArticles"))
      } else {
        AdvancedPages(articles, id: \.id, title: adminText("announcements.articles")) { article in
          let draft = article["publishedAt"].text.isEmpty
          NessieListRow(
            article["title"].text,
            subtitle: draft ? adminText("announcements.draft") : adminText("announcements.published"),
            accessory: .chevron
          ) { editing = article }
        }
      }
    }
    .onAppear {
      guard !arrived else { return }
      arrived = true
      if let asked = session.query["article"] { editing = articles.first { $0.id == asked } }
    }
    .nessieSheet(adminText("announcements.newArticle"), isPresented: $creating, size: .large) {
      AdvancedNewsArticle(session: session, changed: { actions.refresh() }, finish: { published in
        creating = false
        actions.refresh()
        actions.notice = published
          ? adminText("announcements.articleSaved") : adminText("announcements.draftSaved")
      })
    }
    .nessieSheet(adminText("announcements.editArticle"), isPresented: .advancedPresence($editing), size: .large) {
      if let editing {
        AdvancedNewsArticle(
          session: session, article: editing, changed: { actions.refresh() },
          finish: { _ in
            self.editing = nil
            actions.refresh()
          })
        .id(editing.id)
      }
    }
  }
}
