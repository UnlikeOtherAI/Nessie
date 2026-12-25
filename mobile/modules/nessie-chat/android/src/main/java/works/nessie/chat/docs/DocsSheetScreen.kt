package works.nessie.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The page is in front, whatever menu or sheet of its own lies over it. Those take the window's focus, and
 * leaving the live lane for each of them would show the others somebody who comes and goes.
 */
@Composable
private fun docsSheetInFront(): Boolean {
    val view = LocalView.current
    var resumed by remember(view) { mutableStateOf(false) }
    DisposableEffect(view) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { source, _ ->
            resumed = source.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        }
        lifecycle?.addObserver(observer)
        onDispose { lifecycle?.removeObserver(observer) }
    }
    return LocalPagePresented.current && resumed
}

/**
 * A spreadsheet: read, and written by whoever may. The server calculates it; this shows what it says.
 * The same screen lives in ios/Docs/DocsSheetScreen.swift.
 */
@Composable
internal fun DocsSheetScreen(session: PageSession, page: DocsPage, changed: () -> Unit) {
    val actions = rememberActions()
    val sheet = remember(page.id) { DocsSheetSession(session, page.id) }
    val acting = remember { DocsActionState() }
    val mayTell = rememberMayTellAgents(session, page.spaceId)
    val tables = rememberTablesEnabled(session)
    var writable by remember { mutableStateOf(false) }
    var exporting by remember { mutableStateOf(false) }
    var naming by remember { mutableStateOf(false) }
    var panel by remember { mutableStateOf<DocsSheetPanel?>(null) }
    val inFront = docsSheetInFront()
    LaunchedEffect(page.id) {
        writable = try {
            DocsApi.canEdit(session, page)
        } catch (error: CancellationException) {
            throw error
        } catch (_: PageFailure) {
            // Not knowing is not permission: the menu stays a reader's.
            false
        }
    }
    LaunchedEffect(sheet, inFront) { if (inFront) sheet.run(this) }
    DisposableEffect(sheet) {
        onDispose {
            sheet.commit(moving = false)
            sheet.close()
        }
    }
    InboxLive(
        session, "docs-sheet:${page.id}", DOCS_LIVE_INTERVAL, busy = false, events = setOf("directory.updated"),
    ) { sheet.changed() }
    PageBackHandler(session, enabled = sheet.draft.isEditing) { sheet.cancel() }

    val ready = sheet.layout != null
    val own = listOfNotNull(
        NessieMenuItem(session.sheets("sort"), NessieIconName.Sort, enabled = !sheet.isMoving) {
            panel = DocsSheetPanel.Sort
        }.takeIf { sheet.canWrite },
        NessieMenuItem(session.sheets("find.findReplace"), NessieIconName.Search) {
            sheet.find = sheet.find.copy(isOpen = true, isReplacing = true)
        }.takeIf { sheet.canWrite },
        NessieMenuItem(session.docs("sheet.export"), NessieIconName.Download) { exporting = true }.takeIf { ready },
        NessieMenuItem(session.docs("sheet.saveVersion"), NessieIconName.History) { naming = true }
            .takeIf { sheet.canWrite },
        NessieMenuItem(session.docs("action.makeTable"), NessieIconName.Database) {
            session.open(tableImportAddress(page))
        }.takeIf { tables },
        NessieMenuItem(session.sheets("details"), NessieIconName.Info) { panel = DocsSheetPanel.Details },
    )
    val menu = page.rowActions(session, writable, mayTell) { acting.request = it }

    NessieScreen(
        width = NessieScreenWidth.Full,
        scrolls = false,
        topBar = {
            PageTopBar(
                page.title, leading = NessieBarLeading.Back { session.emit("back") }, overflow = listOf(own, menu),
            )
        },
        // The keyboard needs the room, and the line above the sheet has its own buttons.
        bottomBar = if (ready && !sheet.draft.isEditing) {
            { NessieBottomBar { DocsSheetBar(sheet) { panel = it } } }
        } else null,
    ) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        DocsActions(session, acting) { gone -> if (gone) session.emit("back") else changed() }
        DocsSheetExport(session, page, sheet.layout?.tabs.orEmpty(), sheet.sheet, exporting, actions) {
            exporting = false
        }
        DocsSheetVersion(session, page, naming, actions, { naming = false }, changed)
        DocsSheetNotices(sheet) { version ->
            sheet.savedVersion = null
            sheet.work({
                DocsApi.restore(session, page.id, version)
                JSONObject()
            }) { changed() }
        }
        if (sheet.find.isOpen) DocsSheetFindBar(sheet)
        sheet.filter?.takeIf { it.columns.isNotEmpty() }?.let {
            Box(Modifier.padding(vertical = NessieSpace.s8)) { DocsSheetFilterChips(sheet, it) }
        }
        DocsSheetSurface(sheet)
        DocsSheetFooter(sheet)
        DocsSheetPanels(sheet, page, panel, writable, changed) { panel = null }
    }
}

