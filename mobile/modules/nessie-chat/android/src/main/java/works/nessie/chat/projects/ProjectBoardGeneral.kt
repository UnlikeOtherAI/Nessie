package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Trim first, then use UTF-16 length like the board API. */
internal enum class BoardNameRule(private val limit: Int, private val missing: String) {
    Board(120, "boardSettings.nameRequired"),
    Column(80, "boardSettings.columnNameRequired");

    fun errorKey(name: String, required: Boolean = true): String? = when {
        required && name.isBlank() -> missing
        name.trim().length > limit -> "boardSettings.nameLimit"
        else -> null
    }

    fun error(session: PageSession, name: String, required: Boolean = true): String? =
        errorKey(name, required)?.let { session.proj(it, "limit" to limit) }
}

/** The board's name, its icon and whether it opens first; below them, what removes it. */
@Composable
internal fun BoardGeneralTab(settings: BoardSettings, loaded: BoardSettingsBoard) {
    val session = settings.session
    val board = loaded.board
    if (!loaded.canModify) {
        NessieSection(
            title = session.proj("boardSettings.general"),
            footer = session.proj("boardSettings.readOnlyGeneralDescription"),
        ) {
            NessieListRow(
                session.projBoardName(board),
                subtitle = session.proj("boardSettings.isDefault").takeIf { board.optBoolean("isDefault") },
            )
        }
        return
    }
    var name by remember(board.text("name")) { mutableStateOf(board.text("name")) }
    val nameError = BoardNameRule.Board.error(session, name)
    var icon by remember(board.text("iconEmoji")) { mutableStateOf(board.text("iconEmoji")) }
    val update = { body: JSONObject ->
        settings.change("boardSettings.saveError") { session.exchange(settings.boardPath, "PATCH", body) }
    }
    NessiePageMargin {
        NessieFormField(
            session.proj("boardSettings.boardName"),
            isRequired = true,
            error = nameError,
        ) {
            NessieTextField(name, { name = it }, session.proj("boardSettings.boardName"), hasError = nameError != null)
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("boardSettings.icon"), help = session.proj("boards.create.iconHelp")) {
            NessieTextField(icon, { icon = it }, session.proj("boardIcon.choose"))
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("common.save"),
            onClick = {
                val emoji: Any = icon.trim().ifEmpty { JSONObject.NULL }
                update(JSONObject().put("name", name.trim()).put("iconEmoji", emoji))
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = settings.busy,
            enabled = nameError == null,
        )
    }
    if (board.optBoolean("isDefault")) {
        NessiePageMargin { NessieNotice(session.proj("boardSettings.isDefault")) }
    } else if (!loaded.managed) {
        NessiePageMargin {
            NessieButton(
                session.proj("boardSettings.makeDefault"),
                onClick = { update(JSONObject().put("isDefault", true)) },
                variant = NessieButtonVariant.Secondary,
                fullWidth = true,
                enabled = !settings.busy,
            )
        }
    }
    BoardProjectManagerSection(settings)
    BoardRemovalSection(settings, loaded)
}

/** The board's one automation doorway: the ordinary Project Manager conversation about this board. */
@Composable
internal fun BoardProjectManagerSection(settings: BoardSettings) {
    val session = settings.session
    val actions = rememberActions()
    NessieSection(
        title = session.proj("boardSettings.projectManager"),
        footer = session.proj("boardSettings.projectManagerDescription"),
    ) {
        NessieListRow(
            session.proj("boardSettings.askProjectManager"),
            onClick = {
                actions.submit("projectManager", session.proj("boardSettings.projectManagerError")) {
                    val path = "/api/v1/messaging/projects/${segment(settings.projectId)}" +
                        "/boards/${segment(settings.boardId)}/project-manager"
                    val channel = session.post(path, JSONObject()).obj("channel").id
                    check(channel.isNotEmpty())
                    session.open("/channels/${segment(channel)}")
                }
            }.takeIf { actions.busy == null },
        )
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
}

/** Removing a board says first what happens to its tickets: deleted with it, kept read-only, or moved. */
@Composable
internal fun BoardRemovalSection(settings: BoardSettings, loaded: BoardSettingsBoard) {
    val session = settings.session
    val board = loaded.board
    val others = loaded.boards.filter { it.id != settings.boardId }
    var choosing by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf(false) }
    var action by remember { mutableStateOf("archive") }
    var target by remember { mutableStateOf("") }
    var replacement by remember { mutableStateOf("") }
    val needsReplacement = board.optBoolean("isDefault") && action != "move"
    val ready = (!needsReplacement || replacement.isNotEmpty()) && (action != "move" || target.isNotEmpty())
    val lastBoard = !loaded.archived && others.isEmpty()
    val remove = {
        val body = JSONObject().put("action", action)
        if (action == "delete") body.put("confirmed", true)
        if (action == "move") body.put("targetBoardId", target)
        if (board.optBoolean("isDefault")) {
            body.put("newDefaultBoardId", if (action == "move") target else replacement)
        }
        settings.change("boardSettings.deleteError") {
            session.exchange("${settings.boardPath}/remove", "POST", body)
            choosing = false
            session.open("${projPath(settings.projectId, "settings")}?section=boards")
        }
    }

    NessieSection(
        footer = session.proj(if (lastBoard) "boardSettings.minimumBoard" else "boardRemoval.description"),
    ) {
        NessieListRow(
            session.proj("boardSettings.deleteBoard"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
            destructive = true,
            onClick = if (lastBoard) {
                null
            } else {
                {
                    action = if (loaded.archived) "delete" else "archive"
                    choosing = true
                }
            },
        )
    }

    NessieSheet(
        title = session.proj("boardRemoval.title", "name" to session.projBoardName(board)),
        isPresented = choosing,
        onClose = { choosing = false },
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            title = session.proj(if (action == "delete") "boardRemoval.continue" else "boardRemoval.$action"),
            enabled = ready && !settings.busy,
        ) {
            if (action == "delete") confirming = true else remove()
        },
    ) {
        NessiePageMargin {
            NessieFormField(
                session.proj("boardRemoval.ticketChoice"), help = session.proj("boardRemoval.${action}Help"),
            ) {
                NessieSelect(
                    session.proj("boardRemoval.ticketChoice"),
                    action,
                    { action = it },
                    (if (loaded.archived) listOf("delete", "move") else listOf("delete", "archive", "move"))
                        .map { NessieOption(it, session.proj("boardRemoval.$it")) },
                )
            }
        }
        if (action == "move") {
            BoardChoice(session, "boardRemoval.destination", others, target) { target = it }
        }
        if (needsReplacement) {
            BoardChoice(session, "boardRemoval.replacement", others, replacement) { replacement = it }
        }
    }

    NessieConfirm(
        isPresented = confirming,
        title = session.proj("boardRemoval.confirmTitle", "name" to session.projBoardName(board)),
        message = session.proj("boardRemoval.confirmBody"),
        confirmTitle = session.proj("boardRemoval.delete"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            confirming = false
            remove()
        },
        onDismiss = { confirming = false },
    )
}

@Composable
private fun BoardChoice(
    session: PageSession, label: String, boards: List<JSONObject>, value: String, choose: (String) -> Unit,
) {
    NessiePageMargin {
        NessieFormField(session.proj(label)) {
            NessieSelect(
                session.proj("boardRemoval.chooseBoard"),
                value,
                choose,
                listOf(NessieOption("", session.proj("boardRemoval.chooseBoard"))) +
                    boards.map { NessieOption(it.id, session.projBoardName(it)) },
            )
        }
    }
}

/** An archived board: its tickets, read-only, and the ways to move or delete them. */
@Composable
internal fun BoardArchivedSection(settings: BoardSettings, loaded: BoardSettingsBoard) {
    val session = settings.session
    var opened by remember { mutableStateOf<String?>(null) }
    var retries by remember { mutableIntStateOf(0) }
    val read = readPage(settings.boardId to "archived", settings.actions.version + retries) {
        session.projObj("${settings.boardPath}/tasks").rows("tasks")
    }
    NessiePageMargin { NessieNotice(session.proj("boardRemoval.archivedNotice")) }
    val tasks = read.value
    when {
        tasks == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        tasks == null -> NessieErrorState(session.proj("board.tasksError"), onRetry = { retries++ })
        else -> NessieSection(title = session.projBoardName(loaded.board)) {
            tasks.forEach { task ->
                NessieListRow(
                    session.projTicketTitle(task),
                    subtitle = projDetails(task.text("key"), session.projTypeName(task.obj("type"))),
                    leading = projTicketMark(task),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { opened = task.id },
                )
            }
        }
    }
    opened?.let { taskId ->
        ProjectTicketSheet(
            session = session,
            projectId = settings.projectId,
            boardId = settings.boardId,
            columns = loaded.board.rows("columns"),
            taskId = taskId,
            canWrite = false,
            onClose = { opened = null },
            onOpenRoute = session::open,
            onSaved = { retries++ },
        )
    }
    if (loaded.canModify) BoardRemovalSection(settings, loaded)
}
