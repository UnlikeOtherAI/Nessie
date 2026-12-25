import NessieUI
import SwiftUI

/// Domain A3: Agent Store, Site Agents & Agent Templates.
struct AdminStoreRouter: View {
  let session: AdminSession

  var body: some View {
    screen.id(session.route.pathname)
  }

  @ViewBuilder private var screen: some View {
    switch session.route.section {
    case .agentStore:
      AgentStoreScreen(session: session)
    case .storeListing(let slug):
      StoreListingScreen(session: session, slug: slug)
    case .storeReview:
      StoreReviewScreen(session: session)
    case .storeSubmission(let versionID):
      StoreSubmissionScreen(session: session, versionID: versionID)
    case .siteAgents:
      SiteAgentsScreen(session: session)
    case .newSiteAgent:
      NewSiteAgentScreen(session: session)
    case .siteAgent(let id):
      SiteAgentScreen(session: session, installationID: id)
    case .templates:
      AgentTemplatesScreen(session: session)
    case .template(let key):
      AgentTemplateScreen(session: session, templateKey: key)
    case .newTemplateMember(let key):
      TemplateMemberScreen(session: session, templateKey: key, memberID: nil)
    case .templateMember(let key, let memberID):
      TemplateMemberScreen(session: session, templateKey: key, memberID: memberID)
    default:
      EmptyView()
    }
  }
}
