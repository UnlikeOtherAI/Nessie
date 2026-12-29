package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

private const val ORGANISATION_ACCESS = "/api/v1/identity/organization/automatic-membership"
private const val TEAM_ACCESS = "/api/v1/identity/team/automatic-membership"
private const val POLL_MS = 4_000L

/** What every part of automatic access needs: one write at a time, read back afterwards. */
private class Access(
    val session: AdminSession, val action: OrgAction, val team: OrgTeamRef?, val highlighted: String?,
    val permissions: JSONObject, val reload: () -> Unit,
) {
    val manages get() = permissions.optBoolean("manageDomains")
    val domainRejected get() = action.failure?.orgCode == "AUTOMATIC_MEMBERSHIP_DOMAIN_REJECTED"
    val chooses get() = permissions.optBoolean("manageRules") && !action.busy
    val teamQuery get() = team?.query().orEmpty()

    fun change(work: suspend () -> Unit) {
        val failure = session.adminText("settings.automaticMembership.actionFailed")
        action.run("access", { session.orgMessage(it, failure) }) {
            work()
            reload()
        }
    }
}

/**
 * Automatic team access after sign-in: the domains an organisation controls, and the teams each one adds
 * people to. [team] is set for a team's own admin, who only decides whether a domain adds to that team.
 */
@Composable
internal fun OrgAutomaticMembership(session: AdminSession, team: OrgTeamRef?, highlighted: String?) {
    val action = rememberOrgAction()
    OrgLoaded(session, team?.let { TEAM_ACCESS + it.query() } ?: ORGANISATION_ACCESS,
        session.adminText("settings.automaticMembership.loadFailed"), discardOnFailure = true, poll = { answer ->
            POLL_MS.takeIf {
                answer.obj("data").rows("domains").any { moving(it.obj("reconciliation")) }
            }
        }) { answer, reload ->
        val data = answer.obj("data")
        val access = Access(session, action, team, highlighted, data.obj("permissions"), reload)
        val enabled = data.optBoolean("provisioningEnabled")
        // The rule an alert pointed at leads.
        val domains = data.rows("domains").sortedByDescending { domain ->
            highlighted != null && domain.rows("rules").any { it.id == highlighted }
        }
        OrgNote(session.adminText("settings.automaticMembership.lede"))
        if (!access.manages || !access.domainRejected) OrgProblem(session, action)
        if (access.manages) {
            Provisioning(access, enabled)
            NewDomain(access)
        } else if (!enabled) OrgNote(session.adminText("settings.automaticMembership.pausedByAdmin"),
            NessieTone.Warning)
        if (domains.isEmpty()) NessieEmptyState(session.adminText("settings.automaticMembership.noDomains"),
            message = if (access.manages) session.adminText("settings.automaticMembership.noDomainsOwnerHelp")
            else session.adminText("settings.automaticMembership.noDomainsTeamHelp"), icon = NessieIconName.Globe)
        for (domain in domains) key(domain.id) { Domain(access, domain, data.rows("teamOptions")) }
    }
}

private fun moving(run: JSONObject) = run.text("status") == "queued" || run.text("status") == "running"

/** The organisation's stop. Turning it off asks; turning it on does not. */
@Composable
private fun Provisioning(access: Access, enabled: Boolean) {
    val session = access.session
    var pausing by remember(enabled) { mutableStateOf(false) }
    val set = { on: Boolean ->
        access.change { session.put("$ORGANISATION_ACCESS/enabled", orgBody("enabled" to on)) }
    }
    NessieSection {
        NessieSwitchRow(session.adminText("settings.automaticMembership.addPeopleAutomatically"), enabled,
            { if (it) set(true) else pausing = true },
            detail = if (enabled) session.adminText("settings.automaticMembership.turnOffHelp")
            else session.adminText("settings.automaticMembership.pausedOrganization"), isBusy = access.action.busy)
    }
    NessieConfirm(pausing, session.adminText("settings.automaticMembership.pauseTitle"),
        session.adminText("settings.automaticMembership.pauseAdding"), session.adminText("common.cancel"),
        onConfirm = {
            pausing = false
            set(false)
        }, onDismiss = { pausing = false }, message = session.adminText("settings.automaticMembership.pauseBody"))
}

