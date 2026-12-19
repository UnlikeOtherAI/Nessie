package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

private val menuIcons = NessieIconName.entries.associateBy { it.name.lowercase() } + ("pinoff" to NessieIconName.Pin)
internal fun menuIcon(raw: String) = menuIcons[raw.replace("-", "").replace("_", "").lowercase()]

/** Commands are meaningful only during the revision that drew these controls. */
@Composable
internal fun ShellColumn(
    model: JSONObject,
    panel: Boolean,
    copy: PageCopy,
    focus: Boolean,
    choose: (String, String) -> Unit,
) {
    val entries = model.rows(if (panel) "controls" else "entries")
    val width = LocalPagePalette.current["sidebarPercent"]?.toIntOrNull()
    val minimum = LocalPagePalette.current["sidebarMinimum"]?.toIntOrNull()
    var resize by remember { mutableStateOf(false) }
    NessieScope(if (panel) NessieScopeKind.Content else NessieScopeKind.Navigation) {
        LazyColumn(Modifier.fillMaxSize().background(NessieTheme.palette.surface)) {
            if (!panel && width != null && minimum != null && minimum < 40) item("resize") {
                val label = copy("Resize sidebar")
                NessieDisclosure(label, resize, { resize = it }) {
                    NessieStepper(label, width.coerceIn(minimum, 40), { choose("resize-sidebar", it.toString()) },
                        min = minimum, max = 40)
                }
            }
            itemsIndexed(entries, key = { index, entry -> index.toString() + "/" + entry.id }) { _, entry ->
                if (panel) PanelControl(entry) { choose(it, "") }
                else ShellMenuRow(entry, copy, focus, choose)
            }
        }
    }
}

@Composable
private fun PanelControl(control: JSONObject, choose: (String) -> Unit) {
    val role = control.text("role")
    val enabled = !control.optBoolean("disabled") && role !in setOf("status", "metric")
    val title = control.text("label")
    val checked = control.optBoolean("selected")
    val detail = control.text("detail").ifBlank { null }
    if (role == "toggle" && enabled) {
        NessieSwitchRow(title, checked, { choose(control.id) })
    } else {
        NessieListRow(title, subtitle = detail, isSelected = checked,
            accessory = if (checked) NessieRowAccessory.Check else null,
            destructive = role == "remove", onClick = if (enabled) ({ choose(control.id) }) else null)
    }
}

private fun menuChoices(
    commands: List<JSONObject>,
    choose: (String, String) -> Unit,
    prefix: String = "",
    enabled: Boolean = true,
): List<NessieMenuItem> = commands.flatMap { command ->
    val label = prefix + command.text("label")
    val active = enabled && !command.optBoolean("disabled")
    val items = command.rows("items")
    if (items.isNotEmpty()) menuChoices(items, choose, "$label › ", active)
    else listOf(NessieMenuItem(label, icon = menuIcon(command.text("icon")), enabled = active,
        destructive = command.optBoolean("danger"), id = command.id) { choose(command.id, "") })
}

