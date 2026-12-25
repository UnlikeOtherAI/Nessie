package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun KnowledgeBaseNativePage(session: PageSession) {
    val parts = session.uri.pathSegments
    if (parts.firstOrNull() == "knowledge-base" && parts.getOrNull(1) == "tables") {
        val second = parts.getOrNull(2)
        val deleted = second == "deleted"
        val tableId = if (second != null && second != "deleted") second else null
        val rowId = if (parts.size >= 5 && parts[3] == "rows") parts[4] else null
        ProjectTablesPage(session, projectId = null, tableId = tableId, deleted = deleted, rowId = rowId)
        return
    }
    when (val place = DocsPlace.of(session.route.address)) {
        DocsPlace.Home -> KnowledgeHomePage(session)
        DocsPlace.Latest -> KnowledgeVirtualListPage(
            session = session,
            title = session.proj("knowledge.latest"),
            endpoint = "/api/v1/knowledge/latest",
            emptyKey = "knowledge.emptyLatest",
        )
        DocsPlace.SharedWithMe -> KnowledgeVirtualListPage(
            session = session,
            title = session.proj("knowledge.sharedWithMe"),
            endpoint = "/api/v1/knowledge/shared-with-me",
            emptyKey = "knowledge.emptyShared",
        )
        DocsPlace.Agents -> KnowledgeAgentsPage(session)
        DocsPlace.View("deep-water-research") -> ResearchListPage(session)
        else -> DocsPlaceScreen(session, place)
    }
}

