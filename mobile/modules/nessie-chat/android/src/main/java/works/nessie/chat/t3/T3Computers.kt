package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
    var machines by remember { mutableStateOf<List<JSONObject>?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var choices by remember(computer) { mutableStateOf<JSONObject?>(null) }
    var failed by remember(computer) { mutableStateOf(false) }
    LaunchedEffect(computer, attempt) {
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
            if (list.isEmpty()) T3SheetSays(session.dev("nav.t3Off"), session, null) else {
                LazyColumn(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
                    .clip(RoundedCornerShape(20.dp)).background(T3Ink.Grouped.color)) {
                    items(list, key = { it.text("executorId") }) { machine ->
                        T3ComputerRow(model, machine) { choose(machine) }
                        if (machine !== list.last()) {
                            Box(Modifier.padding(start = 48.dp).fillMaxWidth().height(0.5.dp).background(T3Ink.Hairline.color))
                        }
                    }
                }
            }
        }
        options != null -> T3SessionChoices(model, options, close)
        else -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { T3Spinner(24.dp) }
    }
}

@Composable
private fun T3ComputerRow(model: T3SessionModel, machine: JSONObject, choose: () -> Unit) {
    val selected = machine.text("executorId") == model.machine
    val online = machine.optBoolean("available")
    NessiePressable(choose, Modifier.fillMaxWidth(), NessieFeedback.Fade, isSelected = selected) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(horizontal = 16.dp, vertical = 12.dp),
            Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
            T3Symbol(T3Glyph.Desktopcomputer, 20.dp)
            Column(Modifier.weight(1f), Arrangement.spacedBy(4.dp)) {
                T3Text(machine.text("label"), size = T3Size.Body, weight = FontWeight.Medium, maxLines = 1)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(6.dp).background((if (online) T3Ink.Emerald else T3Ink.Tertiary).color, CircleShape))
                    T3Text(model.session.dev(if (online) "monitor.online" else "admission.offline"),
                        size = T3Size.Small, ink = T3Ink.Muted)
                }
            }
            if (selected) T3Symbol(T3Glyph.Checkmark, 16.dp, T3Ink.Foreground)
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
