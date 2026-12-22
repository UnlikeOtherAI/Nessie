package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ProjectsMenuPage(session: PageSession) {
    val actions = rememberActions()
    var showArchived by remember { mutableStateOf(false) }
    var showCreate by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var newVisibility by remember { mutableStateOf("public") }
    var createError by remember { mutableStateOf<String?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(session.route.owner, actions.version) {
        session.projRows("/api/v1/tasks/projects")
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("shell.navigation.projects"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        NessieSection {
            NessieListRow(
                session.proj("shell.projects.browseAll"),
                leading = NessieRowLeading.Icon(NessieIconName.Folder, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/projects/directory") },
            )
            NessieListRow(
                session.proj("shell.projects.newProject"),
                leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                onClick = {
                    newName = ""
                    newVisibility = "public"
                    createError = null
                    showCreate = true
                },
            )
        }
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("directory.error"),
                onRetry = actions::refresh,
            )
            else -> {
                val projects = read.value.orEmpty()
                val active = projects.filter { it.text("archivedAt").isEmpty() }
                val archived = projects.filter { it.text("archivedAt").isNotEmpty() }
                if (active.isEmpty() && archived.isEmpty()) {
                    NessieEmptyState(session.proj("shell.projects.empty"), icon = NessieIconName.Folder)
                }
                if (active.isNotEmpty()) {
                    NessieSection {
                        active.forEach { project ->
                            val isProtected = project.text("visibility") == "protected"
                            ProjectSharedRow(
                                session,
                                project.text("name"),
                                subtitle = project.text("description").ifEmpty { null },
                                teams = project.rows("sharedTeams"),
                                leading = NessieRowLeading.Icon(
                                    if (isProtected) NessieIconName.Lock else NessieIconName.Folder,
                                    NessieTone.Accent,
                                ),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { session.open(projPath(project.id)) },
                            )
                        }
                    }
                }
                if (archived.isNotEmpty()) {
                    NessieSection {
                        NessieDisclosure(
                            session.proj("shell.projects.archived"),
                            isExpanded = showArchived,
                            onToggle = { showArchived = it },
                            detail = archived.size.toString(),
                        ) {
                            archived.forEach { project ->
                                NessieListRow(
                                    project.text("name"),
                                    leading = NessieRowLeading.Icon(NessieIconName.Archive),
                                    accessory = NessieRowAccessory.Chevron,
                                    onClick = { session.open(projPath(project.id)) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    NessieSheet(
        title = session.proj("createDialog.title"),
        isPresented = showCreate,
        onClose = { showCreate = false },
        confirm = NessieSheetAction(
            title = session.proj("createDialog.create"),
            enabled = newName.trim().isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "create-project",
        ) {
            val trimmed = newName.trim()
            if (trimmed.isEmpty()) {
                createError = session.proj("createDialog.nameRequired")
                return@NessieSheetAction
            }
            actions.submit("create-project", session.proj("createDialog.error")) {
                val created = session.post(
                    "/api/v1/tasks/projects",
                    JSONObject().put("name", trimmed).put("visibility", newVisibility),
                )
                showCreate = false
                actions.refresh()
                val createdId = created.id.ifEmpty { created.obj("project").id }
                if (createdId.isNotEmpty()) session.open(projPath(createdId))
                else toast = NessieToast(session.proj("boardSettings.saved"))
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(
                session.proj("createDialog.name"),
                isRequired = true,
                error = createError ?: actions.error,
            ) {
                NessieTextField(
                    newName,
                    { newName = it; createError = null },
                    session.proj("createDialog.namePlaceholder"),
                )
            }
        }
        NessiePageMargin {
            NessieFormField(session.proj("createDialog.visibility")) {
                NessieSegmentedControl(
                    session.proj("createDialog.visibility"),
                    newVisibility,
                    { newVisibility = it },
                    listOf(
                        NessieOption("public", session.proj("createDialog.public")),
                        NessieOption("protected", session.proj("createDialog.protected")),
                    ),
                )
            }
        }
    }
}

private data class DirectorySnapshot(
    val entries: List<JSONObject>,
    val nextCursor: String?,
    val sharedBoards: List<JSONObject>,
)

@Composable
internal fun ProjectsDirectoryPage(session: PageSession) {
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }
    var extraEntries by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var nextCursor by remember { mutableStateOf<String?>(null) }
    var loadingMore by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    val read = readPage(session.route.owner, actions.version) {
        val dirResp = session.page("/api/v1/tasks/projects/directory?limit=40")
        val entries = dirResp.rows("data")
        val cursor = dirResp.obj("meta").text("nextCursor").ifEmpty { null }
        val shared = runCatching { session.projRows("/api/v1/tasks/shared-boards") }.getOrDefault(emptyList())
        extraEntries = emptyList()
        nextCursor = cursor
        DirectorySnapshot(entries, cursor, shared)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("directory.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
    ) {
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.proj("search.title"))
        }
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("directory.error"),
                onRetry = actions::refresh,
            )
            else -> {
                val snap = read.value ?: return@NessieScreen
                val needle = query.trim().lowercase()
                val all = snap.entries + extraEntries
                val filtered = if (needle.isEmpty()) all else all.filter { entry ->
                    val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
                    project.text("name").lowercase().contains(needle)
                        || project.text("description").lowercase().contains(needle)
                }
                if (snap.sharedBoards.isNotEmpty() && needle.isEmpty()) {
                    NessieSection(title = session.proj("boardSharing.received")) {
                        snap.sharedBoards.forEach { share ->
                            val access = share.text("access")
                            ProjectSharedRow(
                                session,
                                share.text("boardName").ifEmpty { session.projBoardName(share) },
                                subtitle = share.text("projectName").ifEmpty { null },
                                teams = listOfNotNull(share.optJSONObject("sourceTeam")),
                                direction = SharedTeamDirection.From,
                                leading = NessieRowLeading.Icon(NessieIconName.Columns, NessieTone.Info),
                                accessory = NessieRowAccessory.Pill(
                                    session.projShareAccessLabel(access),
                                    if (access == "edit") NessieTone.Info else NessieTone.Neutral,
                                ),
                                onClick = {
                                    val sid = share.text("shareId").ifEmpty { share.id }
                                    session.open("/projects/shared-boards/${segment(sid)}")
                                },
                            )
                        }
                    }
                }
                NessieSection(title = session.proj("directory.title")) {
                    if (filtered.isEmpty()) {
                        NessieEmptyState(session.proj("directory.empty"), icon = NessieIconName.Folder)
                    } else {
                        filtered.forEach { entry ->
                            val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
                            val access = entry.text("access")
                            val archived = project.text("archivedAt").isNotEmpty()
                            val isProtected = project.text("visibility") == "protected"
                            val detail = projDetails(
                                project.text("description"),
                                if (archived) session.proj("shell.projects.archived") else "",
                            )
                            ProjectSharedRow(
                                session,
                                project.text("name"),
                                subtitle = detail.ifEmpty { null },
                                teams = project.rows("sharedTeams"),
                                leading = NessieRowLeading.Icon(
                                    if (archived) NessieIconName.Archive
                                    else if (isProtected) NessieIconName.Lock
                                    else NessieIconName.Folder,
                                    if (archived) NessieTone.Neutral else NessieTone.Accent,
                                ),
                                accessory = if (access == "locked") {
                                    NessieRowAccessory.Pill(session.proj("createDialog.protected"), NessieTone.Warning)
                                } else {
                                    NessieRowAccessory.Chevron
                                },
                                onClick = { session.open(projPath(project.id)) },
                            )
                        }
                    }
                }
                val cursor = nextCursor
                if (cursor != null && needle.isEmpty()) {
                    NessieLoadMore(
                        state = if (loadingMore) NessiePagingState.Loading else NessiePagingState.More,
                        onClick = {
                            if (loadingMore) return@NessieLoadMore
                            loadingMore = true
                            scope.launch {
                                runCatching {
                                    val more = session.page(
                                        "/api/v1/tasks/projects/directory?limit=40&cursor=${segment(cursor)}",
                                    )
                                    extraEntries = extraEntries + more.rows("data")
                                    nextCursor = more.obj("meta").text("nextCursor").ifEmpty { null }
                                }
                                loadingMore = false
                            }
                        },
                    )
                }
            }
        }
    }
}
