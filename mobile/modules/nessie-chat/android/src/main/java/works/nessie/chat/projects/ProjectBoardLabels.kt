package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val labelProviders = mapOf("github" to "GitHub", "linear" to "Linear", "jira" to "Jira", "trello" to "Trello")

private fun PageSession.boardLabelRefusal(failure: PageFailure): String? =
    proj("labelSettings.duplicateName").takeIf { failure.code == "LABEL_NAME_TAKEN" }

/** A row of the board's own vocabulary: its colour, its name and how much it is used. */
@Composable
internal fun BoardVocabularyRow(title: String, detail: String, colour: String, onClick: (() -> Unit)?) {
    val row: @Composable () -> Unit = {
        NessieRowLayout(
            leading = { TicketColourDot(colour) },
            trailing = if (onClick == null) {
                null
            } else {
                { NessieIcon(NessieIconName.ChevronRight, size = NessieIconSize.Sm, color = NessieColorRole.InkMuted) }
            },
        ) {
            Column {
                NessieText(title)
                if (detail.isNotEmpty()) {
                    NessieText(detail, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
                }
            }
        }
    }
    if (onClick == null) row() else NessiePressable(onClick) { row() }
}

/**
 * The board's labels: add one, or open one to rename, recolour or delete it. A label a connected
 * source owns keeps the source's name.
 */
@Composable
internal fun BoardLabelsTab(settings: BoardSettings, loaded: BoardSettingsBoard) {
    val session = settings.session
    val path = "${settings.boardPath}/labels"
    var editing by remember { mutableStateOf<String?>(null) }
    var name by remember { mutableStateOf("") }
    var colour by remember { mutableStateOf("") }
    var choosingColour by remember { mutableStateOf(false) }
    var retries by remember { mutableIntStateOf(0) }
    val read = readPage(settings.boardId to "labels", settings.actions.version + retries) {
        session.projObj(path).rows("labels").sortedBy { it.text("name").lowercase() }
    }
    val labels = read.value
    if (labels == null) {
        if (read.loading) {
            NessieSkeleton(variant = NessieSkeletonVariant.List)
        } else {
            NessieErrorState(session.proj("labelSettings.loadError"), onRetry = { retries++ })
        }
        return
    }

    NessieSection(
        title = session.proj("boardSettings.labels"),
        footer = session.proj(if (loaded.canModify) "labelSettings.description" else "labelSettings.permission"),
    ) {
        if (labels.isEmpty()) {
            NessieEmptyState(session.proj("labelSettings.empty"), icon = NessieIconName.Bookmark)
        }
        labels.forEach { label ->
            val count = label.optInt("taskCount")
            BoardVocabularyRow(
                label.text("name"),
                projDetails(
                    labelProviders[label.obj("source").text("provider")].orEmpty(),
                    if (count > 0) session.projCount("labelSettings.ticketCount", count) else "",
                ),
                label.text("color"),
                if (loaded.canModify) ({ editing = label.id }) else null,
            )
        }
    }

    val held = labels.firstOrNull { it.id == editing }
    NessieSheet(
        title = session.proj("labelSettings.nameOf", "name" to held?.text("name").orEmpty()),
        isPresented = held != null,
        onClose = { editing = null },
        size = NessieSheetSize.Large,
    ) {
        if (held != null) BoardLabelEditor(settings, held) { editing = null }
    }

    if (!loaded.canModify) return
    val chosen = colour.ifEmpty { TicketColour.palette[labels.size % TicketColour.palette.size].second }
    NessiePageMargin {
        NessieFormField(session.proj("labelSettings.newLabelName")) {
            NessieTextField(name, { name = it }, session.proj("labelSettings.labelNamePlaceholder"))
        }
    }
    BoardVocabularyRow(session.proj("labelSettings.newLabelColour"), session.colourName(chosen), chosen) {
        choosingColour = true
    }
    NessieSheet(
        title = session.proj("labelSettings.newLabelColour"),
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
        NessieButton(
            session.proj("common.add"),
            onClick = {
                val body = JSONObject().put("name", name.trim()).put("color", chosen)
                settings.change("labelSettings.addError", session::boardLabelRefusal) {
                    session.exchange(path, "POST", body)
                    name = ""
                    colour = ""
                }
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = settings.busy,
            enabled = name.isNotBlank(),
        )
    }
}

/** What a colour is called: one of the palette's names, else the hex itself. */
internal fun PageSession.colourName(hex: String): String {
    val id = TicketColour.palette.firstOrNull { it.second == hex.lowercase() }?.first ?: return hex.lowercase()
    return ticket("common.colourNames.$id")
}

@Composable
private fun BoardLabelEditor(settings: BoardSettings, label: JSONObject, close: () -> Unit) {
    val session = settings.session
    val path = "${settings.boardPath}/labels/${segment(label.id)}"
    val current = label.text("color")
    val count = label.optInt("taskCount")
    val provider = labelProviders[label.obj("source").text("provider")]
    var name by remember(label.id) { mutableStateOf(label.text("name")) }
    var choosingColour by remember { mutableStateOf(false) }
    var confirming by remember { mutableStateOf(false) }
    val update = { body: JSONObject, failure: String ->
        settings.change(failure, session::boardLabelRefusal) { session.exchange(path, "PATCH", body) }
    }

    if (provider != null) {
        NessiePageMargin { NessieNotice(session.proj("labelSettings.providerOwnsName", "provider" to provider)) }
    } else {
        NessiePageMargin {
            NessieFormField(session.proj("labelSettings.nameOf", "name" to label.text("name")), isRequired = true) {
                NessieTextField(name, { name = it }, session.proj("labelSettings.labelNamePlaceholder"))
            }
        }
        NessiePageMargin {
            NessieButton(
                session.proj("common.save"),
                onClick = { update(JSONObject().put("name", name.trim()), "labelSettings.renameError") },
                variant = NessieButtonVariant.Primary,
                fullWidth = true,
                isLoading = settings.busy,
                enabled = name.isNotBlank() && name.trim() != label.text("name"),
            )
        }
    }
    BoardVocabularyRow(
        session.proj("labelSettings.colourOf", "name" to label.text("name")), session.colourName(current), current,
    ) { choosingColour = true }
    NessieSheet(
        title = session.proj("labelSettings.colourOf", "name" to label.text("name")),
        isPresented = choosingColour,
        onClose = { choosingColour = false },
        size = NessieSheetSize.Large,
    ) {
        TicketColourResults(session, current) {
            choosingColour = false
            update(JSONObject().put("color", it), "labelSettings.recolourError")
        }
    }
    NessieSection {
        NessieListRow(
            session.proj("labelSettings.deleteLabel"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
            destructive = true,
            onClick = { confirming = true },
        )
    }
    NessieConfirm(
        isPresented = confirming,
        title = session.proj("labelSettings.deleteTitle", "name" to label.text("name")),
        message = if (count > 0) {
            session.proj("labelSettings.deleteBody", "count" to count)
        } else {
            session.proj("labelSettings.noTicketCarries")
        },
        confirmTitle = session.proj("labelSettings.deleteLabel"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            confirming = false
            settings.change("labelSettings.deleteError") {
                session.exchange(path, "DELETE")
                close()
            }
        },
        onDismiss = { confirming = false },
    )
}
