import NessieUI
import SwiftUI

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
              NewsMedia(api: api, article: article)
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
      let feed = try await api.get("/api/v1/billing-platform/news", forceNetwork: true)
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

/// An article's picture, or the preview of its video: a tap on a video opens it outside the app.
private struct NewsMedia: View {
  @Environment(\.openURL) private var openURL
  let api: ChatAPI
  let article: ChatValue
  @State private var uploaded: UIImage?

  private var videoID: String { article["youtubeId"].text }
  private var picture: String {
    let own = article["imageUrl"].text
    if !own.isEmpty || videoID.isEmpty { return own }
    return "https://i.ytimg.com/vi/" + videoID + "/hqdefault.jpg"
  }

  var body: some View {
    let title = article["title"].text
    if !videoID.isEmpty, let video = chatCardWebURL(article["youtubeUrl"].text) {
      Button { openURL(video) } label: {
        frame.overlay {
          Image(systemName: "play.circle.fill").font(.system(size: 48)).foregroundStyle(.white).shadow(radius: 4)
        }
      }
      .buttonStyle(.plain)
      .accessibilityLabel(projectsText("announcements.playArticle", ["title": title]))
    } else if !picture.isEmpty {
      frame.accessibilityLabel(projectsText("announcements.imageAlt", ["title": title]))
    }
  }

  private var frame: some View {
    Color.clear.aspectRatio(16 / 9, contentMode: .fit)
      .overlay {
        if picture.hasPrefix("/") {
          if let uploaded { Image(uiImage: uploaded).resizable().scaledToFill() } else { ProgressView() }
        } else if let url = chatCardWebURL(picture) {
          AsyncImage(url: url) { phase in
            if let image = phase.image { image.resizable().scaledToFill() }
            else if phase.error != nil { Image(systemName: "photo") }
            else { ProgressView() }
          }
        }
      }
      .clipShape(RoundedRectangle(cornerRadius: 8))
      .task(id: picture + article["updatedAt"].text) { await load() }
  }

  /// An uploaded picture is read with the person's own sign-in.
  @MainActor private func load() async {
    guard picture.hasPrefix("/api/") else { return }
    do {
      let bytes = try await api.bytes(picture)
      guard api.isActive, !Task.isCancelled else { return }
      uploaded = UIImage(data: bytes)
    } catch {
      guard !Task.isCancelled else { return }
      uploaded = UIImage(systemName: "photo")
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
  @State private var file: FeedbackFile?
  @Environment(\.openURL) private var openURL
  @State private var sending = false
  @State private var toast: NessieToast?
  @State private var revision = 0
  @State private var cursor: String?
  @State private var more: NessiePagingState = .more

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
                subtitle: projectsDetails(
                  item["body"].text, DevTime.relative(item["createdAt"].text),
                  item["attachmentFilename"].text.isEmpty ? "" : "📎 " + item["attachmentFilename"].text),
                accessory: status.isEmpty ? .none : .pill(label, tone: projectsStatusTone(status))
              )
              if let issue = URL(string: item["githubIssueUrl"].text), issue.scheme == "https" {
                NessieLink(issueTitle(item["githubIssueNumber"].count)) { openURL(issue) }
                  .nessiePageMargin()
              }
            }
          }
        }
        if cursor != nil {
          NessieLoadMore(more) { Task { await loadMore() } }
        }
      })
    }
    .nessieFloating {
      NessieFAB(.plus, label: projectsText("feedback.compose.heading")) { compose(nil) }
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
      FeedbackAttachmentField(file: $file, disabled: sending)
        .nessiePageMargin()
    }
    .nessieToast($toast)
    .task(id: revision) { await reload() }
    .onAppear {
      if let screenshot = ShakeReport.take(for: api.generation) { compose(screenshot) }
    }
  }

  private func compose(_ attached: FeedbackFile?) {
    title = ""
    details = ""
    file = attached
    showCompose = true
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let page = try await api.page("/api/v1/billing-platform/feedback", forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      cursor = nextCursor(page)
      more = .more
      phase = .loaded(page["data"].items)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !chatAccessLost(error) { return }
      phase = .failed(projectsText("feedback.list.error"))
    }
  }

  private func nextCursor(_ page: ChatValue) -> String? {
    let next = page["meta"]["nextCursor"].text
    return page["meta"]["hasMore"].yes && !next.isEmpty ? next : nil
  }

  private func loadMore() async {
    guard let asked = cursor, more != .loading, case .loaded(let held) = phase else { return }
    more = .loading
    do {
      let page = try await api.page(
        "/api/v1/billing-platform/feedback?cursor=" + ClientsLink.segment(asked), forceNetwork: true)
      guard api.isActive, cursor == asked else { return }
      let known = Set(held.map(\.id))
      phase = .loaded(held + page["data"].items.filter { !known.contains($0.id) })
      cursor = nextCursor(page)
      more = .more
    } catch {
      guard api.isActive else { return }
      more = .failed(projectsText("feedback.list.error"))
    }
  }

  private func issueTitle(_ number: Int) -> String {
    projectsText("feedback.list.viewIssue", ["number": number > 0 ? " #" + String(number) : ""])
  }

  private func submit() async {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    let trimmedBody = details.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedTitle.isEmpty, !trimmedBody.isEmpty, !sending else { return }
    sending = true
    defer { sending = false }
    do {
      var body: [String: Any] = ["title": trimmedTitle, "body": trimmedBody]
      if let file {
        body["attachmentId"] = try await api.upload(file.data, name: file.name, mime: file.mime)["id"].text
      }
      _ = try await api.get("/api/v1/billing-platform/feedback", "POST", body)
      showCompose = false
      toast = NessieToast(projectsText("feedback.status.sent"))
      revision += 1
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}
