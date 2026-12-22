package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardCapitalization
import java.util.Locale
import org.json.JSONObject
import works.nessie.ui.*

private data class ProjectSettingsData(
    val project: JSONObject,
    val members: List<JSONObject>,
    val boards: List<JSONObject>,
    val fields: List<JSONObject>,
    val canModify: Boolean,
)

@Composable
internal fun ProjectSettingsPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    val initialSection = session.uri.getQueryParameter("section").orEmpty().ifEmpty { "general" }
    var section by remember(projectId) { mutableStateOf(initialSection) }
    var name by remember(projectId) { mutableStateOf("") }
    var desc by remember(projectId) { mutableStateOf("") }
    var abbreviation by remember(projectId) { mutableStateOf("") }
    var abbreviationError by remember(projectId) { mutableStateOf<String?>(null) }
    var visibility by remember(projectId) { mutableStateOf("public") }
    var showNewBoard by remember { mutableStateOf(false) }
    var newBoardName by remember { mutableStateOf("") }
    var confirmArchive by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(projectId, actions.version) {
        val entry = session.projObj("/api/v1/tasks/projects/$seg")
        val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
        val members = runCatching { session.projRows("/api/v1/tasks/projects/$seg/members") }.getOrDefault(emptyList())
        val boards = runCatching { session.projRows("/api/v1/tasks/projects/$seg/boards") }.getOrDefault(emptyList())
        val fields = runCatching { session.projRows("/api/v1/tasks/projects/$seg/fields") }.getOrDefault(emptyList())
        name = project.text("name")
        desc = project.text("description")
        abbreviation = project.text("abbreviation")
        abbreviationError = null
        visibility = project.text("visibility").ifEmpty { "public" }
        val canModify = project.optBoolean("viewerCanWrite") || entry.text("access") == "full"
        ProjectSettingsData(project, members, boards, fields, canModify)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("navigation.tileLabels.settings"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        ProjectSectionTabs(session, projectId, ProjectTab.Settings)
        NessieTabStrip(
            value = section,
            onChange = { section = it },
            tabs = listOf(
                NessieTab("general", session.proj("projectSettings.sectionLabels.general")),
                NessieTab("people", session.proj("projectSettings.sectionLabels.people")),
                NessieTab("boards", session.proj("projectSettings.sectionLabels.boards")),
                NessieTab("fields", session.proj("projectSettings.sectionLabels.fields")),
            ),
        )
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("projectSettings.loadError"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                if (!data.canModify) {
                    NessiePageMargin {
                        NessieNotice(session.proj("projectSettings.permission"), tone = NessieTone.Info)
                    }
                }
                when (section) {
                    "people" -> NessieSection(title = session.proj("projectSettings.sectionLabels.people")) {
                        if (data.members.isEmpty()) {
                            NessieEmptyState(session.proj("directory.noMembers"), icon = NessieIconName.Contacts)
                        } else {
                            data.members.forEach { member ->
                                val title = member.text("displayName").ifEmpty { member.text("email") }
                                    .ifEmpty { member.text("userId") }
                                NessieListRow(
                                    title,
                                    subtitle = projDetails(member.text("email"), member.text("role")).ifEmpty { null },
                                    leading = NessieRowLeading.Avatar(title),
                                    accessory = if (member.optBoolean("guest")) {
                                        NessieRowAccessory.Pill(
                                            session.proj("projectSettings.inviteGuest"),
                                            NessieTone.Warning,
                                        )
                                    } else {
                                        null
                                    },
                                )
                            }
                        }
                    }
                    "boards" -> NessieSection(title = session.proj("projectSettings.sectionLabels.boards")) {
                        data.boards.forEach { board ->
                            val isDef = board.optBoolean("isDefault")
                            NessieListRow(
                                session.projBoardName(board),
                                subtitle = if (isDef) session.proj("boardDirectory.default") else null,
                                leading = NessieRowLeading.Icon(NessieIconName.Columns, NessieTone.Accent),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { session.open(projBoardSettingsPath(projectId, board.id)) },
                            )
                        }
                        if (data.canModify) {
                            NessieListRow(
                                session.proj("boards.create.title"),
                                leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                                onClick = {
                                    newBoardName = ""
                                    showNewBoard = true
                                },
                            )
                        }
                    }
                    "fields" -> NessieSection(title = session.proj("projectSettings.sectionLabels.fields")) {
                        if (data.fields.isEmpty()) {
                            NessieEmptyState(session.proj("fieldSettings.emptyTitle"), icon = NessieIconName.List)
                        } else {
                            data.fields.forEach { field ->
                                NessieListRow(
                                    field.text("name"),
                                    subtitle = field.text("kind").ifEmpty { null },
                                    accessory = if (field.optBoolean("required")) {
                                        NessieRowAccessory.Pill(session.proj("common.required"), NessieTone.Warning)
                                    } else {
                                        null
                                    },
                                )
                            }
                        }
                    }
                    else -> {
                        val archived = data.project.text("archivedAt").isNotEmpty()
                        NessiePageMargin {
                            NessieFormField(session.proj("createDialog.name"), isRequired = true) {
                                NessieTextField(
                                    name,
                                    { name = it },
                                    session.proj("createDialog.namePlaceholder"),
                                    enabled = data.canModify,
                                )
                            }
                        }
                        NessiePageMargin {
                            ProjectAbbreviationField(
                                session,
                                abbreviation,
                                { abbreviation = it; abbreviationError = null },
                                abbreviationError,
                                enabled = data.canModify,
                            )
                        }
                        NessiePageMargin {
                            NessieFormField(session.proj("editDialog.description")) {
                                NessieTextArea(
                                    desc,
                                    { desc = it },
                                    session.proj("editDialog.descriptionPlaceholder"),
                                    enabled = data.canModify,
                                )
                            }
                        }
                        NessiePageMargin {
                            NessieFormField(session.proj("createDialog.visibility")) {
                                NessieSegmentedControl(
                                    session.proj("createDialog.visibility"),
                                    visibility,
                                    { if (data.canModify) visibility = it },
                                    listOf(
                                        NessieOption("public", session.proj("createDialog.public")),
                                        NessieOption("protected", session.proj("createDialog.protected")),
                                    ),
                                )
                            }
                        }
                        if (data.canModify) {
                            NessiePageMargin {
                                NessieButton(
                                    session.proj("common.save"),
                                    onClick = {
                                        val trimmed = name.trim()
                                        if (trimmed.isEmpty()) return@NessieButton
                                        val short = abbreviation.trim()
                                        if (short.isEmpty()) {
                                            abbreviationError = session.proj("projectSettings.abbreviationRule")
                                            return@NessieButton
                                        }
                                        actions.submitRecovering("save-proj", { error ->
                                            abbreviationError = session.projAbbreviationRefusal(error)
                                            session.proj("common.forms.actionFailed")
                                        }) {
                                            session.exchange(
                                                "/api/v1/tasks/projects/$seg",
                                                "PATCH",
                                                JSONObject()
                                                    .put("name", trimmed)
                                                    .put("abbreviation", short)
                                                    .put("description", desc.trim())
                                                    .put("visibility", visibility),
                                            )
                                            toast = NessieToast(session.proj("boardSettings.saved"))
                                            actions.refresh()
                                        }
                                    },
                                    variant = NessieButtonVariant.Primary,
                                    fullWidth = true,
                                    isLoading = actions.busy == "save-proj",
                                )
                            }
                            NessieSection {
                                if (archived) {
                                    NessieListRow(
                                        session.proj("shell.projects.restore"),
                                        leading = NessieRowLeading.Icon(NessieIconName.Archive, NessieTone.Accent),
                                        onClick = {
                                            actions.submit("restore", session.proj("common.forms.actionFailed")) {
                                                val path = "/api/v1/tasks/projects/$seg/restore"
                                                session.exchange(path, "POST", JSONObject())
                                                toast = NessieToast(session.proj("boardSettings.saved"))
                                                actions.refresh()
                                            }
                                        },
                                    )
                                } else {
                                    NessieListRow(
                                        session.proj("shell.projects.archive"),
                                        leading = NessieRowLeading.Icon(NessieIconName.Archive, NessieTone.Warning),
                                        onClick = { confirmArchive = true },
                                    )
                                }
                                NessieListRow(
                                    session.proj("common.delete"),
                                    leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
                                    destructive = true,
                                    onClick = { confirmDelete = true },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    NessieSheet(
        title = session.proj("boards.create.title"),
        isPresented = showNewBoard,
        onClose = { showNewBoard = false },
        confirm = NessieSheetAction(
            title = session.proj("shell.create.title"),
            enabled = newBoardName.trim().isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "create-board",
        ) {
            val trimmed = newBoardName.trim()
            actions.submit("create-board", session.proj("boards.create.error")) {
                val created = session.post("/api/v1/tasks/projects/$seg/boards", JSONObject().put("name", trimmed))
                showNewBoard = false
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
                if (created.id.isNotEmpty()) session.open(projBoardSettingsPath(projectId, created.id))
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.proj("boardSettings.boardName"), isRequired = true) {
                NessieTextField(newBoardName, { newBoardName = it }, session.proj("boards.create.placeholder"))
            }
        }
    }

    NessieConfirm(
        isPresented = confirmArchive,
        title = session.proj("shell.projects.archive"),
        message = session.proj("shell.projects.archiveBody"),
        confirmTitle = session.proj("shell.projects.archive"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            actions.submit("archive", session.proj("common.forms.actionFailed")) {
                session.exchange("/api/v1/tasks/projects/$seg/archive", "POST", JSONObject())
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
            }
        },
        onDismiss = { confirmArchive = false },
    )
    NessieConfirm(
        isPresented = confirmDelete,
        title = session.proj("common.delete"),
        confirmTitle = session.proj("common.delete"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            actions.submit("delete", session.proj("common.forms.actionFailed")) {
                session.exchange("/api/v1/tasks/projects/$seg", "DELETE")
                session.open("/projects")
            }
        },
        onDismiss = { confirmDelete = false },
    )
}

/** What a refused abbreviation says under its field; null for any other failure. */
private fun PageSession.projAbbreviationRefusal(error: Exception): String? = when ((error as? PageFailure)?.code) {
    "PROJECT_ABBREVIATION_TAKEN" -> proj("projectSettings.changeRefusal.abbreviationTaken")
    "PROJECT_ABBREVIATION_INVALID" -> proj("projectSettings.changeRefusal.abbreviationInvalid")
    else -> null
}

/** The start of every ticket key in the project, saved with the page's other fields. */
@Composable
private fun ProjectAbbreviationField(
    session: PageSession,
    value: String,
    onChange: (String) -> Unit,
    error: String?,
    enabled: Boolean,
) {
    val example = "${value.trim().ifEmpty { "ERP" }}-42"
    NessieFormField(
        session.proj("projectSettings.abbreviation"),
        isRequired = true,
        help = session.proj("projectSettings.abbreviationHelp", "example" to example),
        error = error,
    ) {
        NessieTextField(
            value,
            { onChange(it.uppercase(Locale.ROOT)) },
            "ERP",
            hasError = error != null,
            enabled = enabled,
            maxLength = 10,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
        )
    }
}
