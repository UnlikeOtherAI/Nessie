import Foundation

/// Where one integration can be connected from, per scope.
struct AppsIntegrationWay {
  let scope: String
  var path: String?
}

/// The services corporate teams connect, each with every way it can be connected.
struct AppsIntegration {
  let slug: String
  let purpose: String
  let ways: [AppsIntegrationWay]

  var tickets: Bool { ["jira", "linear", "github", "trello"].contains(slug) }
  /// Research, local models and memory are switched on, not signed in to: none has accounts to list.
  var hasAccounts: Bool { !["deep-water", "local-ai", "memory"].contains(slug) }

  var name: String {
    switch slug {
    case "jira": return "Jira"
    case "linear": return "Linear"
    case "github": return "GitHub"
    case "trello": return "Trello"
    default: return adminText("settingsConnections.integrations.services.\(slug).name")
    }
  }

  func sentence(_ scope: String) -> String {
    let values = ["service": name]
    if tickets { return adminText("settingsConnections.integrations.services.tickets.\(scope)", values) }
    return adminText("settingsConnections.integrations.services.\(slug).\(scope)", values)
  }

  func about(slackPosting: Bool) -> String {
    if tickets {
      return adminText("settingsConnections.integrations.services.tickets.about", ["service": name])
    }
    if slug == "slack" && !slackPosting {
      return adminText("settingsConnections.integrations.services.slack.aboutPostingOff")
    }
    return adminText("settingsConnections.integrations.services.\(slug).about")
  }

  var communityNote: String? {
    if tickets {
      return adminText("settingsConnections.integrations.services.tickets.community", ["service": name])
    }
    guard ["google-workspace", "microsoft-365", "slack"].contains(slug) else { return nil }
    return adminText("settingsConnections.integrations.services.\(slug).community")
  }

  private static func entry(
    _ slug: String, _ purpose: String, you: String?, project: String?, company: String?
  ) -> AppsIntegration {
    AppsIntegration(
      slug: slug, purpose: purpose,
      ways: [
        AppsIntegrationWay(scope: "you", path: you),
        AppsIntegrationWay(scope: "project", path: project),
        AppsIntegrationWay(scope: "company", path: company),
      ])
  }

  static func find(_ slug: String) -> AppsIntegration? {
    let connections = "/admin/connections"
    switch slug {
    case "cloud-browser": return entry(slug, "Browsers", you: nil, project: nil, company: connections)
    case "deep-water": return entry(slug, "Research", you: nil, project: nil, company: nil)
    case "jira", "linear", "github", "trello":
      return entry(slug, "Tickets and code", you: nil, project: "/projects", company: nil)
    case "google-workspace", "microsoft-365":
      return entry(slug, "Mail and calendar", you: nil, project: nil, company: connections)
    case "local-ai": return entry(slug, "AI", you: nil, project: nil, company: "/admin/models")
    case "memory": return entry(slug, "AI", you: "/admin/agents", project: nil, company: nil)
    case "slack": return entry(slug, "Chat", you: nil, project: nil, company: nil)
    default: return nil
    }
  }
}
