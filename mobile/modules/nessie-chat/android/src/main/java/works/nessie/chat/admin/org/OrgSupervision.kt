package works.nessie.chat

import androidx.compose.runtime.*
import java.text.Collator
import java.text.DateFormatSymbols
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import org.json.JSONObject
import works.nessie.ui.*

/**
 * What a team's admins set for one member: supervision, guidance for agents, hours, and the agents they may use.
 * [userId] is empty for somebody who has never signed in. [leave] closes what this stands on before the reader opens.
 */
@Composable
internal fun OrgSupervision(
    session: AdminSession, userId: String, name: String, leave: () -> Unit, close: () -> Unit,
) {
    val copy = OrgCopy(session)
    val path = "/api/v1/identity/people/" + segment(userId)
    var supervised by remember { mutableStateOf(false) }
    NessieSheet(session.adminText("settings.supervision.title"), isPresented = true, onClose = close,
        size = NessieSheetSize.Large) {
        if (userId.isEmpty()) NessieSection {
            NessieSwitchRow(copy.supervision("switch"), false, {},
                lockedReason = copy.supervision("refusal.not_signed_in", "name" to name))
        } else {
            OrgLoaded(session, "$path/supervision", copy.supervision("loadFailed")) { answer, _ ->
                Mark(session, "$path/supervision", name, answer.obj("data"), { supervised = it }) {
                    leave()
                    session.open("/admin/people/${segment(userId)}/conversations")
                }
            }
            OrgGuidance(session, name, "$path/guidance", shared = false)
            if (supervised) OrgGuidance(session, name, "/api/v1/identity/supervision/guidance", shared = true)
            OrgLoaded(session, "$path/agent-hours", copy.rules("hours.loadFailed")) { answer, _ ->
                HoursPanel(session, "$path/agent-hours", name, answer.obj("data"))
            }
            if (supervised) AllowedAgents(session, "$path/allowed-agents", name)
        }
    }
}

@Composable
private fun Mark(
    session: AdminSession, path: String, name: String, held: JSONObject, onSupervised: (Boolean) -> Unit,
    read: () -> Unit,
) {
    val copy = OrgCopy(session)
    val action = rememberOrgAction()
    val refusal = held.text("refusal")
    var isOn by remember { mutableStateOf(held.optBoolean("supervised")) }
    var ageBand by remember { mutableStateOf(held.text("ageBand")) }
    val shown = isOn && refusal.isEmpty()
    LaunchedEffect(shown) { onSupervised(shown) }
    fun save(next: Boolean, band: String) {
        val before = isOn to ageBand
        val show = { on: Boolean, age: String ->
            isOn = on
            ageBand = age
        }
        show(next, band)
        action.run("mark", {
            show(before.first, before.second)
            session.orgMessage(it, copy.supervision("saveFailed"))
        }, queues = true) {
            show(next, band)
            session.put(path, orgBody("supervised" to next, "ageBand" to band.ifEmpty { null }))
        }
    }
    NessieSection(footer = if (shown) copy.supervision("ageBandHint") else null) {
        NessieSwitchRow(copy.supervision("switch"), isOn, { save(it, if (it) ageBand else "") },
            detail = copy.supervision("description", "name" to name),
            lockedReason = if (refusal.isEmpty()) null else copy.supervision("refusal.$refusal", "name" to name))
        if (shown) NessieListRow(copy.supervision("read"), leading = NessieRowLeading.Icon(NessieIconName.Message),
            accessory = NessieRowAccessory.Chevron, onClick = read)
    }
    if (shown) OrgSelect(copy.supervision("ageBand"), ageBand, orgAgeOptions(session)) { save(true, it) }
    OrgSaved(session, action)
}

private val week = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")

private data class AgentHours(
    val days: List<String> = week, val start: String = "07:00", val end: String = "20:00",
    val zone: String = TimeZone.getDefault().id,
) {
    fun wire(): JSONObject = orgBody("days" to days, "start" to start, "end" to end, "timeZone" to zone)
}

