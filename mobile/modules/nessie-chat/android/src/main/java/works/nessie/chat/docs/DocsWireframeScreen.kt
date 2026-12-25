package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** The wireframes beside one, and whether this person may change it. */
private class DocsWireframeAround(val siblings: List<DocsWireframeSibling>, val writable: Boolean)

@Composable
private fun rememberWireframeAround(session: PageSession, page: DocsPage): DocsWireframeAround {
    var siblings by remember(page.id) { mutableStateOf(emptyList<DocsWireframeSibling>()) }
    var writable by remember(page.id) { mutableStateOf(false) }
    LaunchedEffect(page.id) {
        try {
            siblings = DocsWireframeApi.siblings(session, page)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            // The wireframe works without them: only links to the packages beside it are plain words.
            android.util.Log.w("Docs", "the wireframes beside this one were not read", error)
        }
    }
    LaunchedEffect(page.id) {
        writable = try {
            DocsApi.canEdit(session, page)
        } catch (error: CancellationException) {
            throw error
        } catch (_: PageFailure) {
            // Not knowing is not permission: the style stays a reader's.
            false
        }
    }
    return DocsWireframeAround(siblings, writable)
}

/** A wireframe: one of its pages drawn and ready to be tried, its other pages, and its style. */
@Composable
internal fun DocsWireframeScreen(session: PageSession, page: DocsPage, file: String?, changed: () -> Unit) {
    val scope = rememberCoroutineScope()
    val actions = rememberActions()
    val player = rememberWireframePlayer(session, page)
    val around = rememberWireframeAround(session, page)
    val written = page.latestVersion?.body.orEmpty()
    val routes = remember(around.siblings) { around.siblings.flatMap { it.routes.keys.sorted() } }
    // An agent edits wireframes while people look at them.
    val presence = rememberDocsPresence(session, page.id, false, "wireframe") { changed() }
    val live = rememberLiveDraft(session, presence, page.id)
    LaunchedEffect(live, page.revision) { live.shown("package:${page.revision}") }
    val reading by rememberUpdatedState(DocsWireframeReading(written, routes, live.files))
    // A drawing that takes long is finished before the next begins, and those in between are passed over.
    LaunchedEffect(player) { snapshotFlow { reading }.conflate().collect { player.read(it, file) } }
    val acting = remember { DocsActionState() }
    val mayTell = rememberMayTellAgents(session, page.spaceId)
    var detailed by remember { mutableStateOf(false) }
    val menu = buildList {
        // The designer changes the wireframe; this person says how, about the page they are looking at.
        if (around.writable) {
            add(NessieMenuItem(session.docs("wireframe.edit"), NessieIconName.Message, enabled = actions.busy == null) {
                actions.submitRecovering("designer", { it.refusal(session.docs("wireframe.chatError")) }) {
                    session.open(DocsDesignChats.open(session, page, player.view?.path))
                }
            })
        }
        add(NessieMenuItem(session.docs("action.details"), NessieIconName.List) { detailed = true })
        addAll(page.rowActions(session, around.writable, mayTell) { acting.request = it })
    }
    val follow: (String?) -> Unit = { route ->
        if (route != null) scope.launch { openSibling(session, page, around.siblings, route) }
    }
    NessieScreen(
        topBar = {
            PageTopBar(page.title, leading = NessieBarLeading.Back { session.emit("back") }, overflow = listOf(menu))
        },
        width = NessieScreenWidth.Full, scrolls = false, spacing = NessieSpace.s8,
        toast = player.toast, onDismissToast = { player.toast = null },
    ) {
        DocsActions(session, acting) { gone -> if (gone) session.emit("back") else changed() }
        DocsWireframeHeader(session, player, around.writable) { mode ->
            actions.submitRecovering("style", { session.docs("wireframe.actionError") }) {
                try {
                    DocsWireframeApi.style(session, page, mode)
                } finally {
                    changed()
                }
            }
        }
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        DocsPresenceSection(session, presence.peers)
        if (live.files == null && DocsDesignChats.awaits(page.id)) {
            NessiePageMargin {
                NessieNotice(session.docs("design.workingHint"), title = session.docs("design.working"))
            }
        }
        if (written.isEmpty()) NessieEmptyState(session.docs("state.noContent"), icon = page.icon)
        else DocsWireframePage(session, page, player, follow)
    }
    if (detailed) DocsWireframeDetails(session, page, around.writable, changed) { detailed = false }
    DocsWireframeAsking(session, player) { key, value -> scope.launch { follow(player.answer(key, value)) } }
}

/** Who sees the wireframe, what was said about it, its versions and what happened to it. */
@Composable
private fun DocsWireframeDetails(
    session: PageSession, page: DocsPage, writable: Boolean, changed: () -> Unit, close: () -> Unit,
) {
    val actions = rememberActions()
    val handler = LocalUriHandler.current
    NessieSheet(session.docs("action.details"), isPresented = true, onClose = close, size = NessieSheetSize.Large) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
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
            close()
            changed()
        })
    }
}

