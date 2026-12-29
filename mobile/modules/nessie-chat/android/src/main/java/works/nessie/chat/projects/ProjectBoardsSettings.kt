package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Project settings › Boards: the boards that are open, the archived ones, and a new board with its own
 * icon and the columns it starts from.
 */
@Composable
internal fun ProjectBoardsSettings(
    session: PageSession, projectId: String, boards: List<JSONObject>, canModify: Boolean,
    startsCreating: Boolean = false,
) {
    val actions = rememberActions()
    // The board's menu asks for a new board: its form is open on arrival.
    var creating by remember { mutableStateOf(startsCreating && canModify) }
    var name by remember { mutableStateOf("") }
    var icon by remember { mutableStateOf("") }
    var copyFrom by remember { mutableStateOf("") }
    val path = "/api/v1/tasks/projects/${segment(projectId)}/boards"
    val archived = readPage(projectId to "archived-boards", actions.version) {
        session.projRows("$path?archived=true").filter { it.text("archivedAt").isNotEmpty() }
    }
    val row: @Composable (JSONObject, String?) -> Unit = { board, detail ->
        NessieListRow(
            listOf(board.text("iconEmoji"), session.projBoardName(board))
                .filter { it.isNotEmpty() }.joinToString(" "),
            subtitle = detail,
            leading = NessieRowLeading.Icon(NessieIconName.Columns, NessieTone.Accent),
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(projBoardSettingsPath(projectId, board.id)) },
        )
    }

    NessieSection(title = session.proj("projectSettings.sectionLabels.boards")) {
        boards.forEach { board ->
            row(board, session.proj("boardDirectory.default").takeIf { board.optBoolean("isDefault") })
        }
        if (canModify) {
            NessieListRow(
                session.proj("boards.create.title"),
                leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                onClick = {
                    name = ""
                    icon = ""
                    copyFrom = ""
                    actions.clearError()
                    creating = true
                },
            )
        }
    }
    val old = archived.value.orEmpty()
    if (old.isNotEmpty()) {
        NessieSection(title = session.proj("boardRemoval.archivedBoards")) {
            old.forEach { board -> row(board, null) }
        }
    }

    val saving = actions.busy == "create-board"
    NessieSheet(
        title = session.proj("boards.create.title"),
        isPresented = creating,
        onClose = { if (!saving) creating = false },
        subtitle = session.proj("boards.create.description"),
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            title = session.proj("boards.create.submit"),
            enabled = name.isNotBlank() && actions.busy == null,
            isLoading = saving,
        ) {
            val body = JSONObject().put("name", name.trim())
            if (icon.isNotBlank()) body.put("iconEmoji", icon.trim())
            if (copyFrom.isNotEmpty()) body.put("copyColumnsFromBoardId", copyFrom)
            actions.submit("create-board", session.proj("boards.create.error")) {
                val created = session.post(path, body)
                creating = false
                if (created.id.isNotEmpty()) session.open(projBoardSettingsPath(projectId, created.id))
            }
        },
    ) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        NessiePageMargin {
            NessieFormField(session.proj("common.name"), isRequired = true) {
                NessieTextField(name, { name = it }, session.proj("boards.create.placeholder"), enabled = !saving)
            }
        }
        NessiePageMargin {
            NessieFormField(session.proj("boardSettings.icon"), help = session.proj("boards.create.iconHelp")) {
                NessieTextField(icon, { icon = it }, session.proj("boardIcon.choose"), enabled = !saving)
            }
        }
        NessiePageMargin {
            NessieFormField(session.proj("boards.create.startingColumns")) {
                NessieSelect(
                    session.proj("boards.create.startingColumns"),
                    copyFrom,
                    { copyFrom = it },
                    listOf(NessieOption("", session.proj("boards.create.defaultColumns"))) + boards.map {
                        NessieOption(
                            it.id, session.proj("boards.create.copyColumns", "name" to session.projBoardName(it)),
                        )
                    },
                    enabled = !saving,
                )
            }
        }
    }
}
