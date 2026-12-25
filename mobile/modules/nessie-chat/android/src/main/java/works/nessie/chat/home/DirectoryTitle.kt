package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.coerceAtLeast
import androidx.compose.ui.unit.dp
import works.nessie.ui.*

/**
 * The readings of a row's title where it is a list of names, as the web's `GroupDmSidebarLabel` offers them
 * (`group-dm-sidebar-label.ts`): the whole list, the same with surnames initialised, then fewer names and "… +N".
 * A title that is not a list has the one reading it was given.
 */
internal fun listedNameCandidates(title: String): List<String> {
    val names = title.split(',').map { it.trim { char -> char.isWhitespace() } }.filter(String::isNotEmpty)
    if (names.size < 2) return listOf(title)
    val short = names.map(::abbreviated)
    val list = mutableListOf(names.joinToString(", "), short.joinToString(", "))
    for (shown in short.size - 1 downTo 1) {
        list += short.take(shown).joinToString(", ") + " … +" + (short.size - shown)
    }
    list += "… +" + short.size
    return list.distinct()
}

/** "Anne Marie Smith" reads "Anne Marie S.". */
private fun abbreviated(name: String): String {
    val words = name.split(Regex("\\s+")).filter(String::isNotEmpty)
    if (words.size < 2) return name
    return words.dropLast(1).joinToString(" ") + " " + words.last().take(1) + "."
}

/**
 * The reading of [title] that fits what a list row gives its title. The row is the design system's `NessieListRow`,
 * which measures its title itself, so the room is counted the way that row is laid out: its padding, its leading
 * mark and its unread badge, each a space apart. The last reading is used when none fits. The same readings, in the
 * same order, are chosen on iOS by `MenuListTitle`.
 */
@Composable
internal fun fittedTitle(title: String, rowWidth: Dp, picture: Boolean, badge: Int, emphasized: Boolean): String {
    val readings = listedNameCandidates(title)
    if (readings.size == 1) return title
    val measure = rememberTextMeasurer()
    val density = LocalDensity.current
    val unread = if (badge > 0) with(density) {
        val count = measure.measure(
            if (badge > 99) "99+" else badge.toString(),
            NessieTextRole.Micro.style.copy(fontFeatureSettings = "tnum"), maxLines = 1,
        ).size.width.toDp()
        (count + NessieSpace.s6 * 2).coerceAtLeast(NessieSize.badge)
    } else 0.dp
    val room = rowWidth - NessieSpace.s16 * 2 - (if (picture) NessieSize.avatarMd else NessieSize.iconLg) -
        NessieSpace.s12 - (if (badge > 0) unread + NessieSpace.s12 else 0.dp)
    val style = (if (emphasized) NessieTextRole.BodyStrong else NessieTextRole.Body).style
    return readings.firstOrNull { reading ->
        with(density) { measure.measure(reading, style, maxLines = 1).size.width.toDp() } <= room
    } ?: readings.last()
}
