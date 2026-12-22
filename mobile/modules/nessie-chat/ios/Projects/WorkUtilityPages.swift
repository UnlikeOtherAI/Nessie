import NessieUI
import SwiftUI

/// `/search` — Native cross-entity full-text and semantic search.
struct GlobalSearchNativePage: View {
  /// Nil until the app has its session. What is typed meanwhile is searched for then.
  let api: ChatAPI?
  let navigate: (String) -> Void

  @State private var query: String
  @State private var mode: String
  @State private var phase: NessieLoadPhase<[ChatValue]> = .loaded([])
  @State private var searched = false

  init(api: ChatAPI?, initialQuery: String, initialMode: String, navigate: @escaping (String) -> Void) {
    self.api = api
    self.navigate = navigate
    _query = State(initialValue: initialQuery)
    _mode = State(initialValue: initialMode == "semantic" ? "semantic" : "fulltext")
  }

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieSearchField(text: $query, placeholder: projectsText("search.placeholder"))
        .nessiePageMargin()
      NessieSegmentedControl(
        projectsText("search.modeLabel"),
        selection: $mode,
        options: [
          NessieOption("fulltext", projectsText("search.fulltext")),
          NessieOption("semantic", projectsText("search.semantic"))
        ]
      )
      .nessiePageMargin()
      if query.trimmingCharacters(in: .whitespacesAndNewlines).count < 2 {
        NessieEmptyState(projectsText("search.enterQuery"), icon: .search)
      } else {
        NessieLoadState(phase, skeleton: .list, retry: { Task { await runSearch() } }, content: { hits in
          if hits.isEmpty && searched {
            NessieEmptyState(projectsText("search.noResults"), icon: .search)
          } else {
            let grouped = Dictionary(grouping: hits) { $0["kind"].text }
            let kinds = grouped.keys.sorted()
            ForEach(kinds, id: \.self) { kind in
              let kindKey = "search.kinds." + kind
              let header = projectsText(kindKey) == kindKey ? kind.capitalized : projectsText(kindKey)
              NessieSection(header) {
                ForEach(grouped[kind] ?? [], id: \.self) { hit in
                  let card = hit["card"]
                  let passage = hit["passage"]["text"].text
                  let dest = card["destination"].text
                  NessieListRow(
                    card["title"].text,
                    subtitle: projectsDetails(passage, card["context"].text),
                    leading: .icon(.search, tone: .accent),
                    accessory: dest.isEmpty ? .none : .chevron
                  ) {
                    if !dest.isEmpty { navigate(dest) }
                  }
                }
              }
            }
          }
        })
      }
    }
    .sectionTitle(projectsText("search.title"))
    .task(id: Asked(query: query, mode: mode, session: api.map(ObjectIdentifier.init))) {
      try? await Task.sleep(nanoseconds: 250_000_000)
      await runSearch()
    }
  }

  private struct Asked: Equatable {
    let query, mode: String
    let session: ObjectIdentifier?
  }

  private func runSearch() async {
    let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmed.count >= 2 else {
      searched = false
      phase = .loaded([])
      return
    }
    phase = .loading
    guard let api else { return }
    let wireMode = mode == "semantic" ? "hybrid" : "lexical"
    let path = "/api/v1/messaging/search?query=" + ClientsLink.segment(trimmed) + "&mode=" + wireMode
    do {
      let resp = try await api.get(path)
      guard !Task.isCancelled, api.isActive else { return }
      searched = true
      phase = .loaded(resp["hits"].items)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("search.searchFailed"))
    }
  }
}

