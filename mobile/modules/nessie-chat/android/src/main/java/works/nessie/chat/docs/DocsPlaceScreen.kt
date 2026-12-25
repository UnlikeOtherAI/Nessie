package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/** How often an open screen is read again when nothing has announced a change. */
internal const val DOCS_LIVE_INTERVAL = 60_000L

/** The part of Docs both route families share: a space being browsed, or one page. */
@Composable
internal fun DocsPlaceScreen(session: PageSession, place: DocsPlace?) {
    when (place) {
        is DocsPlace.Browse -> DocsBrowser(session, place.owner, folder = null)
        is DocsPlace.Page -> DocsPageScreen(
            session, place.pageId, place.owner, DocsPin.of(session.route.address),
            DocsPlace.packageFile(session.route.address, place.pageId),
        )
        else -> DocsCannotOpen(session, session.proj("navigation.tileLabels.docs"), NessieIconName.Document)
    }
}

/** A kind, or an address, this app has no screen for yet. */
@Composable
internal fun DocsCannotOpen(session: PageSession, title: String, icon: NessieIconName) {
    NessieScreen(topBar = { PageTopBar(title, leading = NessieBarLeading.Back { session.emit("back") }) }) {
        NessieEmptyState(session.docs("state.cannotOpen"), icon = icon)
    }
}

/**
 * One page by id, shown as what it is: a folder's contents, a document, or a kind this app cannot open yet.
 * [file] is the page of a wireframe that the address opens.
 */
@Composable
internal fun DocsPageScreen(
    session: PageSession, pageId: String, owner: DocsOwner?, pin: DocsPin? = null, file: String? = null,
) {
    val actions = rememberActions()
    val read = readPage("docs-page:$pageId", actions.version) { DocsApi.page(session, pageId) }
    val page = read.value
    LaunchedEffect(page) {
        val projectId = owner?.projectId
        if (page != null && projectId != null) session.projClearAttention(projectId, ProjectAttentionKind.Knowledge)
    }
    if (page?.kind == "file" || page?.kind == "package") {
        InboxLive(session, "docs-${page.kind}:$pageId", DOCS_LIVE_INTERVAL, read.loading) { actions.refresh() }
    }
    when {
        page == null -> NessieScreen(
            topBar = {
                PageTopBar(
                    session.proj("navigation.tileLabels.docs"),
                    leading = NessieBarLeading.Back { session.emit("back") },
                )
            },
        ) {
            if (read.loading) {
                NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            } else {
                NessieErrorState(session.docs("error.documentLoad"), onRetry = actions::refresh)
            }
        }
        page.kind == "folder" -> DocsBrowser(session, owner ?: DocsOwner.Space(page.spaceId), folder = page)
        page.kind == "document" -> key(page.id) { DocsDocumentPage(session, page) }
        page.kind == "file" -> key(page.id, pin) { DocsFileScreen(session, page, pin, changed = actions::refresh) }
        page.kind == "spreadsheet" -> key(page.id) { DocsSheetScreen(session, page, changed = actions::refresh) }
        page.kind == "package" -> key(page.id) {
            DocsWireframeScreen(session, page, file, changed = actions::refresh)
        }
        else -> key(page.id) { DocsUnopenedPage(session, page, changed = actions::refresh) }
    }
}

/** A page of a kind this app does not know. What can be done with it from a list is here too. */
@Composable
private fun DocsUnopenedPage(session: PageSession, page: DocsPage, changed: () -> Unit) {
    var writable by remember { mutableStateOf(false) }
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
    val acting = remember { DocsActionState() }
    val mayTell = rememberMayTellAgents(session, page.spaceId)
    val menu = page.rowActions(session, writable, mayTell) { acting.request = it }
    NessieScreen(topBar = {
        PageTopBar(page.title, leading = NessieBarLeading.Back { session.emit("back") }, overflow = listOf(menu))
    }) {
        DocsActions(session, acting) { gone -> if (gone) session.emit("back") else changed() }
        NessieEmptyState(session.docs("state.cannotOpen"), icon = page.icon)
    }
}
