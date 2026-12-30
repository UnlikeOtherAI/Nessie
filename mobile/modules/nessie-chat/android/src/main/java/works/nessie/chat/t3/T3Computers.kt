package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessiePressable

/** Change computer by opening one of its sessions. A running thread never changes computers. */
@Composable
internal fun T3Computers(
    model: T3SessionModel, computer: JSONObject?, choose: (JSONObject) -> Unit, close: () -> Unit,
) {
    val session = model.session
    var machines by remember(session.cacheScope) { mutableStateOf<List<JSONObject>?>(null) }
    var expanded by remember(session.cacheScope) { mutableStateOf(emptySet<String>()) }
    var attempt by remember { mutableIntStateOf(0) }
    var choices by remember(computer) { mutableStateOf<JSONObject?>(null) }
    var failed by remember(computer) { mutableStateOf(false) }
    LaunchedEffect(session, computer, attempt) {
        failed = false
        if (computer == null) {
            if (machines == null) {
                machines = quietly { session.page(DEV_T3_LISTS).rows("data") }
                    ?.filter { it.optBoolean("enabled") && !it.optBoolean("serviceOnly") }
                    ?.sortedBy { it.text("label").lowercase(session.copy.locale) }
                failed = machines == null
            }
        } else {
            val fields = mapOf("machine" to computer, "current" to model.route)
            choices = quietly { model.ask("sessions", fields) { it as? JSONObject } }
            failed = choices == null
        }
    }
    val list = machines
    val options = choices
    when {
        failed -> T3SheetSays(session.dev("t3Session.drawers.loadFailed"), session, null) { attempt++ }
        computer == null && list != null -> {
            if (list.isEmpty()) T3SheetSays(session.dev("nav.t3Off"), session, null)
            else T3ComputerList(model, list, expanded, choose, toggle = { id ->
                expanded = if (id in expanded) expanded - id else expanded + id
            }, refresh = {
                machines = null
                attempt++
            })
        }
        options != null -> T3SessionChoices(model, options, close)
        else -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { T3Spinner(24.dp) }
    }
}

/** T3's mobile connection pins belong to this device. Only a computer in the latest list can appear here. */
@Composable
private fun T3ComputerList(
    model: T3SessionModel, list: List<JSONObject>, expanded: Set<String>,
    choose: (JSONObject) -> Unit, toggle: (String) -> Unit, refresh: () -> Unit,
) {
    val session = model.session
    val context = LocalContext.current.applicationContext
    val prefs = remember(context) { PersonStore.preferences(context, PersonPreferences.DevReports) }
    // The cache scope names server, user, organisation and team. PersonStore removes the user's keys on sign-out.
    val key = "t3-pinned-computers." + session.cacheScope
    var pinned by remember(key) { mutableStateOf(prefs.getStringSet(key, emptySet()).orEmpty().toSet()) }
    val (first, others) = remember(list, pinned) { list.partition { it.text("executorId") in pinned } }
    LazyColumn(contentPadding = PaddingValues(16.dp)) {
        for (group in listOf(first, others)) {
            if (group.isEmpty()) continue
            if (first.isNotEmpty()) item {
                val title = if (group === first) "t3Organize.pinned" else "native.machine.others"
                T3Text(session.dev(title).uppercase(session.copy.locale), Modifier.semantics { heading() }
                    .padding(start = 4.dp, end = 4.dp, top = if (group === first) 0.dp else 20.dp, bottom = 8.dp),
                    T3Size.Tiny, FontWeight.Bold, T3Ink.Muted)
            }
            itemsIndexed(group, key = { _, item -> item.text("executorId") }) { index, machine ->
                val id = machine.text("executorId")
                val top = if (index == 0) 20.dp else 0.dp
                val bottom = if (index == group.lastIndex) 20.dp else 0.dp
                Column(Modifier.clip(RoundedCornerShape(top, top, bottom, bottom)).background(T3Ink.Grouped.color)) {
                    T3ComputerRow(model, machine, id in pinned, id in expanded, choose = { choose(machine) },
                        pin = {
                            if (session.active() && PersonStore.isHere(session.route.user)) {
                                pinned = if (id in pinned) pinned - id else pinned + id
                                prefs.edit().putStringSet(key, pinned).apply()
                            }
                        },
                        details = { toggle(id) })
                    if (id in expanded) T3Connection(session, machine, refresh)
                    if (index < group.lastIndex) {
                        Box(Modifier.padding(start = 48.dp).fillMaxWidth().height(0.5.dp).background(T3Ink.Hairline.color))
                    }
                }
            }
        }
    }
}

