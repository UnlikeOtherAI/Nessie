package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/** The pages of a space, or of one folder in it: where `/knowledge-base/spaces` and project docs land. */
@Composable
internal fun DocsBrowser(session: PageSession, owner: DocsOwner, folder: DocsPage?) {
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }
    val queue = remember(owner, folder?.id) { DocsUploadQueue.shared(session.route, folder?.id ?: owner.toString()) }
    val read = readPage(owner to folder?.id.orEmpty(), actions.version + queue.arrived) {
        DocsApi.listing(session, owner, folder)
    }
    val listing = read.value
    if (!read.accessLost) {
        InboxLive(
            session, "docs:$owner:${folder?.id.orEmpty()}", DOCS_LIVE_INTERVAL, read.loading || actions.busy != null,
        ) { actions.refresh() }
    }
    val title = folder?.title ?: listing?.name?.ifEmpty { null } ?: session.proj("navigation.tileLabels.docs")
    val projectId = owner.projectId
    val creator = rememberDocsCreator(session, actions, owner, listing, folder, queue)
    // Set while several rows are being picked.
    var selection by remember { mutableStateOf<Set<String>?>(null) }
    val acting = remember { DocsActionState() }
    var sharing by remember { mutableStateOf(false) }
    var settings by remember { mutableStateOf(false) }
    val (sort, chooseSort) = rememberDocsSort()
    var sorting by remember { mutableStateOf(false) }
    // Only the agent drafts waiting for a person.
    var needsReview by remember(owner, folder?.id) { mutableStateOf(false) }
    val children = listing?.children(folder?.id).orEmpty()
    val drafts = children.count { it.isAgentDraft }
    val shown = remember(listing, folder?.id, sort, needsReview) {
        sort.arrange(children).filter { !needsReview || it.isAgentDraft }
    }
    var reviews by remember(owner, folder?.id) { mutableStateOf(emptyMap<String, DocsReview>()) }
    var reviewFailure by remember(owner, folder?.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(listing) {
        if (listing == null) return@LaunchedEffect
        owner.projectId?.let { session.projClearAttention(it, ProjectAttentionKind.Knowledge) }
        try {
            reviews = DocsApi.reviews(session, listing.spaceId, shown)
            reviewFailure = null
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            reviewFailure = error.refusal(session.docs("error.documentLoad"))
        }
    }
    val mayTell = rememberMayTellAgents(session, folder?.spaceId.orEmpty())
    val tables = rememberTablesEnabled(session)
    val menu = buildList {
        addAll(creator.overflow)
        if (listing == null) return@buildList
        if (folder != null) {
            add(NessieMenuItem(session.docs("share.menu"), NessieIconName.Share) { sharing = true })
            addAll(folder.rowActions(session, listing.writable, mayTell) { acting.request = it })
        } else {
            val manages = listing.writable || listing.manageable
            add(NessieMenuItem(session.docs("share.menu"), NessieIconName.Share) {
                acting.request = DocsRequest.SpaceAccess(listing.spaceId, manages)
            })
            add(NessieMenuItem(session.docs("info.title"), NessieIconName.Info) {
                acting.request = DocsRequest.SpaceInfo(listing.spaceId, listing.name)
            })
            if (manages) {
                add(NessieMenuItem(session.docs("space.settings"), NessieIconName.Settings) { settings = true })
            }
        }
        val project = listing.projectId
        val task = folder?.value?.optJSONObject("metadata")?.text("taskId").orEmpty()
        if (project.isNotEmpty() && task.isNotEmpty()) {
            add(NessieMenuItem(session.docs("action.openTicket"), NessieIconName.ArrowUpRight) {
                session.open("/projects/${segment(project)}/board?task=${segment(task)}")
            })
        } else if (project.isNotEmpty() && folder == null && projectId == null) {
            add(NessieMenuItem(session.docs("action.openProject"), NessieIconName.ArrowUpRight) {
                session.open("/projects/${segment(project)}")
            })
        }
        if (shown.isNotEmpty()) {
            add(NessieMenuItem(session.docs("action.select"), NessieIconName.Checklist) { selection = emptySet() })
            val label = session.docs("sort.label", "sort" to sort.key.label(session))
            add(NessieMenuItem(label, NessieIconName.List) { sorting = true })
        }
        if (drafts > 0 || needsReview) {
            val label = session.docs("review.needs", "count" to drafts.toString())
            add(NessieMenuItem(label, if (needsReview) NessieIconName.Check else NessieIconName.Eye) {
                needsReview = !needsReview
            })
        }
    }

    fun address(page: DocsPage, held: DocsListing) = owner.address(held.spaceId, held.chain(page))

    // The shortcuts act on the picked rows, as the web's act on the selected ones.
    val held = listing?.takeIf { query.isBlank() }
    val pickedRows = shown.filter { selection?.contains(it.id) == true }
    val single = pickedRows.singleOrNull()
    val keys = DocsKeys(
        selectAll = { selection = shown.mapTo(mutableSetOf()) { it.id } }
            .takeIf { held != null && shown.isNotEmpty() },
        open = if (held != null && single != null) ({ session.open(address(single, held)) }) else null,
        info = if (held != null && single != null) ({ acting.request = DocsRequest.Info(single) }) else null,
        rename = if (held?.writable == true && single != null) {
            { acting.request = DocsRequest.Rename(single) }
        } else {
            null
        },
        delete = if (held?.writable == true && pickedRows.isNotEmpty()) {
            { acting.request = DocsRequest.Delete(pickedRows) }
        } else {
            null
        },
        newFolder = creator.newFolder,
        clear = { selection = null }.takeIf { selection != null },
    )

    // A dragged row dropped on a folder: a move inside this space.
    fun moveInto(id: String, into: DocsPage) {
        val page = listing?.pages?.firstOrNull { it.id == id } ?: return
        if (id == into.id) return
        actions.submitRecovering("move", { moveRefusal(session, it) }) {
            DocsApi.move(session, page, into.id)
            selection = null
            actions.refresh()
        }
    }

    val resolver = LocalContext.current.contentResolver
    val drop = docsFileDrop(listing?.takeIf { it.writable }?.let { into ->
        { files: List<Uri> ->
            actions.submitRecovering("drop", { it.refusal(session.docs("upload.failed")) }) {
                queue.add(session, into.spaceId, folder?.id, files.map { DocsPickedFile.of(resolver, it) })
            }
        }
    })

    DocsKeyboard(keys, drop) {
        NessieScreen(
            surface = NessieScreenSurface.Grouped,
            topBar = {
                PageTopBar(
                    title,
                    leading = NessieBarLeading.Back { session.emit("back") },
                    overflow = if (menu.isEmpty()) emptyList() else listOf(menu),
                )
            },
            floating = creator.newDocument?.let { create ->
                { NessieFAB(NessieIconName.Plus, session.docs("action.newDocument"), onClick = create) }
            },
            onRefresh = { actions.refresh() },
        ) {
            if (projectId != null && folder == null) {
                ProjectSectionTabs(session, projectId, ProjectTab.Docs)
                if (tables) NessieSection {
                    NessieListRow(
                        session.proj("tables.list.label"),
                        leading = NessieRowLeading.Icon(NessieIconName.Database, NessieTone.Info),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open("${projPath(projectId, "docs")}/tables") },
                    )
                }
            }
            NessiePageMargin { NessieSearchField(query, { query = it }, placeholder = session.proj("search.title")) }
            actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
            DocsUploadSection(session, queue)
            val shownSpace = listing?.spaceId.orEmpty()
            val atRest = query.isBlank() && selection == null
            if (projectId != null && folder == null && atRest && shownSpace.isNotEmpty()) {
                DocsOtherSpaces(session, projectId, shownSpace, actions.version)
            }
            reviewFailure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
            if (sorting) DocsSortSheet(session, sort, chooseSort) { sorting = false }
            if (folder != null && sharing) {
                NessieSheet(
                    session.docs("share.title", "title" to folder.title), isPresented = true,
                    onClose = { sharing = false }, size = NessieSheetSize.Large,
                ) {
                    DocsSharingContent(session, folder) {
                        sharing = false
                        session.open(it)
                    }
                }
            }
            if (listing != null && settings) {
                val close = {
                    settings = false
                    actions.refresh()
                }
                NessieSheet(
                    session.docs("space.settings"), isPresented = true, onClose = close, size = NessieSheetSize.Large,
                ) {
                    DocsSpaceSettings(session, listing.spaceId) {
                        settings = false
                        session.emit("back")
                    }
                }
            }
            DocsActions(session, acting) { gone ->
                // The folder this screen shows may be what was deleted or moved away.
                val shownFolderLeft = gone && selection == null && folder != null
                selection = null
                if (shownFolderLeft) session.emit("back") else actions.refresh()
            }
            val picked = selection
            if (listing != null && picked != null && query.isBlank()) {
                DocsSelectionBar(
                    session, shown, picked, listing.writable,
                    select = { selection = it }, ask = { acting.request = it }, done = { selection = null },
                )
            }
            val needle = query.trim()
            when {
                listing != null && needle.isNotEmpty() -> DocsSearchResults(
                    session, listing.spaceId, needle,
                ) { found ->
                    val page = listing.pages.firstOrNull { it.id == found.id }
                    session.open(
                        if (page == null) "/knowledge-base/pages/${segment(found.id)}"
                        else owner.address(listing.spaceId, listing.chain(page)),
                    )
                }
                listing != null -> DocsRows(
                    session, shown, title, selection, reviews, listing.writable, ::moveInto,
                ) { page ->
                    val chosen = selection
                    if (chosen == null) {
                        session.open(owner.address(listing.spaceId, listing.chain(page)))
                    } else {
                        selection = if (page.id in chosen) chosen - page.id else chosen + page.id
                    }
                }
                read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
                else -> NessieErrorState(
                    session.proj("knowledge.couldNotLoadTheseDocuments"), onRetry = actions::refresh,
                )
            }
        }
    }
}

