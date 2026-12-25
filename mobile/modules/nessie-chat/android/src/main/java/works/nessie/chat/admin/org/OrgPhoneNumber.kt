package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** One phone number, as the organisation or ([teamId]) as the team that has it. */
@Composable
internal fun OrgPhoneNumber(session: AdminSession, numberId: String, teamId: String? = null) =
    OrgScreen(session, session.adminText("sms.number")) {
        when (teamId) {
            null -> OrgPhoneAdmin(session) { desk ->
                val number = desk.number(numberId)
                if (number == null) MissingNumber(session) else OrganisationNumber(desk, number)
            }
            session.viewer.teamId -> OrgPhonesConfigured(session, team = true) {
                OrgPhoneDirectory(session, teamId) { desk ->
                    val number = desk.number(numberId)?.takeIf { it.text("teamId") == teamId }
                    if (number == null) MissingNumber(session) else TeamNumber(desk, number)
                }
            }
            else -> NessieEmptyState(session.adminText("sms.selectTeamFirst"), icon = NessieIconName.Team)
        }
    }

@Composable
private fun MissingNumber(session: AdminSession) =
    NessieEmptyState(session.adminText("sms.notFound"), icon = NessieIconName.Phone)

@Composable
private fun TeamNumber(desk: OrgPhoneDesk, number: JSONObject) {
    val session = desk.session
    val texts = number.optBoolean("smsCapable")
    NumberFacts(session, number)
    if (texts && number.text("status") == "setup") {
        OrgNote(session.adminText("sms.teamSetupNeeded"), NessieTone.Warning)
    }
    if (!texts) OrgNote(session.adminText("sms.help.callsOnly"))
    else if (OrgPhones.isPersonal(number)) OrgNote(session.adminText("sms.help.personal"))
    OrgNumberRouting(desk, number)
    if (number.optBoolean("canManage")) {
        OrgNumberCalls(session, number)
        if (texts) OrgNumberPrepaid(desk, number)
    }
}

@Composable
private fun OrganisationNumber(desk: OrgPhoneDesk, number: JSONObject) {
    val session = desk.session
    NumberFacts(session, number)
    if (number.text("status") == "released") {
        OrgNote(session.adminText("sms.releasedExplanation"))
        val operation = number.obj("operation")
        if (operation.id.isNotEmpty()) OrgPhoneOperation(desk, operation, number)
        return
    }
    NumberSetup(desk, number)
    NumberSettings(desk, number)
    val teamId = number.text("teamId")
    if (teamId.isNotEmpty() && teamId == session.viewer.teamId) {
        OrgPhoneDirectory(session, teamId) { local ->
            // The team reads its own copy, which has to follow what changes here.
            val current = "${number.optInt("revision")} ${number.obj("operation").text("state")}"
            LaunchedEffect(current) { local.read() }
            local.number(number.id)?.let { row -> OrgNumberRouting(local, row) { desk.read() } }
        }
    }
}

@Composable
private fun NumberFacts(session: AdminSession, number: JSONObject) {
    val raw = number.text("number")
    val facts = listOf(if (number.text("name") == raw) "" else raw, number.text("description"),
        OrgPhones.country(session, number.text("country")), OrgPhones.owner(session, number))
    NessieSection {
        NessieListRow(number.text("name"), subtitle = facts.filter(String::isNotEmpty).joinToString("\n"),
            meta = OrgPhones.status(session, number.text("status")),
            leading = NessieRowLeading.Icon(NessieIconName.Phone, NessieTone.Accent), isEmphasized = true,
            subtitleLines = 12)
        NessieValueRow(session.adminText("sms.legalBusiness"), number.text("businessName"))
        val team = number.text("teamName")
        if (team.isNotEmpty()) NessieValueRow(session.adminText("sms.team"), team)
    }
}

