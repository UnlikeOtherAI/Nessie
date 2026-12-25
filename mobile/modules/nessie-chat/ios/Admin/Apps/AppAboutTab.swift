import NessieUI
import SwiftUI

/// Overview: what the app carries, who uses it, who publishes it and everything it can do.
struct AppAboutTab: View {
  let session: AdminSession
  let app: ChatValue
  let deepCRM: Bool

  private var tools: [ChatValue] { app["capabilities"]["tools"].items }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection(adminText("apps.detail.details")) {
        NessieValueRow(
          adminText("apps.detail.capabilityCount"), value: String(max(tools.count, app["toolCount"].count)))
        NessieValueRow(adminText("apps.detail.resources"), value: String(app["resourceCount"].count))
        NessieValueRow(adminText("apps.detail.prompts"), value: String(app["promptCount"].count))
        NessieValueRow(adminText("apps.detail.accountCount"), value: String(app["connectionCount"].count))
      }
      agents
      provider
      if deepCRM {
        AppCrmGroups(session: session)
      } else {
        capabilities
        if app["slug"].text == "deep-water" { AppResearchBlock(session: session) }
        if app["slug"].text == "xero" { AppBooksBlock(session: session, app: app) }
      }
    }
  }

  @ViewBuilder private var agents: some View {
    let list = app["agentsWithAccess"].items
    if !list.isEmpty {
      NessieSection(adminText("apps.detail.usedByAgents")) {
        ForEach(list, id: \.self) { agent in
          NessieListRow(
            agent["name"].text, subtitle: agent["role"].appsText,
            leading: .avatar(NessieAvatar(name: agent["name"].text, size: .md)), accessory: .chevron
          ) {
            session.open("/admin/agents/\(adminSegment(agent["agentId"].text))")
          }
        }
      }
    }
  }

  @ViewBuilder private var provider: some View {
    let links = [
      [adminText("apps.detail.website"), app["websiteUrl"].text],
      [adminText("apps.detail.documentation"), app["documentationUrl"].text],
      [adminText("apps.detail.sourceCode"), app["repositoryUrl"].text],
    ].filter { !$0[1].isEmpty }
    if app["vendor"].appsText != nil || !links.isEmpty {
      NessieSection {
        if let vendor = app["vendor"].appsText {
          NessieValueRow(adminText("apps.detail.provider"), value: vendor)
        }
        ForEach(links, id: \.self) { link in
          NessieListRow(link[0], subtitle: link[1], accessory: .chevron) { session.openExternal(link[1]) }
        }
      }
    }
  }

  private var note: String? {
    if app["availableForNewConnections"].appsBool == false { return nil }
    if tools.isEmpty { return adminText("apps.detail.noCapabilities") }
    let connected = app["connections"].items.contains { $0["status"].text == "connected" }
    return connected ? nil : adminText("apps.detail.connectToEnable")
  }

  @ViewBuilder private var capabilities: some View {
    if let note { NessieNotice(note).nessiePageMargin() }
    if tools.isEmpty {
      NessieEmptyState(
        app["availableForNewConnections"].appsBool == false
          ? adminText("apps.catalog.capabilitiesUnavailable") : adminText("apps.detail.emptyCapabilityList"),
        icon: .tools)
    } else {
      NessieSection(adminText("apps.detail.capabilities")) {
        ForEach(tools, id: \.self) { tool in
          NessieListRow(tool["name"].text, subtitle: tool["description"].appsText, subtitleLines: 6)
        }
      }
    }
  }
}
