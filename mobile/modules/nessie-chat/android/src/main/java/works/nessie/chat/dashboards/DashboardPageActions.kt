package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** The page's edit mode and the sheet it has open. */
internal class DashboardPageState(
    val session: PageSession, val model: DashboardPageModel, private val scope: CoroutineScope,
) {
    val arrangement = DashboardArrangement(model)
    var follow by mutableStateOf(true)
    val draft = DashboardWidgetDraft(session)
    var showForm by mutableStateOf(false)
    var removing by mutableStateOf<DashboardWidget?>(null)
        private set
    var askingRemove by mutableStateOf(false)
    var renaming by mutableStateOf(false)
    var newTitle by mutableStateOf("")
    var showVersions by mutableStateOf(false)
    var confirmDelete by mutableStateOf(false)

    /** A reader who may only look is offered neither Edit nor Rename. */
    val canEdit: Boolean get() = !model.archived && model.detail?.viewerCanEdit == true

    fun beginEditing() {
        val detail = model.detail ?: return
        if (canEdit) arrangement.begin(detail)
    }

    fun openDesigner(replyId: String? = null) {
        scope.launch { model.designerPath(replyId)?.let(session::open) }
    }

    fun present(widget: DashboardWidget?) {
        draft.start(widget)
        showForm = true
    }

    fun askRemove(widget: DashboardWidget) {
        removing = widget
        askingRemove = true
    }

    fun menu(): List<List<NessieMenuItem>> {
        if (model.detail == null) return emptyList()
        val items = mutableListOf<NessieMenuItem>()
        val archived = model.archived
        if (!archived) {
            items += NessieMenuItem(session.dashboards("designer.title"), NessieIconName.Bot) { openDesigner() }
        }
        items += NessieMenuItem(session.dashboards("designer.follow"), isSelected = follow) { follow = !follow }
        items += NessieMenuItem(session.dashboards("versions"), NessieIconName.History) { showVersions = true }
        if (canEdit) {
            items += NessieMenuItem(session.dashboards("rename.label"), NessieIconName.Pencil) {
                newTitle = model.detail?.title.orEmpty()
                renaming = true
            }
        }
        if (arrangement.editing) {
            items += NessieMenuItem(
                session.dashboards("projects.dashboardDetail.addWidget"), NessieIconName.Plus,
            ) { present(null) }
            if (model.detail?.viewerCanDelete == true) {
                items += NessieMenuItem(
                    session.dashboards("delete.action"), NessieIconName.Trash, destructive = true,
                ) { confirmDelete = true }
            }
            items += NessieMenuItem(
                session.dashboards("projects.dashboardDetail.done"), NessieIconName.Check,
            ) { arrangement.finish() }
        } else if (canEdit) {
            items += NessieMenuItem(
                session.dashboards("projects.dashboardDetail.edit"), NessieIconName.Pencil,
            ) { beginEditing() }
        }
        return listOf(items)
    }

    fun save() {
        val definition = draft.definition() ?: return
        val widget = draft.widget
        draft.busy = true
        scope.launch {
            try {
                val saved = if (widget == null) model.addWidget(definition)
                else model.updateWidget(widget.id, definition)
                if (saved) showForm = false
            } finally {
                draft.busy = false
            }
        }
    }

    fun rename() {
        val title = newTitle.trim().take(120)
        scope.launch { if (model.rename(title)) renaming = false }
    }

    fun remove() {
        val widget = removing ?: return
        scope.launch { model.removeWidget(widget.id) }
    }

    fun delete() {
        val projectId = model.detail?.projectId ?: return
        scope.launch { if (model.delete()) session.open(projPath(projectId, "dashboards")) }
    }
}

/** Every sheet and question of the page. */
@Composable
internal fun DashboardPageSheets(state: DashboardPageState) {
    val session = state.session
    val model = state.model
    val draft = state.draft
    val adding = draft.widget == null
    val confirmForm = if (draft.kind == null) null else NessieSheetAction(
        if (adding) session.dashboards("addWidget") else session.dashboards("common.save"),
        enabled = draft.canSave, isLoading = draft.busy,
    ) { state.save() }

    NessieSheet(
        if (adding) session.dashboards("addWidget") else session.dashboards("projects.dashboardDetail.edit"),
        isPresented = state.showForm, onClose = { state.showForm = false }, size = NessieSheetSize.Large,
        confirm = confirmForm,
    ) {
        DashboardWidgetForm(
            session, draft,
            openDesigner = if (model.archived) null else {
                {
                    state.showForm = false
                    state.openDesigner()
                }
            },
            openApps = {
                state.showForm = false
                session.open("/admin/apps")
            },
        )
    }
    NessieSheet(
        session.dashboards("rename.label"), isPresented = state.renaming, onClose = { state.renaming = false },
        confirm = NessieSheetAction(
            session.dashboards("common.save"), enabled = state.newTitle.isNotBlank(),
        ) { state.rename() },
    ) {
        NessiePageMargin {
            NessieTextField(state.newTitle, { state.newTitle = it }, session.dashboards("title"))
        }
    }
    NessieSheet(
        session.dashboards("versions"), isPresented = state.showVersions, onClose = { state.showVersions = false },
        size = NessieSheetSize.Large,
    ) { DashboardVersionsList(session, model.path) }
    NessieConfirm(
        isPresented = state.askingRemove, title = session.dashboards("projects.checklist.remove"),
        confirmTitle = session.dashboards("projects.checklist.remove"),
        cancelTitle = session.dashboards("common.cancel"),
        onConfirm = { state.remove() }, onDismiss = { state.askingRemove = false },
        message = state.removing?.title,
    )
    NessieConfirm(
        isPresented = state.confirmDelete,
        title = session.dashboards("delete.title", "title" to model.detail?.title.orEmpty()),
        confirmTitle = session.dashboards("delete.action"), cancelTitle = session.dashboards("delete.cancel"),
        onConfirm = { state.delete() }, onDismiss = { state.confirmDelete = false },
        message = session.dashboards("delete.body"),
    )
}
