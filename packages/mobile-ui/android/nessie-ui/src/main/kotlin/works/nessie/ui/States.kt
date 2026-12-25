package works.nessie.ui

import android.provider.Settings
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/** Whether the reader asked the system for less motion. */
@Composable
fun nessieReduceMotion(): Boolean {
    val context = LocalContext.current
    return remember(context) {
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
    }
}

/**
 * What a list or a page shows when it has nothing yet: what would be here, and the way to add the
 * first one, as its content.
 */
@Composable
fun NessieEmptyState(
    title: String,
    modifier: Modifier = Modifier,
    message: String? = null,
    icon: NessieIconName? = null,
    content: (@Composable ColumnScope.() -> Unit)? = null,
) {
    Column(
        modifier.fillMaxWidth().padding(NessieSpace.s24),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (icon != null) NessieIcon(icon, size = NessieIconSize.Hero, color = NessieColorRole.InkSubtle)
        NessieText(title, role = NessieTextRole.Heading, textAlign = TextAlign.Center)
        if (message != null) {
            NessieText(
                message,
                role = NessieTextRole.Label,
                color = NessieColorRole.InkMuted,
                textAlign = TextAlign.Center,
            )
        }
        if (content != null) {
            Column(
                Modifier.padding(top = NessieSpace.s8),
                horizontalAlignment = Alignment.CenterHorizontally,
                content = content,
            )
        }
    }
}

/** `Page`: fills the page or the list it stands in for. `Inline`: one row among others. */
enum class NessieStateLayout { Page, Inline }

/**
 * A read that failed, in a sentence, with the way to try again. The sentence is the server's or a
 * translated one; it never shows a code.
 */
@Composable
fun NessieErrorState(
    message: String,
    modifier: Modifier = Modifier,
    title: String? = null,
    layout: NessieStateLayout = NessieStateLayout.Page,
    onRetry: (() -> Unit)? = null,
) {
    val strings = LocalNessieStrings.current
    val alert = Modifier.semantics { liveRegion = LiveRegionMode.Assertive }
    if (layout == NessieStateLayout.Inline) {
        Row(
            modifier
                .fillMaxWidth()
                .heightIn(min = NessieSize.rowMinHeight)
                .padding(horizontal = NessieSpace.s16)
                .then(alert),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieIcon(NessieIconName.Error, size = NessieIconSize.Sm, color = NessieColorRole.Danger)
            NessieText(
                message,
                Modifier.weight(1f),
                role = NessieTextRole.Label,
                color = NessieColorRole.DangerText,
            )
            if (onRetry != null) NessieLink(strings.retry, onRetry)
        }
        return
    }
    Column(
        modifier.fillMaxWidth().padding(NessieSpace.s24).then(alert),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        NessieIcon(NessieIconName.Error, size = NessieIconSize.Hero, color = NessieColorRole.Danger)
        if (title != null) NessieText(title, role = NessieTextRole.Heading, textAlign = TextAlign.Center)
        NessieText(message, role = NessieTextRole.Label, color = NessieColorRole.InkMuted, textAlign = TextAlign.Center)
        if (onRetry != null) {
            NessieButton(
                strings.retry,
                onRetry,
                Modifier.padding(top = NessieSpace.s8),
                icon = NessieIconName.Refresh,
            )
        }
    }
}

/** Work of unknown length. A given label is shown beside it; with none it says “Loading” to assistive technology. */
@Composable
fun NessieSpinner(modifier: Modifier = Modifier, label: String? = null) {
    val palette = LocalNessiePalette.current
    val spoken = label ?: LocalNessieStrings.current.loading
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = NessieSize.rowMinHeight)
            .clearAndSetSemantics { contentDescription = spoken },
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieActivityIndicator(palette.inkSubtle)
        if (label != null) NessieText(label, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
    }
}

/**
 * `List`: rows with a leading mark and two lines. `Detail`: a heading and lines of facts. `Cards`:
 * blocks the size of cards.
 */
enum class NessieSkeletonVariant { List, Detail, Cards }

private val skeletonLongBar = 160.dp
private val skeletonShortBar = 120.dp
private val skeletonHeadingBar = 200.dp
private val skeletonLabelBar = 96.dp