@Composable
private fun NewDomain(access: Access) {
    val session = access.session
    var domain by remember { mutableStateOf("") }
    var domainError by remember { mutableStateOf<String?>(null) }
    OrgField(session.adminText("settings.automaticMembership.emailDomain"), domain, {
        domain = it
        domainError = null
        if (access.domainRejected) access.action.reset()
    }, required = true, help = session.adminText("settings.automaticMembership.domainHelp"),
        enabled = !access.action.busy,
        error = if (access.domainRejected) session.adminText("settings.automaticMembership.domainInvalid") else domainError,
        placeholder = "example.com", keyboard = KeyboardOptions(keyboardType = KeyboardType.Uri))
    OrgButton(session.adminText("settings.automaticMembership.addDomainTitle"), primary = true,
        enabled = !access.action.busy) {
        val given = domain.trim()
        if (given.isEmpty() || given.length > 255) {
            domainError = session.adminText(if (given.isEmpty()) "settings.automaticMembership.domainRequired"
                else "settings.automaticMembership.domainInvalid")
        } else access.change {
            session.post("$ORGANISATION_ACCESS/domains", orgBody("domain" to given))
            domain = ""
        }
    }
}

@Composable
private fun Domain(access: Access, domain: JSONObject, teams: List<JSONObject>) {
    val session = access.session
    val name = domain.text("domain")
    val status = domain.text("status")
    val rules = domain.rows("rules")
    val path = ORGANISATION_ACCESS + "/domains/" + segment(domain.id)
    val targets = rules.map { listOf(it.id, it.text("teamId"), it.text("teamName"), it.optBoolean("enabled")) }
    var activating by remember(access.manages, name, status, targets) { mutableStateOf(false) }
    var removing by remember(access.manages, name, status, targets) { mutableStateOf(false) }
    val set = { next: String -> access.change { session.patch(path, orgBody("status" to next)) } }
    Repairs(access, name, rules.filter { it.text("health") == "needs_reauthorization" })
    NessieSection(title = name, footer = if (status != "suspended") null
        else session.adminText("settings.automaticMembership.pausedNotice")) {
        NessieListRow(session.adminText("settings.automaticMembership.domainStatuses.${status}"),
            leading = NessieRowLeading.Dot(when (status) {
                "active" -> NessieTone.Success
                "suspended" -> NessieTone.Warning
                else -> NessieTone.Neutral
            }))
        if (access.manages && status in listOf("active", "verified", "suspended")) NessieSwitchRow(
            session.adminText("settings.automaticMembership.addFromDomain", "domain" to name), status == "active",
            { if (it) activating = true else set("suspended") }, isBusy = access.action.busy)
        if (access.team != null) TeamRule(access, domain)
        if (access.manages) NessieListRow(session.adminText("settings.automaticMembership.removeDomain"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger), destructive = true,
            onClick = if (access.action.busy) null else ({ removing = true }))
    }
    val chosen = rules.joinToString(", ") { it.text("teamName") }
        .ifEmpty { session.adminText("settings.automaticMembership.selectedTeams") }
    NessieConfirm(activating, session.adminText("settings.automaticMembership.startAddingTitle"),
        session.adminText("settings.automaticMembership.turnOnAndAdd"), session.adminText("common.cancel"),
        onConfirm = {
            activating = false
            set("active")
        }, onDismiss = { activating = false }, message = session.adminText(
            "settings.automaticMembership.activateBody", "domain" to name, "teams" to chosen), destructive = false)
    NessieConfirm(removing, session.adminText("settings.automaticMembership.removeDomainTitle"),
        session.adminText("settings.automaticMembership.removeDomain"), session.adminText("common.cancel"),
        onConfirm = {
            removing = false
            access.change { session.delete(path) }
        }, onDismiss = { removing = false },
        message = session.adminText("settings.automaticMembership.removeBody", "domain" to name))
    if (access.manages && (status == "pending" || status == "suspended")) DomainRecord(access, domain, path)
    if (access.team == null) OrganisationTeams(access, domain, teams, path)
}

@Composable
private fun Repairs(access: Access, name: String, rules: List<JSONObject>) {
    if (rules.isEmpty()) return
    val session = access.session
    val place = if (access.team == null) ORGANISATION_ACCESS else TEAM_ACCESS
    NessiePageMargin {
        NessieNotice(session.adminText("settings.automaticMembership.reauthorizationNeeded"), title = name,
            tone = NessieTone.Warning) {
            for (rule in rules) key(rule.id) {
                NessieButton(session.adminText("settings.automaticMembership.reauthorizeTeam",
                    "team" to rule.text("teamName")), {
                    access.change {
                        session.post(place + "/rules/" + segment(rule.id) + "/reauthorize" + access.teamQuery)
                    }
                }, variant = if (rule.id == access.highlighted) NessieButtonVariant.Primary
                    else NessieButtonVariant.Secondary, size = NessieButtonSize.Compact,
                    enabled = !access.action.busy && rule.optBoolean("manageable"))
            }
        }
    }
}

