package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.offset
import kotlinx.coroutines.launch

/**
 * The heading of a group of rows: with a count, a trailing action, or collapsible. Give both
 * `isExpanded` and `onToggle` to make the header open and close its section.
 */
@Composable
fun NessieSectionHeader(
    title: String,
    modifier: Modifier = Modifier,
    count: Int? = null,
    isExpanded: Boolean? = null,
    onToggle: ((Boolean) -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val collapsible = isExpanded != null && onToggle != null
    val heading = @Composable {
        Row(
            Modifier.heightIn(min = NessieSize.controlCompact),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (collapsible) {
                NessieIcon(
                    if (isExpanded == true) NessieIconName.ChevronDown else NessieIconName.ChevronRight,
                    size = NessieIconSize.Sm,
                    color = NessieColorRole.InkSubtle,
                )
            }
            NessieText(
                if (LocalNessieScope.current == NessieScopeKind.Navigation) title.uppercase() else title,
                role = if (look.isOpen) NessieTextRole.Heading else NessieTextRole.CaptionStrong,
                color = if (look.isOpen) NessieColorRole.Ink else NessieColorRole.InkMuted,
                isHeading = true,
            )
            if (count != null) {
                NessieText(
                    count.toString(),
                    role = NessieTextRole.Caption,
                    color = NessieColorRole.InkSubtle,
                    tabularNumbers = true,
                )
            }
        }
    }
    Row(
        modifier.fillMaxWidth()
            .padding(horizontal = look.margin)
            .padding(top = if (look.isOpen) NessieSpace.s12 else NessieSpace.s0),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (isExpanded != null && onToggle != null) {
            NessiePressable({ onToggle(!isExpanded) }, feedback = NessieFeedback.Fade) { heading() }
        } else {
            heading()
        }
        Spacer(Modifier.weight(1f))
        trailing?.invoke()
    }
}

/**
 * `Grouped`: rows on a rounded card, for settings, forms and details. `Plain`: rows edge to edge,
 * for a page that is one list.
 */
enum class NessieSectionStyle { Grouped, Plain }

/**
 * Internal: stacks its children with a hairline between each two, inset at the leading edge.
 * A child that draws nothing takes no hairline, and a control on its own gets the room of a row.
 */
@Composable
internal fun DividedColumn(
    modifier: Modifier,
    inset: Dp,
    color: Color,
    insetEnd: Dp = NessieSpace.s0,
    content: @Composable () -> Unit,
) {
    val breaks = remember { mutableStateOf(IntArray(0)) }
    val side = look.margin
    Layout(
        content = content,
        modifier = modifier.drawBehind {
            val thickness = NessieSize.borderWidth.toPx()
            val start = inset.toPx()
            val end = insetEnd.toPx()
            val left = if (layoutDirection == LayoutDirection.Ltr) start else end
            for (top in breaks.value) {
                drawRect(color, Offset(left, top.toFloat()), Size(size.width - start - end, thickness))
            }
        },
    ) { measurables, constraints ->
        val hairline = NessieSize.borderWidth.roundToPx()
        val loose = constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity)
        val free = loose.copy(minWidth = 0)
        val margin = side.roundToPx()
        val room = measurables.map { it.nessieMargin?.section?.roundToPx() }
        val sides = measurables.mapIndexed { index, part ->
            if (room[index] != null && part.nessieMargin?.sides == true) margin else 0
        }
        val placeables = measurables.mapIndexed { index, part ->
            part.measure(if (sides[index] == 0) loose else free.offset(horizontal = -2 * margin))
        }
        val tops = IntArray(placeables.size)
        val lines = ArrayList<Int>()
        var height = 0
        placeables.forEachIndexed { index, placeable ->
            if (placeable.height > 0 && height > 0) {
                lines.add(height)
                height += hairline
            }
            val above = if (placeable.height > 0) room[index] ?: 0 else 0
            tops[index] = height + above
            height += placeable.height + 2 * above
        }
        val found = lines.toIntArray()
        if (!found.contentEquals(breaks.value)) breaks.value = found
        val width = placeables.indices.maxOfOrNull { index ->
            placeables[index].width + 2 * sides[index]
        } ?: 0
        layout(constraints.constrainWidth(width), constraints.constrainHeight(height)) {
            placeables.forEachIndexed { index, placeable ->
                placeable.placeRelative(sides[index], tops[index])
            }
        }
    }
}

/**
 * A group of rows inside a scrolling page, with hairlines between them. Each child is one row.
 * For a whole-screen list that needs lazy loading or pull to refresh use `NessieList`.
 */
