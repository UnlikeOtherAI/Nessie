package works.nessie.ui

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp

/** `Readable`: text and forms keep a readable measure, centred on a wide screen. `Full`: lists, tables and media. */
enum class NessieScreenWidth { Readable, Full }

/**
 * The body of every screen: its background, its scrolling, its width and pull to refresh, with the
 * bars, the floating button and the toast in their places around it. Text, a button or a field that
 * stands directly in it gets the page margin.
 * Pass `scrolls = false` for a screen whose content scrolls itself: a `NessieList`, a transcript.
 *
 * `topBar` is a `NessieTopBar`, `bottomBar` a `NessieBottomBar` or a `NessieTabBar`, and `floating`
 * a `NessieFAB` or a `NessieRichTextBar`: the page shows through around it and can always be scrolled
 * clear of it. The bars keep clear of the system bars; a host that has already made room for them
 * consumes those insets before it shows the screen.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun NessieScreen(
    modifier: Modifier = Modifier,
    surface: NessieScreenSurface = NessieScreenSurface.Plain,
    width: NessieScreenWidth = NessieScreenWidth.Readable,
    scrolls: Boolean = true,
    spacing: Dp = NessieSpace.s16,
    onRefresh: (suspend () -> Unit)? = null,
    topBar: (@Composable () -> Unit)? = null,
    bottomBar: (@Composable () -> Unit)? = null,
    floating: (@Composable () -> Unit)? = null,
    toast: NessieToast? = null,
    onDismissToast: () -> Unit = {},
    content: @Composable ColumnScope.() -> Unit,
) {
    val palette = LocalNessiePalette.current
    val background = if (surface == NessieScreenSurface.Grouped) palette.surfaceSunken else palette.surface
    val readable = width == NessieScreenWidth.Readable
    val measure = if (readable) Modifier.widthIn(max = NessieSize.readableWidth) else Modifier
    // With no bottom bar the content itself keeps clear of the system navigation.
    val systemEdge = if (bottomBar == null) Modifier.windowInsetsPadding(WindowInsets.navigationBars) else Modifier
    // An open page starts where its bar does; a page of cards stands in the middle.
    val across = if (look.isOpen) Alignment.Start else Alignment.CenterHorizontally
    var floatingHeight by remember { mutableIntStateOf(0) }
    val covered = if (floating == null) 0 else floatingHeight
    val pageScroll = LocalBringIntoViewSpec.current
    val end = maxOf(NessieSpace.s16, with(LocalDensity.current) { covered.toDp() })
    val screenScroll = remember(pageScroll, covered) { ScreenScroll(pageScroll, covered) }
    CompositionLocalProvider(LocalNessieScreenSurface provides surface) {
        Column(modifier.fillMaxSize().background(background).imePadding()) {
            topBar?.invoke()
            Box(Modifier.weight(1f).fillMaxWidth().then(systemEdge)) {
                if (scrolls) {
                    NessieRefresh(onRefresh, Modifier.fillMaxSize()) {
                        CompositionLocalProvider(LocalBringIntoViewSpec provides screenScroll) {
                            Column(
                                Modifier
                                    .fillMaxSize()
                                    .verticalScroll(rememberScrollState())
                                    .padding(top = NessieSpace.s16, bottom = end),
                                horizontalAlignment = across,
                            ) {
                                CompositionLocalProvider(LocalBringIntoViewSpec provides pageScroll) {
                                    MarginColumn(measure.fillMaxWidth(), spacing, content)
                                }
                            }
                        }
                    }
                } else {
                    Column(measure.fillMaxSize().align(Alignment.TopCenter), content = content)
                }
                if (floating != null) {
                    Box(
                        Modifier
                            .align(Alignment.BottomEnd)
                            .onSizeChanged { floatingHeight = it.height }
                            .padding(NessieSpace.s16),
                    ) { floating() }
                }
                NessieToastHost(toast, onDismissToast, Modifier.align(Alignment.BottomCenter))
            }
            bottomBar?.invoke()
        }
    }
}

/**
 * How far the page moves to show what has the focus. The lower edge is hidden by what floats over it,
 * and a text taller than the page stays where it is: its editor asks for the line with the caret.
 */
private class ScreenScroll(private val page: BringIntoViewSpec, private val covered: Int) : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
        val visible = containerSize - covered
        val fillsPage = size > visible && offset < visible && offset + size > 0f
        return if (fillsPage) 0f else page.calculateScrollDistance(offset, size, visible)
    }
}

/**
 * The actions that finish a screen, pinned above the bottom edge, clear of the keyboard and the
 * system navigation: the step of a flow, the reply of a ticket, the composer of a conversation.
 * A screen that saves by itself has none.
 */
@Composable
fun NessieBottomBar(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val palette = LocalNessiePalette.current
    Column(
        modifier
            .fillMaxWidth()
            .background(palette.surface)
            .windowInsetsPadding(WindowInsets.navigationBars),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        NessieDivider()
        Column(
            Modifier
                .widthIn(max = NessieSize.readableWidth)
                .fillMaxWidth()
                .padding(horizontal = look.margin, vertical = NessieSpace.s8),
            content = content,
        )
    }
}

/**
 * Insets a block of a screen to the page margin, its parts a step apart. A part on its own needs none.
 * In a section it also gets the room of a row above and below.
 */
@Composable
fun NessiePageMargin(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier.nessieMargin(NessieMargin.Block).fillMaxWidth().padding(horizontal = look.margin),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        content = content,
    )
}

/** The heading of a page inside its scroll: what this screen is, in a line, and one sentence if it needs it. */
@Composable
fun NessiePageHeader(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    eyebrow: String? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    Row(
        modifier.fillMaxWidth().padding(horizontal = look.margin),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        verticalAlignment = Alignment.Top,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            if (eyebrow != null) {
                NessieText(eyebrow, role = NessieTextRole.CaptionStrong, color = NessieColorRole.InkSubtle)
            }
            NessieText(title, role = NessieTextRole.Display, isHeading = true)
            if (subtitle != null) NessieText(subtitle, role = NessieTextRole.Label, color = NessieColorRole.InkMuted)
        }
        trailing?.invoke()
    }
}
