package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** What one read of the list answered. */
internal sealed class TablesListLoad {
    /** Tables is off for this deployment. */
    object Off : TablesListLoad()
    data class Shown(val state: TablesListState) : TablesListLoad()
}

/** What the Tables list shows between reads. */
internal data class TablesListState(
    val tables: List<TableItem>,
    val database: TableDatabase,
    /** Present for organisation owners and admins only. */
    val failureCode: TableDatabaseFailure?,
    val limits: TableLimits,
    /** The bin holds a deleted table. */
    val hasDeleted: Boolean,
) {
    /** The database is still being made, and the first table with it. */
    val isGettingReady: Boolean get() = database == TableDatabase.CREATING
}

/** A project's list is the explicit filter its Docs asks for; the team's is every table the reader may use. */
private fun scoped(state: TablesListState, projectId: String?): List<TableItem> =
    if (projectId == null) state.tables else state.tables.filter { it.projectId == projectId }

/** Above this many tables the list gets a field that finds one by name. */
private const val SEARCH_FROM = 8

/** `…/tables` (the team's) and `/projects/:projectId/docs/tables` (a project's): the tables, the
 * states around the team's database, and the first table's creation. Listing never creates a
 * database; creating the first table does. */
@Composable
internal fun TablesListPage(
    session: PageSession, projectId: String?, importLink: TableImportLink? = null, opensCreate: Boolean = false,
) {
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }
    var showCreate by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var newDescription by remember { mutableStateOf("") }
    var newAudience by remember { mutableStateOf<TableAudience>(TableAudience.Team) }
    var choices by remember { mutableStateOf(TableAudienceChoices()) }
    var preparing by remember { mutableStateOf(false) }
    var createUnavailable by remember { mutableStateOf(false) }
    var importer by remember { mutableStateOf(TableImportModel(session)) }
    var showImport by remember { mutableStateOf(false) }
    /** The address asked for the import; it opens once, when the list has been read. */
    var importAsked by remember { mutableStateOf(importLink != null) }

    val (read, problem) = tablesRead(session, "tables-list" to projectId, actions.version) {
        // Tables is off for this deployment until `features.tables` says otherwise.
        if (!session.tablesEnabled()) return@tablesRead TablesListLoad.Off
        val list = session.tablesList(projectId)
        val bin = session.tableBin()
        TablesListLoad.Shown(
            TablesListState(
                tables = list.tables, database = list.database, failureCode = list.failureCode,
                limits = list.limits, hasDeleted = bin.deletedTables.isNotEmpty(),
            ),
        )
    }

    // While the team's database is being made the list is read again every two seconds.
    val shown = read.value as? TablesListLoad.Shown
    LaunchedEffect(shown?.state?.database, actions.version) {
        if (shown?.state?.isGettingReady == true) {
            delay(2_000)
            actions.refresh()
        }
    }

    val scoped = shown?.state?.let { scoped(it, projectId) } ?: emptyList()
    val creating = actions.busy == "create-table"
    // Before the first table the empty screen's own buttons are the only way in.
    val fab = shown != null && !preparing && !createUnavailable && scoped.isNotEmpty()

    fun openCreate() {
        actions.clearError()
        newName = ""
        newDescription = ""
        newAudience = choices.initialAudience(projectId)
        showCreate = true
    }

    fun openImport() {
        val limit = shown?.state?.limits?.maxRows ?: TableLimits.SHIPPED.maxRows
        importer = TableImportModel(session, projectId = projectId, maxRows = limit)
        showImport = true
    }

    // Documents' "New table" arrives asking for the sheet; it opens once.
    var createAsked by remember { mutableStateOf(opensCreate) }
    LaunchedEffect(createAsked, shown != null) {
        if (!createAsked || shown == null) return@LaunchedEffect
        openCreate()
        createAsked = false
    }

    LaunchedEffect(importAsked, shown != null) {
        if (!importAsked || shown == null) return@LaunchedEffect
        openImport()
        importLink?.let { importer.resume(it) }
        importAsked = false
    }

    LaunchedEffect(showCreate) {
        if (!showCreate) return@LaunchedEffect
        choices = session.tableAudienceChoices()
        // A guest has their projects and not the team.
        if (choices.isGuest && newAudience == TableAudience.Team) newAudience = choices.initialAudience(projectId)
    }

    fun create() {
        actions.submitRecovering("create-table", { error ->
            // The database could not be made: the list says so in its own words.
            if (TableRefusalRead.of(error).code?.isUnavailable == true) {
                createUnavailable = true
                actions.refresh()
            }
            session.tablesFailure(error)
        }) {
            preparing = false
            val made = session.createTable(
                newName.trim(), newDescription.trim().ifEmpty { null },
                (newAudience as? TableAudience.Project)?.id, tableStarterColumns(session),
            ) { preparing = true }
            preparing = false
            createUnavailable = false
            showCreate = false
            session.open(TablesAddress.table(made.table.id, projectId))
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(session.tables("title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
        floating = if (fab) {
            { NessieFAB(NessieIconName.Plus, session.tables("actions.newTable"), onClick = ::openCreate) }
        } else null,
        onRefresh = { actions.refresh() },
    ) {
        if (projectId != null) ProjectSectionTabs(session, projectId, ProjectTab.Docs)
        val load = read.value
        val failure = problem
        when {
            load is TablesListLoad.Shown -> {
                // A read or a change that failed under what is still shown says so, a row among the rest.
                if (failure != null) {
                    NessieErrorState(failure, layout = NessieStateLayout.Inline, onRetry = actions::refresh)
                }
                val refusal = actions.error
                if (refusal != null) NessieErrorState(refusal, layout = NessieStateLayout.Inline)
                val retry: () -> Unit = if (newName.isBlank()) ::openCreate else ::create
                if (scoped.isNotEmpty()) {
                    NessiePageMargin {
                        NessieButton(
                            session.tables("actions.import"), onClick = ::openImport, icon = NessieIconName.Upload,
                        )
                    }
                }
                tablesListBody(
                    session = session, state = load.state, projectId = projectId, scoped = scoped, query = query,
                    setQuery = { query = it }, preparing = preparing, createUnavailable = createUnavailable,
                    creating = creating, openCreate = ::openCreate, create = retry, openImport = ::openImport,
                )
            }
            load is TablesListLoad.Off ->
                NessieErrorState(session.tables("refusals.not_available"), onRetry = actions::refresh)
            problem != null -> NessieErrorState(problem, onRetry = actions::refresh)
            else -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        }
    }

    TableImportSheet(session, importer, showImport, onClose = { showImport = false }) { id ->
        showImport = false
        actions.refresh()
        session.open(TablesAddress.table(id, projectId))
    }
    // The New table sheet closes by itself once the database it asked for is being made.
    NessieSheet(
        title = session.tables("newTable.title"),
        isPresented = showCreate && !preparing,
        onClose = { showCreate = false },
        confirm = NessieSheetAction(
            title = session.tables("newTable.create"),
            enabled = newName.trim().isNotEmpty() && newAudience != TableAudience.Project("") &&
                actions.busy == null,
            isLoading = creating,
        ) { create() },
    ) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        TableStack {
            TableIdentityFields(
                session, newName, { newName = it }, newDescription, { newDescription = it },
                newAudience, { newAudience = it }, choices,
            )
        }
    }
}

/** The three columns a new table starts with, named in the person's language. */
private fun tableStarterColumns(session: PageSession): JSONArray = JSONArray()
    .put(JSONObject().put("kind", "text").put("name", session.tables("starter.name")))
    .put(
        JSONObject().put("kind", "text").put("name", session.tables("starter.notes"))
            .put("options", JSONObject().put("format", "multiline")),
    )
    .put(JSONObject().put("kind", "boolean").put("name", session.tables("starter.done")))

@Composable
private fun tablesListBody(
    session: PageSession,
    state: TablesListState,
    projectId: String?,
    scoped: List<TableItem>,
    query: String,
    setQuery: (String) -> Unit,
    preparing: Boolean,
    createUnavailable: Boolean,
    creating: Boolean,
    openCreate: () -> Unit,
    create: () -> Unit,
    openImport: () -> Unit,
) {
    when {
        state.isGettingReady || preparing -> NessieEmptyState(
            session.tables("preparing.title"), message = session.tables("preparing.body"),
            icon = NessieIconName.Database,
        )
        createUnavailable -> tablesCreateFailed(session, state, creating, openCreate, create)
        scoped.isEmpty() -> tablesEmpty(session, state, projectId, creating, openCreate, openImport)
        else -> {
            if (scoped.size > SEARCH_FROM) {
                NessieSearchField(query, setQuery, placeholder = session.tables("list.search"))
            }
            val needle = query.trim().lowercase()
            val matching = if (needle.isEmpty()) scoped else scoped.filter { it.name.lowercase().contains(needle) }
            if (matching.isEmpty()) {
                NessieEmptyState(session.tables("list.noMatch"), icon = NessieIconName.Database)
            } else {
                NessieSection {
                    matching.forEach { table ->
                        NessieListRow(
                            table.name,
                            subtitle = tablesRowSubtitle(session, table, projectId),
                            leading = NessieRowLeading.Icon(NessieIconName.Database, NessieTone.Info),
                            accessory = NessieRowAccessory.Chevron,
                            subtitleLines = 3,
                            onClick = { session.open(TablesAddress.table(table.id, projectId)) },
                        )
                    }
                }
            }
            // Recently deleted is the team's, wherever it is opened from.
            if (state.hasDeleted) {
                NessieSection {
                    NessieListRow(
                        session.tables("list.recentlyDeleted"),
                        leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Neutral),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open(TablesAddress.DELETED) },
                    )
                }
            }
        }
    }
}

