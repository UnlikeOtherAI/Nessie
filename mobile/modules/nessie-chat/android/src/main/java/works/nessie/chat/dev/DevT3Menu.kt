package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

/** The Work list and the menu use T3's two lines: status or time beside the title, machine and PRs below. */
@Composable
internal fun DevT3ThreadLabel(
    title: String, project: String, glyph: String, projectColor: String?, computer: String, provider: String, time: String,
    status: String, phase: String, pulls: String, pinned: String, emphasized: Boolean,
) {
    Row(Modifier.fillMaxWidth().padding(vertical = NessieSpace.s8),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        if (glyph.isEmpty()) {
            NessieAvatar(project, icon = NessieIconName.Folder.takeIf { project.isEmpty() },
                size = NessieAvatarSize.Sm, shape = NessieAvatarShape.Tile)
        } else {
            val palette = NessieTheme.palette
            val ink = projectColor?.let { devT3ProjectInk(it, project, palette.isDark) }
            val background = ink?.copy(alpha = NessieOpacity.tint) ?: palette.surfaceRaised
            Box(Modifier.size(NessieSize.avatarSm)
                .background(background, RoundedCornerShape(NessieRadius.sm))
                .semantics { contentDescription = project }, contentAlignment = Alignment.Center) {
                NessieText(glyph, role = NessieTextRole.CaptionStrong, tint = ink ?: palette.ink, maxLines = 1)
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                NessieText(title, Modifier.weight(1f),
                    role = if (emphasized) NessieTextRole.BodyStrong else NessieTextRole.Body, maxLines = 2)
                if (pinned.isNotBlank()) NessieIcon(NessieIconName.Pin, size = NessieIconSize.Sm,
                    color = NessieColorRole.Link, label = pinned)
                if (status.isNotBlank()) NessiePill(status, tone = devStatusTone(phase) ?: NessieTone.Neutral)
                else if (time.isNotBlank()) NessieText(time, role = NessieTextRole.Caption,
                    color = NessieColorRole.InkMuted, maxLines = 2, tabularNumbers = true)
            }
            Row(verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6)) {
                NessieIcon(NessieIconName.Computer, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted)
                NessieText(computer, Modifier.weight(1f), role = NessieTextRole.Caption,
                    color = NessieColorRole.InkMuted, maxLines = 1)
                if (pulls.isNotBlank()) {
                    NessieIcon(NessieIconName.Merge, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted)
                    NessieText(pulls, role = NessieTextRole.CaptionStrong, color = NessieColorRole.InkMuted)
                }
                t3ProviderMark(provider)?.let { NessieBrandMark(it, size = NessieIconSize.Sm, label = provider) }
            }
        }
    }
}

@Composable
internal fun DevT3MenuRow(
    entry: JSONObject, options: List<NessieMenuItem>, choose: (String, String) -> Unit,
) {
    val info = entry.rows("accessories")
    fun part(icon: String) = info.firstOrNull { it.text("icon") == icon }?.text("label").orEmpty()
    val state = part("").ifEmpty { part("circleAlert") }
    val primary = entry.rows("commands").first()
    val selected = entry.optBoolean("selected")
    val actions = entry.rows("context").filterNot { it.optBoolean("disabled") }
    val swipe = actions.firstOrNull { it.text("icon") == "clock" && it.rows("items").isEmpty() }
        ?: actions.firstOrNull { it.text("icon") in setOf("refresh", "check") }
    val snooze = actions.firstOrNull { it.text("icon") == "clock" && it.rows("items").isNotEmpty() }
    var choosingTime by remember(entry.id) { mutableStateOf(false) }
    val trailing = listOfNotNull(
        swipe?.let {
            NessieSwipeAction(it.text("label"), menuIcon(it.text("icon")) ?: NessieIconName.Check) {
                choose(it.id, "")
            }
        },
        snooze?.let {
            NessieSwipeAction(it.text("label"), NessieIconName.Clock, NessieTone.Warning) { choosingTime = true }
        }
    )
    if (choosingTime && snooze != null) {
        NessieActions(snooze.text("label"), true, { choosingTime = false }, snooze.rows("items").map {
            NessieMenuItem(it.text("label"), enabled = !it.optBoolean("disabled"), id = it.id) { choose(it.id, "") }
        })
    }
    val title = entry.text("title")
    val hint = entry.text("hint")
    val spoken = (listOf(title, hint) + info.map { it.text("label") }).joinToString(", ")
    NessieSwipeRow(trailing = trailing) {
        Row(Modifier.fillMaxWidth().padding(horizontal = NessieSpace.s12),
            verticalAlignment = Alignment.CenterVertically) {
            NessiePressable({ choose(primary.id, "") }, Modifier.weight(1f), isSelected = selected, label = spoken) {
                DevT3ThreadLabel(title, part("folder"), entry.text("glyph"), entry.text("color").ifEmpty { null },
                    hint, part("bot"), part("clock"),
                    state, entry.text("tone"), info.firstOrNull { it.text("icon") == "merge" }?.text("text").orEmpty(),
                    part("pin"), selected || entry.optBoolean("emphasized"))
            }
            if (options.isNotEmpty()) NessieMoreButton(listOf(options))
            else Spacer(Modifier.width(NessieSize.touchTarget))
        }
    }
    NessieDivider(Modifier.padding(horizontal = NessieSpace.s12))
}

@Composable
internal fun DevT3Filters(entry: JSONObject, choose: (String, String) -> Unit) {
    var query by remember { mutableStateOf(entry.text("hint")) }
    Column(Modifier.padding(horizontal = NessieSpace.s12, vertical = NessieSpace.s4)) {
        val commands = entry.rows("commands")
        commands.firstOrNull { it.text("role") == "search" }?.let { search ->
            NessieSearchField(query, { query = it; choose(search.id, it) }, placeholder = search.text("label"))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            commands.filter { it.text("role") == "menu" }.forEach { command ->
                val choices = command.rows("items").map { item ->
                    NessieMenuItem(item.text("label"), id = item.id, isSelected = item.text("icon") == "check") {
                        choose(item.id, "")
                    }
                }
                NessieMenu(listOf(choices), command.text("label"), Modifier.weight(1f, fill = false)) {
                    val open = NessieTheme.look.isOpen
                    val ink = if (open) NessieColorRole.Ink else NessieColorRole.InkMuted
                    val shape = RoundedCornerShape(NessieRadius.full)
                    val fill = if (open) Modifier.border(NessieSize.borderWidth, NessieTheme.palette.border, shape)
                        else Modifier.background(NessieTheme.palette.surfaceRaised, shape)
                    Box(Modifier.heightIn(min = NessieSize.touchTarget), contentAlignment = Alignment.Center) {
                        Row(fill.heightIn(min = NessieSize.controlCompact).padding(horizontal = NessieSpace.s12),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
                            menuIcon(command.text("icon"))?.let {
                                NessieIcon(it, size = NessieIconSize.Sm, color = ink)
                            }
                            NessieText(command.text("label"), Modifier.weight(1f, fill = false),
                                role = NessieTextRole.Label, color = ink, maxLines = 1)
                            NessieIcon(NessieIconName.ChevronDown, size = NessieIconSize.Sm, color = ink)
                        }
                    }
                }
            }
        }
    }
}