/** What opens over the sheet. */
@Composable
private fun DocsSheetPanels(
    sheet: DocsSheetSession, page: DocsPage, panel: DocsSheetPanel?, writable: Boolean, changed: () -> Unit,
    close: () -> Unit,
) {
    val session = sheet.page
    if (panel == null) return
    if (panel == DocsSheetPanel.Sort) {
        DocsSheetSort(sheet, close)
        return
    }
    val isLong = panel == DocsSheetPanel.Filter || panel == DocsSheetPanel.Details
    NessieSheet(
        session.sheets("panel." + panel.name.lowercase()), isPresented = true, onClose = close,
        size = if (isLong) NessieSheetSize.Large else NessieSheetSize.Medium,
    ) {
        when (panel) {
            DocsSheetPanel.Format -> DocsSheetFormat(sheet)
            DocsSheetPanel.Filter -> DocsSheetFilterForm(sheet, close)
            DocsSheetPanel.Sheets -> DocsSheetTabs(sheet, close)
            DocsSheetPanel.Size -> DocsSheetSizes(sheet)
            DocsSheetPanel.Sort -> Unit
            DocsSheetPanel.Details -> {
                val handler = LocalUriHandler.current
                val actions = rememberActions()
                actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
                DocsPresenceSection(session, sheet.presence.peers)
                DocsExtras(session, page, writable, open = { destination ->
                    when (destination) {
                        is DocsDestination.Address -> {
                            close()
                            session.open(destination.path)
                        }
                        is DocsDestination.External -> actions.submit("link", session.docs("error.actionFailed")) {
                            if (!session.follow(destination.href)) handler.openUri(destination.href)
                        }
                        is DocsDestination.CreatePage -> Unit
                    }
                }, changed = {
                    sheet.changed()
                    changed()
                })
            }
        }
    }
}

/** What a person has to know about the state of the sheet, above it. */
@Composable
private fun DocsSheetNotices(sheet: DocsSheetSession, restore: (String) -> Unit) {
    val session = sheet.page
    val space = Modifier.padding(vertical = NessieSpace.s4)
    if (sheet.layout != null && !sheet.canWrite) {
        NessiePageMargin { NessieNotice(session.sheets("readOnly"), space, tone = NessieTone.Info) }
    }
    if (sheet.isOffline) {
        val words = session.sheets(if (sheet.queue.isEmpty) "offline" else "offlineWaiting")
        NessiePageMargin { NessieNotice(words, space, tone = NessieTone.Warning) }
    }
    sheet.refusal?.let {
        NessiePageMargin {
            NessieNotice(it, space, tone = NessieTone.Danger, onDismiss = { sheet.refusal = null })
        }
    }
    sheet.savedVersion?.let { version ->
        NessiePageMargin {
            NessieNotice(
                session.sheets("savedVersion"), space, tone = NessieTone.Info,
                onDismiss = { sheet.savedVersion = null },
            ) {
                NessieButton(
                    session.sheets("restore"), { restore(version) }, size = NessieButtonSize.Compact,
                    enabled = !sheet.isMoving,
                )
            }
        }
    }
}

