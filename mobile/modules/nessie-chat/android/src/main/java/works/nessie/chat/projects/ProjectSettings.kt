package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardCapitalization
import java.util.Locale
import org.json.JSONObject
import works.nessie.ui.*

private data class ProjectSettingsData(
    val project: JSONObject,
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
    var confirmArchive by remember { mutableStateOf(false) }
    val writer = remember(projectId) { ProjectWriter(session, projectId, actions) }

    val read = readPage(projectId, actions.version) {
        val entry = session.projObj("/api/v1/tasks/projects/$seg")
        val project = entry.obj("project").takeIf { it.id.isNotEmpty() } ?: entry
        val boards = session.projRows("/api/v1/tasks/projects/$seg/boards")
        val fields = session.projRows("/api/v1/tasks/projects/$seg/fields")
        name = project.text("name")
        desc = project.text("description")
        abbreviation = project.text("abbreviation")
        abbreviationError = null
        visibility = project.text("visibility").ifEmpty { "public" }
        val canModify = project.optBoolean("viewerCanWrite") || entry.text("access") == "full"
        ProjectSettingsData(project, boards, fields, canModify)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("navigation.tileLabels.settings"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = writer.toast,
        onDismissToast = { writer.toast = null },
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
                NessieTab("computers", session.proj("projectSettings.sectionLabels.computers")),
                NessieTab("verification", session.proj("projectSettings.sectionLabels.verification")),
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
                    "people" -> ProjectSettingsPeople(
                        writer, data.canModify, data.project.optBoolean("membershipManagedBySso"),
                    )
                    "boards" -> ProjectBoardsSettings(
                        session, projectId, data.boards, data.canModify,
                        startsCreating = session.uri.getQueryParameter("create") == "board",
                    )
                    "fields" -> ProjectSettingsFields(writer, data.fields, data.canModify)
                    "computers" -> ProjectSettingsComputers(writer)
                    "verification" -> ProjectSettingsVerification(writer, data.canModify)
                    else -> {
                        val archived = data.project.text("archivedAt").isNotEmpty()
                        ProjectPictureSetting(writer, data.project, data.canModify)
                        NessiePageMargin {
                            NessieFormField(
                                session.proj("createDialog.name"), isRequired = true,
                                error = session.proj("projectSettings.nameRequired")
                                    .takeIf { data.canModify && name.isBlank() },
                            ) {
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
                            NessieFormField(
                                session.proj("editDialog.description"),
                                help = session.proj("editDialog.descriptionHint"),
                            ) {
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
                                        writer.change(
                                            "save-proj", session.proj("projectSettings.changeRefusal.generic"),
                                            { error ->
                                                abbreviationError = session.projAbbreviationRefusal(error)
                                                abbreviationError ?: session.projChangeRefusal(error)
                                            },
                                        ) {
                                            session.exchange(
                                                "/api/v1/tasks/projects/$seg",
                                                "PATCH",
                                                JSONObject()
                                                    .put("name", trimmed)
                                                    .put("abbreviation", short)
                                                    .put("description", desc.trim())
                                                    .put("visibility", visibility),
                                            )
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
                                            writer.change(
                                                "restore", session.proj("projectSettings.changeRefusal.generic"),
                                                session::projChangeRefusal,
                                            ) { session.exchange("${writer.path}/restore", "POST", JSONObject()) }
                                        },
                                    )
                                } else {
                                    NessieListRow(
                                        session.proj("shell.projects.archive"),
                                        leading = NessieRowLeading.Icon(NessieIconName.Archive, NessieTone.Warning),
                                        onClick = { confirmArchive = true },
                                    )
                                }
                            }
                        }
                        ProjectShortcutSetting(writer)
                        ProjectQualitySetting(writer, data.canModify)
                        if (data.canModify) ProjectDeleteSection(session, projectId, data.project.text("name"))
                    }
                }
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
            writer.change(
                "archive", session.proj("projectSettings.changeRefusal.generic"), session::projChangeRefusal,
            ) { session.exchange("${writer.path}/archive", "POST", JSONObject()) }
        },
        onDismiss = { confirmArchive = false },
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