/** The days and times a member's agents answer. Each change saves as it is made. */
@Composable
private fun HoursPanel(session: AdminSession, path: String, name: String, held: JSONObject) {
    val copy = OrgCopy(session)
    val action = rememberOrgAction()
    val refusal = held.text("refusal")
    var hours by remember {
        mutableStateOf(held.optJSONObject("hours")?.let {
            AgentHours(it.orgStrings("days"), it.text("start"), it.text("end"), it.text("timeZone"))
        })
    }
    fun save(next: AgentHours?) {
        val before = hours
        hours = next
        action.run("hours", {
            hours = before
            session.orgMessage(it, copy.rules("hours.saveFailed"))
        }, queues = true) {
            hours = next
            session.put(path, orgBody("hours" to next?.wire()))
        }
    }
    NessieSection {
        NessieSwitchRow(copy.rules("hours.switch"), hours != null, { save(if (it) AgentHours() else null) },
            detail = copy.rules("hours.description", "name" to name),
            lockedReason = if (refusal.isEmpty()) null else copy.rules("refusal.$refusal", "name" to name))
    }
    val shown = hours
    if (shown != null && refusal.isEmpty()) {
        NessieSection(title = copy.rules("hours.days")) {
            for (day in week) key(day) {
                val isOn = day in shown.days
                NessieChoiceRow(dayName(session, day), isOn, {
                    save(shown.copy(days = week.filter { if (it == day) !isOn else it in shown.days }))
                }, kind = NessieChoiceKind.Multiple, enabled = !isOn || shown.days.size > 1)
            }
        }
        // Equal times are no window at all, so they wait on screen until the other one changes too.
        fun move(next: AgentHours) {
            if (next == shown) return
            if (next.start == next.end) hours = next else save(next)
        }
        NessieSection(footer = if (shown.end < shown.start) copy.rules("hours.overnight") else null) {
            LocalDateTimeRow(session.page.copy, copy.rules("hours.from"), clock(shown.start),
                { move(shown.copy(start = clock(it))) }, NessieDateMode.Time)
            LocalDateTimeRow(session.page.copy, copy.rules("hours.to"), clock(shown.end),
                { move(shown.copy(end = clock(it))) }, NessieDateMode.Time)
            OrgPickRow(session, copy.rules("hours.timeZone"), shown.zone,
                OrgFormat.timeZones(shown.zone).map { NessieOption(it, OrgFormat.timeZone(it)) }) {
                save(shown.copy(zone = it))
            }
        }
    }
    OrgSaved(session, action)
}

private fun dayName(session: AdminSession, day: String): String {
    val locale = session.page.copy.locale
    // The symbols start with an empty entry and then Sunday.
    val name = DateFormatSymbols.getInstance(locale).weekdays[(week.indexOf(day) + 1) % 7 + 1]
    return name.replaceFirstChar { it.titlecase(locale) }
}

private fun clock(time: String): Date {
    val parts = time.split(':').mapNotNull(String::toIntOrNull)
    return Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, parts.getOrElse(0) { 0 })
        set(Calendar.MINUTE, parts.getOrElse(1) { 0 })
        set(Calendar.SECOND, 0)
    }.time
}

private fun clock(time: Date): String {
    val parts = Calendar.getInstance().apply { this.time = time }
    return String.format(Locale.ROOT, "%02d:%02d", parts.get(Calendar.HOUR_OF_DAY), parts.get(Calendar.MINUTE))
}

/** The agents an admin can name for a member: every one they could talk to, not a spawned helper. */
internal object OrgAgentChoices {
    const val PATH = "/api/v1/agents?scope=all"

    fun read(session: AdminSession, answer: JSONObject, assistant: Boolean): List<NessieOption<String>> {
        val family = session.viewer.teamInterface == "family"
        val names = Collator.getInstance(session.page.copy.locale)
        return answer.rows("data").filter {
            val own = it.text("agentKind") == "personal_assistant"
            it.text("parentAgentId").isEmpty() && (!family || own || !it.optBoolean("systemManaged")) &&
                (assistant || !own)
        }.map { NessieOption(it.id, it.text("name")) }.sortedWith { a, b -> names.compare(a.title, b.title) }
    }
}

/** The agents a supervised member may talk to. None ticked is every agent. */
@Composable
private fun AllowedAgents(session: AdminSession, path: String, name: String) =
    OrgLoaded(session, path) { answer, _ ->
        val held = answer.obj("data")
        if (held.optBoolean("supervised") && held.text("refusal").isEmpty()) {
            OrgLoaded(session, OrgAgentChoices.PATH) { agents, _ ->
                AllowedList(session, path, name, OrgAgentChoices.read(session, agents, assistant = false),
                    held.orgStrings("agentIds"))
            }
        }
    }

@Composable
private fun AllowedList(
    session: AdminSession, path: String, name: String, agents: List<NessieOption<String>>, held: List<String>,
) {
    val copy = OrgCopy(session)
    val action = rememberOrgAction()
    var chosen by remember { mutableStateOf(held) }
    fun save(next: List<String>) {
        val before = chosen
        chosen = next
        action.run("agents", {
            chosen = before
            session.orgMessage(it, copy.rules("allowed.saveFailed"))
        }, queues = true) {
            chosen = next
            session.put(path, orgBody("agentIds" to next))
        }
    }
    val count = if (chosen.isEmpty()) copy.rules("allowed.all") else copy.allowed(chosen.size)
    if (agents.isEmpty()) OrgNote(copy.rules("allowed.empty"))
    else NessieSection(title = copy.rules("allowed.title"),
        footer = copy.rules("allowed.description", "name" to name) + " " + count) {
        for (agent in agents) key(agent.value) {
            val isOn = agent.value in chosen
            NessieChoiceRow(agent.title, isOn, { save(if (isOn) chosen - agent.value else chosen + agent.value) },
                kind = NessieChoiceKind.Multiple)
        }
    }
    OrgSaved(session, action)
}
