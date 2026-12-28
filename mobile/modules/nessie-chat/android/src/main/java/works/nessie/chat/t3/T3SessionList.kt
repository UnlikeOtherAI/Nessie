package works.nessie.chat

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessiePressable
import works.nessie.ui.NessieSwipeAction
import works.nessie.ui.NessieSwipeRow
import works.nessie.ui.NessieTone

private val slimShelves = setOf("dev-t3-snoozed", "dev-t3-settled", "dev-t3-archived")

/** Rows on the Snoozed, Settled and Archived shelves take one line. */
private fun slimRows(entries: List<JSONObject>): Set<String> {
    var inside = false
    return entries.mapNotNull { entry ->
        val row = entry.text("kind") == "row" && !entry.has("expanded")
        if (!row) inside = entry.id in slimShelves
        entry.id.takeIf { row && inside }
    }.toSet()
}

/** How far T3's list stands from the edge of the screen. */
private val listInset = 17.5.dp

/**
 * The sessions of T3 Code, laid out as T3's own list: filters, what is open, then folded shelves at the foot.
 * The app core works out the rows (`mobile/src/core/navigation/menus/dev-t3.ts`).
 */
@Composable
internal fun T3SessionList(
    entries: List<JSONObject>, copy: PageCopy, modifier: Modifier = Modifier, choose: (String, String) -> Unit,
) {
    val slim = remember(entries) { slimRows(entries) }
    val places = remember(entries) { t3GroupPlaces(entries) }
    // The first folded shelf stands at the foot of a short list. T3's groups stay with the open sessions.
    val foot = remember(entries) {
        entries.firstOrNull { it.text("kind") == "header" && it.has("expanded") }?.id
    }
    val heights = remember { mutableStateMapOf<String, Int>() }
    var room by remember { mutableIntStateOf(0) }
    val shown by rememberUpdatedState(entries)
    val slack by remember {
        derivedStateOf {
            val known = shown.mapNotNull { heights[it.id] }
            if (shown.size > 24 || known.size < shown.size) 0 else (room - known.sum()).coerceAtLeast(0)
        }
    }
    LazyColumn(modifier.fillMaxWidth().background(T3Ink.Screen.color).onSizeChanged { room = it.height }) {
        for (entry in entries) {
            if (entry.id == foot && slack > 1) item("t3-slack") {
                Spacer(Modifier.animateItem().height(with(LocalDensity.current) { slack.toDp() }))
            }
            item(entry.id, entry.text("kind")) {
                Box(Modifier.animateItem().fillMaxWidth().onSizeChanged { heights[entry.id] = it.height }) {
                    T3ListEntry(entry, entry.id in slim, places[entry.id], copy, choose)
                }
            }
        }
    }
}

@Composable
private fun T3ListEntry(
    entry: JSONObject, slim: Boolean, place: T3GroupPlace?, copy: PageCopy, choose: (String, String) -> Unit,
) {
    val commands = entry.rows("commands")
    val title = entry.text("title")
    when {
        entry.text("kind") == "filters" -> T3ListFilters(entry, copy, choose)
        entry.text("kind") == "more" && commands.isNotEmpty() -> NessiePressable(
            { choose(commands.first().id, entry.text("count")) }, Modifier.fillMaxWidth(), NessieFeedback.Fade) {
            Row(Modifier.fillMaxWidth().heightIn(min = 31.5.dp).padding(horizontal = listInset),
                Arrangement.spacedBy(8.75.dp), Alignment.CenterVertically) {
                T3Symbol(T3Glyph.ChevronDown, 14.dp)
                T3Text(title, Modifier.weight(1f), ink = T3Ink.Muted)
            }
        }
        entry.text("kind") == "fold" -> T3GroupHeading(entry, place?.active == true, choose)
        entry.has("expanded") -> T3Shelf(entry, choose)
        entry.text("kind") == "row" -> T3SessionRow(entry, slim, place, choose)
        else -> Column(Modifier.fillMaxWidth().padding(32.dp), Arrangement.spacedBy(12.dp),
            Alignment.CenterHorizontally) {
            T3Text(title, ink = T3Ink.Muted, align = TextAlign.Center)
            for (next in commands.filter { it.text("label").isNotEmpty() }) {
                NessiePressable({ choose(next.id, "") }, Modifier.clip(CircleShape).background(T3Ink.Grouped.color),
                    NessieFeedback.Fade, enabled = !next.optBoolean("disabled")) {
                    Box(Modifier.heightIn(min = 48.dp).padding(horizontal = 20.dp), Alignment.Center) {
                        T3Text(next.text("label"), weight = FontWeight.Medium)
                    }
                }
            }
        }
    }
}