/** The description when there is one, then how many rows, who can use it outside a project, and who
 * changed it last. */
private fun tablesRowSubtitle(session: PageSession, table: TableItem, projectId: String?): String {
    val audience = when {
        projectId != null -> null
        table.projectId == null -> session.tables("list.wholeTeam")
        else -> table.project?.name ?: session.tables("list.aProject")
    }
    val rows = session.tablesCount("list.rowCount", table.rowCount, "formatted" to session.tableCount(table.rowCount))
    val changed = session.tables(
        "list.changedBy",
        "name" to session.tablesActorName(table.updatedBy), "when" to session.copy.date(table.updatedAt),
    )
    return projDetails(table.description, rows, audience.orEmpty(), changed)
}

/** What a person sees with no table to open. */
@Composable
private fun tablesEmpty(
    session: PageSession, state: TablesListState, projectId: String?, creating: Boolean, openCreate: () -> Unit,
    openImport: () -> Unit,
) {
    if (projectId != null) {
        // A project's Tables with none in it: one line, and the way to make the first.
        NessieEmptyState(session.tables("projectEmpty.body"), icon = NessieIconName.Database) {
            NessieButton(
                session.tables("projectEmpty.create"), onClick = openCreate, variant = NessieButtonVariant.Primary,
                isLoading = creating,
            )
            NessieButton(session.tables("actions.import"), onClick = openImport)
        }
        return
    }
    // The team has no tables: what one is, and the way to start.
    NessieEmptyState(
        session.tables("firstTime.title"), message = session.tables("firstTime.body"), icon = NessieIconName.Database,
    ) {
        NessieButton(
            session.tables("firstTime.empty"), onClick = openCreate, variant = NessieButtonVariant.Primary,
            isLoading = creating,
        )
        NessieButton(session.tables("firstTime.import"), onClick = openImport)
        if (state.hasDeleted) {
            NessieLink(session.tables("list.recentlyDeleted"), onClick = { session.open(TablesAddress.DELETED) })
        }
    }
    NessieSection(title = session.tables("firstTime.canDoTitle")) {
        listOf("filter", "agents", "export").forEach { item ->
            NessieListRow(
                session.tables("firstTime.canDo.$item"),
                leading = NessieRowLeading.Icon(NessieIconName.Check, NessieTone.Success),
                titleLines = 3,
            )
        }
    }
}

/** The database could not be made. Nothing was lost; the code is for whoever runs this Nessie. */
@Composable
private fun tablesCreateFailed(
    session: PageSession, state: TablesListState, creating: Boolean, openCreate: () -> Unit, create: () -> Unit,
) {
    NessieEmptyState(
        session.tables("failed.title"), message = session.tables("failed.body"), icon = NessieIconName.Database,
    ) {
        NessieButton(
            session.tables("failed.retry"), onClick = create, variant = NessieButtonVariant.Primary,
            isLoading = creating,
        )
        state.failureCode?.let { code ->
            NessieText(session.tables("failed.operator", "code" to code.wire), role = NessieTextRole.Footnote,
                color = NessieColorRole.InkSubtle)
        }
    }
}
