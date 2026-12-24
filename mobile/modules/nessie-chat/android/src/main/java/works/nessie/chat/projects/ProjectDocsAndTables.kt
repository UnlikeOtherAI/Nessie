package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class DocsSpaceData(
    val space: JSONObject?,
    val pages: List<JSONObject>,
    val activePage: JSONObject?,
)

@Composable
internal fun ProjectDocsPage(
    session: PageSession,
    projectId: String?,
    documentId: String?,
    folderId: String?,
    explicitSpaceId: String? = null,
    navTitle: String? = null,
) {
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }
    var showCreate by remember { mutableStateOf(false) }
    var newTitle by remember { mutableStateOf("") }
    var newBody by remember { mutableStateOf("") }
    var editingDoc by remember { mutableStateOf<JSONObject?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(Triple(projectId ?: explicitSpaceId, documentId, folderId), actions.version) {
        val space: JSONObject? = if (explicitSpaceId != null) {
            runCatching { session.projObj("/api/v1/knowledge/spaces/${segment(explicitSpaceId)}") }.getOrNull()
        } else if (projectId != null) {
            val spaces = runCatching { session.projRows("/api/v1/knowledge/spaces") }.getOrDefault(emptyList())
            spaces.firstOrNull { it.text("projectId") == projectId }
                ?: runCatching {
                    session.post("/api/v1/knowledge/projects/${segment(projectId)}/documents", JSONObject())
                }.getOrNull()
        } else {
            null
        }
        val pages = if (space != null && space.id.isNotEmpty()) {
            runCatching {
                session.projRows("/api/v1/knowledge/spaces/${segment(space.id)}/page-summaries")
            }.getOrDefault(emptyList())
        } else {
            emptyList()
        }
        val activePage = if (documentId != null) {
            runCatching { session.projObj("/api/v1/knowledge/pages/${segment(documentId)}") }.getOrNull()
        } else {
            null
        }
        DocsSpaceData(space, pages, activePage)
    }

    if (!read.accessLost) InboxLive(session, "docs:${projectId ?: explicitSpaceId}:$documentId", 60_000L, read.loading) { actions.refresh() }
    LaunchedEffect(read.value?.activePage?.id, read.value?.activePage?.optInt("revision", -1)) {
        read.value?.activePage?.let { editingDoc = it }
    }

    val title = navTitle ?: read.value?.space?.text("name")?.ifEmpty { null }
        ?: session.proj("navigation.tileLabels.docs")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                title,
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        floating = if (read.value?.space != null) {
            {
                NessieFAB(NessieIconName.Plus, session.proj("knowledge.newDocument"), onClick = {
                    newTitle = ""
                    newBody = ""
                    showCreate = true
                })
            }
        } else {
            null
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        if (projectId != null) {
            ProjectSectionTabs(session, projectId, ProjectTab.Docs)
        }
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.proj("search.title"))
        }
        if (projectId != null && folderId == null) {
            NessieSection {
                NessieListRow(
                    session.proj("tables.list.label"),
                    leading = NessieRowLeading.Icon(NessieIconName.Database, NessieTone.Accent),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("${projPath(projectId, "docs")}/tables") },
                )
            }
        }
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("knowledge.couldNotLoadTheseDocuments"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                val needle = query.trim().lowercase()
                val visible = data.pages.filter { page ->
                    val parent = page.text("parentPageId").ifEmpty { page.text("parentId") }
                    val folderMatch = if (folderId == null) {
                        parent.isEmpty() || needle.isNotEmpty()
                    } else {
                        parent == folderId
                    }
                    val searchMatch = needle.isEmpty() || page.text("title").lowercase().contains(needle)
                    folderMatch && searchMatch
                }
                NessieSection(title = title) {
                    if (visible.isEmpty()) {
                        NessieEmptyState(session.proj("knowledge.emptyList"), icon = NessieIconName.Document)
                    } else {
                        visible.forEach { page ->
                            val isFolder = page.text("kind") == "folder" || page.optBoolean("isFolder")
                            NessieListRow(
                                page.text("title").ifEmpty { session.proj("common.activity.untitled") },
                                subtitle = session.copy.date(page.text("updatedAt")).ifEmpty { null },
                                leading = NessieRowLeading.Icon(
                                    if (isFolder) NessieIconName.Folder else NessieIconName.FileText,
                                    if (isFolder) NessieTone.Accent else NessieTone.Info,
                                ),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = {
                                    if (isFolder) {
                                        val base = if (projectId != null) {
                                            projPath(projectId, "docs")
                                        } else {
                                            "/knowledge-base/spaces/${segment(explicitSpaceId.orEmpty())}"
                                        }
                                        session.open("$base/folder/${segment(page.id)}")
                                    } else {
                                        val err = session.proj("knowledge.couldNotLoadTheseDocuments")
                                        actions.submit("open-doc-${page.id}", err) {
                                            editingDoc = session.projObj("/api/v1/knowledge/pages/${segment(page.id)}")
                                        }
                                    }
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    val space = read.value?.space
    if (showCreate && space != null) {
        NessieSheet(
            title = session.proj("knowledge.newDocument"),
            isPresented = true,
            onClose = { showCreate = false },
            confirm = NessieSheetAction(
                title = session.proj("shell.create.title"),
                enabled = newTitle.trim().isNotEmpty() && actions.busy == null,
                isLoading = actions.busy == "create-doc",
            ) {
                val trimmed = newTitle.trim()
                actions.submit("create-doc", session.proj("common.forms.actionFailed")) {
                    val body = JSONObject().put("title", trimmed).put("body", newBody)
                    if (folderId != null) body.put("parentPageId", folderId)
                    session.exchange("/api/v1/knowledge/spaces/${segment(space.id)}/pages", "POST", body)
                    showCreate = false
                    toast = NessieToast(session.proj("boardSettings.saved"))
                    actions.refresh()
                }
            },
        ) {
            NessiePageMargin {
                NessieFormField(session.proj("taskDialog.title"), isRequired = true) {
                    NessieTextField(newTitle, { newTitle = it }, session.proj("taskDialog.titlePlaceholder"))
                }
            }
            NessiePageMargin {
                NessieFormField(session.proj("taskDescription.title")) {
                    NessieTextArea(newBody, { newBody = it }, session.proj("taskDescription.placeholder"))
                }
            }
        }
    }

    editingDoc?.let { page ->
        DocumentReaderSheet(
            session = session,
            page = page,
            onClose = { editingDoc = null },
            onSaved = {
                editingDoc = null
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
            },
        )
    }
}

@Composable
internal fun DocumentReaderSheet(
    session: PageSession,
    page: JSONObject,
    onClose: () -> Unit,
    onSaved: () -> Unit,
) {
    val actions = rememberActions()
    val pageRevision = page.optInt("revision", -1)
    var title by remember(page.id, pageRevision) { mutableStateOf(page.text("title")) }
    val initialBody = page.obj("latestVersion").text("body")
        .ifEmpty { page.obj("publishedVersion").text("body") }
        .ifEmpty { page.text("body") }
    var bodyText by remember(page.id, pageRevision) { mutableStateOf(initialBody) }
    var editing by remember(page.id) { mutableStateOf(false) }

    NessieSheet(
        title = title.ifEmpty { session.proj("navigation.tileLabels.docs") },
        subtitle = session.copy.date(page.text("updatedAt")).ifEmpty { null },
        isPresented = true,
        onClose = onClose,
        size = NessieSheetSize.Large,
        confirm = if (editing) {
            NessieSheetAction(
                title = session.proj("common.save"),
                enabled = title.trim().isNotEmpty() && actions.busy == null,
                isLoading = actions.busy == "save-doc",
            ) {
                actions.submit("save-doc", session.proj("common.forms.actionFailed")) {
                    val ifMatch = if (page.has("revision") && !page.isNull("revision")) {
                        "\"${page.optInt("revision", 0)}\""
                    } else null
                    session.exchange(
                        "/api/v1/knowledge/pages/${segment(page.id)}",
                        "PATCH",
                        JSONObject().put("title", title.trim()).put("body", bodyText),
                        ifMatch = ifMatch,
                    )
                    onSaved()
                }
            }
        } else {
            null
        },
    ) {
        actions.error?.let {
            NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) }
        }
        if (editing) {
            NessiePageMargin {
                NessieFormField(session.proj("taskDialog.title"), isRequired = true) {
                    NessieTextField(title, { title = it }, session.proj("taskDialog.titlePlaceholder"))
                }
            }
            NessiePageMargin {
                NessieFormField(session.proj("taskDescription.title")) {
                    NessieTextArea(
                        bodyText,
                        { bodyText = it },
                        session.proj("taskDescription.placeholder"),
                        minLines = 6,
                    )
                }
            }
        } else {
            val summary = page.text("summary")
            if (summary.isNotEmpty()) {
                NessiePageMargin { NessieNotice(summary, tone = NessieTone.Info) }
            }
            if (bodyText.isEmpty()) {
                NessieEmptyState(session.proj("knowledge.empty"), icon = NessieIconName.FileText)
            } else {
                NessiePageMargin {
                    NessieCard {
                        NessieText(bodyText, role = NessieTextRole.Body)
                    }
                }
            }
            if (!page.optBoolean("publishedReadOnly")) {
                NessiePageMargin {
                    NessieButton(
                        session.proj("knowledge.edit"),
                        onClick = { editing = true },
                        variant = NessieButtonVariant.Secondary,
                        fullWidth = true,
                    )
                }
            }
        }
    }
}

private data class TablesData(
    val tables: List<JSONObject>,
    val activeTable: JSONObject?,
    val columns: List<JSONObject>,
    val rows: List<JSONObject>,
)

@Composable
internal fun ProjectTablesPage(
    session: PageSession,
    projectId: String?,
    tableId: String?,
    deleted: Boolean,
) {
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }
    var showCreate by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(Triple(projectId, tableId, deleted), actions.version) {
        if (tableId != null) {
            val seg = segment(tableId)
            val raw = session.projObj("/api/v1/tables/$seg")
            val table = raw.optJSONObject("table") ?: raw
            val cols = raw.rows("columns").ifEmpty { table.rows("columns") }
            val tableKey = table.text("key").ifEmpty { tableId }
            val queryBody = JSONObject()
                .put("version", "0")
                .put("mode", "records")
                .put("from", tableKey)
                .put("take", 50)
            val queryResp = session.exchange("/api/v1/tables/$seg/query", "POST", queryBody).obj("data")
            val rows = queryResp.rows("rows")
            TablesData(emptyList(), table, cols, rows)
        } else {
            val endpoint = when {
                deleted -> "/api/v1/tables/bin"
                projectId != null -> "/api/v1/tables?projectId=${segment(projectId)}"
                else -> "/api/v1/tables"
            }
            val list = session.projRows(endpoint)
            TablesData(list, null, emptyList(), emptyList())
        }
    }

    if (!read.accessLost) InboxLive(session, "tables:$projectId:$tableId:$deleted", 60_000L, read.loading) { actions.refresh() }
    val navTitle = read.value?.activeTable?.text("name")?.ifEmpty { null }
        ?: if (deleted) session.proj("tables.bin.title") else session.proj("tables.list.label")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(navTitle, leading = NessieBarLeading.Back { session.emit("back") })
        },
        floating = if (tableId == null && !deleted) {
            {
                NessieFAB(NessieIconName.Plus, session.proj("tables.actions.newTable"), onClick = {
                    newName = ""
                    showCreate = true
                })
            }
        } else {
            null
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        if (projectId != null) {
            ProjectSectionTabs(session, projectId, ProjectTab.Docs)
        }
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.proj("search.title"))
        }
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("tables.failed.title"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                val needle = query.trim().lowercase()
                if (data.activeTable != null) {
                    val desc = data.activeTable.text("description")
                    NessiePageHeader(data.activeTable.text("name"), subtitle = desc.ifEmpty { null })
                    val visibleRows = if (needle.isEmpty()) data.rows else data.rows.filter { row ->
                        row.toString().lowercase().contains(needle)
                    }
                    if (visibleRows.isEmpty()) {
                        NessieEmptyState(session.proj("tables.list.noMatch"), icon = NessieIconName.Database)
                    } else {
                        NessieSection {
                            visibleRows.forEach { row ->
                                val cells = row.obj("cells")
                                val values = data.columns.take(4).mapNotNull { col ->
                                    val v = cells.opt(col.id)?.toString().orEmpty()
                                        .ifEmpty { cells.opt(col.text("slug"))?.toString().orEmpty() }
                                    if (v.isEmpty() || v == "null") null else "${col.text("name")}: $v"
                                }
                                val primary = values.firstOrNull() ?: row.id
                                val rest = values.drop(1).joinToString(" · ")
                                NessieListRow(primary, subtitle = rest.ifEmpty { null })
                            }
                        }
                    }
                } else {
                    val visible = if (needle.isEmpty()) data.tables else data.tables.filter {
                        it.text("name").lowercase().contains(needle)
                    }
                    NessieSection(title = navTitle) {
                        if (visible.isEmpty()) {
                            NessieEmptyState(
                                session.proj(if (deleted) "tables.bin.nothing" else "tables.projectEmpty.body"),
                                icon = NessieIconName.Database,
                            )
                        } else {
                            visible.forEach { tbl ->
                                val count = tbl.optInt("rowCount")
                                NessieListRow(
                                    tbl.text("name"),
                                    subtitle = session.projCount("tables.list.rowCount", count),
                                    leading = NessieRowLeading.Icon(NessieIconName.Database, NessieTone.Accent),
                                    accessory = if (deleted) null else NessieRowAccessory.Chevron,
                                    onClick = if (deleted) null else ({
                                        val base = if (projectId != null) {
                                            "${projPath(projectId, "docs")}/tables"
                                        } else {
                                            "/knowledge-base/tables"
                                        }
                                        session.open("$base/${segment(tbl.id)}")
                                    }),
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    NessieSheet(
        title = session.proj("tables.actions.newTable"),
        isPresented = showCreate,
        onClose = { showCreate = false },
        confirm = NessieSheetAction(
            title = session.proj("shell.create.title"),
            enabled = newName.trim().isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "create-table",
        ) {
            val trimmed = newName.trim()
            actions.submit("create-table", session.proj("tables.failed.title")) {
                val body = JSONObject().put("name", trimmed)
                if (projectId != null) body.put("projectId", projectId)
                val created = session.post("/api/v1/tables", body)
                showCreate = false
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
                if (created.id.isNotEmpty()) {
                    val base = if (projectId != null) {
                        "${projPath(projectId, "docs")}/tables"
                    } else {
                        "/knowledge-base/tables"
                    }
                    session.open("$base/${segment(created.id)}")
                }
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.proj("createDialog.name"), isRequired = true) {
                NessieTextField(newName, { newName = it }, session.proj("tables.newTable.namePlaceholder"))
            }
        }
    }
}