@Composable
private fun T3Shelf(entry: JSONObject, choose: (String, String) -> Unit) {
    val first = entry.rows("commands").firstOrNull()
    val open = entry.optBoolean("expanded")
    NessiePressable({ first?.let { choose(it.id, "") } }, Modifier.fillMaxWidth().semantics { heading() },
        NessieFeedback.Fade, enabled = first != null && !first.optBoolean("disabled"), isSelected = open) {
        Row(Modifier.fillMaxWidth().heightIn(min = 28.dp).padding(horizontal = listInset),
            Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
            T3Text(entry.text("title"), Modifier.weight(1f), T3Size.Small, FontWeight.Medium, T3Ink.Muted,
                maxLines = 1)
            val badge = entry.text("badge")
            if (badge.isNotEmpty()) T3Text(badge, Modifier.semantics {
                contentDescription = entry.text("badgeLabel").ifEmpty { badge }
            }, T3Size.Small, FontWeight.Medium, T3Ink.Indigo, digits = true)
            val count = entry.text("count")
            if (count.isNotEmpty()) T3Text(count, size = T3Size.Small, ink = T3Ink.Muted, digits = true)
            if (first != null) T3Chevron(open, 12.dp, sideways = true)
        }
    }
}

internal fun JSONObject.accessory(icon: String) = rows("accessories").firstOrNull { it.text("icon") == icon }

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun T3SessionRow(
    entry: JSONObject, slim: Boolean, place: T3GroupPlace?, choose: (String, String) -> Unit,
) {
    val first = entry.rows("commands").firstOrNull()?.takeUnless { it.optBoolean("disabled") }
    val actions = entry.rows("context")
    val snooze = actions.firstOrNull {
        it.text("icon") == "clock" && !it.optBoolean("disabled") && it.rows("items").isNotEmpty()
    }
    var menu by remember(entry.id) { mutableStateOf(false) }
    var choosingTime by remember(entry.id) { mutableStateOf(false) }
    val chosen = entry.optBoolean("selected")
    val title = entry.text("title")
    val spoken = (listOf(title, entry.text("hint")) + entry.rows("accessories").map { it.text("label") })
        .filter(String::isNotEmpty).joinToString(", ")
    // On Android T3's rows are rounded tiles without lines between them.
    Box(Modifier.padding(horizontal = 8.dp, vertical = 2.dp).clip(RoundedCornerShape(20.dp))) {
        NessieSwipeRow(trailing = swipes(actions, snooze, { choosingTime = true }) { choose(it, "") }) {
            Box(Modifier.fillMaxWidth().background((if (chosen) T3Ink.Grouped else T3Ink.Screen).color)) {
                // The row speaks as one: its title, where it runs and how it stands.
                Box(Modifier.fillMaxWidth().combinedClickable(enabled = first != null, role = Role.Button,
                    onLongClick = { menu = actions.isNotEmpty() }) { first?.let { choose(it.id, "") } }
                    .clearAndSetSemantics {
                        contentDescription = spoken
                        selected = chosen
                    }) {
                    when {
                        slim -> T3SlimRow(entry)
                        place != null -> T3GroupedRow(entry, place)
                        else -> T3FullRow(entry)
                    }
                }
                T3Popover(menu, actions.map { t3ListAction(it) { id -> choose(id, "") } }) { menu = false }
                T3Popover(choosingTime, snooze?.rows("items").orEmpty().map {
                    t3ListAction(it) { id -> choose(id, "") }
                }) { choosingTime = false }
            }
        }
    }
}

private fun t3ListAction(item: JSONObject, press: (String) -> Unit): T3MenuItem = T3MenuItem(
    item.text("label"), icon = menuIcon(item.text("icon")), enabled = !item.optBoolean("disabled"),
    danger = item.optBoolean("danger"), items = item.rows("items").map { t3ListAction(it, press) },
) { press(item.id) }