/** Finishes a number's setup by itself: it goes to the selected team, then its messages are connected. */
@Composable
private fun NumberSetup(desk: OrgPhoneDesk, number: JSONObject) {
    val session = desk.session
    val action = rememberOrgAction(number.id)
    var started by remember(number.id) { mutableStateOf<String?>(null) }
    val texts = number.optBoolean("smsCapable")
    val held = number.text("teamId")
    val team = session.viewer.teamId.takeIf { id -> desk.directory?.rows("teams").orEmpty().any { it.id == id } }
    val needed = number.optBoolean("canManage") && team != null && (held.isEmpty() || held == team) &&
        number.text("status") in setOf("setup", "active", "paused") &&
        (held.isEmpty() || (texts && !number.optBoolean("routingReady")))
    val routing = number.obj("operation").takeIf { it.text("kind") == "routing" }
    val state = routing?.text("state").orEmpty()
    val step = if (held.isEmpty()) "team" else routing?.let { "resume:" + it.id } ?: "routing"
    fun run() {
        started = step
        val path = "numbers/" + segment(number.id)
        action.run("setup", { OrgPhones.message(session, it) }) {
            when {
                held.isEmpty() -> desk.act("$path/settings", orgBody("name" to number.text("name"),
                    "description" to number.text("description"), "teamId" to team,
                    "revision" to number.optInt("revision")))
                routing != null && state != "failed" -> desk.act("operations/" + segment(routing.id) + "/resume")
                else -> desk.act("$path/routing", orgBody("revision" to number.optInt("revision"),
                    "idempotencyKey" to UUID.randomUUID().toString()))
            }
        }
    }
    LaunchedEffect(needed, step, state, action.busy) {
        // Each saved setup step starts once.
        if (needed && started != step && !action.busy && state != "dispatching") run()
    }
    if (!needed) return
    val lines = listOfNotNull(if (texts) session.adminText("sms.numberSetupExplanation") else null,
        if (held.isEmpty()) session.adminText("sms.assigningTeam") else session.adminText("sms.settingUpMessaging"))
    NessieSection {
        NessieListRow(session.adminText("sms.numberSetupTitle"), subtitle = lines.joinToString("\n"),
            leading = NessieRowLeading.Icon(NessieIconName.Settings, NessieTone.Accent), subtitleLines = 6)
    }
    OrgProblem(session, action)
    if (action.error != null) OrgButton(session.adminText("sms.continueSetup")) { run() }
}

private val unsettledNumber = OrgPhones.moving + setOf("reserved", "awaiting_payment", "acquisition_billing_pending",
    "released_billing_pending", "payment_cancellation_pending")

/** A number's name, and pausing or giving it up. */
@Composable
private fun NumberSettings(desk: OrgPhoneDesk, number: JSONObject) {
    val session = desk.session
    val action = rememberOrgAction(number.id)
    // Kept here, so closing the sheet does not take its last save with it.
    val details = rememberOrgAction(number.id)
    var editing by remember { mutableStateOf(false) }
    var releasing by remember { mutableStateOf(false) }
    // One key for as long as the page is open, so releasing twice is one request.
    val releaseKey = remember(number.id) { UUID.randomUUID().toString() }
    val texts = number.optBoolean("smsCapable")
    val paused = number.text("status") == "paused"
    val operation = number.obj("operation")
    val pending = operation.text("state") in unsettledNumber
    // The setup above continues this one.
    val settingUp = operation.text("kind") == "routing" && number.text("teamId") == session.viewer.teamId
    val enabled = number.optBoolean("canManage") && !action.busy && !pending
    val available = enabled && number.text("status") != "unacquired"
    fun run(step: String, body: JSONObject) = action.run(step, { OrgPhones.message(session, it) }) {
        desk.act("numbers/" + segment(number.id) + "/" + step, body)
    }
    if (pending && !settingUp) OrgPhoneOperation(desk, operation, number)
    NessieSection {
        NessieListRow(session.adminText("sms.editNumber"), leading = NessieRowLeading.Icon(NessieIconName.Pencil),
            accessory = NessieRowAccessory.Chevron, onClick = if (enabled) ({
                details.reset()
                editing = true
            }) else null)
        if (texts) NessieListRow(session.adminText("sms.internationalSms"),
            subtitle = session.adminText("sms.internationalSupport").replace("<support>", "")
                .replace("</support>", ""),
            leading = NessieRowLeading.Icon(NessieIconName.Globe), accessory = NessieRowAccessory.Chevron,
            subtitleLines = 3, onClick = { session.openExternal(OrgPhones.SUPPORT) })
    }
    NessieSection(title = session.adminText("sms.numberLifecycle"),
        footer = if (texts) session.adminText("sms.releaseExplanation")
            else session.adminText("sms.voiceReleaseExplanation")) {
        val pause = {
            run("pause", orgBody("paused" to !paused, "revision" to number.optInt("revision")))
        }
        NessieListRow(pauseTitle(session, texts, paused),
            leading = NessieRowLeading.Icon(if (paused) NessieIconName.Play else NessieIconName.Pause),
            onClick = if (available) pause else null)
        NessieListRow(session.adminText("sms.releaseNumber"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger), destructive = true,
            onClick = if (available) ({ releasing = true }) else null)
    }
    OrgProblem(session, action)
    if (editing) NessieSheet(session.adminText("sms.editNumber"), true, { editing = false },
        size = NessieSheetSize.Large) { NumberDetails(desk, number, details) { editing = false } }
    else OrgProblem(session, details)
    NessieConfirm(releasing, session.adminText("sms.releaseNumber") + " · " + number.text("number"),
        session.adminText("sms.releaseNumber"), session.adminText("sms.cancel"), onConfirm = {
            releasing = false
            run("release", orgBody("revision" to number.optInt("revision"), "idempotencyKey" to releaseKey))
        }, onDismiss = { releasing = false }, message = session.adminText("sms.liveReleaseConfirm"))
}