@Composable
fun NessieSection(
    modifier: Modifier = Modifier,
    title: String? = null,
    footer: String? = null,
    style: NessieSectionStyle = NessieSectionStyle.Grouped,
    content: @Composable () -> Unit,
) {
    val palette = LocalNessiePalette.current
    // On a card of its own; otherwise on the page.
    val grouped = style == NessieSectionStyle.Grouped && !look.isOpen
    val raised = grouped && LocalNessieScreenSurface.current == NessieScreenSurface.Plain
    val fill = if (raised) palette.surfaceRaised else palette.surface
    val margin = look.margin
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        if (title != null) NessieSectionHeader(title)
        DividedColumn(
            Modifier
                .padding(horizontal = if (grouped) NessieSpace.s16 else NessieSpace.s0)
                .fillMaxWidth()
                .clip(if (grouped) RoundedCornerShape(look.cardRadius) else RectangleShape)
                .background(fill),
            inset = margin,
            insetEnd = if (look.isOpen) margin else NessieSpace.s0,
            color = palette.divider,
        ) {
            CompositionLocalProvider(LocalNessieRowFill provides fill, content = content)
        }
        if (footer != null) {
            NessieText(
                footer,
                Modifier.padding(
                    start = if (grouped) NessieSpace.s32 else margin,
                    end = if (grouped) NessieSpace.s32 else margin,
                    top = NessieSpace.s2,
                ),
                role = NessieTextRole.Footnote,
                color = NessieColorRole.InkSubtle,
            )
        }
    }
}

/** One section of a `NessieList`: a title, its rows with hairlines between them, and a footer. */
@Composable
fun NessieListSection(
    modifier: Modifier = Modifier,
    title: String? = null,
    footer: String? = null,
    content: @Composable () -> Unit,
) {
    NessieSection(modifier, title = title, footer = footer, style = NessieSectionStyle.Plain, content = content)
}

/** Pull to refresh around scrolling content. It shows the indicator until `onRefresh` returns. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NessieRefresh(
    onRefresh: (suspend () -> Unit)?,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    if (onRefresh == null) {
        Box(modifier) { content() }
        return
    }
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    val loading = LocalNessieStrings.current.loading
    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            scope.launch {
                refreshing = true
                try {
                    onRefresh()
                } finally {
                    refreshing = false
                }
            }
        },
        modifier = modifier.semantics { if (refreshing) stateDescription = loading },
    ) {
        content()
    }
}

/**
 * A whole-screen list of one kind of row, drawn lazily, with pull to refresh. `header` holds search
 * and filters, `footer` holds `NessieLoadMore`, and `empty` is what the list shows with no items.
 * `key` gives each item a stable identity: a string or a number.
 */
@Composable
fun <Item> NessieList(
    items: List<Item>,
    modifier: Modifier = Modifier,
    style: NessieSectionStyle = NessieSectionStyle.Plain,
    key: ((Item) -> Any)? = null,
    header: (@Composable () -> Unit)? = null,
    footer: (@Composable () -> Unit)? = null,
    empty: (@Composable () -> Unit)? = null,
    onRefresh: (suspend () -> Unit)? = null,
    row: @Composable (Item) -> Unit,
) {
    val palette = LocalNessiePalette.current
    val background = if (style == NessieSectionStyle.Grouped) palette.surfaceSunken else palette.surface
    val indexedKey: ((Int, Item) -> Any)? = key?.let { keyOf -> { _: Int, item: Item -> keyOf(item) } }
    NessieRefresh(onRefresh, modifier.fillMaxSize().background(background)) {
        LazyColumn(Modifier.fillMaxSize()) {
            if (header != null) item(key = "nessie-list-header") { header() }
            if (items.isEmpty() && empty != null) item(key = "nessie-list-empty") { empty() }
            itemsIndexed(items, key = indexedKey) { index, item ->
                if (index > 0) NessieDivider(inset = NessieSpace.s16)
                row(item)
            }
            if (footer != null) item(key = "nessie-list-footer") { footer() }
        }
    }
}

/**
 * A whole-screen list that is short: its children are `NessieListSection`s, with pull to refresh.
 */
@Composable
fun NessieList(
    modifier: Modifier = Modifier,
    style: NessieSectionStyle = NessieSectionStyle.Plain,
    onRefresh: (suspend () -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalNessiePalette.current
    val background = if (style == NessieSectionStyle.Grouped) palette.surfaceSunken else palette.surface
    NessieRefresh(onRefresh, modifier.fillMaxSize().background(background)) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s16),
            content = content,
        )
    }
}
