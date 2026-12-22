package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun KnowledgeBaseNativePage(session: PageSession) {
    val parts = session.uri.pathSegments
    val sub = parts.getOrNull(1).orEmpty()
    when (sub) {
        "latest" -> KnowledgeVirtualListPage(
            session = session,
            title = session.proj("knowledge.latest"),
            endpoint = "/api/v1/knowledge/latest",
            emptyKey = "knowledge.emptyLatest",
        )
        "shared-with-me" -> KnowledgeVirtualListPage(
            session = session,
            title = session.proj("knowledge.sharedWithMe"),
            endpoint = "/api/v1/knowledge/shared-with-me",
            emptyKey = "knowledge.emptyShared",
        )
        "agents" -> if (parts.size >= 3) {
            ProjectDocsPage(
                session = session,
                projectId = null,
                documentId = null,
                folderId = null,
                explicitSpaceId = parts[2],
                navTitle = session.proj("knowledge.agents"),
            )
        } else {
            KnowledgeAgentsPage(session)
        }
        "spaces" -> {
            val spaceId = parts.getOrNull(2).orEmpty()
            val itemId = if (parts.size >= 5 && parts[3] == "items") parts.last() else null
            ProjectDocsPage(
                session = session,
                projectId = null,
                documentId = itemId,
                folderId = null,
                explicitSpaceId = spaceId,
            )
        }
        "tables" -> {
            val second = parts.getOrNull(2)
            val deleted = second == "deleted"
            val tableId = if (second != null && second != "deleted" && second != "import") second else null
            ProjectTablesPage(session, projectId = null, tableId = tableId, deleted = deleted)
        }
        "views" -> ProjectTablesPage(session, projectId = null, tableId = null, deleted = false)
        else -> KnowledgeHomePage(session)
    }
}

@Composable
private fun KnowledgeHomePage(session: PageSession) {
    val actions = rememberActions()
    var showCreate by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(session.route.owner, actions.version) {
        session.projRows("/api/v1/knowledge/spaces?includePersonal=true")
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("navigation.tileLabels.docs"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        floating = {
            NessieFAB(NessieIconName.Plus, session.proj("shell.create.title"), onClick = {
                newName = ""
                showCreate = true
            })
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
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
            NessieListRow(
                session.proj("knowledge.agents"),
                leading = NessieRowLeading.Icon(NessieIconName.Bot, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/knowledge-base/agents") },
            )
            NessieListRow(
                session.proj("tables.list.label"),
                leading = NessieRowLeading.Icon(NessieIconName.Database, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/knowledge-base/tables") },
            )
        }
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("knowledge.couldNotLoadYourDocumentSpaces"),
                onRetry = actions::refresh,
            )
            else -> {
                val spaces = read.value.orEmpty()
                NessieSection(title = session.proj("navigation.tileLabels.docs")) {
                    if (spaces.isEmpty()) {
                        NessieEmptyState(session.proj("knowledge.empty"), icon = NessieIconName.Folder)
                    } else {
                        spaces.forEach { space ->
                            NessieListRow(
                                space.text("name"),
                                subtitle = space.text("description").ifEmpty { null },
                                leading = NessieRowLeading.Icon(NessieIconName.Folder, NessieTone.Accent),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { session.open("/knowledge-base/spaces/${segment(space.id)}") },
                            )
                        }
                    }
                }
            }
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
                val created = session.post("/api/v1/knowledge/spaces", JSONObject().put("name", trimmed))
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
    }
}

@Composable
private fun KnowledgeVirtualListPage(
    session: PageSession,
    title: String,
    endpoint: String,
    emptyKey: String,
) {
    val actions = rememberActions()
    var openPage by remember { mutableStateOf<JSONObject?>(null) }
    val read = readPage(endpoint, actions.version) { session.projRows(endpoint) }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = { actions.refresh() },
    ) {
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("knowledge.couldNotLoadYourDocuments"),
                onRetry = actions::refresh,
            )
            else -> {
                val rows = read.value.orEmpty()
                NessieSection(title = title) {
                    if (rows.isEmpty()) {
                        NessieEmptyState(session.proj(emptyKey), icon = NessieIconName.Document)
                    } else {
                        val loadErr = session.proj("knowledge.couldNotLoadYourDocuments")
                        rows.forEach { row ->
                            val pageId = row.text("pageId").ifEmpty { row.id }
                            NessieListRow(
                                row.text("title").ifEmpty { session.proj("common.activity.untitled") },
                                subtitle = projDetails(
                                    row.text("spaceName"),
                                    session.copy.date(row.text("updatedAt")),
                                ).ifEmpty { null },
                                leading = NessieRowLeading.Icon(NessieIconName.FileText, NessieTone.Info),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = {
                                    actions.submit("open-$pageId", loadErr) {
                                        openPage = session.projObj("/api/v1/knowledge/pages/${segment(pageId)}")
                                    }
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    openPage?.let { doc ->
        DocumentReaderSheet(
            session = session,
            page = doc,
            onClose = { openPage = null },
            onSaved = {
                openPage = null
                actions.refresh()
            },
        )
    }
}

@Composable
private fun KnowledgeAgentsPage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage("knowledge-agents", actions.version) {
        val root = session.projObj("/api/v1/knowledge/root")
        root.rows("agents").ifEmpty { root.rows("agentSpaces") }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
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
                            val sid = agent.text("spaceId").ifEmpty { agent.id }
                            NessieListRow(
                                agent.text("name"),
                                leading = NessieRowLeading.Icon(NessieIconName.Bot, NessieTone.Accent),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { session.open("/knowledge-base/spaces/${segment(sid)}") },
                            )
                        }
                    }
                }
            }
        }
    }
}