/** The shape of what is loading, so a screen arrives once and nothing moves when the read lands. */
@Composable
fun NessieSkeleton(
    modifier: Modifier = Modifier,
    variant: NessieSkeletonVariant = NessieSkeletonVariant.List,
    count: Int = 6,
) {
    val palette = LocalNessiePalette.current
    val loading = LocalNessieStrings.current.loading
    val pulse = if (nessieReduceMotion()) {
        1f
    } else {
        val transition = rememberInfiniteTransition(label = "skeleton")
        val value by transition.animateFloat(
            initialValue = 1f,
            targetValue = NessieOpacity.skeleton,
            animationSpec = infiniteRepeatable(tween(NessieMotion.slow * 3), RepeatMode.Reverse),
            label = "pulse",
        )
        value
    }
    val fill = palette.surfacePressed
    val bar: @Composable (Dp?, Dp) -> Unit = { width, height ->
        Box(
            (if (width == null) Modifier.fillMaxWidth() else Modifier.width(width))
                .height(height)
                .background(fill, RoundedCornerShape(NessieRadius.xs)),
        )
    }
    Column(
        modifier
            .fillMaxWidth()
            .padding(horizontal = NessieSpace.s16)
            .alpha(pulse)
            .clearAndSetSemantics { contentDescription = loading },
    ) {
        repeat(count) { index ->
            when (variant) {
                NessieSkeletonVariant.List -> Row(
                    Modifier.fillMaxWidth().height(NessieSize.skeletonRow),
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(NessieSize.avatarMd).background(fill, CircleShape))
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                        bar(if (index % 2 == 0) skeletonLongBar else skeletonShortBar, NessieSpace.s12)
                        bar(null, NessieSpace.s8)
                    }
                }
                NessieSkeletonVariant.Detail -> Column(
                    Modifier.fillMaxWidth().padding(vertical = NessieSpace.s8),
                    verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                ) {
                    bar(
                        if (index == 0) skeletonHeadingBar else skeletonLabelBar,
                        if (index == 0) NessieSpace.s20 else NessieSpace.s8,
                    )
                    bar(null, NessieSpace.s12)
                }
                NessieSkeletonVariant.Cards -> Box(
                    Modifier
                        .padding(vertical = NessieSpace.s4)
                        .fillMaxWidth()
                        .height(NessieSize.avatarXxl)
                        .background(fill, RoundedCornerShape(NessieRadius.lg)),
                )
            }
        }
    }
}

/** Where a read stands. */
sealed interface NessieLoadPhase<out Value> {
    data object Loading : NessieLoadPhase<Nothing>

    data class Failed(val message: String) : NessieLoadPhase<Nothing>

    data class Loaded<Value>(val value: Value) : NessieLoadPhase<Value>
}

/**
 * Shows a read as it stands: the skeleton, the failure with its retry, or the content. Content
 * decides what “nothing here” looks like, so a read that is still on its way is never shown as empty.
 */
@Composable
fun <Value> NessieLoadState(
    phase: NessieLoadPhase<Value>,
    modifier: Modifier = Modifier,
    skeleton: NessieSkeletonVariant = NessieSkeletonVariant.List,
    onRetry: (() -> Unit)? = null,
    content: @Composable (Value) -> Unit,
) {
    when (phase) {
        NessieLoadPhase.Loading -> NessieSkeleton(modifier, variant = skeleton)
        is NessieLoadPhase.Failed -> NessieErrorState(phase.message, modifier, onRetry = onRetry)
        is NessieLoadPhase.Loaded -> content(phase.value)
    }
}

/** Where a list that loads in pages stands. `Finished`: everything is loaded and the footer disappears. */
sealed interface NessiePagingState {
    data object More : NessiePagingState

    data object Loading : NessiePagingState

    data object Finished : NessiePagingState

    data class Failed(val message: String) : NessiePagingState
}

/**
 * The last row of a list that loads in pages. A person asks for the next page; nothing loads by
 * scrolling. `title` replaces “Load more” where the list has its own word: “Earlier messages”.
 */
@Composable
fun NessieLoadMore(
    state: NessiePagingState,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    title: String? = null,
) {
    when (state) {
        NessiePagingState.Finished -> Unit
        NessiePagingState.Loading -> NessieSpinner(modifier)
        is NessiePagingState.Failed -> NessieErrorState(
            state.message,
            modifier,
            layout = NessieStateLayout.Inline,
            onRetry = onClick,
        )
        NessiePagingState.More -> NessieButton(
            title ?: LocalNessieStrings.current.loadMore,
            onClick,
            modifier,
            variant = NessieButtonVariant.Plain,
            fullWidth = true,
        )
    }
}

