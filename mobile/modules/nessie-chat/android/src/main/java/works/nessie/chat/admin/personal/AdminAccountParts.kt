package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_PROGRAMS_PATH = "/settings/security?tab=programs"

/** The rows that open one part of an account's page each. */
@Composable
internal fun AdminAccountParts(
    session: AdminSession, facts: AdminAccountFacts, canCheck: Boolean, open: (AdminAccountPart) -> Unit,
) {
    NessieSection {
        if (facts.mail) {
            AdminPartRow(
                session, AdminAccountPart.Automation,
                session.adminText("settingsConnections.mailAutomation.description"), open)
            AdminPartRow(
                session, AdminAccountPart.Sync,
                session.adminText("settingsConnections.mailSync.description"), open)
            AdminPartRow(session, AdminAccountPart.Signature, null, open)
        }
        if (facts.transfer) AdminPartRow(session, AdminAccountPart.Transfer, null, open)
        if (facts.reader && (facts.google || facts.kind == "mailbox")) {
            NessieListRow(
                session.adminText("settings.pairedAgents.mailDoorway.title"),
                subtitle = session.adminText("settings.pairedAgents.mailDoorway.mailbox"),
                accessory = NessieRowAccessory.Chevron, titleLines = 2, subtitleLines = 6,
                onClick = { session.open(ADMIN_PROGRAMS_PATH) })
            NessieListRow(
                session.adminText("common.helpRail.guide"),
                leading = NessieRowLeading.Icon(NessieIconName.ExternalLink),
                onClick = { session.openExternal("https://nessie.works/docs/connect") })
        }
        AdminPartRow(session, AdminAccountPart.Agents, adminAccountAgents(session, facts.account), open)
        if (canCheck) {
            AdminPartRow(
                session, AdminAccountPart.Check,
                session.adminText("settingsConnections.accountPage.checkAccessDescription"), open)
        }
    }
}

@Composable
private fun AdminPartRow(
    session: AdminSession, part: AdminAccountPart, detail: String?, open: (AdminAccountPart) -> Unit,
) {
    NessieListRow(
        part.title(session), subtitle = detail, accessory = NessieRowAccessory.Chevron, subtitleLines = 4,
        onClick = { open(part) })
}

/** One part of an account's page, in the sheet its row opened. */
@Composable
internal fun AdminAccountPartSheet(
    session: AdminSession, part: AdminAccountPart, facts: AdminAccountFacts, done: () -> Unit,
) {
    when (part) {
        AdminAccountPart.Automation -> AdminAccountAutomation(session, facts.id)
        AdminAccountPart.Sync -> AdminAccountSync(session, facts.id)
        AdminAccountPart.Signature -> AdminAccountSignature(session, facts.id, facts.address)
        AdminAccountPart.Transfer -> AdminAccountGoogleTransfer(session, facts, done)
        AdminAccountPart.Agents -> AdminAccountAgents(session, facts.id)
        AdminAccountPart.Check -> AdminAccountCheck(session, facts.id)
    }
}

/** Everything that stops working if this account goes. */
@Composable
internal fun AdminAccountUsedIn(session: AdminSession, usedIn: JSONObject) {
    val agents = usedIn.rows("agents")
    val projects = usedIn.rows("projects")
    val automations = usedIn.rows("automations")
    val hidden = usedIn.optInt("hiddenCount")

    NessieSectionHeader(session.adminText("settingsConnections.accountPage.usedIn"))
    AdminPersonalHint(session.adminText("settingsConnections.accountPage.usedInDescription"))
    if (agents.isEmpty() && projects.isEmpty() && automations.isEmpty() && hidden == 0) {
        NessieEmptyState(session.adminText("settingsConnections.accountsPresentation.usedNone"))
        return
    }
    NessieSection {
        agents.forEach { agent ->
            val sites = usedIn.rows("browsers").firstOrNull { it.text("agentId") == agent.id }
                ?.optInt("signedInSites") ?: 0
            val extra = if (sites > 0) {
                session.adminText("settingsConnections.accountsPresentation.usedSites", "count" to sites)
            } else {
                ""
            }
            NessieListRow(
                agent.text("name"), subtitle = adminUsedReason(session, agent.text("reason")) + extra,
                accessory = NessieRowAccessory.Chevron, subtitleLines = 3,
                onClick = { session.open("/admin/agents/" + segment(agent.id)) })
        }
        projects.forEach { project ->
            NessieListRow(
                project.text("name"),
                subtitle = session.adminText("settingsConnections.accountsPresentation.projectBoards"),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/projects/${segment(project.id)}/settings?section=boards") })
        }
        automations.forEach { trigger ->
            NessieListRow(
                trigger.text("name"),
                subtitle = session.adminText("settingsConnections.accountsPresentation.automationMail"),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/admin/automations/triggers/" + segment(trigger.id)) })
        }
    }
    if (hidden == 1) {
        AdminPersonalHint(session.adminText("settingsConnections.accountsPresentation.hiddenOne"))
    } else if (hidden > 1) {
        AdminPersonalHint(
            session.adminText("settingsConnections.accountsPresentation.hiddenMany", "count" to hidden))
    }
}

private fun adminUsedReason(session: AdminSession, reason: String): String = when (reason) {
    "acts_without_asking" ->
        session.adminText("settingsConnections.accountsPresentation.usedAgentReasonSend")
    "browser" -> session.adminText("settingsConnections.accountsPresentation.usedAgentReasonBrowser")
    "may_use" -> session.adminText("settingsConnections.accountsPresentation.usedAgentReasonAllowed")
    else -> session.adminText("settingsConnections.accountsPresentation.usedAgentReasonModel")
}
