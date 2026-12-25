package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** What this team sets over the organisation, read and not edited: each row opens the page that owns the setting. */
@Composable
internal fun OrgTeamOverrides(session: AdminSession, team: JSONObject) {
    NessiePageMargin {
        NessieText(session.adminText("settings.team.overrides.description"), role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted)
    }
    OrgLoaded(session, "/api/v1/identity/organizations/current") { answer, _ ->
        val administration = answer.obj("data").obj("administration").text("status")
        ModelRows(session, team, administration)
        AgentRows(session, team)
        ConnectionRows(session, team)
        DocumentRows(session, team, administration)
        KeyRows(session, team)
    }
}

private fun teamSettings(team: JSONObject, vararg keys: String) =
    OrgSettings.path(keys.toList(), "team", team.text("id"))

@Composable
private fun ModelRows(session: AdminSession, team: JSONObject, administration: String) {
    val manages = session.viewer.isOwnerOrAdmin
    val residency = session.adminText("settings.team.overrides.residencyTitle")
    val computers = session.adminText("settings.team.overrides.localComputersTitle")
    val owners = session.adminText("settings.team.overrides.ownerModels")
    NessieSection(title = session.adminText("settings.team.overrides.modelsGroup")) {
        if (manages) SettingRow(session, residency,
            "/api/v1/inference/residency?scope=team&teamId=" + adminQuery(team.text("id")), "/admin/models") {
            residency(session, it.obj("data"))
        } else RefusedRow(residency, owners)
        if (manages && administration == "allowed") SettingRow(session, computers,
            teamSettings(team, "inference.localAgents.enabled"), "/admin/models", "inference.localAgents.enabled") {
            if (it.optBoolean("value")) session.adminText("settings.team.overrides.localComputersAllowed")
            else session.adminText("settings.team.overrides.localComputersDisabled")
        } else RefusedRow(computers, when {
            !manages -> owners
            administration == "unavailable" -> session.adminText("settings.team.overrides.accessCheckFailed")
            else -> session.adminText("settings.team.overrides.onlyOrgAdminPolicy")
        })
    }
}

private fun residency(session: AdminSession, answer: JSONObject): String {
    val own = answer.optJSONObject("team")
    if (own == null) {
        val held = answer.obj("organisation").text("value").ifEmpty { "global" }
        return session.adminText("modelTiers.residency.${held}.name")
    }
    val effective = own.text("effective")
    val name = "residency" to session.adminText("modelTiers.residency.${effective}.name")
    return when (own.text("source")) {
        "organisation_required" -> session.adminText("settings.team.overrides.residency.required", name)
        "team" -> session.adminText("settings.team.overrides.residency.chosen", name)
        else -> session.adminText("settings.team.overrides.residency.follows", name)
    }
}

@Composable
private fun AgentRows(session: AdminSession, team: JSONObject) {
    val zone = session.adminText("settings.team.overrides.timeZoneTitle")
    NessieSection(title = session.adminText("settings.team.overrides.agentsGroup")) {
        SettingRow(session, session.adminText("settings.team.overrides.portraitTitle"),
            teamSettings(team, "agentAvatar.style"), "/admin/personal/appearance?tab=portraits", "agentAvatar.style") {
            val style = it.obj("value")
            val preset = style.text("preset").ifEmpty { "friendly-professionals" }
            if (preset == "custom") session.adminText("settings.team.overrides.portraitCustom",
                "description" to style.text("custom"))
            else session.adminText("settings.portraits.styles.${preset}.name")
        }
        if (session.viewer.isOwnerOrAdmin) SettingRow(session, zone, teamSettings(team, "clock.timeZone"),
            "/admin/organisation", "clock.timeZone") {
            OrgFormat.timeZone(it.obj("value").text("timeZone").ifEmpty { "UTC" })
        } else RefusedRow(zone, session.adminText("settings.team.overrides.ownerTimeZone"))
    }
}

