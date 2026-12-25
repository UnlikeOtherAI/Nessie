import NessieUI
import SwiftUI

/// The verified tier: the services Nessie connects itself, then every app Nessie vouches for.
struct AppsVerifiedList: View {
  let session: AdminSession
  let query: String
  let onBrowseAll: () -> Void
  @State private var slackPosting = false

  private struct Card {
    let slug: String
    let group: String
  }

  private static let cards = [
    Card(slug: "google-workspace", group: "mail"), Card(slug: "microsoft-365", group: "mail"),
    Card(slug: "slack", group: "chat"), Card(slug: "jira", group: "tickets"),
    Card(slug: "linear", group: "tickets"), Card(slug: "github", group: "tickets"),
    Card(slug: "trello", group: "tickets"), Card(slug: "odoo", group: "business"),
    Card(slug: "google-analytics", group: "analytics"), Card(slug: "cloud-browser", group: "browsers"),
    Card(slug: "deep-water", group: "ai"), Card(slug: "local-ai", group: "ai"),
    Card(slug: "memory", group: "ai"),
  ]

  private func name(_ slug: String) -> String { adminText("apps.integrations.items.\(slug).name") }

  private func detail(_ slug: String) -> String {
    if slug == "slack" && !slackPosting { return adminText("apps.integrations.items.slack.descriptionPostingOff") }
    return adminText("apps.integrations.items.\(slug).description")
  }

  private func category(_ group: String) -> String { adminText("apps.integrations.groups.\(group)") }

  private func matches(_ card: Card) -> Bool {
    guard !query.isEmpty else { return true }
    let text = [name(card.slug), card.slug, category(card.group), detail(card.slug)].joined(separator: " ")
    return text.localizedCaseInsensitiveContains(query)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppsProse(text: adminText("apps.integrations.verifiedLead"))
      let shown = Self.cards.filter(matches)
      if !shown.isEmpty {
        NessieSection {
          ForEach(shown, id: \.slug) { card in
            NessieListRow(
              name(card.slug), subtitle: detail(card.slug),
              meta: category(card.group), leading: .avatar(NessieAvatar(name: name(card.slug), shape: .tile)),
              accessory: .chevron, subtitleLines: 3
            ) {
              session.open("/admin/apps/integrations/\(card.slug)")
            }
          }
        }
      }
      AppsVouchedList(session: session, query: query)
      AppsAction(title: adminText("apps.catalogue.browseAll"), action: onBrowseAll)
    }
    .task {
      if let answer = try? await session.get("/api/v1/comms/providers") {
        slackPosting = answer["slackPosting"].yes
      }
    }
  }
}

/// Every app Nessie vouches for, a page at a time.
struct AppsVouchedList: View {
  let session: AdminSession
  let query: String
  @State private var apps: [ChatValue] = []
  @State private var total = 0
  @State private var loaded = false
  @State private var failed = false
  @State private var loading = false
  @State private var turn = 0

  private func fetch(offset: Int) async throws -> (apps: [ChatValue], total: Int) {
    let answer = try await session.get(
      "/api/v1/integrations/apps?query=\(adminQuery(query))&offset=\(offset)&vouched=true")
    let sum = answer["categories"].items.reduce(0) { $0 + $1["count"].count }
    return (answer["apps"].items, sum)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if failed {
        NessieErrorState(adminText("apps.integrations.moreAppsError"), layout: .inline) { turn += 1 }
      } else if !loaded {
        NessieSpinner()
      } else if apps.isEmpty {
        if !query.isEmpty { AppsProse(text: adminText("apps.integrations.moreAppsEmpty", ["query": query])) }
      } else {
        NessieSection(
          "\(adminText("apps.integrations.moreApps")) · "
            + AppsText.adminPlural("apps.integrations.moreAppsCount", total)
        ) {
          ForEach(apps, id: \.id) { app in
            AppsCard.Row(session: session, app: app) {
              session.open(AppsCard.path(app) + "?connect=true")
            }
          }
        }
        if apps.count < total {
          AppsAction(
            title: loading
              ? adminText("apps.catalogue.loading")
              : adminText("apps.catalogue.loadMore", ["count": String(total - apps.count)]),
            loading: loading
          ) { more() }
        }
      }
    }
    .task(id: "\(query):\(turn)") {
      failed = false
      loaded = false
      do {
        let page = try await fetch(offset: 0)
        if Task.isCancelled { return }
        apps = page.apps
        total = page.total
        loaded = true
      } catch is CancellationError {
        return
      } catch {
        if !Task.isCancelled { failed = true }
      }
    }
  }

  private func more() {
    loading = true
    let asked = query
    Task {
      let page = try? await fetch(offset: apps.count)
      if let page, asked == query {
        apps += page.apps
        total = page.total
      }
      loading = false
    }
  }
}
