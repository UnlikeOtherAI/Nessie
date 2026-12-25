package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private const val PAIRING = "agents.pairing"

/** The programs that work in Nessie as this person, how to connect one, and the organisation's own rule and list. */
@Composable
internal fun AdvancedPrograms(session: AdminSession, version: Int, organisation: Boolean, administers: Boolean) {
    val actions = rememberAdvancedActions(session)
    var pairing by remember { mutableStateOf(false) }
    var offeredCode by remember { mutableStateOf("") }
    var request by remember { mutableStateOf<String?>(null) }
    var arrived by remember { mutableStateOf(false) }
    // A program's own link opens its decision once. Without one, an approval still adding teams carries on.
    LaunchedEffect(Unit) {
        if (arrived) return@LaunchedEffect
        arrived = true
        val code = session.query["code"].orEmpty()
        val asked = session.query["authorize"].orEmpty()
        if (code.isNotEmpty()) {
            offeredCode = code
            pairing = true
        } else if (asked.isNotEmpty()) request = asked
        else try {
            val open = session.get(AdvancedProgramRules.BASE + "authorization/in-progress").text("requestId")
            if (open.isNotEmpty() && request == null) request = open
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Nothing to carry on with: the list below still says what is connected.
        }
    }
    Inheritance(session, actions, version)
    AdvancedText(session.adminText("settingsConnections.pairedAgents.pairDescription"))
    AdvancedButton(
        session.adminText("settingsConnections.pairedAgents.pairAgent"), variant = NessieButtonVariant.Primary,
    ) { pairing = true }
    AdvancedOutcome(actions)
    AdvancedRead(
        session, "programs", session.adminText("settings.pairedAgents.loadFailed"),
        version = version to actions.version,
        load = { session.get(AdvancedProgramRules.BASE + "credentials").rows("credentials") },
    ) { programs ->
        if (programs.isEmpty()) {
            NessieEmptyState(session.adminText("settingsConnections.pairedAgents.nothingPairedDescription"))
        } else ProgramList(
            session, programs,
            if (organisation) "/admin/personal/security/programs/" else "/settings/security/programs/",
            title = session.adminText("settingsConnections.pairedAgents.programsSignedInAsYou"),
        )
    }
    Connecting(session)
    if (organisation && administers) CompanyPrograms(session, version)
    // Closing a decision reads the list again: it may hold a new program.
    val closed = {
        pairing = false
        request = null
        offeredCode = ""
        actions.refresh()
    }
    NessieSheet(
        session.adminText("settings.pairedAgents.pair"), pairing, closed, size = NessieSheetSize.Large,
    ) { AdvancedPairProgram(session, offeredCode, closed) }
    NessieSheet(
        session.adminText("settings.pairedAgents.authorizeTitle"), request != null, closed,
        size = NessieSheetSize.Large,
    ) { request?.let { AdvancedAuthorizeProgram(session, it, closed) } }
}

@Composable
private fun Inheritance(session: AdminSession, actions: AdvancedActions, version: Int) {
    val failure = session.adminText("settingsConnections.pairedAgents.inheritanceError")
    AdvancedRead(
        session, "inheritance", failure, version = version to actions.version,
        load = { session.get(AdvancedProgramRules.BASE + "inheritance").optBoolean("enabled") },
    ) { enabled ->
        NessieSection {
            NessieSwitchRow(
                session.adminText("settingsConnections.pairedAgents.inheritanceTitle"), enabled, { next ->
                    actions.run("inherit", failure, exactly = true) {
                        session.post(AdvancedProgramRules.BASE + "inheritance", JSONObject().put("enabled", next))
                        actions.refresh()
                    }
                },
                detail = session.adminText("settingsConnections.pairedAgents.inheritanceDescription"),
                isBusy = actions.busy == "inherit",
            )
        }
    }
}

@Composable
private fun Connecting(session: AdminSession) {
    val address = session.page.route.origin.trimEnd('/') + "/mcp"
    AdvancedFold(
        session.adminText("settingsConnections.pairedAgents.connectApps.title"),
        detail = session.adminText("settingsConnections.pairedAgents.connectApps.description"),
    ) {
        AdvancedCopyField(
            session, session.adminText("settingsConnections.pairedAgents.connectApps.address"), address,
        )
        AdvancedText(session.adminText("settingsConnections.pairedAgents.connectApps.chatgpt"))
        AdvancedText(session.adminText("settingsConnections.pairedAgents.connectApps.claude"))
        AdvancedCopyField(
            session, session.adminText("settingsConnections.pairedAgents.connectApps.claudeCode"),
            "claude mcp add --transport http nessie $address",
        )
        AdvancedButton(
            session.adminText("settingsConnections.pairedAgents.connectApps.guide"),
            icon = NessieIconName.ExternalLink,
        ) { session.openExternal("https://nessie.works/docs/connect") }
    }
}

