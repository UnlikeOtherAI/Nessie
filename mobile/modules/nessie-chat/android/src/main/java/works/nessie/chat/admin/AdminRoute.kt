package works.nessie.chat

import android.net.Uri

internal enum class AdminDomain {
    Personal, Agents, Store, Apps, Computers, Automations, Organisation, Advanced
}

internal sealed interface AdminSection {
    // A1: Personal settings
    data object Profile : AdminSection
    data object Notifications : AdminSection
    data object Appearance : AdminSection
    data object HomeWidgets : AdminSection
    data object Statuses : AdminSection
    data class Status(val id: String) : AdminSection
    data object Google : AdminSection
    data class GoogleAccount(val id: String) : AdminSection
    data object PersonalAccounts : AdminSection
    data class PersonalAccount(val id: String) : AdminSection

    // A2: Agents & agent sub-pages
    data object Agents : AdminSection
    data object NewAgent : AdminSection
    data class Agent(val id: String) : AdminSection
    data class AgentPublish(val id: String) : AdminSection
    data class AgentMailbox(val id: String) : AdminSection
    data class AgentTodo(val agentId: String, val todoId: String) : AdminSection
    data class AgentTodoTemplate(val agentId: String, val templateId: String) : AdminSection
    data class AgentHistory(val id: String) : AdminSection
    data class AgentExchange(val agentId: String, val communicationId: String) : AdminSection

    // A3: Agent Store, Site Agents & Templates
    data object AgentStore : AdminSection
    data class StoreListing(val slug: String) : AdminSection
    data object StoreReview : AdminSection
    data class StoreSubmission(val versionId: String) : AdminSection
    data object SiteAgents : AdminSection
    data object NewSiteAgent : AdminSection
    data class SiteAgent(val id: String) : AdminSection
    data object Templates : AdminSection
    data class Template(val key: String) : AdminSection
    data class NewTemplateMember(val key: String) : AdminSection
    data class TemplateMember(val key: String, val memberId: String) : AdminSection

    // A4: Apps, Integrations, Connections & Email
    data object Apps : AdminSection
    data class App(val slug: String) : AdminSection
    data class Integration(val slug: String) : AdminSection
    data class SettingsConnectApp(val slug: String) : AdminSection
    data object Connections : AdminSection
    data class CompanyAccount(val id: String) : AdminSection
    data object EmailAddresses : AdminSection
    data object NewEmail : AdminSection
    data class EmailAccount(val id: String) : AdminSection

    // A5: Computers & Sessions
    data object Computers : AdminSection
    data object PersonalComputers : AdminSection
    data class Computer(val id: String) : AdminSection
    data object ComputerSessions : AdminSection
    data class ComputerSession(val executorId: String, val sessionId: String) : AdminSection

    // A6: Automations, Triggers, Batch Jobs & Workflows
    data object Automations : AdminSection
    data class Trigger(val id: String) : AdminSection
    data object NewBatch : AdminSection
    data class Batch(val id: String) : AdminSection
    data object NewWorkflow : AdminSection
    data class WorkflowDesigner(val id: String) : AdminSection

    // A7: Organisation, People, Teams, Billing, Usage & Phone Numbers
    data object Overview : AdminSection
    data object Organisation : AdminSection
    data object Enterprise : AdminSection
    data object Teams : AdminSection
    data class Team(val id: String) : AdminSection
    data object People : AdminSection
    data class SupervisedConversations(val userId: String) : AdminSection
    data object Billing : AdminSection
    data object BillingCycles : AdminSection
    data object BillingInvoices : AdminSection
    data object Usage : AdminSection
    data object PhoneNumbers : AdminSection
    data object NewPhoneNumber : AdminSection
    data class PhoneApplication(val id: String) : AdminSection
    data class PhoneNumber(val id: String) : AdminSection
    data class TeamPhoneNumber(val teamId: String, val numberId: String) : AdminSection