/**
 * Previous and Next for a list read one page at a time, with “Page 2 of 7” when the count is known.
 * It is not shown when everything fits on one page. `page` starts at 1.
 */
@Composable
fun NessiePager(
    page: Int,
    hasNext: Boolean,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    modifier: Modifier = Modifier,
    pageCount: Int? = null,
) {
    val strings = LocalNessieStrings.current
    if (page <= 1 && !hasNext) return
    Row(
        modifier.fillMaxWidth().padding(horizontal = NessieSpace.s4),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieIconButton(NessieIconName.ChevronLeft, strings.previous, onPrevious, enabled = page > 1)
        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
            if (pageCount != null) {
                NessieText(
                    strings.page(page, pageCount),
                    role = NessieTextRole.Label,
                    color = NessieColorRole.InkMuted,
                    tabularNumbers = true,
                )
            }
        }
        NessieIconButton(NessieIconName.ChevronRight, strings.next, onNext, enabled = hasNext)
    }
}

enum class NessieSaveState { Idle, Saving, Saved, Failed }

/** The one line that says a form saved itself. Forms save as they change; this replaces a Save button. */
@Composable
fun NessieSaveStatus(state: NessieSaveState, modifier: Modifier = Modifier, onRetry: (() -> Unit)? = null) {
    val palette = LocalNessiePalette.current
    val strings = LocalNessieStrings.current
    Row(
        modifier.heightIn(min = NessieSize.iconLg).semantics { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s6),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when (state) {
            NessieSaveState.Idle -> Unit
            NessieSaveState.Saving -> {
                NessieActivityIndicator(palette.inkSubtle, diameter = NessieSize.iconSm)
                NessieText(strings.saving, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            }
            NessieSaveState.Saved -> {
                NessieIcon(NessieIconName.Check, size = NessieIconSize.Sm, color = NessieColorRole.Success)
                NessieText(strings.saved, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            }
            NessieSaveState.Failed -> {
                NessieIcon(NessieIconName.Error, size = NessieIconSize.Sm, color = NessieColorRole.Danger)
                NessieText(strings.saveFailed, role = NessieTextRole.Caption, color = NessieColorRole.DangerText)
                if (onRetry != null) NessieLink(strings.retry, onRetry)
            }
        }
    }
}

/** A passing confirmation, with at most one action to take it back. `seconds` is how long it stays. */
class NessieToast(
    val message: String,
    val actionTitle: String? = null,
    val onAction: (() -> Unit)? = null,
    val seconds: Int = 5,
    val id: String? = null,
)

private const val MILLIS_PER_SECOND = 1000L

/**
 * Shows a toast above the bottom edge of the screen it is the last child of, while it is given one.
 * It asks to be dismissed when its time is up or its action is pressed. `NessieScreen` holds one.
 */
@Composable
fun NessieToastHost(toast: NessieToast?, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    if (toast == null) return
    val palette = LocalNessiePalette.current
    val dismiss by rememberUpdatedState(onDismiss)
    LaunchedEffect(toast.id ?: toast.message) {
        delay(toast.seconds * MILLIS_PER_SECOND)
        dismiss()
    }
    val shape = RoundedCornerShape(NessieRadius.lg)
    Row(
        modifier
            .padding(NessieSpace.s16)
            .fillMaxWidth()
            .nessieElevation(NessieElevation.Floating, shape)
            .background(palette.ink, shape)
            .heightIn(min = NessieSize.controlRegular)
            .padding(horizontal = NessieSpace.s16)
            .semantics { liveRegion = LiveRegionMode.Polite },
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        NessieText(
            toast.message, Modifier.weight(1f).padding(vertical = NessieSpace.s8),
            role = NessieTextRole.Label, tint = palette.surface,
        )
        if (toast.actionTitle != null) {
            NessiePressable(
                {
                    toast.onAction?.invoke()
                    onDismiss()
                },
                Modifier.heightIn(min = NessieSize.touchTarget),
                feedback = NessieFeedback.Fade,
            ) {
                NessieText(toast.actionTitle, role = NessieTextRole.LabelStrong, tint = palette.surface)
            }
        }
    }
}
