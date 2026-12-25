import NessieUI
import SwiftUI

/// Domain A8: AI Models, Security & Advanced/Super-Admin tools.
struct AdminAdvancedRouter: View {
  let session: AdminSession

  /// Another address is another screen, never the same one with what was typed before.
  var body: some View { screen.id(session.route.path) }

  @ViewBuilder private var screen: some View {
    switch session.route.section {
    case .models: AdvancedModelsScreen(session: session)
    case .security: AdvancedSecurityScreen(session: session)
    case .auditEntry(let id): AdvancedAuditEntry(session: session, id: id)
    case .program(let id): AdvancedProgram(session: session, id: id, personal: false)
    case .personalProgram(let id): AdvancedProgram(session: session, id: id, personal: true)
    case .tools: AdvancedToolsScreen(session: session)
    case .toolDetail(let id): AdvancedToolDetail(session: session, id: id)
    case .safeguarding: AdvancedSafeguardingScreen(session: session)
    case .safeguardingCase(let id): AdvancedSafeguardingCase(session: session, id: id)
    default: AdvancedInstallationRouter(session: session)
    }
  }
}

/// The screens that look after the whole installation. `AdminPage` has already checked who opens them.
private struct AdvancedInstallationRouter: View {
  let session: AdminSession

  var body: some View {
    switch session.route.section {
    case .superModels: AdvancedTierPlanScreen(session: session)
    case .modelProfiles: AdvancedModelProfilesScreen(session: session)
    case .cloudBrowsers: AdvancedCloudBrowsersScreen(session: session)
    case .accessRules: AdvancedAccessRulesScreen(session: session)
    case .announcements: AdvancedAnnouncementsScreen(session: session)
    case .pricing: AdvancedPricingScreen(session: session)
    case .skills: AdvancedSkillsScreen(session: session)
    case .skill(let id): AdvancedSkillScreen(session: session, id: id)
    case .skillPage(let skillID, let pageID): AdvancedSkillScreen(session: session, id: skillID, pageID: pageID)
    case .opsHealth: AdvancedOpsHealthScreen(session: session)
    case .telemetry: AdvancedTelemetryScreen(session: session)
    case .push: AdvancedPushScreen(session: session)
    case .debug: AdvancedDebugScreen(session: session)
    case .toolFeedback: AdvancedToolFeedbackScreen(session: session)
    case .feedbackReport(let id): AdvancedFeedbackReport(session: session, id: id)
    default: AdvancedSuperUsersScreen(session: session)
    }
  }
}
