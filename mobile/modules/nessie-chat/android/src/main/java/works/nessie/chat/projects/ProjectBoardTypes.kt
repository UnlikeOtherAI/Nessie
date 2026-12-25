package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The closed set of marks a type may wear (`TASK_TYPE_ICONS`). */
private val boardTypeMarks = listOf(
    "bug", "feature", "epic", "task", "story", "chore", "improvement", "question", "risk", "research",
    "design", "release",
)

/** A taken name, or a replacement the epic rules refuse, in the web's words. */
private fun PageSession.boardTypeRefusal(failure: PageFailure): String? {
    if (failure.code == "TYPE_NAME_TAKEN") return proj("taskTypes.duplicateName")
    if (failure.code != "TYPE_REPLACEMENT_INVALID") return null
    val tickets = failure.details?.optInt("ticketsWithParent") ?: 0
    if (tickets > 0) return projCount("taskTypes.deleteTicketsInEpic", tickets)
    val epics = failure.details?.optInt("epicsWithChildren") ?: 0
    return if (epics > 0) projCount("taskTypes.deleteEpicsHold", epics) else null
}

/** The board's ticket types: add one, or open one to rename, recolour, re-mark, move or delete it. */
@Composable
internal fun BoardTypesTab(settings: BoardSettings, loaded: BoardSettingsBoard) {
    val session = settings.session
    val path = "${settings.boardPath}/types"
    var editing by remember { mutableStateOf<String?>(null) }
    var name by remember { mutableStateOf("") }
    var colour by remember { mutableStateOf("") }
    var icon by remember { mutableStateOf("task") }
    var role by remember { mutableStateOf("standard") }
    var choosingColour by remember { mutableStateOf(false) }
    var retries by remember { mutableIntStateOf(0) }
    val read = readPage(settings.boardId to "types", settings.actions.version + retries) {
        session.projObj(path).rows("types").sortedBy { it.optInt("position") }
    }
    val types = read.value
    if (types == null) {
        if (read.loading) {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        } else {
            NessieErrorState(session.proj("taskTypes.loadError"), onRetry = { retries++ })
        }
        return
    }

    NessieSection(
        title = session.proj("taskTypes.title"),
        footer = session.proj(if (loaded.canModify) "taskTypes.description" else "taskTypes.permission"),
    ) {
        if (types.isEmpty()) NessieEmptyState(session.proj("taskTypes.empty"), icon = NessieIconName.Shapes)
        types.forEach { type ->
            val count = type.optInt("taskCount")
            BoardVocabularyRow(
                session.projTypeName(type),
                projDetails(
                    session.proj("taskTypes.icons.${type.text("icon")}"),
                    if (type.text("role") == "epic") session.proj("taskTypes.holdsTickets") else "",
                    if (count > 0) {
                        session.projCount("taskTypes.ticketCount", count)
                    } else {
                        session.proj("taskTypes.noTickets")
                    },
                ),
                type.text("color"),
                if (loaded.canModify) ({ editing = type.id }) else null,
            )
        }
    }

    val held = types.firstOrNull { it.id == editing }
    NessieSheet(
        title = session.proj("taskTypes.edit", "name" to held?.let(session::projTypeName).orEmpty()),
        isPresented = held != null,
        onClose = { editing = null },
        size = NessieSheetSize.Large,
    ) {
        if (held != null) BoardTypeEditor(settings, held, types) { editing = null }
    }

    if (!loaded.canModify) return
    val chosen = colour.ifEmpty { TicketColour.palette[types.size % TicketColour.palette.size].second }
    NessiePageMargin {
        NessieFormField(session.proj("taskTypes.newTypeName")) {
            NessieTextField(name, { name = it }, session.proj("taskTypes.namePlaceholder"))
        }
    }
    BoardVocabularyRow(session.proj("taskTypes.newTypeColour"), session.colourName(chosen), chosen) {
        choosingColour = true
    }
    NessieSheet(
        title = session.proj("taskTypes.newTypeColour"),
        isPresented = choosingColour,
        onClose = { choosingColour = false },
        size = NessieSheetSize.Large,
    ) {
        TicketColourResults(session, chosen) {
            colour = it
            choosingColour = false
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("taskTypes.newTypeIcon")) { BoardTypeMarkSelect(session, icon) { icon = it } }
    }
    NessiePageMargin {
        NessieFormField(session.proj("taskTypes.roleLegend"), help = session.proj("taskTypes.roleFixedHint")) {
            NessieSelect(
                session.proj("taskTypes.roleLegend"),
                role,
                { role = it },
                listOf(
                    NessieOption("standard", session.proj("taskTypes.roleStandard")),
                    NessieOption("epic", session.proj("taskTypes.roleEpic")),
                ),
            )
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("taskTypes.newType"),
            onClick = {
                val body = JSONObject().put("name", name.trim()).put("color", chosen)
                    .put("icon", icon).put("role", role)
                settings.change("taskTypes.addError", session::boardTypeRefusal) {
                    session.exchange(path, "POST", body)
                    name = ""
                    colour = ""
                    icon = "task"
                    role = "standard"
                }
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = settings.busy,
            enabled = name.isNotBlank(),
        )
    }
}

@Composable
private fun BoardTypeMarkSelect(session: PageSession, icon: String, choose: (String) -> Unit) {
    NessieSelect(
        session.proj("taskTypes.newTypeIcon"),
        icon,
        choose,
        boardTypeMarks.map {
            NessieOption(it, session.proj("taskTypes.icons.$it"), icon = projTypeIcon(JSONObject().put("icon", it)))
        },
    )
}

@Composable
private fun BoardTypeEditor(settings: BoardSettings, type: JSONObject, types: List<JSONObject>, close: () -> Unit) {
    val session = settings.session
    val path = "${settings.boardPath}/types/${segment(type.id)}"
    val shownName = session.projTypeName(type)
    val colour = type.text("color")
    val position = types.indexOfFirst { it.id == type.id }
    val count = type.optInt("taskCount")
    val holding = if (type.text("role") == "epic") type.optInt("epicsHoldingTickets") else 0
    val offered = types.filter { it.id != type.id && (holding == 0 || it.text("role") == "epic") }
    var name by remember(type.id) { mutableStateOf(shownName) }
    var choosingColour by remember { mutableStateOf(false) }
    var replacement by remember(type.id) { mutableStateOf("") }
    // Delete waits for a choice: "No type" is a decision too, never a default.
    val choiceMade = !(holding > 0 && offered.isEmpty()) && (count == 0 || replacement.isNotEmpty())
    val update = { body: JSONObject, failure: String ->
        settings.change(failure, session::boardTypeRefusal) { session.exchange(path, "PATCH", body) }
    }

    NessiePageMargin {
        NessieFormField(session.proj("taskTypes.nameOf", "name" to shownName), isRequired = true) {
            NessieTextField(name, { name = it }, session.proj("taskTypes.namePlaceholder"))
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("common.save"),
            onClick = { update(JSONObject().put("name", name.trim()), "taskTypes.renameError") },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = settings.busy,
            enabled = name.isNotBlank() && name.trim() != shownName,
        )
    }
    BoardVocabularyRow(
        session.proj("taskTypes.colourOf", "name" to shownName), session.colourName(colour), colour,
    ) { choosingColour = true }
    NessieSheet(
        title = session.proj("taskTypes.colourOf", "name" to shownName),
        isPresented = choosingColour,
        onClose = { choosingColour = false },
        size = NessieSheetSize.Large,
    ) {
        TicketColourResults(session, colour) {
            choosingColour = false
            update(JSONObject().put("color", it), "taskTypes.recolourError")
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("taskTypes.iconOf", "name" to shownName)) {
            BoardTypeMarkSelect(session, type.text("icon")) { next ->
                if (next != type.text("icon")) update(JSONObject().put("icon", next), "taskTypes.iconError")
            }
        }
    }
    if (types.size > 1) {
        NessieSection {
            if (position > 0) {
                NessieListRow(
                    session.proj("taskTypes.moveUp", "name" to shownName),
                    leading = NessieRowLeading.Icon(NessieIconName.ArrowUp),
                    onClick = { update(JSONObject().put("position", position - 1), "taskTypes.reorderError") },
                )
            }
            if (position < types.size - 1) {
                NessieListRow(
                    session.proj("taskTypes.moveDown", "name" to shownName),
                    leading = NessieRowLeading.Icon(NessieIconName.ArrowDown),
                    onClick = { update(JSONObject().put("position", position + 1), "taskTypes.reorderError") },
                )
            }
        }
    }
    NessiePageMargin {
        NessieText(
            if (count > 0) {
                session.projCount("taskTypes.deleteBody", count).replace("{{name}}", shownName)
            } else {
                session.proj("taskTypes.deleteNoTickets")
            },
            role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted,
        )
    }
    if (holding > 0) {
        val key = if (offered.isEmpty()) "taskTypes.deleteNoEpicLeft" else "taskTypes.deleteEpicsHold"
        NessiePageMargin { NessieNotice(session.projCount(key, holding), tone = NessieTone.Warning) }
    }
    if (count > 0) {
        val choices = buildList {
            add(NessieOption("", session.proj("taskTypes.replacementChoose")))
            if (holding == 0) add(NessieOption("none", session.proj("taskTypes.noType")))
            offered.forEach { add(NessieOption(it.id, session.projTypeName(it))) }
        }
        NessiePageMargin {
            NessieFormField(session.proj("taskTypes.replacementLabel")) {
                NessieSelect(
                    session.proj("taskTypes.replacementChoose"), replacement, { replacement = it }, choices,
                )
            }
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("taskTypes.deleteType"),
            onClick = {
                val next: Any = if (replacement.isEmpty() || replacement == "none") JSONObject.NULL else replacement
                settings.change("taskTypes.deleteError", session::boardTypeRefusal) {
                    session.exchange("$path/delete", "POST", JSONObject().put("replacementTypeId", next))
                    close()
                }
            },
            variant = NessieButtonVariant.Primary,
            destructive = true,
            fullWidth = true,
            isLoading = settings.busy,
            enabled = choiceMade,
        )
    }
}
