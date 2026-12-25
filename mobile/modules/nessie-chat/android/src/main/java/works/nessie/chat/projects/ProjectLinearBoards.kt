package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import works.nessie.ui.*

/** Where Linear work lands: the web's "Linear boards" section, for the person who connected the account. */
@Composable
internal fun ProjectLinearBoards(settings: BoardSettings, sourceId: String, projectId: String) {
    val session = settings.session
    val scope = rememberCoroutineScope()
    val model = remember(sourceId) { LinearBoards(settings, scope, sourceId, projectId) }
    var attempt by remember(sourceId) { mutableIntStateOf(0) }
    LaunchedEffect(model, attempt) { model.load() }

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        LinearHeading(session.proj("linearBoards.title"))
        LinearNote(session.proj("linearBoards.description"))
        val failed = model.loadError
        when {
            failed != null -> NessieErrorState(failed, onRetry = { attempt++ })
            model.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            else -> LinearForm(session, model)
        }
    }
}

@Composable
private fun LinearHeading(text: String) {
    NessiePageMargin { NessieText(text, role = NessieTextRole.BodyStrong, isHeading = true) }
}

@Composable
private fun LinearNote(text: String) {
    NessiePageMargin { NessieText(text, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted) }
}

@Composable
private fun LinearForm(session: PageSession, model: LinearBoards) {
    val draft = model.draft
    val locked = !model.configured && model.saving
    LinearNote(session.proj(if (model.configured) "linearBoards.changeHelp" else "linearBoards.createHelp"))
    NessiePageMargin {
        NessieFormField(session.proj("linearBoards.importScope")) {
            NessieSegmentedControl(
                session.proj("linearBoards.importScope"),
                value = if (draft.wholeTeam) "team" else "projects",
                onChange = { if (!locked) model.apply(model.draft.copy(wholeTeam = it == "team")) },
                options = listOf(
                    NessieOption("team", session.proj("linearBoards.wholeTeam")),
                    NessieOption("projects", session.proj("linearBoards.selectedProjects")),
                ),
            )
        }
    }
    LinearNote(session.proj("linearBoards.automaticStates"))
    if (draft.routes.isEmpty()) LinearNote(session.proj("linearBoards.noActiveProjects"))
    draft.routes.forEach { route ->
        key(route.id) {
            if (!draft.wholeTeam && !route.inactive) {
                NessieSwitchRow(
                    route.title,
                    value = route.selected,
                    onChange = { on -> model.apply(model.draft.update(route.id) { it.copy(selected = on) }) },
                    lockedReason = "".takeIf { locked },
                )
            } else {
                LinearHeading(route.title)
            }
            if (route.inactive) LinearNote(session.proj("linearBoards.retained"))
            if (draft.shows(route)) {
                LinearDestinationFields(
                    session, model, route.title, route.destination, disabled = locked || route.inactive,
                ) { next, typed ->
                    model.apply(model.draft.update(route.id) { it.copy(destination = next) }, typed)
                }
            }
        }
    }
    LinearHeading(session.proj("linearBoards.general"))
    LinearNote(session.proj("linearBoards.generalHelp"))
    LinearDestinationFields(
        session, model, session.proj("linearBoards.general"), draft.fallback, disabled = locked,
    ) { next, typed -> model.apply(model.draft.copy(fallback = next), typed) }
    LinearHeading(session.proj("linearBoards.all"))
    LinearNote(session.proj("linearBoards.allHelp"))
    LinearDestinationFields(
        session, model, session.proj("linearBoards.all"), draft.aggregate, disabled = locked,
    ) { next, typed -> model.apply(model.draft.copy(aggregate = next), typed) }
    if (model.configured && !draft.isReady) {
        NessiePageMargin { NessieNotice(session.proj("linearBoards.held"), tone = NessieTone.Danger) }
    }
    model.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    if (!model.configured) {
        NessiePageMargin {
            NessieButton(
                session.proj(if (model.saving) "linearBoards.creating" else "linearBoards.create"),
                onClick = model::create,
                variant = NessieButtonVariant.Primary,
                fullWidth = true,
                isLoading = model.saving,
                enabled = !model.saving && draft.isReady,
            )
        }
    }
}

/**
 * The project, board and board name of one destination, the same for every kind of Linear work.
 * [change]'s second argument says the change was typed, so it is saved once typing rests.
 */
@Composable
private fun LinearDestinationFields(
    session: PageSession,
    model: LinearBoards,
    label: String,
    value: LinearDestination,
    disabled: Boolean,
    change: (LinearDestination, Boolean) -> Unit,
) {
    LaunchedEffect(value.projectId) { model.readDestination(value.projectId) }
    val held = model.destinations[value.projectId]
    val writable = held?.canModify == true
    val eligible = held?.boards.orEmpty().filter { board ->
        val source = board.text("managedSourceId")
        board.id == value.boardId ||
            (!board.optBoolean("isDefault") && (source.isEmpty() || source == model.sourceId))
    }
    val help = when {
        model.unread.containsKey(value.projectId) -> session.proj("linearBoards.boardsError")
        held != null && !writable -> session.proj("linearBoards.projectPermission")
        else -> null
    }
    val projectLabel = session.proj("linearBoards.destinationProject", "name" to label)
    val boardLabel = session.proj("linearBoards.destinationBoard", "name" to label)
    val nameLabel = session.proj("linearBoards.boardName", "name" to label)
    NessiePageMargin {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
            NessieFormField(projectLabel) {
                NessieSelect(
                    projectLabel,
                    value = value.projectId,
                    onChange = { change(LinearDestination(it, "", value.name), false) },
                    options = model.projects.map { NessieOption(it.id, it.text("name")) },
                    enabled = !disabled,
                )
            }
            NessieFormField(boardLabel, help = help) {
                NessieSelect(
                    boardLabel,
                    value = value.boardId,
                    onChange = { id ->
                        val name = held?.boards?.firstOrNull { it.id == id }?.text("name") ?: value.name
                        change(value.copy(boardId = id, name = name), false)
                    },
                    options = listOf(NessieOption("", session.proj("linearBoards.newBoard"))) +
                        eligible.map { NessieOption(it.id, session.projBoardName(it)) },
                    enabled = !disabled && writable,
                )
            }
            NessieFormField(nameLabel) {
                NessieTextField(
                    value.name,
                    { change(value.copy(name = it), true) },
                    nameLabel,
                    enabled = !disabled && writable,
                    maxLength = 120,
                )
            }
        }
    }
}