private fun pauseTitle(session: AdminSession, texts: Boolean, paused: Boolean): String = when {
    texts && paused -> session.adminText("sms.resumeSending")
    texts -> session.adminText("sms.pauseSending")
    paused -> session.adminText("sms.resumeCalls")
    else -> session.adminText("sms.pauseCalls")
}

private fun shownDetails(number: JSONObject): Pair<String, String> {
    val name = number.text("name")
    return (if (name == number.text("number")) "" else name) to number.text("description")
}

/** A number's name and description. They save by themselves. */
@Composable
private fun NumberDetails(desk: OrgPhoneDesk, number: JSONObject, action: OrgAction, done: () -> Unit) {
    val session = desk.session
    val opened = remember(number.id) { shownDetails(number) }
    var name by remember(number.id) { mutableStateOf(opened.first) }
    var description by remember(number.id) { mutableStateOf(opened.second) }
    // What was last sent or shown from the server, so only a person's own edit is saved.
    var held by remember(number.id) { mutableStateOf(opened) }
    fun refused(error: Throwable): String {
        val current = desk.number(number.id)
        if (error.orgCode == "REVISION_CHANGED" && current != null) {
            // Somebody else saved first: show what they saved.
            held = shownDetails(current)
            name = held.first
            description = held.second
        }
        return OrgPhones.message(session, error)
    }
    fun save() {
        val sent = name to description
        if (sent == held) return
        held = sent
        action.run("save", ::refused, queues = true) {
            val current = desk.number(number.id) ?: number
            desk.act("numbers/" + segment(number.id) + "/settings", orgBody(
                "name" to sent.first.trim().ifEmpty { current.text("number") }, "description" to sent.second,
                "teamId" to current.text("teamId").ifEmpty { null }, "revision" to current.optInt("revision")))
        }
    }
    LaunchedEffect(name, description) {
        delay(800)
        save()
    }
    DisposableEffect(number.id) { onDispose { save() } }
    OrgField(session.adminText("sms.numberName"), name, { name = it }, placeholder = number.text("number"))
    NessiePageMargin {
        NessieFormField(session.adminText("sms.description")) {
            NessieTextArea(description, { description = it }, session.adminText("sms.description"))
        }
    }
    if (action.failure?.orgCode == "REVISION_CHANGED") {
        OrgNote(session.adminText("sms.updatedElsewhere"), NessieTone.Warning)
    } else OrgSaved(session, action)
    OrgButton(session.adminText("sms.done"), primary = true, onClick = done)
}
