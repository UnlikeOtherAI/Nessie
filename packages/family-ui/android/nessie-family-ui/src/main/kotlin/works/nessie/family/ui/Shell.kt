package works.nessie.family.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize

/** One section in the tab bar or the sidebar. */
data class FamTabItem<Id>(
    val id: Id,
    val title: String,
    val icon: NessieIconName,
    /** What waits there. */
    val count: Int = 0,
    /** The name with what waits, for TalkBack. */
    val spoken: String? = null,
    val tag: String = "",
)

private const val MOST_BAR_TEXT = 1.3f

/** The sections along the foot of a phone. */
@Composable
fun <Id> FamTabBar(items: List<FamTabItem<Id>>, chosen: Id, onChoose: (Id) -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalFamPalette.current
    val density = LocalDensity.current
    // The bar keeps its height at the largest text.
    val bar = Density(density.density, density.fontScale.coerceAtMost(MOST_BAR_TEXT))
    Column(modifier.fillMaxWidth().background(palette.page)) {
        FamLine()
        CompositionLocalProvider(LocalDensity provides bar) {
            Row(
                Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars)
                    .padding(horizontal = FamSpace.tight).selectableGroup(),
            ) {
                for (item in items) {
                    val isChosen = item.id == chosen
                    FamFade(
                        { onChoose(item.id) },
                        Modifier.weight(1f).testTag(item.tag).semantics { selected = isChosen }, role = Role.Tab,
                        label = item.spoken ?: item.title,
                    ) { Tab(item, if (isChosen) palette.link else palette.inkMuted) }
                }
            }
        }
    }
}

@Composable
private fun Tab(item: FamTabItem<*>, ink: Color) {
    Column(
        Modifier.fillMaxWidth().padding(top = FamSpace.small, bottom = 6.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp), horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box {
            NessieIcon(item.icon, size = NessieIconSize.Lg, tint = ink)
            if (item.count > 0) FamBadge(item.count, Modifier.offset(x = 15.dp, y = (-5).dp), isSmall = true)
        }
        FamText(item.title, FamType.Tab, colour = ink, maxLines = 1)
    }
}

/**
 * The sections down the side of a larger screen, with the person at its foot. With little room it
 * keeps the icons alone.
 */
@Composable
fun <Id> FamSidebar(
    name: String, mark: Painter?, items: List<FamTabItem<Id>>, chosen: Id, isNarrow: Boolean, onChoose: (Id) -> Unit,
    modifier: Modifier = Modifier, foot: @Composable () -> Unit,
) {
    val palette = LocalFamPalette.current
    Column(
        modifier
            .fillMaxHeight()
            .background(palette.surface)
            .windowInsetsPadding(WindowInsets.statusBars)
            .windowInsetsPadding(WindowInsets.navigationBars)
            .padding(horizontal = if (isNarrow) 10.dp else 14.dp),
        horizontalAlignment = if (isNarrow) Alignment.CenterHorizontally else Alignment.Start,
    ) {
        Row(
            Modifier.padding(horizontal = if (isNarrow) 0.dp else 10.dp).padding(top = 22.dp, bottom = 18.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            if (mark != null) Image(mark, null, Modifier.size(28.dp))
            if (!isNarrow) FamText(name, FamType.Section, maxLines = 1)
        }
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).selectableGroup(),
            verticalArrangement = Arrangement.spacedBy(FamSpace.hair),
        ) {
            for (item in items) SidebarRow(item, item.id == chosen, isNarrow) { onChoose(item.id) }
        }
        Box(Modifier.padding(top = FamSpace.inner, bottom = 14.dp)) { foot() }
    }
}

/** The person at the sidebar's foot: their disc, and their name where there is room. */
@Composable
fun FamSidebarFoot(
    name: String, isChosen: Boolean, isNarrow: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier,
    disc: @Composable () -> Unit,
) {
    FamPress(onClick, modifier.semantics { selected = isChosen }, label = name) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = if (isNarrow) 0.dp else 10.dp),
            horizontalArrangement = Arrangement.spacedBy(
                FamSpace.inner, if (isNarrow) Alignment.CenterHorizontally else Alignment.Start,
            ),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            disc()
            if (!isNarrow) FamText(name, FamType.Item, Modifier.weight(1f), maxLines = 1)
        }
    }
}

@Composable
private fun SidebarRow(item: FamTabItem<*>, isChosen: Boolean, isNarrow: Boolean, onClick: () -> Unit) {
    val palette = LocalFamPalette.current
    val shape = RoundedCornerShape(FamRadius.button)
    FamFade(
        onClick, Modifier.testTag(item.tag).semantics { selected = isChosen }, role = Role.Tab,
        label = item.spoken ?: item.title,
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .background(if (isChosen) palette.page else Color.Transparent, shape)
                .border(1.dp, if (isChosen) palette.line else Color.Transparent, shape)
                .heightIn(min = maxOf(42.dp, LocalFamView.current.press))
                .padding(horizontal = FamSpace.inner),
            horizontalArrangement = Arrangement.spacedBy(
                FamSpace.inner, if (isNarrow) Alignment.CenterHorizontally else Alignment.Start,
            ),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box {
                NessieIcon(item.icon, tint = if (isChosen) palette.link else palette.inkMuted)
                if (isNarrow && item.count > 0) {
                    FamBadge(item.count, Modifier.offset(x = 12.dp, y = (-8).dp), isSmall = true)
                }
            }
            if (!isNarrow) {
                FamText(item.title, FamType.Item, Modifier.weight(1f), maxLines = 1)
                if (item.count > 0) FamBadge(item.count, isSmall = true)
            }
        }
    }
}
