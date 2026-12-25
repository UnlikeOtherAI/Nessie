package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Stands for a number that answers no calls. */
private const val TEXTS_ONLY = "texts-only"

/**
 * Whose number it is, and who answers its texts and calls. [changed] brings another reading of the same
 * number up to date after a write.
 */
@Composable
internal fun OrgNumberRouting(desk: OrgPhoneDesk, number: JSONObject, changed: suspend () -> Unit = {}) {
    val session = desk.session
    val owner = rememberOrgAction(number.id)
    val texts = rememberOrgAction(number.id)
    val calls = rememberOrgAction(number.id)
    var owning by remember { mutableStateOf(false) }
    val path = "teams/" + segment(number.text("teamId")) + "/numbers/" + segment(number.id)
    val manages = number.optBoolean("canManage")
    val enabled = manages && !owner.busy && !texts.busy && !calls.busy
    fun send(action: OrgAction, tail: String, body: JSONObject) =
        action.run("send", { OrgPhones.message(session, it) }) {
            desk.act(path + tail, body)
            changed()
        }
    val destinations: @Composable (List<NessieOption<String>>) -> Unit = { agents ->
        if (number.optBoolean("smsCapable")) {
            NessieSection(footer = session.adminText("sms.incomingVerifiedOnly")) {
                TextRow(session, number, agents, enabled) { send(texts, "", it) }
            }
            if (texts.failure?.orgStatus == 503 &&
                texts.failure?.orgCode in setOf("PREPAID_UNAVAILABLE", "UOA_BILLING_UNCONFIGURED")) {
                OrgNote(session.adminText("sms.prepaid.agentBillingUnavailable"), NessieTone.Danger)
            } else OrgProblem(session, texts)
        }
        NessieSection(footer = session.adminText("sms.voiceServiceExplanation")) {
            CallRow(session, number, agents, enabled) { send(calls, "/voice-agent", it) }
        }
        OrgProblem(session, calls)
    }
    if (!manages) destinations(emptyList())
    else {
        NessieSection {
            NessieListRow(session.adminText("sms.numberOwner"), subtitle = OrgPhones.owner(session, number),
                leading = NessieRowLeading.Icon(NessieIconName.Person), accessory = NessieRowAccessory.Chevron,
                onClick = if (enabled) ({ owning = true }) else null)
        }
        OrgProblem(session, owner)
        val failure = session.adminText("sms.loadFailed")
        OrgLoaded(session, OrgPhones.BASE + path + "/agent-candidates", failure) { candidates, _ ->
            val allowed = candidates.obj("data").rows("agents").map { it.text("agentId") } +
                number.text("agentId") + number.text("voiceAgentId")
            OrgLoaded(session, OrgAgentChoices.PATH, failure) { agents, _ ->
                destinations(agents.rows("data").filter { it.id in allowed }
                    .map { NessieOption(it.id, it.text("name")) })
            }
        }
    }
    if (owning) NessieSheet(session.adminText("sms.numberOwner"), true, { owning = false },
        size = NessieSheetSize.Large) {
        NumberOwner(session, number) { subject ->
            owning = false
            send(owner, "/owner", orgBody("ownerSubject" to subject, "revision" to number.optInt("revision")))
        }
    }
}

/** Who answers when no agent is chosen. */
private fun nobody(session: AdminSession, number: JSONObject): String =
    if (OrgPhones.isPersonal(number)) OrgPhones.assistant(session, number) else session.adminText("sms.clientsInbox")

@Composable
private fun TextRow(
    session: AdminSession, number: JSONObject, agents: List<NessieOption<String>>, enabled: Boolean,
    send: (JSONObject) -> Unit,
) {
    val personal = OrgPhones.isPersonal(number)
    val agent = number.text("agentId")
    // Choosing somebody also turns their replies on, so a choice without them can be made again.
    val settled = number.optBoolean("automaticReplies") || (!personal && agent.isEmpty())
    OrgPickRow(session, session.adminText("sms.incomingDestination"), if (settled) agent else "?",
        listOf(NessieOption("", nobody(session, number))) + agents, empty = OrgPhones.destination(session, number),
        enabled = enabled && number.optBoolean("routingReady")) { chosen ->
        val answers = personal || chosen.isNotEmpty()
        send(orgBody("agentId" to chosen.ifEmpty { null }, "mode" to (if (answers) "auto" else "on_request"),
            "revision" to number.optInt("revision"), "prepaidConsent" to answers))
    }
}