/** A team's own say over a domain. */
@Composable
private fun TeamRule(access: Access, domain: JSONObject) {
    val session = access.session
    val isOn = domain.rows("rules").isNotEmpty()
    NessieSwitchRow(session.adminText("settings.automaticMembership.addToTeam", "domain" to domain.text("domain")),
        isOn, { on ->
            if (access.chooses) access.change {
                session.put(TEAM_ACCESS + "/domains/" + segment(domain.id) + access.teamQuery,
                    orgBody("enabled" to on))
            }
        }, detail = if (isOn) session.adminText("settings.automaticMembership.domainWillAdd")
        else session.adminText("settings.automaticMembership.teamNotIncluded"), isBusy = !access.chooses)
}

@Composable
private fun OrganisationTeams(access: Access, domain: JSONObject, teams: List<JSONObject>, path: String) {
    val session = access.session
    val attached = domain.rows("rules").map { it.text("teamId") }
    if (teams.isEmpty()) NessieEmptyState(session.adminText("settings.automaticMembership.noTeamsYet"),
        message = session.adminText("settings.automaticMembership.createTeamFirst"), icon = NessieIconName.Team)
    else NessieSection(title = session.adminText("settings.automaticMembership.teamsToAddPeople")) {
        for (option in teams) key(option.id) {
            NessieSwitchRow(option.text("name"), option.id in attached, { on ->
                val next = if (on) attached + option.id else attached - option.id
                if (access.chooses) access.change { session.put("$path/teams", orgBody("teamIds" to next)) }
            }, isBusy = !access.chooses)
        }
    }
    if (domain.text("status") == "active" && attached.isNotEmpty()) Reconciliation(access, domain, path)
}

/** Adding the people who signed in before the domain was turned on. */
@Composable
private fun Reconciliation(access: Access, domain: JSONObject, path: String) {
    val session = access.session
    val run = domain.optJSONObject("reconciliation")
    val busy = run != null && moving(run)
    if (run != null) {
        val state = run.text("status")
        fun count(name: String) = name to OrgFormat.number(session, run.orgNumber(name) ?: 0.0)
        NessieSection {
            NessieListRow(session.adminText("settings.automaticMembership.runStatuses.${state}"),
                subtitle = session.adminText("settings.automaticMembership.runSummary", count("scanned"),
                    count("matched"), count("granted"), count("skipped"), count("failed")),
                leading = NessieRowLeading.Icon(if (busy) NessieIconName.Refresh else NessieIconName.Users),
                subtitleLines = 4)
        }
        val problem = run.text("lastError")
        if (problem.isNotEmpty()) OrgNote(problem, NessieTone.Warning)
    }
    if (access.manages) OrgButton(when {
        run == null -> session.adminText("settings.automaticMembership.addExistingPeople")
        busy -> session.adminText("settings.automaticMembership.stopAdding")
        else -> session.adminText("settings.automaticMembership.runAgain")
    }, enabled = !access.action.busy) {
        access.change {
            if (run != null && busy) session.delete(ORGANISATION_ACCESS + "/reconciliations/" + segment(run.id))
            else session.post("$path/reconciliations")
        }
    }
}

/** The DNS record that proves a domain is theirs. */
@Composable
private fun DomainRecord(access: Access, domain: JSONObject, path: String) {
    val session = access.session
    val outcome = domain.text("lastCheckOutcome")
    val detail = domain.text("lastCheckDetail")
    OrgNote(session.adminText("settings.automaticMembership.dnsInstructions"))
    if (domain.text("recordName").isNotEmpty()) {
        OrgCode(session, session.adminText("settings.automaticMembership.name"), domain.text("recordName"))
    }
    if (domain.text("recordValue").isNotEmpty()) {
        OrgCode(session, session.adminText("settings.automaticMembership.value"), domain.text("recordValue"))
    }
    if (domain.text("status") == "pending" && domain.text("firstSeenAt").isNotEmpty()) {
        OrgNote(session.adminText("settings.automaticMembership.foundOnce"))
    }
    if (outcome.isNotEmpty() && outcome != "match" && detail.isNotEmpty()) OrgNote(detail, NessieTone.Warning)
    OrgButton(session.adminText("settings.automaticMembership.checkDns"), primary = true,
        enabled = !access.action.busy) { access.change { session.post("$path/verify") } }
    OrgButton(session.adminText("settings.automaticMembership.issueRecord"), enabled = !access.action.busy) {
        access.change { session.post("$path/rotate-challenge") }
    }
}
