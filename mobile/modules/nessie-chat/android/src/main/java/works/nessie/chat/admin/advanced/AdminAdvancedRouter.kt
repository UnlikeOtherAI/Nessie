package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key

/** Domain A8: AI Models, Security & Advanced/Super-Admin tools. */
@Composable
internal fun AdminAdvancedRouter(session: AdminSession) {
    // Another address is another screen, never the same one with what was typed before.
    key(session.route.path) {
        when (val section = session.route.section) {
            AdminSection.Models -> AdvancedModelsScreen(session)
            AdminSection.Security -> AdvancedSecurityScreen(session)
            is AdminSection.AuditEntry -> AdvancedAuditEntry(session, section.id)
            is AdminSection.Program -> AdvancedProgram(session, section.id, personal = false)
            is AdminSection.PersonalProgram -> AdvancedProgram(session, section.id, personal = true)
            AdminSection.Tools -> AdvancedToolsScreen(session)
            is AdminSection.ToolDetail -> AdvancedToolDetail(session, section.id)
            AdminSection.Safeguarding -> AdvancedSafeguardingScreen(session)
            is AdminSection.SafeguardingCase -> AdvancedSafeguardingCase(session, section.id)
            else -> InstallationRouter(session, section)
        }
    }
}

/** The screens that look after the whole installation. `AdminPage` has already checked who opens them. */
@Composable
private fun InstallationRouter(session: AdminSession, section: AdminSection) {
    when (section) {
        AdminSection.SuperModels -> AdvancedTierPlanScreen(session)
        AdminSection.ModelProfiles -> AdvancedModelProfilesScreen(session)
        AdminSection.CloudBrowsers -> AdvancedCloudBrowsersScreen(session)
        AdminSection.AccessRules -> AdvancedAccessRulesScreen(session)
        AdminSection.Announcements -> AdvancedAnnouncementsScreen(session)
        AdminSection.Pricing -> AdvancedPricingScreen(session)
        AdminSection.Skills -> AdvancedSkillsScreen(session)
        is AdminSection.Skill -> AdvancedSkillScreen(session, section.id)
        is AdminSection.SkillPage -> AdvancedSkillScreen(session, section.skillId, section.pageId)
        AdminSection.OpsHealth -> AdvancedOpsHealthScreen(session)
        AdminSection.Telemetry -> AdvancedTelemetryScreen(session)
        AdminSection.Push -> AdvancedPushScreen(session)
        AdminSection.Debug -> AdvancedDebugScreen(session)
        AdminSection.ToolFeedback -> AdvancedToolFeedbackScreen(session)
        is AdminSection.FeedbackReport -> AdvancedFeedbackReport(session, section.id)
        else -> AdvancedSuperUsersScreen(session)
    }
}
