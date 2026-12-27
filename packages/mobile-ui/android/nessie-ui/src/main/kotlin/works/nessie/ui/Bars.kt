package works.nessie.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.rememberTextMeasurer

/** One action in a bar. */
class NessieBarAction(
    val icon: NessieIconName,
    val label: String,
    val badge: Int = 0,
    val enabled: Boolean = true,
    val onClick: () -> Unit,
)

/** What the leading edge of a top bar does: go back one screen, leave a flow, or open the section menu. */
sealed class NessieBarLeading(val onClick: () -> Unit) {
    class Back(onClick: () -> Unit) : NessieBarLeading(onClick)

    class Close(onClick: () -> Unit) : NessieBarLeading(onClick)

    /** `label` says what the button opens, where that is not the section menu. */
    class Menu(val label: String? = null, onClick: () -> Unit) : NessieBarLeading(onClick)
}

/**
 * The bar at the top of a screen: where you are, the way back, and at most two actions plus “More”.
 * `primary` is the action that finishes the screen, such as Send, and stands outermost.
 * It draws in the bar scope and keeps clear of the status bar.
 */
@Composable
fun NessieTopBar(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    leading: NessieBarLeading? = null,
    actions: List<NessieBarAction> = emptyList(),
    overflow: List<List<NessieMenuItem>> = emptyList(),
    primary: NessieBarAction? = null,
) {
    NessieScope(NessieScopeKind.Bar) {
        val palette = LocalNessiePalette.current
        val strings = LocalNessieStrings.current
        Column(modifier.fillMaxWidth().background(palette.surface).windowInsetsPadding(WindowInsets.statusBars)) {
            Row(
                Modifier.fillMaxWidth().height(NessieSize.barHeight).padding(horizontal = NessieSpace.s4),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                when (leading) {
                    is NessieBarLeading.Back -> NessieIconButton(NessieIconName.Back, strings.back, leading.onClick)
                    is NessieBarLeading.Close -> NessieIconButton(NessieIconName.Close, strings.close, leading.onClick)
                    is NessieBarLeading.Menu ->
                        NessieIconButton(NessieIconName.Menu, leading.label ?: strings.more, leading.onClick)
                    null -> Spacer(Modifier.width(NessieSpace.s12))
                }
                Column(Modifier.weight(1f).padding(horizontal = NessieSpace.s4)) {
                    NessieText(title, role = NessieTextRole.Heading, maxLines = 1, isHeading = true)
                    if (subtitle != null) {
                        NessieText(
                            subtitle,
                            role = NessieTextRole.Caption,
                            color = NessieColorRole.InkMuted,
                            maxLines = 1,
                        )
                    }
                }
                for (action in actions.take(2)) BarButton(action)
                if (overflow.isNotEmpty()) NessieMoreButton(overflow)
                if (primary != null) BarButton(primary)
            }
            if (!look.isOpen) NessieDivider()
        }
    }
}

@Composable
private fun BarButton(action: NessieBarAction) {
    NessieIconButton(action.icon, action.label, action.onClick, badge = action.badge, enabled = action.enabled)
}

/** One destination of a `NessieTabBar`. */
data class NessieTabItem<Value>(
    val value: Value,
    val title: String,
    val icon: NessieIconName,
    val badge: Int = 0,
)

/**
 * The bar at the bottom of the app that switches between its sections. Three to five destinations;
 * it never holds an action.
 */
@Composable
fun <Value> NessieTabBar(
    value: Value,
    onChange: (Value) -> Unit,
    items: List<NessieTabItem<Value>>,
    modifier: Modifier = Modifier,
) {
    NessieScope(NessieScopeKind.Bar) {
        val palette = LocalNessiePalette.current
        val measure = rememberTextMeasurer()
        Column(modifier.fillMaxWidth().background(palette.surface).windowInsetsPadding(WindowInsets.navigationBars)) {
            NessieDivider()
            BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = NessieSpace.s4)) {
                // Adapt to the actual translated titles, split-screen width and system font scale.
                // The pressable keeps the full accessible name even if only its icon fits.
                val width = constraints.maxWidth / items.size.coerceAtLeast(1)
                val height = with(LocalDensity.current) {
                    (NessieSize.bottomBarHeight - NessieSize.iconLg - NessieSpace.s2).roundToPx()
                }
                val style = nessieTextStyle(NessieTextRole.Micro)
                val showTitles = items.all {
                    val bounds = measure.measure(it.title, style, maxLines = 1).size
                    bounds.width <= width && bounds.height <= height
                }
                Row(Modifier.fillMaxWidth().selectableGroup()) {
                    for (item in items) {
                        val selected = item.value == value
                        val tint = if (selected) palette.link else palette.inkMuted
                        NessiePressable(
                            { onChange(item.value) },
                            Modifier.weight(1f).height(NessieSize.bottomBarHeight),
                            feedback = NessieFeedback.Fade,
                            role = Role.Tab,
                            label = item.title,
                            isSelected = selected,
                            contentAlignment = Alignment.Center,
                        ) {
                            Column(
                                verticalArrangement = Arrangement.spacedBy(NessieSpace.s2),
                                horizontalAlignment = Alignment.CenterHorizontally,
                            ) {
                                Box {
                                    NessieIcon(item.icon, size = NessieIconSize.Lg, tint = tint)
                                    if (item.badge > 0) {
                                        NessieBadge(
                                            item.badge,
                                            Modifier.align(Alignment.TopStart).offset(NessieSpace.s12, -NessieSpace.s4),
                                            tone = NessieTone.Danger,
                                        )
                                    }
                                }
                                if (showTitles) NessieText(item.title, role = NessieTextRole.Micro, tint = tint, maxLines = 1)
                            }
                        }
                    }
                }
            }
        }
    }
}