@Composable
private fun T3ComputerRow(
    model: T3SessionModel, machine: JSONObject, pinned: Boolean, open: Boolean,
    choose: () -> Unit, pin: () -> Unit, details: () -> Unit,
) {
    val selected = machine.text("executorId") == model.machine
    val name = machine.text("label")
    val online = machine.optBoolean("available")
    val session = model.session
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        NessiePressable(choose, Modifier.weight(1f), NessieFeedback.Fade, role = Role.RadioButton, isSelected = selected) {
            Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 12.dp),
                Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                T3Symbol(T3Glyph.Desktopcomputer, 20.dp)
                Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                    T3Text(name, size = T3Size.Body, weight = FontWeight.Medium, maxLines = 1)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        val status = if (online) T3Ink.Emerald else T3Ink.Tertiary
                        Box(Modifier.size(6.dp).background(status.color, CircleShape))
                        T3Text(session.dev(if (online) "monitor.online" else "admission.offline"),
                            size = T3Size.Tiny, ink = T3Ink.Muted, maxLines = 2)
                    }
                }
                if (selected) T3Symbol(T3Glyph.Checkmark, 16.dp, T3Ink.Foreground)
            }
        }
        val pinLabel = if (pinned) "native.machine.unpin" else "native.machine.pin"
        NessiePressable(pin, Modifier.size(40.dp, 44.dp), NessieFeedback.Fade, isSelected = pinned,
            label = session.dev(pinLabel, "computer" to name), contentAlignment = Alignment.Center) {
            T3Symbol(T3Glyph.Pin, 14.dp, if (pinned) T3Ink.Foreground else T3Ink.Muted)
        }
        val action = if (open) "native.machine.hideConnection" else "native.machine.showConnection"
        NessiePressable(details, Modifier.size(44.dp), NessieFeedback.Fade,
            label = session.dev(action, "computer" to name), contentAlignment = Alignment.Center) {
            T3Chevron(open, 13.dp)
        }
    }
}

/** Refresh asks Nessie for the computer's last list. It cannot restart a connection on another computer. */
@Composable
private fun T3Connection(session: PageSession, machine: JSONObject, refresh: () -> Unit) {
    val snapshot = machine.optJSONObject("snapshot")
    Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 4.dp), Arrangement.spacedBy(8.dp)) {
        if (!machine.optBoolean("available")) {
            T3Text(session.dev("chat.disconnected", "computer" to machine.text("label")), ink = T3Ink.Muted)
        } else if (snapshot == null) {
            T3Text(session.dev("executors.localT3.waiting"), ink = T3Ink.Muted)
        }
        if (snapshot != null) {
            val time = t3Moment(snapshot.text("observedAt"), session.copy)
            val count = if (snapshot.optBoolean("more")) session.dev("executors.localT3.more")
                else session.devCount("work.sessions", snapshot.optJSONArray("rows")?.length() ?: 0)
            val updated = if (time.isEmpty()) "" else session.dev("row.updated", "time" to time)
            T3Text(devDetails(count, updated), ink = T3Ink.Muted)
        }
        NessiePressable(refresh, Modifier.heightIn(min = 44.dp), NessieFeedback.Fade) {
            T3Text(session.dev("ciPage.refresh"), weight = FontWeight.Medium, ink = T3Ink.Primary)
        }
    }
}

@Composable
private fun T3SessionChoices(model: T3SessionModel, choices: JSONObject, close: () -> Unit) {
    val session = model.session
    var query by remember { mutableStateOf("") }
    val all = remember(choices) { choices.rows("rows") }
    val shown = remember(all, query) {
        val needle = query.trim()
        if (needle.isEmpty()) all else all.filter { row ->
            (listOf(row.text("title"), row.text("hint")) + row.rows("accessories").map { it.text("label") })
                .any { it.contains(needle, ignoreCase = true) }
        }
    }
    Column(Modifier.fillMaxSize()) {
        if (shown.isEmpty()) Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
            T3SheetSays(choices.text(if (all.isEmpty()) "empty" else "noMatches"), session, null)
        } else T3SessionList(shown, session.copy, Modifier.weight(1f)) { command, _ ->
            if (command.startsWith("open:/dev/t3/")) {
                val address = command.removePrefix("open:")
                close()
                if (address != model.route) session.open(address)
            }
        }
        if (all.isNotEmpty()) T3SearchField(query, session.copy("Search"),
            Modifier.padding(horizontal = 12.dp, vertical = 10.dp), clear = session.copy("Clear")) { query = it }
    }
}
