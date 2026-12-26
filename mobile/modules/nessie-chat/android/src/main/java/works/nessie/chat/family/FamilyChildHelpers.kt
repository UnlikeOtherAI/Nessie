package works.nessie.chat

import android.icu.util.TimeZone
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

/** What the server sent back, laid over what was known: a write answers with only what it changed. */
internal fun JSONObject.merged(other: JSONObject): JSONObject =
    JSONObject(toString()).also { next -> other.keys().forEach { next.put(it, other.opt(it)) } }

/**
 * The Helpers and hours tab: which helpers this child may chat with, and the days and times their
 * helpers answer. Each tick and each change saves as it is made.
 */
@Composable
internal fun FamilyChildHelpers(session: PageSession, child: FamilyChild) {
    val scope = rememberCoroutineScope()
    var allowed by remember { mutableStateOf<JSONObject?>(null) }
    var hours by remember { mutableStateOf<JSONObject?>(null) }
    var helpers by remember { mutableStateOf(emptyList<NessieOption<String>>()) }
    var failed by remember { mutableStateOf(false) }
    var save by remember { mutableStateOf(NessieSaveState.Idle) }

    // Times typed that are not a window yet (start equal to end): shown, not saved.
    var pending by remember { mutableStateOf(emptyMap<String, String>()) }

    LaunchedEffect(child.userId) {
        coroutineScope {
            val ticks = async { familyOptional { session.projObj(child.path("allowed-agents")) } }
            val choices = async { session.familyRuleHelpers(withAssistant = false) }
            val kept = familyOptional { session.projObj(child.path("agent-hours")) }
            hours = kept
            allowed = ticks.await()
            helpers = choices.await()
            failed = kept == null
        }
    }

    fun write(rest: String, body: JSONObject, took: (JSONObject) -> Unit) {
        scope.launch {
            save = NessieSaveState.Saving
            val saved = familyOptional { session.exchange(child.path(rest), "PUT", body).obj("data") }
            saved?.let(took)
            save = if (saved == null) NessieSaveState.Failed else NessieSaveState.Saved
        }
    }

    fun keep(next: JSONObject?) {
        pending = emptyMap()
        write("agent-hours", JSONObject().put("hours", next ?: JSONObject.NULL)) {
            hours = (hours ?: JSONObject()).merged(it)
        }
    }

    fun change(kept: JSONObject, vararg fields: Pair<String, Any>) {
        keep(JSONObject(kept.toString()).also { next -> fields.forEach { (name, value) -> next.put(name, value) } })
    }

    /**
     * Equal times are no window at all: what was picked stays on screen, unsaved, until the other
     * time is changed too.
     */
    fun setTime(field: String, date: Date, kept: JSONObject) {
        val clock = FamilyHours.clock(date)
        val times = mutableMapOf(
            "start" to (pending["start"] ?: kept.text("start")), "end" to (pending["end"] ?: kept.text("end")))
        if (times[field] == clock) return
        times[field] = clock
        if (times["start"] == times["end"]) {
            pending = pending + (field to clock)
        } else {
            pending = emptyMap()
            change(kept, "start" to times.getValue("start"), "end" to times.getValue("end"))
        }
    }

    if (failed) FamilyRefusalLine(session.fam("shell.memberRules.hours.loadFailed"))
    allowed?.takeIf { it.optBoolean("supervised") && it.text("refusal").isEmpty() }?.let { answer ->
        val ticked = answer.strings("agentIds").toSet()
        NessieSection(
            Modifier.testTag("family.child.allowed"), title = session.fam("shell.memberRules.allowed.title"),
            footer = if (ticked.isEmpty()) session.fam("shell.memberRules.allowed.all")
                else session.famCount("shell.memberRules.allowed.some", ticked.size),
        ) {
            FamilyCardBlock {
                NessieText(
                    session.fam("shell.memberRules.allowed.description", "name" to child.name),
                    role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
                )
                if (helpers.isEmpty()) {
                    NessieText(session.fam("shell.memberRules.allowed.empty"), color = NessieColorRole.InkMuted)
                }
            }
            helpers.forEach { helper ->
                NessieChoiceRow(
                    helper.title, helper.value in ticked,
                    {
                        val next = if (helper.value in ticked) ticked - helper.value else ticked + helper.value
                        write(
                            "allowed-agents",
                            JSONObject().put("agentIds", JSONArray(helpers.map { it.value }.filter { it in next })),
                        ) { allowed = (allowed ?: JSONObject()).merged(it) }
                    },
                    kind = NessieChoiceKind.Multiple,
                )
            }
        }
    }
    val kept = hours?.optJSONObject("hours")
    val refusal = hours?.text("refusal").orEmpty().ifEmpty { null }
        ?.let { session.fam("shell.memberRules.refusal.$it", "name" to child.name) }
    NessieSection(Modifier.testTag("family.child.hours"), title = session.fam("shell.memberRules.hours.title")) {
        NessieSwitchRow(
            session.fam("shell.memberRules.hours.switch"), kept != null,
            { keep(if (it) FamilyHours.usual() else null) },
            detail = session.fam("shell.memberRules.hours.description", "name" to child.name),
            icon = NessieIconName.Clock, isBusy = hours == null && !failed, lockedReason = refusal,
        )
        if (kept != null && refusal == null) {
            val days = kept.strings("days")
            val start = pending["start"] ?: kept.text("start")
            val end = pending["end"] ?: kept.text("end")
            val zone = kept.text("timeZone")
            FamilyCardBlock {
                NessieFormField(session.fam("shell.memberRules.hours.days")) {
                    NessieChipStrip(contentPadding = androidx.compose.foundation.layout.PaddingValues()) {
                        FamilyHours.days.forEach { day ->
                            NessieChip(
                                FamilyHours.name(day, session.copy.locale), isSelected = day in days,
                                onClick = {
                                    val next = FamilyHours.days.filter { if (it == day) day !in days else it in days }
                                    // A window needs a day: the last one stays.
                                    if (next.isNotEmpty()) change(kept, "days" to JSONArray(next))
                                },
                            )
                        }
                    }
                }
            }
            NessiePageMargin {
                LocalDateTimeRow(
                    session.copy, session.fam("shell.memberRules.hours.from"), FamilyHours.date(start) ?: Date(),
                    { setTime("start", it, kept) }, mode = NessieDateMode.Time,
                )
            }
            NessiePageMargin {
                LocalDateTimeRow(
                    session.copy, session.fam("shell.memberRules.hours.to"), FamilyHours.date(end) ?: Date(),
                    { setTime("end", it, kept) }, mode = NessieDateMode.Time,
                )
            }
            FamilyCardBlock {
                if (end < start) {
                    NessieText(
                        session.fam("shell.memberRules.hours.overnight"), role = NessieTextRole.Footnote,
                        color = NessieColorRole.InkMuted,
                    )
                }
                NessieFormField(session.fam("shell.memberRules.hours.timeZone")) {
                    val zones = remember(zone) {
                        val all = TimeZone.getAvailableIDs(TimeZone.SystemTimeZoneType.CANONICAL_LOCATION, null, null)
                            .sorted()
                        if (zone in all) all else listOf(zone) + all
                    }
                    NessieSelect(
                        zone, zone, { change(kept, "timeZone" to it) },
                        zones.map { NessieOption(it, it.replace('_', ' ')) },
                    )
                }
            }
        }
    }
    NessiePageMargin { NessieSaveStatus(save) }
}