/** Where the person is in the wireframe, the way to its other pages, and cards or lines. */
@Composable
private fun DocsWireframeHeader(
    session: PageSession, player: DocsWireframePlayer, writable: Boolean, style: (String) -> Unit,
) {
    val view = player.view ?: return
    if (view.invalid && view.pages.isEmpty()) return
    val scope = rememberCoroutineScope()
    var listing by remember { mutableStateOf(false) }
    NessiePageMargin {
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            if (player.trail.isNotEmpty()) {
                NessieIconButton(
                    NessieIconName.Back, session.docs("wireframe.previous"), { scope.launch { player.back() } },
                )
            }
            NessieButton(
                view.name ?: session.docs("wireframe.pages"), { listing = true }, Modifier.weight(1f),
                icon = NessieIconName.FileText, fullWidth = true,
            )
        }
    }
    if (writable) {
        NessiePageMargin {
            NessieSegmentedControl(
                session.docs("wireframe.style"), view.mode, { if (it != view.mode) style(it) },
                listOf(
                    NessieOption("card", session.docs("wireframe.card")),
                    NessieOption("line", session.docs("wireframe.line")),
                ),
            )
        }
        NessiePageMargin {
            NessieText(
                session.docs("wireframe.sharedStyle"), role = NessieTextRole.Footnote,
                color = NessieColorRole.InkSubtle,
            )
        }
    }
    NessieSheet(session.docs("wireframe.pages"), listing, { listing = false }) {
        NessieSection {
            view.pages.forEach { entry ->
                NessieListRow(
                    entry.name, leading = NessieRowLeading.Icon(NessieIconName.FileText, NessieTone.Neutral),
                    accessory = if (entry.path == view.path) NessieRowAccessory.Check else null,
                    onClick = {
                        listing = false
                        scope.launch { player.go(entry.path) }
                    },
                )
            }
        }
    }
}

@Composable
private fun ColumnScope.DocsWireframePage(
    session: PageSession, page: DocsPage, player: DocsWireframePlayer, follow: (String?) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val view = player.view
    val document = player.document
    val source = view?.source
    val pictures = rememberWrittenPictures(document)
    when {
        player.failed -> NessieErrorState(
            session.docs("wireframe.loadError"), onRetry = { scope.launch { player.retry() } },
        )
        view == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        // One page is one drawing: the next starts at its own top, at its own size.
        document != null -> key(view.path) {
            NessieDrawnPage(
                document, Modifier.weight(1f), pictures, view.name ?: page.title, NessieDiagramStyle.Explorable,
                diagramLabels(session.copy),
            ) { name -> scope.launch { follow(player.act(name)) } }
        }
        source != null -> Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            NessiePageMargin { DocsBlocks(session, listOf(DocsBlock.Code("yaml", source))) { } }
        }
        else -> NessiePageMargin { NessieNotice(session.docs("wireframe.invalid"), tone = NessieTone.Warning) }
    }
}

/** Opens the page of another package that owns a route. Its list may be older than it, so it is asked again. */
private suspend fun openSibling(
    session: PageSession, page: DocsPage, siblings: List<DocsWireframeSibling>, route: String,
) {
    for (known in siblings.filter { route in it.routes }) {
        val file = try {
            DocsWireframeApi.sibling(session, known.pageId, page)?.routes?.get(route)
        } catch (error: CancellationException) {
            throw error
        } catch (_: PageFailure) {
            null
        }
        if (!file.isNullOrEmpty()) {
            session.open(DocsWireframeApi.address(known.pageId, file))
            return
        }
    }
}

/** Asks for the value of a field that was tapped in a drawing. */
@Composable
private fun DocsWireframeAsking(
    session: PageSession, player: DocsWireframePlayer, answer: (String, String) -> Unit,
) {
    val question = player.question ?: return
    var text by remember(question) { mutableStateOf(question.value) }
    val title = question.label.ifEmpty { session.docs("wireframe.field") }
    val confirm = if (question.kind == "choice") {
        null
    } else {
        NessieSheetAction(session.docs("action.done")) { answer(question.key, text) }
    }
    NessieSheet(title, isPresented = true, onClose = { player.question = null }, confirm = confirm) {
        when (question.kind) {
            "choice" -> NessieSection {
                question.options.forEach { option ->
                    NessieListRow(
                        option.title,
                        accessory = if (option.value == question.value) NessieRowAccessory.Check else null,
                        onClick = { answer(question.key, option.value) },
                    )
                }
            }
            "long" -> NessiePageMargin {
                NessieFormField(title) { NessieTextArea(text, { text = it }, "") }
            }
            else -> NessiePageMargin {
                NessieFormField(title) {
                    NessieTextField(text, { text = it }, "", onSubmit = { answer(question.key, text) })
                }
            }
        }
    }
}
