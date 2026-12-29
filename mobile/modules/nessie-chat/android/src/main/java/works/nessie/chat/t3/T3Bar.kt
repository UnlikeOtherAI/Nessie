package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessiePressable

/** T3's header on its own paper: the way back, a bold title with a quieter line under it, and what stands beside it. */
@Composable
internal fun T3Bar(
    title: String, leading: NessieBarLeading?, copy: PageCopy, subtitle: String = "",
    trailing: @Composable RowScope.() -> Unit,
) {
    val edge = T3Ink.Border.color
    val team = leading as? NessieBarLeading.Menu
    Row(Modifier.fillMaxWidth().background(T3Ink.Screen.color).windowInsetsPadding(WindowInsets.statusBars).drawBehind {
        drawLine(edge, Offset(0f, size.height), Offset(size.width, size.height), 1.dp.toPx())
    }.heightIn(min = 56.dp).padding(start = 4.dp, end = 4.dp, bottom = 7.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (leading != null) T3BarButton(if (team == null) T3Glyph.ArrowLeft else T3Glyph.Line3Horizontal,
            team?.label ?: copy("Back"), 48, press = leading.onClick)
        // Without a button the title starts where the rows under it do.
        Column(Modifier.weight(1f).padding(start = if (leading == null) 14.dp else 4.dp, end = 4.dp)
            .semantics(mergeDescendants = true) { heading() }) {
            T3Text(title, size = T3Size.Title, weight = FontWeight.Bold, maxLines = 1)
            if (subtitle.isNotEmpty()) T3Text(subtitle, size = T3Size.Small, ink = T3Ink.Muted, maxLines = 1)
        }
        trailing()
    }
}

/** The same header over the list of sessions. */
@Composable
internal fun T3ListBar(title: String, lead: String, copy: PageCopy, choose: (String, String) -> Unit) {
    val ask = { what: String -> choose(what, "") }
    T3Bar(title, menuLeading(lead, copy, ask), copy) {
        val more = menuOverflow(lead, copy, ask)
        if (more.isNotEmpty()) T3MoreButton(listOf(more), copy)
    }
}

@Composable
internal fun T3BarButton(
    glyph: T3Glyph, label: String, width: Int = 40, enabled: Boolean = true, press: () -> Unit,
) {
    NessiePressable(press, Modifier.size(width.dp, 48.dp).clip(CircleShape)
        .alpha(if (enabled) 1f else 0.4f), NessieFeedback.Fade, enabled, label = label,
        contentAlignment = Alignment.Center) { T3Symbol(glyph, 24.dp, T3Ink.Foreground) }
}

/** What else there is to do, in T3's own menu. */
@Composable
internal fun T3MoreButton(sections: List<List<NessieMenuItem>>, copy: PageCopy) {
    val items = sections.flatten().map {
        T3MenuItem(it.title, icon = it.icon, selected = it.isSelected, enabled = it.enabled, danger = it.destructive,
            action = it.onClick)
    }
    T3Menu(items, copy("More")) {
        Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
            T3Symbol(T3Glyph.Ellipsis, 24.dp, T3Ink.Foreground)
        }
    }
}