/// `/news` — Native News feed with unread clearing and notification mute toggle.
struct NewsNativePage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<ChatValue> = .loading
  private var showsInternal: Bool {
    if case .loaded(let feed) = phase { return feed["internalNotes"].yes }
    return false
  }

  @State private var muted = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NewsReleaseRows(api: api, showsInternal: showsInternal)
      NessieLoadState(phase, skeleton: .cards, retry: { revision += 1 }, content: { feed in
        let articles = feed["articles"].items
        NessieSection {
          NessieSwitchRow(
            projectsText("announcements.muteNotifications"),
            isOn: Binding(get: { muted }, set: { next in
              muted = next
              Task { await setMuted(next) }
            })
          )
        }
        if articles.isEmpty {
          NessieEmptyState(projectsText("announcements.noNews"), icon: .announcements)
        } else {
          ForEach(articles, id: \.id) { article in
            NessieCard {
              NessieCardHeader(
                article["title"].text,
                eyebrow: DevTime.relative(article["publishedAt"].text)
              )
              if !article["body"].text.isEmpty {
                Text(article["body"].text).nessieText(.body, .ink)
              }
            }
            .nessiePageMargin()
          }
        }
      })
    }
    .navigationTitle(projectsText("announcements.newsTitle"))
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let feed = try await api.get("/api/v1/billing-platform/news")
      guard !Task.isCancelled, api.isActive else { return }
      muted = feed["notificationsMuted"].yes
      phase = .loaded(feed)
      let maxVersion = feed["articles"].items.map { $0["publicationVersion"].count }.max() ?? 0
      let unreadCount = feed["unreadCount"].count
      if unreadCount > 0 && maxVersion > 0 {
        _ = try? await api.get("/api/v1/billing-platform/news/read", "POST", ["throughVersion": maxVersion])
      }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("announcements.newsLoadFailed"))
    }
  }

  private func setMuted(_ next: Bool) async {
    do {
      _ = try await api.get("/api/v1/billing-platform/news/preferences", "PATCH", ["notificationsMuted": next])
    } catch {
      toast = NessieToast(projectsText("announcements.muteSaveFailed"))
    }
  }
}

/// `/feedback` — Native Nessie Support feedback list and submission sheet.
struct FeedbackNativePage: View {
  let api: ChatAPI

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var showCompose = false
  @State private var title = ""
  @State private var details = ""
  @State private var sending = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { items in
        NessieSection(projectsText("feedback.list.heading")) {
          if items.isEmpty {
            NessieEmptyState(projectsText("feedback.list.empty"), icon: .message)
          } else {
            ForEach(items, id: \.id) { item in
              let status = item["status"].text
              let statusKey = "feedback.status." + status
              let label = projectsText(statusKey) == statusKey ? status.capitalized : projectsText(statusKey)
              NessieListRow(
                item["title"].text,
                subtitle: projectsDetails(item["body"].text, DevTime.relative(item["createdAt"].text)),
                accessory: status.isEmpty ? .none : .pill(label, tone: projectsStatusTone(status))
              )
            }
          }
        }
      })
    }
    .overlay(alignment: .bottomTrailing) {
      NessieFAB(.plus, label: projectsText("feedback.compose.heading")) {
        title = ""
        details = ""
        showCompose = true
      }
      .padding(NessieSpace.s16)
    }
    .navigationTitle(projectsText("feedback.title"))
    .nessieSheet(
      projectsText("feedback.compose.heading"),
      isPresented: $showCompose,
      size: .large,
      confirm: NessieSheetAction(
        projectsText("common.siteAgent.send"),
        disabled: title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          || details.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending,
        isLoading: sending
      ) { Task { await submit() } }
    ) {
      NessieNotice(projectsText("feedback.compose.description"), tone: .info).nessiePageMargin()
      NessieFormField(projectsText("feedback.compose.title"), isRequired: true) {
        NessieTextField(projectsText("feedback.compose.titlePlaceholder"), text: $title)
      }
      .nessiePageMargin()
      NessieFormField(projectsText("feedback.compose.details"), isRequired: true) {
        NessieTextArea(projectsText("feedback.compose.detailsPlaceholder"), text: $details)
      }
      .nessiePageMargin()
    }
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let items = try await api.get("/api/v1/billing-platform/feedback").items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(items)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("feedback.list.error"))
    }
  }

  private func submit() async {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedBody = details.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedTitle.isEmpty, !trimmedBody.isEmpty, !sending else { return }
    sending = true
    defer { sending = false }
    do {
      _ = try await api.get(
        "/api/v1/billing-platform/feedback", "POST", ["title": trimmedTitle, "body": trimmedBody])
      showCompose = false
      toast = NessieToast(projectsText("feedback.status.sent"))
      revision += 1
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}