/** The line that holds a cell's content, and the grid under it. */
@Composable
private fun ColumnScope.DocsSheetSurface(sheet: DocsSheetSession) {
    val session = sheet.page
    val layout = sheet.layout
    val failure = sheet.failure
    if (layout == null) {
        Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            if (failure == null) NessieSpinner() else NessieErrorState(failure, onRetry = { sheet.refresh() })
        }
        return
    }
    val labels = remember(session) { docsSheetLabels(session) }
    val draft = sheet.draft
    NessieFormulaLine(
        cell = if (draft.isEditing) draft.cell.name else sheet.selection.name,
        value = if (draft.isEditing) draft.text else sheet.content(sheet.selection.first),
        onValueChange = {
            if (sheet.draft.isEditing) {
                sheet.draft = sheet.draft.copy(text = it)
                sheet.presence.moved()
            }
        },
        isEditing = draft.isEditing,
        onEditingChange = { if (it) sheet.edit(sheet.selection.first) else sheet.commit(moving = false) },
        labels = labels, onConfirm = { sheet.commit() }, onCancel = { sheet.cancel() },
        canEdit = sheet.canWrite && !sheet.isMoving,
    )
    Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
        NessieSheetGrid(
            rows = remember(sheet.rows, layout) {
                NessieSheetAxis(sheet.rows, layout.rowSize, layout.rowSizes, layout.frozenRows)
            },
            columns = remember(sheet.columns, layout) {
                NessieSheetAxis(sheet.columns, layout.columnSize, layout.columnSizes, layout.frozenColumns)
            },
            labels = labels, selection = draft.picked ?: sheet.selection, onSelect = { sheet.select(it) },
            value = { sheet.value(it) }, modifier = Modifier.fillMaxSize(),
            people = sheet.people(LocalNessiePalette.current.accent),
            onEdit = if (sheet.canWrite) ({ sheet.edit(it) }) else null,
            onResize = if (sheet.canWrite && !sheet.isMoving) {
                { range, size -> sheet.resize(DocsSheetAxis.Columns, range, size) }
            } else null,
            onShow = { sheet.show(it) },
        )
        if (layout.sheet != sheet.sheet) NessieSpinner()
    }
}

/** The sheets, and the people who are in the workbook: a tap on a person goes to where they are. */
@Composable
private fun DocsSheetFooter(sheet: DocsSheetSession) {
    if (sheet.draft.isEditing) return
    val tabs = sheet.layout?.tabs.orEmpty().filter { !it.hidden || it.index == sheet.sheet }
    if (tabs.size > 1) {
        NessieTabStrip(sheet.sheet, { sheet.go(it) }, tabs.map { NessieTab(it.index, it.name) })
    }
    val here = sheet.presence.peers.mapNotNull { peer -> peer.cells?.let { peer to it } }
    if (here.isEmpty()) return
    NessieChipStrip(Modifier.padding(vertical = NessieSpace.s4)) {
        for ((peer, place) in here) {
            NessieChip(
                peer.name, Modifier.semantics { contentDescription = peer.name + ", " + place.range.name },
                icon = if (peer.isAgent) NessieIconName.Bot else NessieIconName.Person,
                onClick = {
                    sheet.go(place.sheet)
                    sheet.select(place.range)
                },
            )
        }
    }
}

internal fun docsSheetLabels(session: PageSession) = NessieSheetLabels(
    empty = session.sheets("grid.empty"), row = session.sheets("grid.row"), column = session.sheets("grid.column"),
    all = session.sheets("grid.all"), formula = session.sheets("grid.formula"),
    content = session.sheets("grid.content"), confirm = session.sheets("grid.confirm"),
    cancel = session.sheets("cancel"), extendUp = session.sheets("grid.extendUp"),
    extendDown = session.sheets("grid.extendDown"), extendLeft = session.sheets("grid.extendLeft"),
    extendRight = session.sheets("grid.extendRight"),
)