private fun swipes(
    actions: List<JSONObject>, snooze: JSONObject?, askTime: () -> Unit, press: (String) -> Unit,
): List<NessieSwipeAction> {
    val ready = actions.filterNot { it.optBoolean("disabled") }
    val first = ready.firstOrNull { it.text("icon") == "clock" && it.rows("items").isEmpty() }
        ?: ready.firstOrNull { it.text("icon") in setOf("check", "refresh") }
    return listOfNotNull(
        first?.let {
            NessieSwipeAction(it.text("label"), menuIcon(it.text("icon")) ?: NessieIconName.Check) { press(it.id) }
        },
        snooze?.let { NessieSwipeAction(it.text("label"), NessieIconName.Clock, NessieTone.Warning, askTime) },
    )
}

/** T3 dims a session while its agent works, unless it is the open one. */
internal val JSONObject.busy
    get() = text("tone") in setOf("preparing", "working", "waiting") && !optBoolean("selected")

@Composable
private fun T3FullRow(entry: JSONObject) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 10.5.dp, vertical = 8.75.dp).alpha(if (entry.busy) 0.55f else 1f),
        Arrangement.spacedBy(7.dp)) {
        Box(Modifier.padding(top = t3Scaled(1.5.dp))) { T3ProjectIcon(entry) }
        Column(Modifier.weight(1f), Arrangement.spacedBy(3.5.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                T3RowTitle(entry, Modifier.weight(1f))
                Row(Modifier.heightIn(min = t3Scaled(23.dp)), Arrangement.spacedBy(5.dp),
                    Alignment.CenterVertically) {
                    if (entry.accessory("pin") != null) T3Symbol(T3Glyph.Pin, 11.dp)
                    T3Standing(entry)
                }
            }
            Row(Modifier.heightIn(min = t3Scaled(17.dp)), Arrangement.spacedBy(3.5.dp),
                Alignment.CenterVertically) {
                T3Machine(entry, Modifier.weight(1f))
                T3Pulls(entry)
                T3Provider(entry)
            }
        }
    }
}

@Composable
internal fun T3RowTitle(entry: JSONObject, modifier: Modifier) = T3Text(entry.text("title"), modifier, T3Size.Body,
    if (entry.optBoolean("emphasized")) FontWeight.Medium else FontWeight.Normal, maxLines = 2)

@Composable
internal fun T3Machine(entry: JSONObject, modifier: Modifier = Modifier) {
    Row(modifier, Arrangement.spacedBy(3.5.dp), Alignment.CenterVertically) {
        T3Symbol(T3Glyph.Macmini, t3Scaled(13.dp))
        T3Text(entry.text("hint"), size = T3Size.Small, ink = T3Ink.Muted, maxLines = 1)
    }
}

@Composable
internal fun T3Pulls(entry: JSONObject) {
    val count = entry.accessory("merge")?.text("text")?.takeIf(String::isNotEmpty) ?: return
    Row(Modifier.padding(end = 3.5.dp), Arrangement.spacedBy(3.5.dp), Alignment.CenterVertically) {
        T3Symbol(T3Glyph.ArrowTrianglePull, 12.dp, T3Ink.Emerald)
        T3Text(count, size = T3Size.Small, ink = T3Ink.Emerald, mono = true)
    }
}

@Composable
internal fun T3Provider(entry: JSONObject) {
    entry.accessory("bot")?.text("label")?.let { T3ProviderIcon(T3Mark(it, it), size = 14.dp) }
}

@Composable
private fun T3SlimRow(entry: JSONObject) {
    Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(horizontal = 10.5.dp, vertical = 7.dp),
        Arrangement.spacedBy(7.dp), Alignment.CenterVertically) {
        Box(Modifier.alpha(0.4f)) { T3ProjectIcon(entry) }
        T3Text(entry.text("title"), Modifier.weight(1f), T3Size.Body, ink = T3Ink.Muted, maxLines = 1)
        T3Text(entry.accessory("clock")?.text("label").orEmpty(), size = T3Size.Label, ink = T3Ink.Tertiary,
            maxLines = 1, digits = true)
    }
}

