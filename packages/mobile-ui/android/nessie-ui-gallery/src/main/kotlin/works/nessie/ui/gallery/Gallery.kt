package works.nessie.ui.gallery

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import works.nessie.ui.LocalNessiePalette
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieListRow
import works.nessie.ui.NessieRowAccessory
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieScreenSurface
import works.nessie.ui.NessieScreenWidth
import works.nessie.ui.NessieSection
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieSwitchRow
import works.nessie.ui.NessieTheme
import works.nessie.ui.NessieThemes
import works.nessie.ui.NessieTopBar

/** `Components`: specimens of one family, each labelled with its name. `Example`: a whole screen to copy. */
private enum class GalleryPageKind { Components, Example }

/** One page of the gallery. Its id is the same in the SwiftUI and React Native galleries. */
private class GalleryPage(
    val id: String,
    val title: String,
    val summary: String,
    val kind: GalleryPageKind = GalleryPageKind.Components,
    val body: @Composable (onBack: () -> Unit) -> Unit,
)

private val pages = listOf(
    GalleryPage("foundations", "Foundations", "Colour roles, type, spacing, radius, icons") { FoundationsPage() },
    GalleryPage("actions", "Actions", "Buttons, links, icon buttons, menus") { ActionsPage() },
    GalleryPage("marks", "Marks", "Pills, badges, chips, avatars") { MarksPage() },
    GalleryPage("inputs", "Inputs", "Fields, selects, tabs, steppers, dates") { InputsPage() },
    GalleryPage("lists", "Lists", "Sections and every kind of row") { ListsPage() },
    GalleryPage("charts", "Charts and canvases", "Charts, calendars, spreadsheets, diagrams") { ChartsPage() },
    GalleryPage("containers", "Containers", "Cards, notices, stats, steps, timelines") { ContainersPage() },
    GalleryPage("states", "States and paging", "Empty, error, loading, load more, pager, saving") { StatesPage() },
    GalleryPage("screens", "Bars and sheets", "Top bar, tab bar, bottom bar, sheet, select sheet") { ScreensPage() },
    GalleryPage("conversation", "Conversation", "Messages, reactions, dividers, composer") { ConversationPage() },
    GalleryPage(
        "example-list",
        "List with Load more",
        "Search, filters, rows, load more, pull to refresh",
        GalleryPageKind.Example,
    ) { ListExample(it) },
    GalleryPage(
        "example-table",
        "Records with a pager",
        "Data rows read one page at a time",
        GalleryPageKind.Example,
    ) { TableExample(it) },
    GalleryPage(
        "example-detail",
        "Detail",
        "Facts, status, history, the actions that finish it",
        GalleryPageKind.Example,
    ) { DetailExample(it) },
    GalleryPage(
        "example-form",
        "Form",
        "Fields, validation, one primary action",
        GalleryPageKind.Example,
    ) { FormExample(it) },
    GalleryPage(
        "example-email",
        "Email",
        "Edited in place: heading, growing text, signature, tools",
        GalleryPageKind.Example,
    ) { EmailExample(it) },
    GalleryPage(
        "example-settings",
        "Settings",
        "Grouped rows that save as they change",
        GalleryPageKind.Example,
    ) { SettingsExample(it) },
    GalleryPage(
        "example-conversation",
        "Conversation",
        "Transcript, earlier messages, composer",
        GalleryPageKind.Example,
    ) { ConversationExample(it) },
    GalleryPage(
        "example-chat-actions",
        "Chat actions & threads",
        "Inbox rows, message actions, reactions, replies, attachments, delivery states",
        GalleryPageKind.Example,
    ) { ChatActionsExample(it) },
    GalleryPage(
        "example-workflow",
        "Workflow",
        "Move steps and connect outcomes",
        GalleryPageKind.Example,
    ) { WorkflowExample(it) },
    GalleryPage(
        "example-dashboard",
        "Dashboard",
        "Stats, progress, a short list",
        GalleryPageKind.Example,
    ) { DashboardExample(it) },
    GalleryPage(
        "example-setup",
        "Setup flow",
        "Steps, one decision per screen",
        GalleryPageKind.Example,
    ) { SetupExample(it) },
    GalleryPage(
        "example-overlays",
        "Sheets and dialogs",
        "Sheet, select sheet, confirm, toast",
        GalleryPageKind.Example,
    ) { OverlaysExample(it) },
    GalleryPage(
        "example-overlay-states",
        "Open sheets & previews",
        "Open form sheet, owner picker, paginated attachment preview, toast",
        GalleryPageKind.Example,
    ) { OverlayStatesExample(it) },
)