@Composable
private fun ShellMenuRow(entry: JSONObject, copy: PageCopy, focus: Boolean, choose: (String, String) -> Unit) {
    val title = entry.text("title")
    var show by remember(entry) { mutableStateOf(false) }
    val commands = entry.rows("commands")
    val primary = commands.find { it.text("role") == "select" }
        ?: commands.find { it.text("role") == "disclosure" && entry.text("kind") != "row" }
    val disclosure = commands.find { it !== primary && it.text("role") == "disclosure" }
    val options = menuChoices((commands.filter { it !== primary && it !== disclosure } +
        entry.rows("context")).distinctBy { it.id }, choose) + entry.obj("reorder").rows("actions").map {
            NessieMenuItem(it.text("label")) { choose(entry.id, it.text("target")) }
        }
    val details = (listOf(entry.text("hint"), entry.text("countLabel").ifEmpty { entry.text("count") },
        entry.text("badgeLabel").ifEmpty { entry.text("badge") }) +
        entry.rows("accessories").map { it.text("label") }).filter(String::isNotEmpty)
    val unread = if (focus) null else entry.text("unread").toIntOrNull()?.takeIf { it > 0 }
    val icon = menuIcon(entry.text("icon"))
    val leading = when {
        entry.text("avatar").isNotEmpty() -> NessieRowLeading.Avatar(title, image = menuPicture(entry.text("avatar")))
        entry.optBoolean("starred") -> NessieRowLeading.Icon(NessieIconName.StarFilled)
        icon != null -> NessieRowLeading.Icon(icon)
        else -> null
    }
    val expanded = entry.optBoolean("expanded")
    Row(Modifier.fillMaxWidth().padding(start = NessieSpace.s12 * entry.optInt("depth").coerceIn(0, 5)),
        verticalAlignment = Alignment.CenterVertically) {
        if (disclosure != null) NessieIconButton(
            if (expanded) NessieIconName.ChevronDown else NessieIconName.ChevronRight,
            disclosure.text("label"), { choose(disclosure.id, "") }, enabled = !disclosure.optBoolean("disabled"))
        if (entry.text("kind") == "header" && (primary == null || primary.text("role") == "disclosure")) {
            NessieSectionHeader(title, Modifier.weight(1f), count = unread,
                isExpanded = primary?.let { expanded },
                onToggle = primary?.takeUnless { it.optBoolean("disabled") }?.let { { _: Boolean -> choose(it.id, "") } })
        } else {
            NessieListRow(title, Modifier.weight(1f), subtitle = details.joinToString(" · ").ifBlank { null },
                isEmphasized = unread != null || entry.optBoolean("emphasized"), leading = leading,
                isSelected = entry.optBoolean("selected"), accessory = unread?.let { NessieRowAccessory.Badge(it) },
                onClick = primary?.takeUnless { it.optBoolean("disabled") }?.let { { choose(it.id, "") } })
        }
        if (options.isNotEmpty()) NessieIconButton(NessieIconName.More, copy("More") + " · " + title, { show = true })
    }
    if (show) NessieActions(title, true, { show = false }, options)
}

@Composable
internal fun TeamChooser(model: JSONObject, select: (String) -> Unit) {
    val locked = model.optBoolean("busy")
    val teams = model.rows("teams")
    val invitations = model.rows("invitations")
    NessieSheet(title = model.text("title"), isPresented = true, onClose = { if (!locked) select("close") }) {
        if (model.optBoolean("loading")) NessieSpinner()
        if (model.text("error").isNotEmpty()) NessieErrorState(model.text("error"), layout = NessieStateLayout.Inline)
        if (teams.isEmpty() && !model.optBoolean("loading")) PageNote(model.text("emptyLabel"))
        NessieSection {
            teams.forEach { team ->
                val label = team.text("title")
                val current = team.optBoolean("selected")
                NessieListRow(label, Modifier.semantics { selected = current }, isSelected = current,
                    subtitle = team.text("detail").ifBlank { null },
                    meta = team.text("organizationMarker").ifBlank { null },
                    leading = NessieRowLeading.Avatar(label, image = menuPicture(team.text("image"))),
                    accessory = if (current) NessieRowAccessory.Check else null,
                    onClick = if (locked || current) null else ({ select(team.id) }))
            }
            if (model.text("addLabel").isNotBlank()) NessieListRow(model.text("addLabel"),
                leading = NessieRowLeading.Icon(NessieIconName.Plus), onClick = if (locked) null else ({ select("add") }))
        }
        if (invitations.isNotEmpty()) NessieSection(title = model.text("invitationsTitle")) {
            invitations.forEach { team ->
                Column {
                    NessieListRow(team.text("title"), subtitle = team.text("detail").ifBlank { null })
                    PageButton(model.text(if (team.optBoolean("busy")) "acceptingLabel" else "acceptLabel"), !locked) {
                        select(team.id)
                    }
                    if (model.text("declineLabel").isNotBlank()) PageButton(model.text("declineLabel"), !locked) {
                        select("decline/" + team.id)
                    }
                }
            }
        }
    }
}