/** The project's spaces other than the one shown, listed by name as on the web. */
@Composable
private fun DocsOtherSpaces(session: PageSession, projectId: String, shownSpace: String, version: Int) {
    val read = readPage(projectId, version) {
        everyRow(session, "/api/v1/knowledge/spaces", "projectId=${segment(projectId)}")
    }
    if (read.failed) NessiePageMargin {
        NessieNotice(session.proj("knowledge.couldNotLoadYourDocumentSpaces"), tone = NessieTone.Warning)
    }
    val spaces = read.value.orEmpty().filter { it.id != shownSpace }
        .sortedBy { it.text("name").lowercase(session.copy.locale) }
    if (spaces.isEmpty()) return
    NessieSection(title = session.docs("home.otherProjectFolders")) {
        spaces.forEach { space ->
            NessieListRow(
                space.text("name"),
                leading = NessieRowLeading.Icon(NessieIconName.Folder, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = {
                    session.open(DocsOwner.ProjectSpace(projectId, space.id).address(space.id, emptyList()))
                },
            )
        }
    }
}

@Composable
private fun DocsRows(
    session: PageSession, rows: List<DocsPage>, title: String, selection: Set<String>?,
    reviews: Map<String, DocsReview>, writable: Boolean, move: (String, DocsPage) -> Unit, tap: (DocsPage) -> Unit,
) {
    if (rows.isEmpty()) {
        NessieEmptyState(session.proj("knowledge.emptyList"), icon = NessieIconName.Document)
        return
    }
    NessieSection(title = title) {
        rows.forEach { page ->
            val chosen = selection?.contains(page.id) == true
            NessieListRow(
                page.title.ifEmpty { session.proj("common.activity.untitled") },
                modifier = docsRowDrag(page, writable) { move(it, page) },
                subtitle = projDetails(
                    session.copy.date(page.updatedAt), DocsBadges.details(session, page.value),
                    reviews[page.id]?.label.orEmpty(),
                ).ifEmpty { null },
                leading = NessieRowLeading.Icon(
                    page.icon, if (page.isFolder) NessieTone.Accent else NessieTone.Info,
                ),
                accessory = when {
                    selection == null -> DocsBadges.accessory(session, page.value) ?: NessieRowAccessory.Chevron
                    chosen -> NessieRowAccessory.Check
                    else -> null
                },
                isSelected = chosen,
                onClick = { tap(page) },
            )
        }
    }
}