/** The ids of the gallery's pages, in the order the index lists them. */
val nessieGalleryPageIds: List<String> get() = pages.map { it.id }

/** Whether a gallery page is a component specimen page (`true`) or an example screen (`false`). */
fun nessieGalleryPageIsComponentPage(pageId: String): Boolean =
    pages.firstOrNull { it.id == pageId }?.kind == GalleryPageKind.Components

/**
 * Draws one gallery page in the requested theme for automated snapshot export. Component pages are
 * laid out without an inner scroll container so the exporter can capture their full vertical height.
 */
@Composable
fun NessieGalleryPageContent(pageId: String, dark: Boolean, onBack: () -> Unit = {}) {
    val page = pages.firstOrNull { it.id == pageId } ?: return
    NessieTheme(theme = if (dark) NessieThemes.dark else NessieThemes.light) {
        if (page.kind == GalleryPageKind.Components) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .background(LocalNessiePalette.current.surface)
                    .padding(vertical = NessieSpace.s16),
                verticalArrangement = Arrangement.spacedBy(NessieSpace.s16),
            ) {
                page.body(onBack)
            }
        } else {
            Box(Modifier.fillMaxSize()) { page.body(onBack) }
        }
    }
}

/**
 * The gallery: an index of every component page and example screen, and the pages themselves.
 * `initialPage` opens one page by id; `initialDark` picks the theme instead of following the system.
 * `onDarkChange` tells the host which theme is shown, so it can tint the system bars to match.
 */
@Composable
fun NessieGallery(
    modifier: Modifier = Modifier,
    initialPage: String? = null,
    initialDark: Boolean? = null,
    onDarkChange: (Boolean) -> Unit = {},
) {
    val systemDark = isSystemInDarkTheme()
    var dark by rememberSaveable { mutableStateOf(initialDark ?: systemDark) }
    var pageId by rememberSaveable { mutableStateOf(initialPage) }
    val page = pages.firstOrNull { it.id == pageId }
    val close = { pageId = null }
    LaunchedEffect(dark) { onDarkChange(dark) }
    NessieTheme(theme = if (dark) NessieThemes.dark else NessieThemes.light) {
        Box(modifier.fillMaxSize()) {
            when {
                page == null -> GalleryIndex(dark, { dark = it }, { pageId = it.id })
                page.kind == GalleryPageKind.Example -> page.body(close)
                else -> NessieScreen(
                    width = NessieScreenWidth.Full,
                    topBar = { NessieTopBar(page.title, leading = NessieBarLeading.Back(close)) },
                ) { page.body(close) }
            }
        }
        BackHandler(enabled = page != null, onBack = close)
    }
}

@Composable
private fun GalleryIndex(dark: Boolean, onDarkChange: (Boolean) -> Unit, onOpen: (GalleryPage) -> Unit) {
    NessieScreen(surface = NessieScreenSurface.Grouped, topBar = { NessieTopBar("Nessie UI") }) {
        NessieSection(title = "Appearance") {
            NessieSwitchRow("Dark theme", dark, onDarkChange, icon = NessieIconName.Moon)
        }
        NessieSection(title = "Components", footer = "Each specimen is labelled with the name to type.") {
            for (page in pages.filter { it.kind == GalleryPageKind.Components }) PageRow(page, onOpen)
        }
        NessieSection(title = "Example screens", footer = "Whole screens built only from the library.") {
            for (page in pages.filter { it.kind == GalleryPageKind.Example }) PageRow(page, onOpen)
        }
    }
}

@Composable
private fun PageRow(page: GalleryPage, onOpen: (GalleryPage) -> Unit) {
    NessieListRow(
        page.title,
        subtitle = page.summary,
        accessory = NessieRowAccessory.Chevron,
        onClick = { onOpen(page) },
    )
}
