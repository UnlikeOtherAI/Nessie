package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** The stages a column can stand for, in the order the web lists them. */
private val boardStages = listOf("todo", "in_progress", "review", "done")

private data class BoardSourceState(val sourceId: String, val externalId: String, val title: String, val stage: String)

/**
 * The board's columns: add one, or open one to rename, mark, move or delete it. A board with a
 * connected source also says which stage and which of its states each column shows.
 */
@Composable
internal fun BoardColumnsTab(settings: BoardSettings, loaded: BoardSettingsBoard) {
    val session = settings.session
    val editable = loaded.canModify && !loaded.managed
    val columns = loaded.board.rows("columns").sortedBy { it.optInt("position") }
    var editing by remember { mutableStateOf<String?>(null) }
    var name by remember { mutableStateOf("") }
    var icon by remember { mutableStateOf("") }
    var stage by remember { mutableStateOf("todo") }
    val sources = readPage(settings.boardId to "sources", settings.actions.version) {
        if (editable) {
            session.projRows("${settings.projectPath}/sources?boardId=${segment(settings.boardId)}")
                .filter { it.text("boardId") == settings.boardId }
        } else {
            emptyList()
        }
    }
    val states = sources.value.orEmpty().flatMap { source ->
        source.rows("stateMapping").map { entry ->
            BoardSourceState(
                source.id, entry.text("externalStateId"),
                "${source.text("name")} · ${entry.text("externalStateName")}", entry.text("category"),
            )
        }
    }
    val mapped = sources.value.orEmpty().isNotEmpty()
    val title = { column: JSONObject ->
        listOf(column.text("iconEmoji"), session.projColumnName(column)).filter { it.isNotEmpty() }.joinToString(" ")
    }

    if (sources.failed) {
        NessiePageMargin { NessieNotice(session.proj("boardSettings.sourcesError"), tone = NessieTone.Danger) }
    }
    val description = when {
        loaded.managed -> "linearBoards.automaticStates"
        !loaded.canModify -> "boardSettings.columnsMemberDescription"
        mapped -> "boardSettings.columnsMappingDescription"
        else -> "boardSettings.columnsDescription"
    }
    NessieSection(title = session.proj("boardSettings.columns"), footer = session.proj(description)) {
        columns.forEach { column ->
            NessieListRow(
                title(column),
                subtitle = session.proj("boardSettings.stage.${column.text("category")}").takeIf { mapped },
                leading = NessieRowLeading.Icon(NessieIconName.Columns),
                accessory = NessieRowAccessory.Chevron.takeIf { editable },
                onClick = if (editable) ({ editing = column.id }) else null,
            )
        }
    }

    val held = columns.firstOrNull { it.id == editing }
    NessieSheet(
        title = session.proj("boardSettings.columnName"),
        isPresented = held != null,
        onClose = { editing = null },
        size = NessieSheetSize.Large,
    ) {
        if (held != null) {
            BoardColumnEditor(settings, held, columns.map { it.id }, states, mapped, title(held)) { editing = null }
        }
    }

    if (!editable) return
    val nameError = BoardNameRule.Column.error(session, name, required = false)
    NessiePageMargin {
        NessieFormField(session.proj("boardSettings.newColumnName"), error = nameError) {
            NessieTextField(
                name, { name = it }, session.proj("boardSettings.newColumnNamePlaceholder"),
                hasError = nameError != null,
            )
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("columnIcon.choose")) {
            NessieTextField(icon, { icon = it }, session.proj("columnIcon.choose"))
        }
    }
    if (mapped) {
        NessiePageMargin {
            NessieFormField(session.proj("boardSettings.newColumnCategory")) {
                BoardStageSelect(session, stage) { stage = it }
            }
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("boardSettings.addColumn"),
            onClick = {
                val emoji: Any = icon.trim().ifEmpty { JSONObject.NULL }
                val body = JSONObject().put("name", name.trim())
                    .put("category", if (mapped) stage else "todo").put("iconEmoji", emoji)
                settings.change("boardSettings.addColumnError") {
                    session.exchange("${settings.boardPath}/columns", "POST", body)
                    name = ""
                    icon = ""
                }
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = settings.busy,
            enabled = name.isNotBlank() && nameError == null,
        )
    }
}

@Composable
private fun BoardStageSelect(session: PageSession, stage: String, choose: (String) -> Unit) {
    NessieSelect(
        session.proj("boardSettings.columnCategory"),
        stage,
        choose,
        boardStages.map { NessieOption(it, session.proj("boardSettings.stage.$it")) },
    )
}

/** One column in its sheet. Its words save together; the stage, a shown state and a move save at once. */
@Composable
private fun BoardColumnEditor(
    settings: BoardSettings, column: JSONObject, order: List<String>, states: List<BoardSourceState>,
    mapped: Boolean, title: String, close: () -> Unit,
) {
    val session = settings.session
    val path = "${settings.boardPath}/columns/${segment(column.id)}"
    var name by remember(column.id) { mutableStateOf(column.text("name")) }
    val nameError = BoardNameRule.Column.error(session, name)
    var icon by remember(column.id) { mutableStateOf(column.text("iconEmoji")) }
    var confirming by remember { mutableStateOf(false) }
    val position = order.indexOf(column.id)
    val update = { body: JSONObject, failure: String ->
        settings.change(failure) { session.exchange(path, "PATCH", body) }
    }

    NessiePageMargin {
        NessieFormField(session.proj("boardSettings.columnName"), isRequired = true, error = nameError) {
            NessieTextField(name, { name = it }, session.proj("boardSettings.columnName"), hasError = nameError != null)
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("columnIcon.choose")) {
            NessieTextField(icon, { icon = it }, session.proj("columnIcon.choose"))
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("common.save"),
            onClick = {
                val emoji: Any = icon.trim().ifEmpty { JSONObject.NULL }
                update(JSONObject().put("name", name.trim()).put("iconEmoji", emoji), "boardSettings.renameColumnError")
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = settings.busy,
            enabled = nameError == null,
        )
    }
    if (mapped) {
        NessiePageMargin {
            NessieFormField(session.proj("boardSettings.columnCategory")) {
                BoardStageSelect(session, column.text("category")) { next ->
                    if (next != column.text("category")) {
                        update(JSONObject().put("category", next), "boardSettings.changeCategoryError")
                    }
                }
            }
        }
        val matching = states.filter { it.stage == column.text("category") }
        if (matching.isNotEmpty()) {
            val bound = column.rows("stateBindings").map { it.text("sourceId") to it.text("externalStateId") }
            NessieSection(
                title = session.proj("boardSettings.shows"),
                footer = session.proj("boardSettings.everythingInStage").takeIf { bound.isEmpty() },
            ) {
                matching.forEach { state ->
                    val key = state.sourceId to state.externalId
                    NessieSwitchRow(
                        state.title,
                        value = key in bound,
                        onChange = {
                            val next = if (key in bound) bound - key else bound + key
                            val rows = JSONArray()
                            next.forEach { (source, external) ->
                                rows.put(JSONObject().put("sourceId", source).put("externalStateId", external))
                            }
                            update(JSONObject().put("stateBindings", rows), "boardSettings.bindingError")
                        },
                    )
                }
            }
        }
    }
    NessieSection {
        if (position > 0) {
            NessieListRow(
                session.proj("boardMove.up"),
                leading = NessieRowLeading.Icon(NessieIconName.ArrowUp),
                onClick = { update(JSONObject().put("position", position - 1), "boardSettings.reorderError") },
            )
        }
        if (position < order.size - 1) {
            NessieListRow(
                session.proj("boardMove.down"),
                leading = NessieRowLeading.Icon(NessieIconName.ArrowDown),
                onClick = { update(JSONObject().put("position", position + 1), "boardSettings.reorderError") },
            )
        }
        NessieListRow(
            session.proj("common.delete"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
            destructive = true,
            onClick = { confirming = true },
        )
    }
    NessieConfirm(
        isPresented = confirming,
        title = session.proj("boardSettings.deleteColumnTitle", "name" to title),
        message = session.proj("boardSettings.deleteColumnBody"),
        confirmTitle = session.proj("common.delete"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            confirming = false
            settings.change("boardSettings.saveError") {
                session.exchange(path, "DELETE")
                close()
            }
        },
        onDismiss = { confirming = false },
    )
}