@Composable
private fun CallRow(
    session: AdminSession, number: JSONObject, agents: List<NessieOption<String>>, enabled: Boolean,
    send: (JSONObject) -> Unit,
) {
    val personal = OrgPhones.isPersonal(number)
    val agent = number.text("voiceAgentId")
    val absent = !number.optBoolean("voiceAllowed") || (agent.isEmpty() && !personal)
    val none = if (number.optBoolean("smsCapable")) session.adminText("sms.voiceTextsOnly")
        else session.adminText("sms.callsOff")
    val own = if (personal) listOf(NessieOption("", nobody(session, number))) else emptyList()
    OrgPickRow(session, session.adminText("sms.voiceDestination"), if (absent) TEXTS_ONLY else agent,
        listOf(NessieOption(TEXTS_ONLY, none)) + own + agents,
        empty = number.text("voiceAgentName").ifEmpty { nobody(session, number) },
        enabled = enabled && number.opt("voiceCapable") != false) { chosen ->
        val answers = chosen != TEXTS_ONLY
        send(orgBody("agentId" to chosen.takeIf { answers && it.isNotEmpty() }, "allowed" to answers,
            "revision" to number.optInt("revision")))
    }
}

/** Whose number it is: the team's, mine, or a teammate's. */
@Composable
private fun NumberOwner(session: AdminSession, number: JSONObject, choose: (String?) -> Unit) {
    NessieSection {
        NessieListRow(OrgPhones.owner(session, number), leading = NessieRowLeading.Icon(NessieIconName.Phone),
            accessory = NessieRowAccessory.Check)
    }
    if (OrgPhones.isPersonal(number)) {
        OrgNote(session.adminText("sms.numberRemoveOwnerFirst"))
        OrgButton(session.adminText("sms.numberTeamOwner")) { choose(null) }
        return
    }
    var people by remember { mutableStateOf<List<JSONObject>?>(null) }
    val reading = rememberOrgAction()
    val failure = session.adminText("sms.numberOwnerRosterUnavailable")
    fun read() = reading.run("roster", { failure }) { people = OrgPhones.roster(session, "ACTIVE") }
    LaunchedEffect(Unit) { read() }
    val roster = people
    val problem = reading.error
    when {
        roster != null -> Teammates(session, roster, choose)
        problem != null -> NessieErrorState(problem, layout = NessieStateLayout.Inline, onRetry = { read() })
        else -> NessieSpinner()
    }
}

@Composable
private fun Teammates(session: AdminSession, people: List<JSONObject>, choose: (String?) -> Unit) {
    var filter by remember { mutableStateOf("") }
    val me = people.firstOrNull { it.text("userId") == session.viewer.userId }
    val term = filter.trim()
    val shown = people.filter { person ->
        person !== me && (OrgPhones.name(person).contains(term, ignoreCase = true) ||
            person.text("email").contains(term, ignoreCase = true))
    }
    if (me != null) NessieSection {
        NessieListRow(session.adminText("sms.numberMyPersonal"),
            leading = NessieRowLeading.Icon(NessieIconName.Person), onClick = { choose(me.text("uoaSub")) })
    }
    NessiePageMargin {
        NessieSearchField(filter, { filter = it }, placeholder = session.adminText("sms.numberSearchTeammate"))
    }
    if (shown.isEmpty()) NessieEmptyState(session.adminText("common.noMatches"), icon = NessieIconName.Search)
    else OrgPaged(session, shown) { page ->
        NessieSection(title = session.adminText("sms.numberOtherPersonal")) {
            for (person in page) key(person.text("uoaSub")) {
                NessieListRow(OrgPhones.name(person), subtitle = person.text("email"),
                    onClick = { choose(person.text("uoaSub")) })
            }
        }
    }
}
