package works.nessie.chat

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessiePressable

/**
 * Where a row stands in its T3 group, for the line that joins the group's rows: [ends] is the last row its heading
 * lists, and an [active] group holds the session that is open beside the list.
 */
internal data class T3GroupPlace(val ends: Boolean, val active: Boolean)

/** The place of each heading and row of a group, by its id. */
internal fun t3GroupPlaces(entries: List<JSONObject>): Map<String, T3GroupPlace> = buildMap {
    val group = mutableListOf<JSONObject>()
    fun close() {
        val active = group.any { it.optBoolean("selected") }
        for (entry in group) put(entry.id, T3GroupPlace(entry === group.last(), active))
        group.clear()
    }
    for (entry in entries) {
        val heading = entry.text("kind") == "fold"
        if (heading || entry.optInt("depth") == 0) close()
        if (heading || entry.optInt("depth") > 0) group += entry
    }
    close()
}

/** The name over a T3 group's sessions. It folds them, and a dot says what a closed group holds. */
@Composable
internal fun T3GroupHeading(entry: JSONObject, active: Boolean, choose: (String, String) -> Unit) {
    val first = entry.rows("commands").firstOrNull()
    val open = entry.optBoolean("expanded")
    val spoken = listOf("title", "countLabel", "badgeLabel").map(entry::text).filter(String::isNotEmpty)
    NessiePressable({ first?.let { choose(it.id, "") } }, Modifier.padding(top = 3.5.dp).fillMaxWidth().semantics {
        heading()
        contentDescription = spoken.joinToString(", ")
    }, NessieFeedback.Fade, enabled = first != null && !first.optBoolean("disabled"), isSelected = open) {
        // T3's row inset on Android, so the chevron stands over the line that joins the rows.
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 18.5.dp).clearAndSetSemantics { },
            Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
            // As wide as a row's project icon, so the name starts where the titles do.
            Box(Modifier.width(t3Scaled(20.dp)), Alignment.CenterStart) {
                if (first != null) T3Chevron(open, 12.dp, sideways = true)
            }
            if (entry.text("glyph").isNotEmpty()) T3ProjectIcon(entry, 18.dp)
            val quiet = T3Ink.Foreground.color.copy(alpha = 0.25f).compositeOver(T3Ink.Muted.color)
            T3Text(entry.text("title"), Modifier.weight(1f), weight = FontWeight.Medium,
                tint = quiet.takeUnless { active }, maxLines = 1)
            when (entry.text("tone")) {
                "attention" -> T3Ink.Warning
                "failed" -> T3Ink.Danger
                "working" -> T3Ink.Sky
                "done" -> T3Ink.Emerald
                else -> null
            }?.let { Box(Modifier.size(5.25.dp).background(it.color, CircleShape)) }
            val count = entry.text("count")
            if (count.isNotEmpty()) T3Text(count, Modifier.widthIn(min = 10.5.dp), T3Size.Tiny, ink = T3Ink.Muted,
                align = TextAlign.Center, digits = true)
        }
    }
}

/**
 * A row under its group's heading says only what its neighbours do not share with it: on the title's line, or on a
 * second one when there is more than one thing to say.
 */
@Composable
internal fun T3GroupedRow(entry: JSONObject, place: T3GroupPlace) {
    val machine = entry.text("hint").isNotEmpty()
    val provider = entry.accessory("bot") != null
    val split = listOf(machine, provider, entry.accessory("merge") != null).count { it } > 1
    Box(Modifier.fillMaxWidth().heightIn(min = 48.dp), Alignment.CenterStart) {
        T3GroupRail(place, Modifier.matchParentSize())
        Column(Modifier.fillMaxWidth().padding(horizontal = 10.5.dp, vertical = 8.75.dp)
            .padding(start = t3Scaled(20.dp) + 7.dp).alpha(if (entry.busy) 0.55f else 1f), Arrangement.spacedBy(3.5.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                if (entry.accessory("folder") != null) Box(Modifier.padding(top = t3Scaled(1.5.dp))) {
                    T3ProjectIcon(entry)
                }
                T3RowTitle(entry, Modifier.weight(1f))
                Row(Modifier.heightIn(min = t3Scaled(23.dp)), Arrangement.spacedBy(5.dp),
                    Alignment.CenterVertically) {
                    if (entry.accessory("pin") != null) T3Symbol(T3Glyph.Pin, 11.dp)
                    T3Pulls(entry)
                    if (!split && machine) T3Machine(entry, Modifier.widthIn(max = 140.dp))
                    if (!split) T3Provider(entry)
                    T3Standing(entry)
                }
            }
            if (split && (machine || provider)) Row(Modifier.heightIn(min = t3Scaled(17.dp)),
                Arrangement.spacedBy(3.5.dp), Alignment.CenterVertically) {
                if (machine) T3Machine(entry, Modifier.weight(1f)) else Spacer(Modifier.weight(1f))
                T3Provider(entry)
            }
        }
    }
}

/** The line under a heading's chevron: it turns into the middle of each row and ends at the last one. */
@Composable
private fun T3GroupRail(place: T3GroupPlace, modifier: Modifier) {
    val dark = LocalT3Dark.current
    val ink = T3Ink.Foreground.color.copy(alpha = when {
        dark -> if (place.active) 0.4f else 0.2f
        else -> if (place.active) 0.5f else 0.3f
    })
    Canvas(modifier) {
        val (left, turn, middle) = Triple(17.dp.toPx(), 4.dp.toPx(), size.height / 2)
        val stroke = 1.dp.toPx()
        drawPath(Path().apply {
            moveTo(left, 0f)
            lineTo(left, middle - turn)
            quadraticTo(left, middle, left + turn, middle)
            lineTo(left + 7.5.dp.toPx(), middle)
            if (!place.ends) {
                moveTo(left, middle - turn)
                lineTo(left, size.height)
            }
        }, ink, style = Stroke(stroke))
    }
}

/** A project's letters on their colour, its emoji, or a folder. */
@Composable
internal fun T3ProjectIcon(entry: JSONObject, size: Dp = 20.dp) {
    T3ProjectIcon(entry.text("glyph"), entry.text("color"), entry.accessory("folder")?.text("label").orEmpty(), size)
}

@Composable
internal fun T3ProjectIcon(glyph: String, color: String, project: String, size: Dp) {
    val side = t3Scaled(size)
    if (glyph.isEmpty()) return Box(Modifier.size(side), Alignment.Center) { T3Symbol(T3Glyph.Folder, side) }
    val ink = color.takeIf(String::isNotEmpty)?.let { devT3ProjectInk(it, project, LocalT3Dark.current) }
    val letters = with(LocalDensity.current) { (side * if (ink == null) 0.75f else 0.48f).toSp() }
    val ground = ink?.copy(alpha = 0.15f) ?: T3Ink.Screen.color
    Box(Modifier.size(side).background(ground, RoundedCornerShape(5.dp)), Alignment.Center) {
        BasicText(glyph, maxLines = 1, softWrap = false,
            style = t3Style(letters, letters * 1.2f, FontWeight.Bold).copy(color = ink ?: T3Ink.Foreground.color))
    }
}