@Composable
private fun KnowledgeHomePage(session: PageSession) {
    val actions = rememberActions()
    var showCreate by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    // Who the new space is for; the web starts at private.
    var visibility by remember { mutableStateOf("private") }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    var query by remember { mutableStateOf("") }
    val tables = rememberTablesEnabled(session)

    // The root column the web draws: unpaged, so no folder is ever out of reach.
    val read = readPage(session.route.owner, actions.version) { session.projObj("/api/v1/knowledge/root") }

    if (!read.accessLost) {
        InboxLive(session, "docs:home", DOCS_LIVE_INTERVAL, read.loading || actions.busy != null) { actions.refresh() }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("navigation.tileLabels.docs"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        floating = {
            NessieFAB(NessieIconName.Plus, session.proj("shell.create.title"), onClick = {
                newName = ""
                visibility = "private"
                showCreate = true
            })
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        NessiePageMargin { NessieSearchField(query, { query = it }, placeholder = session.proj("search.title")) }
        if (query.isNotBlank()) {
            DocsSearchResults(session, spaceId = null, query = query.trim()) {
                session.open("/knowledge-base/pages/${segment(it.id)}")
            }
            return@NessieScreen
        }
        DocsSyncChip(session)
        DocsStorageRow(session)
        NessieSection {
            NessieListRow(
                session.proj("knowledge.latest"),
                leading = NessieRowLeading.Icon(NessieIconName.Clock, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/knowledge-base/latest") },
            )
            NessieListRow(
                session.proj("knowledge.sharedWithMe"),
                leading = NessieRowLeading.Icon(NessieIconName.Contacts, NessieTone.Info),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/knowledge-base/shared-with-me") },
            )
            read.value?.optJSONObject("myDocuments")?.let {
                KnowledgeSpaceRow(session, it, session.docs("home.myDocuments"), NessieIconName.Home)
            }
            NessieListRow(
                session.proj("knowledge.agents"),
                leading = NessieRowLeading.Icon(NessieIconName.Bot, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/knowledge-base/agents") },
            )
            if (tables) NessieListRow(
                session.proj("tables.list.label"),
                leading = NessieRowLeading.Icon(NessieIconName.Database, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/knowledge-base/tables") },
            )
            NessieListRow(
                session.copy("Research"),
                leading = NessieRowLeading.Icon(NessieIconName.Search, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/knowledge-base/views/deep-water-research") },
            )
        }
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("knowledge.couldNotLoadYourDocumentSpaces"),
                onRetry = actions::refresh,
            )
            else -> read.value?.let { KnowledgeFolders(session, it) }
        }
    }

    NessieSheet(
        title = session.proj("shell.create.title"),
        isPresented = showCreate,
        onClose = { showCreate = false },
        confirm = NessieSheetAction(
            title = session.proj("shell.create.title"),
            enabled = newName.trim().isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "create-space",
        ) {
            val trimmed = newName.trim()
            actions.submit("create-space", session.proj("common.forms.actionFailed")) {
                val body = JSONObject().put("name", trimmed).put("visibility", visibility)
                val created = session.post("/api/v1/knowledge/spaces", body)
                showCreate = false
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
                if (created.id.isNotEmpty()) session.open("/knowledge-base/spaces/${segment(created.id)}")
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.proj("createDialog.name"), isRequired = true) {
                NessieTextField(newName, { newName = it }, session.proj("createDialog.namePlaceholder"))
            }
        }
        NessieSection(title = session.docs("space.visibility")) {
            for (value in listOf("private", "channel", "team", "project", "organization")) {
                NessieChoiceRow(
                    session.docs("space.visibility.$value"), visibility == value,
                    onClick = { visibility = value },
                    detail = session.docs("space.visibilityDetail.$value"),
                )
            }
        }
    }
}

/** Every project's Documents, then the shared folders. A project's other folders are among the shared ones. */
@Composable
private fun KnowledgeFolders(session: PageSession, root: JSONObject) {
    val projects = root.rows("projects")
    if (projects.isNotEmpty()) {
        NessieSection(title = session.docs("home.projects")) {
            projects.forEach {
                KnowledgeSpaceRow(session, it.obj("space"), it.text("projectName"), NessieIconName.Folder)
            }
        }
    }
    val shared = root.rows("shared")
    NessieSection(title = session.docs("home.spaces")) {
        if (shared.isEmpty()) {
            NessieEmptyState(session.proj("knowledge.empty"), icon = NessieIconName.Folder)
        } else {
            shared.forEach { KnowledgeSpaceRow(session, it, it.text("name"), NessieIconName.Folder) }
        }
    }
    if (root.optBoolean("sharedTruncated")) {
        NessiePageMargin { NessieNotice(session.docs("home.moreFolders"), tone = NessieTone.Info) }
    }
}

@Composable
private fun KnowledgeSpaceRow(session: PageSession, space: JSONObject, title: String, icon: NessieIconName) {
    NessieListRow(
        title,
        leading = NessieRowLeading.Icon(icon, NessieTone.Accent),
        accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("/knowledge-base/spaces/${segment(space.text("spaceId"))}") },
    )
}

@Composable
private fun KnowledgeVirtualListPage(
    session: PageSession,
    title: String,
    endpoint: String,
    emptyKey: String,
) {
    val actions = rememberActions()
    val read = readPage(endpoint, actions.version) { session.page(endpoint) }
    // Rows of the pages a person asked for after the first, and where the next one starts.
    var further by remember(endpoint) { mutableStateOf(emptyList<JSONObject>()) }
    var later by remember(endpoint) { mutableStateOf<JSONObject?>(null) }
    var paging by remember(endpoint) { mutableStateOf<NessiePagingState?>(null) }
    val scope = rememberCoroutineScope()
    if (!read.accessLost) {
        InboxLive(session, "docs:$endpoint", DOCS_LIVE_INTERVAL, read.loading) { actions.refresh() }
    }
    val meta = later ?: read.value?.obj("meta")
    val cursor = meta?.takeIf { it.optBoolean("hasMore") }?.text("nextCursor").orEmpty()

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = {
            // A pull starts the list again from its first page.
            further = emptyList()
            later = null
            paging = null
            actions.refresh()
        },
    ) {
        val response = read.value
        when {
            response != null -> {
                val first = response.optJSONArray("data")?.rows().orEmpty()
                val seen = first.mapTo(mutableSetOf()) { it.id }
                val rows = first + further.filter { it.id !in seen }
                NessieSection(title = title) {
                    if (rows.isEmpty()) {
                        NessieEmptyState(session.proj(emptyKey), icon = NessieIconName.Document)
                    } else {
                        rows.forEach { row -> KnowledgeVirtualRow(session, row) }
                    }
                }
                if (cursor.isNotEmpty()) {
                    NessieLoadMore(
                        paging ?: NessiePagingState.More,
                        title = session.docs("list.more"),
                        onClick = {
                            if (paging == NessiePagingState.Loading) return@NessieLoadMore
                            paging = NessiePagingState.Loading
                            scope.launch {
                                try {
                                    val next = session.page("$endpoint?cursor=${segment(cursor)}")
                                    further = further + next.optJSONArray("data")?.rows().orEmpty()
                                    later = next.obj("meta")
                                    paging = null
                                } catch (error: CancellationException) {
                                    throw error
                                } catch (error: Exception) {
                                    paging = NessiePagingState.Failed(
                                        error.refusal(session.proj("knowledge.couldNotLoadYourDocuments")),
                                    )
                                }
                            }
                        },
                    )
                }
            }
            read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            else -> NessieErrorState(
                session.proj("knowledge.couldNotLoadYourDocuments"),
                onRetry = actions::refresh,
            )
        }
    }
}

@Composable
private fun KnowledgeVirtualRow(session: PageSession, row: JSONObject) {
    NessieListRow(
        row.text("title").ifEmpty { session.proj("common.activity.untitled") },
        subtitle = projDetails(
            row.obj("home").text("spaceName"),
            session.copy.date(row.text("updatedAt")),
            DocsBadges.details(session, row),
        ).ifEmpty { null },
        leading = NessieRowLeading.Icon(NessieIconName.FileText, NessieTone.Info),
        accessory = DocsBadges.accessory(session, row) ?: NessieRowAccessory.Chevron,
        onClick = { session.open(rowAddress(row)) },
    )
}

/** Where the row's page lives, so that leaving a folder lands where the page is kept. */
private fun rowAddress(row: JSONObject): String {
    val home = row.obj("home")
    val spaceId = home.text("spaceId")
    if (spaceId.isEmpty()) return "/knowledge-base/pages/${segment(row.id)}"
    return DocsOwner.Space(spaceId).address(spaceId, home.rows("parentPath").map { it.id } + row.id)
}

@Composable
private fun KnowledgeAgentsPage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage("knowledge-agents", actions.version) {
        session.projObj("/api/v1/knowledge/root").rows("agentHomes")
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("knowledge.agents"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
    ) {
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("knowledge.agentsLoadError"),
                onRetry = actions::refresh,
            )
            else -> {
                val agents = read.value.orEmpty()
                NessieSection(title = session.proj("knowledge.agents")) {
                    if (agents.isEmpty()) {
                        NessieEmptyState(session.proj("knowledge.empty"), icon = NessieIconName.Bot)
                    } else {
                        agents.forEach { agent ->
                            NessieListRow(
                                agent.text("name"),
                                leading = NessieRowLeading.Icon(NessieIconName.Bot, NessieTone.Accent),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = {
                                    session.open("/knowledge-base/agents/${segment(agent.text("ownerAgentId"))}")
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}