/** Programs with what each may do and until when. Each opens the page that can end it. */
@Composable
private fun ProgramList(session: AdminSession, programs: List<JSONObject>, path: String, title: String? = null) {
    val rules = remember(session) { AdvancedProgramRules(session) }
    AdvancedPages(session, programs, { it.id }, title = title) { program ->
        val state = AdvancedProgramRules.lifecycle(program)
        NessieListRow(
            program.text("label"), subtitle = about(session, rules, program), subtitleLines = 8,
            accessory = NessieRowAccessory.Pill(
                session.adminText("settings.pairedAgents.lifecycle." + state),
                if (state == "active") NessieTone.Success else NessieTone.Neutral,
            ),
            onClick = { session.open(path + segment(program.id)) },
        )
    }
}

private fun about(session: AdminSession, rules: AdvancedProgramRules, program: JSONObject): String {
    val owner = program.obj("user").text("displayName")
    val teams = if (program.optBoolean("allTeams")) session.adminText("settings.pairedAgents.allTeams")
        else program.rows("teams").joinToString(", ") { it.text("name") }
    val access = listOf(
        if (owner.isEmpty()) "" else session.adminText("settings.pairedAgents.worksAs", "name" to owner),
        rules.summary(AdvancedProgramRules.held(program)), teams,
    )
    return listOf(access, listOf(rules.lastUsed(program), rules.ends(program)))
        .joinToString("\n") { line -> line.filter { it.isNotEmpty() }.joinToString(" · ") }
}

/** Whether people here may pair programs at all, and every program paired in the organisation. */
@Composable
private fun CompanyPrograms(session: AdminSession, refresh: Int) {
    val actions = rememberAdvancedActions(session)
    val version = refresh to actions.version
    val failure = session.adminText("settings.pairedAgents.loadFailed")
    NessieSectionHeader(session.adminText("settings.pairedAgents.orgListTitle"))
    AdvancedText(session.adminText("settings.pairedAgents.organizationIntro"))
    AdvancedRead(
        session, "pairing", failure, version = version,
        load = { session.advancedSetting(PAIRING, "organization") ?: AdvancedSetting(JSONObject()) },
    ) { setting -> PairingRule(session, actions, setting) }
    AdvancedOutcome(actions)
    AdvancedRead(
        session, "company-programs", failure, version = version,
        load = { session.get(AdvancedProgramRules.BASE + "org-credentials") },
    ) { answer ->
        if (!answer.optBoolean("discoveryComplete", true)) {
            AdvancedNotice(session.adminText("settings.pairedAgents.discoveryIncomplete"), tone = NessieTone.Warning)
        }
        val programs = answer.rows("credentials")
        if (programs.isEmpty()) NessieEmptyState(session.adminText("settings.pairedAgents.emptyOrganization"))
        else ProgramList(session, programs, "/admin/security/programs/")
    }
}

/** An organisation that says no is locked: a team or a person must not override it. */
@Composable
private fun PairingRule(session: AdminSession, actions: AdvancedActions, setting: AdvancedSetting) {
    val allowed = setting.raw.isNull("value") || setting.raw.obj("value").optBoolean("allowed")
    NessieSection {
        NessieSwitchRow(
            session.adminText("settings.pairedAgents.allowPairing"), allowed, { next ->
                if (setting.canEdit) actions.run(
                    "allow", session.adminText("settings.pairedAgents.saveFailed"), exactly = true,
                ) {
                    session.writeAdvancedSetting(
                        PAIRING, "organization", JSONObject().put("allowed", next), locked = !next,
                    )
                    actions.refresh()
                }
            },
            detail = if (allowed) session.adminText("settings.pairedAgents.organizationPairingAllowed")
                else session.adminText("settings.pairedAgents.organizationPairingUnavailable"),
            isBusy = actions.busy != null,
        )
    }
}