@Composable
private fun ConnectionRows(session: AdminSession, team: JSONObject) {
    val manages = session.viewer.isOwnerOrAdmin
    val href = "/admin/connections".takeIf { manages }
    val browser = teamSettings(team, "browser.connection", "browser.homepage")
    NessieSection(title = session.adminText("settings.team.overrides.connectionsGroup"),
        footer = session.adminText("settings.team.overrides.adminsConnections").takeIf { !manages }) {
        SettingRow(session, session.adminText("settings.team.overrides.mailboxesTitle"),
            "/api/v1/comms/mailbox-connections", href) { answer ->
            val own = answer.obj("data").rows("connections").count {
                it.text("scope") == "team" && it.text("teamId") == team.text("id")
            }
            OrgWords.adminPlural("settings.team.overrides.mailboxesConnected", session, own)
        }
        SettingRow(session, session.adminText("settings.team.overrides.browserTitle"), browser, href,
            "browser.connection") {
            when (it.text("lockedAtScope")) {
                "organization" -> session.adminText("settings.team.overrides.browserOrganization")
                "team" -> session.adminText("settings.team.overrides.browserTeam")
                else -> session.adminText("settings.team.overrides.browserFallback")
            }
        }
        SettingRow(session, session.adminText("settings.team.overrides.homepageTitle"), browser, href,
            "browser.homepage") {
            val page = it.text("value").ifEmpty { "https://www.google.com" }
            if (it.text("setAtScope").isEmpty()) session.adminText("settings.team.overrides.homepageDefault",
                "homepage" to page) else page
        }
    }
}

@Composable
private fun DocumentRows(session: AdminSession, team: JSONObject, administration: String) {
    val title = session.adminText("knowledgeContent.publicLinks.documentSharing")
    NessieSection(title = session.adminText("knowledgeContent.publicLinks.documents")) {
        if (administration == "allowed") SettingRow(session, title, teamSettings(team, "documents.publicLinks"),
            "/admin/security?tab=document-sharing", "documents.publicLinks") {
            if (it.text("value") == "allowed") session.adminText("knowledgeContent.publicLinks.policyAllowed")
            else session.adminText("knowledgeContent.publicLinks.policyOff")
        } else RefusedRow(title, session.adminText("knowledgeContent.publicLinks.adminOnly"))
    }
}

@Composable
private fun KeyRows(session: AdminSession, team: JSONObject) {
    val title = session.adminText("settings.team.overrides.keysTitle")
    NessieSection(title = session.adminText("settings.team.overrides.keysGroup")) {
        if (session.viewer.isOwnerOrAdmin) SettingRow(session, title, "/api/v1/workflows/secrets", "/admin/keys") {
            val active = it.rows("data").filter { secret -> secret.text("status") == "active" }
            val own = active.count { secret ->
                secret.text("scopeType") == "team" && secret.text("scopeId") == team.text("id")
            }
            val locked = active.count { secret ->
                secret.text("scopeType") == "organization" && secret.optBoolean("locked")
            }
            val held = OrgWords.adminPlural("settings.team.overrides.ownKeys", session, own)
            if (locked == 0) held
            else held + " · " + OrgWords.adminPlural("settings.team.overrides.lockedKeys", session, locked)
        } else RefusedRow(title, session.adminText("settings.team.overrides.ownerKeys"))
    }
}

/**
 * One setting as it stands for this team, with where it comes from and who locked it. [name] picks one of the
 * scoped settings of the answer; without it [value] gets the whole envelope.
 */
@Composable
private fun SettingRow(
    session: AdminSession,
    title: String,
    path: String,
    href: String?,
    name: String? = null,
    value: (JSONObject) -> String,
) {
    var shown by remember(path) { mutableStateOf<String?>(null) }
    LaunchedEffect(path) {
        shown = try {
            val answer = session.envelope(path)
            if (name == null) value(answer) else {
                val setting = answer.obj("data").rows("settings").firstOrNull { it.text("key") == name }
                    ?: JSONObject()
                (listOf(value(setting)) + origin(session, setting)).joinToString(" · ")
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            session.adminText("settings.team.overrides.loadFailed")
        }
    }
    NessieListRow(title, subtitle = shown ?: session.adminText("common.loading"),
        accessory = if (href == null) null else NessieRowAccessory.Chevron, subtitleLines = 4,
        onClick = href?.let { { session.open(it) } })
}

private fun origin(session: AdminSession, setting: JSONObject): List<String> = buildList {
    when (setting.text("setAtScope")) {
        "organization" -> add(session.adminText("orgNative.setByOrganisation"))
        "team" -> add(session.adminText("orgNative.setByTeam"))
    }
    when (setting.text("lockedAtScope")) {
        "organization" -> add(session.adminText("orgNative.lockedByOrganisation"))
        "team" -> add(session.adminText("orgNative.lockedByTeam"))
    }
}

@Composable
private fun RefusedRow(title: String, reason: String) = NessieListRow(title, subtitle = reason,
    leading = NessieRowLeading.Icon(NessieIconName.Lock), subtitleLines = 4)
