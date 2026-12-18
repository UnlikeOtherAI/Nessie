package works.nessie.ui.gallery

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieRadius
import works.nessie.ui.NessieSize
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTextRole
import works.nessie.ui.NessieTheme

/** What a specimen does when it is pressed: nothing. */
internal val noop: () -> Unit = {}

/** `SurfaceRaised` becomes `surfaceRaised`: an enum's name as the tokens spell it. */
internal fun String.tokenName(): String = replaceFirstChar { it.lowercaseChar() }

/** A labelled specimen on a component page: the name to type, a line on when to use it, and the thing itself. */
@Composable
internal fun Specimen(
    name: String,
    note: String? = null,
    /** Lets rows and bars run edge to edge, as they do in a screen. */
    bleeds: Boolean = false,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        Modifier.fillMaxWidth().padding(bottom = NessieSpace.s8),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
    ) {
        Column(
            Modifier.padding(horizontal = NessieSpace.s16),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
        ) {
            NessieText(name, role = NessieTextRole.Mono, color = NessieColorRole.Link)
            if (note != null) NessieText(note, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
        }
        Column(
            Modifier.fillMaxWidth().padding(horizontal = if (bleeds) 0.dp else NessieSpace.s16),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            content = content,
        )
    }
}

/** A row of specimens that wraps onto more lines. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun Flow(content: @Composable FlowRowScope.() -> Unit) {
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        itemVerticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

/** Lays items out in equal columns, for swatches and icons. */
@Composable
internal fun <Item> Grid(items: List<Item>, columns: Int, rowGap: Dp, cell: @Composable (Item) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(rowGap)) {
        for (row in items.chunked(columns)) {
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                for (item in row) Box(Modifier.weight(1f)) { cell(item) }
                repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

/** Draws bars as they look away from the screen edges, so a page can show several. */
@Composable
internal fun NoInsets(content: @Composable () -> Unit) {
    Box(Modifier.consumeWindowInsets(WindowInsets.safeDrawing)) { content() }
}

/** A framed stand-in for a phone screen, so a bar or a sheet can be shown inside a component page. */
@Composable
internal fun Frame(height: Dp, content: @Composable ColumnScope.() -> Unit) {
    val palette = NessieTheme.palette
    val shape = RoundedCornerShape(NessieRadius.lg)
    NoInsets {
        Column(
            Modifier
                .fillMaxWidth()
                .height(height)
                .clip(shape)
                .background(palette.surface)
                .border(NessieSize.borderWidth, palette.border, shape),
            content = content,
        )
    }
}

/** The words a framed stand-in shows where a screen's content would be. */
@Composable
internal fun ColumnScope.FramePlaceholder() {
    Box(Modifier.weight(1f).fillMaxWidth().padding(NessieSpace.s16)) {
        NessieText("Screen content", role = NessieTextRole.Label, color = NessieColorRole.InkSubtle)
    }
}