/** How a session stands, with the symbol and colour T3 gives each way, or when it last moved. */
@Composable
internal fun T3Standing(entry: JSONObject) {
    val status = entry.accessory("") ?: entry.accessory("circleAlert")
    if (status == null) return T3Text(entry.accessory("clock")?.text("label").orEmpty(), size = T3Size.Small,
        ink = T3Ink.Muted, maxLines = 1, digits = true)
    val (glyph, ink) = when (entry.text("tone")) {
        "approval" -> T3Glyph.ExclamationmarkShieldFill to T3Ink.Warning
        "input" -> T3Glyph.QuestionmarkCircleFill to T3Ink.Indigo
        "action" -> T3Glyph.PersonCropCircleBadgeExclamationmarkFill to T3Ink.Indigo
        "request" -> T3Glyph.PersonFill to T3Ink.Fuchsia
        "waiting" -> T3Glyph.CircleDashedInsetFilled to T3Ink.Muted
        "failed" -> T3Glyph.ExclamationmarkCircleFill to T3Ink.Danger
        "limited" -> T3Glyph.ExclamationmarkCircleFill to T3Ink.Warning
        "done" -> T3Glyph.CheckmarkCircleFill to T3Ink.Emerald
        "woke" -> T3Glyph.AlarmFill to T3Ink.Sky
        else -> T3Glyph.CircleDashed to T3Ink.Sky
    }
    Row(horizontalArrangement = Arrangement.spacedBy(3.5.dp), verticalAlignment = Alignment.CenterVertically) {
        T3Symbol(glyph, 13.dp, ink)
        T3Text(status.text("label"), size = T3Size.Small, weight = FontWeight.Bold, ink = ink, maxLines = 1,
            digits = true)
    }
}

/** "All environments", "All projects", and the round search button that becomes a field. */
@Composable
private fun T3ListFilters(entry: JSONObject, copy: PageCopy, choose: (String, String) -> Unit) {
    val commands = entry.rows("commands")
    val search = commands.firstOrNull { it.text("role") == "search" }
    var query by remember { mutableStateOf(entry.text("hint")) }
    var searching by remember { mutableStateOf(query.isNotEmpty()) }
    val write: (String) -> Unit = { text ->
        query = text
        if (search != null) choose(search.id, text)
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = listInset, vertical = 6.dp), Arrangement.spacedBy(8.dp),
        Alignment.CenterVertically) {
        if (searching && search != null) return@Row T3SearchField(query, entry.text("title"),
            clear = copy("Cancel"), focused = query.isEmpty(), close = {
                write("")
                searching = false
            }, write = write)
        Row(Modifier.weight(1f), Arrangement.spacedBy(5.25.dp)) {
            for (filter in commands.filter { it.text("role") == "menu" }) {
                val items = filter.rows("items")
                // The first choice shows everything; a chip that narrows the list is filled.
                val narrows = items.isNotEmpty() && items.first().text("icon") != "check"
                val ink = if (narrows) T3Ink.OnPrimary else T3Ink.Muted
                T3Menu(items.map { item ->
                    T3MenuItem(item.text("label"), selected = item.text("icon") == "check") { choose(item.id, "") }
                }, filter.text("label"), Modifier.weight(1f, fill = false)) {
                    Box(Modifier.heightIn(min = 48.dp), Alignment.Center) {
                        Row(Modifier.clip(CircleShape).background((if (narrows) T3Ink.Primary else T3Ink.Grouped).color)
                            .heightIn(min = 28.dp).padding(horizontal = 10.5.dp, vertical = 5.25.dp),
                            Arrangement.spacedBy(5.25.dp), Alignment.CenterVertically) {
                            T3Text(filter.text("label"), Modifier.weight(1f, fill = false),
                                weight = FontWeight.Medium, ink = ink, maxLines = 1)
                            T3Symbol(T3Glyph.ChevronDown, 11.dp, ink)
                        }
                    }
                }
            }
        }
        if (search != null) NessiePressable({ searching = true }, Modifier.size(48.dp), NessieFeedback.Fade,
            label = entry.text("title"), contentAlignment = Alignment.Center) {
            Box(Modifier.size(44.dp).background(T3Ink.Grouped.color, CircleShape), Alignment.Center) {
                T3Symbol(T3Glyph.Magnifyingglass, 20.dp, T3Ink.Foreground)
            }
        }
    }
}