    // A8: Models, Security & Advanced/Super-Admin
    data object Models : AdminSection
    data object SuperModels : AdminSection
    data object ModelProfiles : AdminSection
    data object Security : AdminSection
    data class AuditEntry(val id: String) : AdminSection
    data class Program(val id: String) : AdminSection
    data class PersonalProgram(val id: String) : AdminSection
    data object Tools : AdminSection
    data class ToolDetail(val id: String) : AdminSection
    data object CloudBrowsers : AdminSection
    data object AccessRules : AdminSection
    data object Announcements : AdminSection
    data object Pricing : AdminSection
    data object Skills : AdminSection
    data class Skill(val id: String) : AdminSection
    data class SkillPage(val skillId: String, val pageId: String) : AdminSection
    data object OpsHealth : AdminSection
    data object Telemetry : AdminSection
    data object Push : AdminSection
    data object Debug : AdminSection
    data object ToolFeedback : AdminSection
    data class FeedbackReport(val id: String) : AdminSection
    data object Safeguarding : AdminSection
    data class SafeguardingCase(val id: String) : AdminSection
    data object SuperUsers : AdminSection
}

internal data class RestrictedCopy(val titleKey: String, val messageKey: String, val detailKey: String? = null)

internal data class AdminRoute(
    val path: String,
    val pathname: String,
    val section: AdminSection,
    val query: Map<String, String>,
    val isSettings: Boolean,
) {
    val domain: AdminDomain
        get() = when (section) {
            is AdminSection.Profile, is AdminSection.Notifications, is AdminSection.Appearance,
            is AdminSection.HomeWidgets, is AdminSection.Statuses, is AdminSection.Status, is AdminSection.Google,
            is AdminSection.GoogleAccount, is AdminSection.PersonalAccounts, is AdminSection.PersonalAccount ->
                AdminDomain.Personal
            is AdminSection.Agents, is AdminSection.NewAgent, is AdminSection.Agent,
            is AdminSection.AgentPublish, is AdminSection.AgentMailbox, is AdminSection.AgentTodo,
            is AdminSection.AgentTodoTemplate, is AdminSection.AgentHistory, is AdminSection.AgentExchange ->
                AdminDomain.Agents
            is AdminSection.AgentStore, is AdminSection.StoreListing, is AdminSection.StoreReview,
            is AdminSection.StoreSubmission, is AdminSection.SiteAgents, is AdminSection.NewSiteAgent,
            is AdminSection.SiteAgent, is AdminSection.Templates, is AdminSection.Template,
            is AdminSection.NewTemplateMember, is AdminSection.TemplateMember ->
                AdminDomain.Store
            is AdminSection.Apps, is AdminSection.App, is AdminSection.Integration,
            is AdminSection.SettingsConnectApp, is AdminSection.Connections, is AdminSection.CompanyAccount,
            is AdminSection.EmailAddresses, is AdminSection.NewEmail, is AdminSection.EmailAccount ->
                AdminDomain.Apps
            is AdminSection.Computers, is AdminSection.PersonalComputers, is AdminSection.Computer,
            is AdminSection.ComputerSessions, is AdminSection.ComputerSession ->
                AdminDomain.Computers
            is AdminSection.Automations, is AdminSection.Trigger, is AdminSection.NewBatch,
            is AdminSection.Batch, is AdminSection.NewWorkflow, is AdminSection.WorkflowDesigner ->
                AdminDomain.Automations
            is AdminSection.Overview, is AdminSection.Organisation, is AdminSection.Enterprise,
            is AdminSection.Teams, is AdminSection.Team, is AdminSection.People,
            is AdminSection.SupervisedConversations, is AdminSection.Billing, is AdminSection.BillingCycles,
            is AdminSection.BillingInvoices, is AdminSection.Usage, is AdminSection.PhoneNumbers,
            is AdminSection.NewPhoneNumber, is AdminSection.PhoneApplication, is AdminSection.PhoneNumber,
            is AdminSection.TeamPhoneNumber ->
                AdminDomain.Organisation
            else -> AdminDomain.Advanced
        }

    val isSuperAdminOnly: Boolean
        get() = when (section) {
            AdminSection.AccessRules, AdminSection.Debug, AdminSection.SuperModels, AdminSection.ModelProfiles,
            AdminSection.Skills, is AdminSection.Skill, is AdminSection.SkillPage, AdminSection.Announcements,
            AdminSection.Push, AdminSection.CloudBrowsers, AdminSection.Pricing,
            AdminSection.Templates, is AdminSection.Template, is AdminSection.NewTemplateMember,
            is AdminSection.TemplateMember, AdminSection.SuperUsers, AdminSection.StoreReview,
            is AdminSection.StoreSubmission, AdminSection.ToolFeedback, is AdminSection.FeedbackReport,
            AdminSection.OpsHealth, AdminSection.Telemetry -> true
            else -> false
        }

    val restrictedCopy: RestrictedCopy
        get() = when (section) {
            AdminSection.AccessRules -> RestrictedCopy("operations.rootPages.accessRulesTitle", "common.superAdminAccessRequired")
            AdminSection.Debug -> RestrictedCopy("operations.adminPages.sessionDebug", "common.superAdminAccessRequired")
            AdminSection.SuperModels -> RestrictedCopy("aiModels.plan.title", "common.superAdminAccessRequired")
            AdminSection.ModelProfiles -> RestrictedCopy("aiModels.profiles.title", "aiModels.profiles.refused")
            AdminSection.Skills, is AdminSection.Skill, is AdminSection.SkillPage ->
                RestrictedCopy("platformSkills.title", "platformSkills.deniedTitle", "platformSkills.denied")
            AdminSection.Announcements -> RestrictedCopy("announcements.title", "common.superAdminAccessRequired")
            AdminSection.Push -> RestrictedCopy("settings.push.title", "common.superAdminAccessRequired")
            AdminSection.CloudBrowsers -> RestrictedCopy("browserCloud.platform.title", "common.superAdminAccessRequired")
            AdminSection.Pricing -> RestrictedCopy("opsBudget.pricing.title", "common.superAdminAccessRequired")
            AdminSection.ToolFeedback, is AdminSection.FeedbackReport ->
                RestrictedCopy("toolFeedback.title", "toolFeedback.superusersOnly")
            AdminSection.OpsHealth -> RestrictedCopy("operations.health.title", "common.superAdminAccessRequired")
            AdminSection.Telemetry -> RestrictedCopy("operations.telemetry.title", "common.superAdminAccessRequired")
            AdminSection.Templates, is AdminSection.Template, is AdminSection.NewTemplateMember,
            is AdminSection.TemplateMember -> RestrictedCopy("agentStore.templates.title", "agentStore.templates.notSuperUser")
            AdminSection.StoreReview, is AdminSection.StoreSubmission ->
                RestrictedCopy("agentStore.review.title", "agentStore.review.notReviewer")
            else -> RestrictedCopy("shell.adminNav.adminNavigation.items.superUsers", "common.superAdminAccessRequired")
        }

    companion object {
        fun parse(address: String): AdminRoute? {
            val uri = Uri.parse(address)
            val pathname = uri.path.orEmpty().trimEnd('/')
            if (!pathname.startsWith("/admin/") && !pathname.startsWith("/settings/")) return null
            val parts = uri.pathSegments
            val section = match(parts) ?: return null
            val query = linkedMapOf<String, String>()
            for (name in uri.queryParameterNames) {
                uri.getQueryParameter(name)?.let { query[name] = it }
            }
            return AdminRoute(address, pathname, section, query, pathname.startsWith("/settings/"))
        }

        private fun match(parts: List<String>): AdminSection? {
            if (parts.firstOrNull() == "settings") return matchSettings(parts)
            if (parts.firstOrNull() != "admin" || parts.size < 2) return null
            return when (parts[1]) {
                "personal" -> matchPersonal(parts)
                "agents" -> matchAgents(parts)
                "site-agents" -> when (parts.size) {
                    2 -> AdminSection.SiteAgents
                    3 -> if (parts[2] == "new") AdminSection.NewSiteAgent else AdminSection.SiteAgent(parts[2])
                    else -> null
                }
                "agent-store" -> when (parts.size) {
                    2 -> AdminSection.AgentStore
                    3 -> AdminSection.StoreListing(parts[2])
                    else -> null
                }
                "apps" -> when {
                    parts.size == 2 -> AdminSection.Apps
                    parts.size == 3 -> AdminSection.App(parts[2])
                    parts.size == 4 && parts[2] == "integrations" -> AdminSection.Integration(parts[3])
                    else -> null
                }
                "computers" -> when {
                    parts.size == 2 -> AdminSection.Computers
                    parts.size == 3 && parts[2] == "sessions" -> AdminSection.ComputerSessions
                    parts.size == 3 -> AdminSection.Computer(parts[2])
                    parts.size == 5 && parts[3] == "sessions" -> AdminSection.ComputerSession(parts[2], parts[4])
                    else -> null
                }
                "automations" -> matchAutomations(parts)
                "people" -> when {
                    parts.size == 2 -> AdminSection.People
                    parts.size == 4 && parts[3] == "conversations" -> AdminSection.SupervisedConversations(parts[2])
                    else -> null
                }
                "teams" -> when {
                    parts.size == 2 -> AdminSection.Teams
                    parts.size == 3 -> AdminSection.Team(parts[2])
                    parts.size == 5 && parts[3] == "phone-numbers" -> AdminSection.TeamPhoneNumber(parts[2], parts[4])
                    else -> null
                }
                "phone-numbers" -> when {
                    parts.size == 2 -> AdminSection.PhoneNumbers
                    parts.size == 3 && parts[2] == "new" -> AdminSection.NewPhoneNumber
                    parts.size == 3 -> AdminSection.PhoneNumber(parts[2])
                    parts.size == 4 && parts[2] == "applications" -> AdminSection.PhoneApplication(parts[3])
                    else -> null
                }
                "email-addresses" -> when {
                    parts.size == 2 -> AdminSection.EmailAddresses
                    parts.size == 3 && parts[2] == "new" -> AdminSection.NewEmail
                    parts.size == 3 -> AdminSection.EmailAccount(parts[2])
                    else -> null
                }
                "connections" -> when (parts.size) {
                    2 -> AdminSection.Connections
                    3 -> AdminSection.CompanyAccount(parts[2])
                    else -> null
                }
                "billing" -> when {
                    parts.size == 2 -> AdminSection.Billing
                    parts.size == 3 && parts[2] == "cycles" -> AdminSection.BillingCycles
                    parts.size == 3 && parts[2] == "invoices" -> AdminSection.BillingInvoices
                    else -> null
                }
                "security" -> when {
                    parts.size == 2 -> AdminSection.Security
                    parts.size == 4 && parts[2] == "audit" -> AdminSection.AuditEntry(parts[3])
                    parts.size == 4 && parts[2] == "programs" -> AdminSection.Program(parts[3])
                    else -> null
                }
                "advanced" -> matchAdvanced(parts)
                "overview" -> if (parts.size == 2) AdminSection.Overview else null
                "organisation" -> if (parts.size == 2) AdminSection.Organisation else null
                "enterprise" -> if (parts.size == 2) AdminSection.Enterprise else null
                "models" -> if (parts.size == 2) AdminSection.Models else null
                "usage" -> if (parts.size == 2) AdminSection.Usage else null
                else -> null
            }
        }

        private fun matchSettings(parts: List<String>): AdminSection? = when (parts.getOrNull(1)) {
            "profile" -> if (parts.size == 2) AdminSection.Profile else null
            "notifications" -> if (parts.size == 2) AdminSection.Notifications else null
            "appearance" -> if (parts.size == 2) AdminSection.Appearance else null
            "home-widgets" -> if (parts.size == 2) AdminSection.HomeWidgets else null
            "status" -> if (parts.size == 2) AdminSection.Statuses else if (parts.size == 3) AdminSection.Status(parts[2]) else null
            "google" -> if (parts.size == 2) AdminSection.Google else if (parts.size == 3) AdminSection.GoogleAccount(parts[2]) else null
            "accounts" -> if (parts.size == 2) AdminSection.PersonalAccounts else if (parts.size == 3) AdminSection.PersonalAccount(parts[2]) else null
            "computers" -> if (parts.size == 2) AdminSection.PersonalComputers else null
            "apps" -> if (parts.size == 3) AdminSection.SettingsConnectApp(parts[2]) else null
            "security" -> when {
                parts.size == 2 -> AdminSection.Security
                parts.size == 4 && parts[2] == "programs" -> AdminSection.PersonalProgram(parts[3])
                else -> null
            }
            else -> null
        }

        private fun matchPersonal(parts: List<String>): AdminSection? = when (parts.getOrNull(2)) {
            "profile" -> if (parts.size == 3) AdminSection.Profile else null
            "notifications" -> if (parts.size == 3) AdminSection.Notifications else null
            "appearance" -> if (parts.size == 3) AdminSection.Appearance else null
            "status" -> if (parts.size == 3) AdminSection.Statuses else if (parts.size == 4) AdminSection.Status(parts[3]) else null
            "google" -> if (parts.size == 3) AdminSection.Google else if (parts.size == 4) AdminSection.GoogleAccount(parts[3]) else null
            "accounts" -> if (parts.size == 3) AdminSection.PersonalAccounts else if (parts.size == 4) AdminSection.PersonalAccount(parts[3]) else null
            "computers" -> if (parts.size == 3) AdminSection.PersonalComputers else null
            "security" -> if (parts.size == 5 && parts[3] == "programs") AdminSection.PersonalProgram(parts[4]) else null
            else -> null
        }

        private fun matchAgents(parts: List<String>): AdminSection? = when (parts.size) {
            2 -> AdminSection.Agents
            3 -> if (parts[2] == "new") AdminSection.NewAgent else AdminSection.Agent(parts[2])
            4 -> when (parts[3]) {
                "publish" -> AdminSection.AgentPublish(parts[2])
                "mailbox" -> AdminSection.AgentMailbox(parts[2])
                "communications" -> AdminSection.AgentHistory(parts[2])
                else -> null
            }
            5 -> when (parts[3]) {
                "todos" -> AdminSection.AgentTodo(parts[2], parts[4])
                "todo-templates" -> AdminSection.AgentTodoTemplate(parts[2], parts[4])
                "communications" -> AdminSection.AgentExchange(parts[2], parts[4])
                else -> null
            }
            else -> null
        }

        private fun matchAutomations(parts: List<String>): AdminSection? = when {
            parts.size == 2 -> AdminSection.Automations
            parts.size == 4 && parts[2] == "triggers" -> AdminSection.Trigger(parts[3])
            parts.size == 4 && parts[2] == "batch-jobs" ->
                if (parts[3] == "new") AdminSection.NewBatch else AdminSection.Batch(parts[3])
            parts.size == 4 && parts[2] == "workflows" && parts[3] == "designer" -> AdminSection.NewWorkflow
            parts.size == 5 && parts[2] == "workflows" && parts[3] == "designer" -> AdminSection.WorkflowDesigner(parts[4])
            else -> null
        }

        private fun matchAdvanced(parts: List<String>): AdminSection? = when (parts.getOrNull(2)) {
            "tools" -> if (parts.size == 3) AdminSection.Tools else if (parts.size == 4) AdminSection.ToolDetail(parts[3]) else null
            "browsers" -> if (parts.size == 3) AdminSection.CloudBrowsers else null
            "super-users" -> if (parts.size == 3) AdminSection.SuperUsers else null
            "access-rules" -> if (parts.size == 3) AdminSection.AccessRules else null
            "announcements" -> if (parts.size == 3) AdminSection.Announcements else null
            "pricing" -> if (parts.size == 3) AdminSection.Pricing else null
            "models" -> if (parts.size == 3) AdminSection.SuperModels else null
            "model-profiles" -> if (parts.size == 3) AdminSection.ModelProfiles else null
            "telemetry" -> if (parts.size == 3) AdminSection.Telemetry else null
            "health" -> if (parts.size == 3) AdminSection.OpsHealth else null
            "push" -> if (parts.size == 3) AdminSection.Push else null
            "debug" -> if (parts.size == 3) AdminSection.Debug else null
            "skills" -> when {
                parts.size == 3 -> AdminSection.Skills
                parts.size == 4 -> AdminSection.Skill(parts[3])
                parts.size == 6 && parts[4] == "pages" -> AdminSection.SkillPage(parts[3], parts[5])
                else -> null
            }
            "tool-feedback" -> if (parts.size == 3) AdminSection.ToolFeedback else if (parts.size == 4) AdminSection.FeedbackReport(parts[3]) else null
            "agent-store-review" -> if (parts.size == 3) AdminSection.StoreReview else if (parts.size == 4) AdminSection.StoreSubmission(parts[3]) else null
            "safeguarding" -> if (parts.size == 3) AdminSection.Safeguarding else if (parts.size == 4) AdminSection.SafeguardingCase(parts[3]) else null
            "agent-templates" -> when {
                parts.size == 3 -> AdminSection.Templates
                parts.size == 4 -> AdminSection.Template(parts[3])
                parts.size == 5 && parts[4] == "add-agent" -> AdminSection.NewTemplateMember(parts[3])
                parts.size == 6 && parts[4] == "agents" -> AdminSection.TemplateMember(parts[3], parts[5])
                else -> null
            }
            else -> null
        }
    }
}
