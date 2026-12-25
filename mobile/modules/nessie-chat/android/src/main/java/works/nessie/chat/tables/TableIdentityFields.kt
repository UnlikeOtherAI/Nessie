package works.nessie.chat

import androidx.compose.runtime.Composable
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/** A project a table can belong to. */
internal data class TableProjectChoice(val id: String, val name: String)

/** The projects a table may be limited to, and whether the reader is a guest, who has their
 * projects and not the team. */
internal data class TableAudienceChoices(
    val projects: List<TableProjectChoice> = emptyList(),
    val isGuest: Boolean = false,
) {
    /** Where a new table starts: the project it was opened from, else the whole team. */
    fun initialAudience(projectId: String?): TableAudience = when {
        projectId != null -> TableAudience.Project(projectId)
        isGuest -> TableAudience.Project("")
        else -> TableAudience.Team
    }
}

/** The live projects the reader can limit a table to. A read that fails leaves the list empty;
 * creating or saving then answers with the server's own refusal. */
internal suspend fun PageSession.tableAudienceChoices(): TableAudienceChoices = try {
    val guest = get("/api/auth/me").obj("context").optString("standing") == "guest"
    val projects = projRows("/api/v1/tasks/projects").filter { it.isNull("archivedAt") }
        .map { TableProjectChoice(it.optString("id"), it.optString("name")) }
    TableAudienceChoices(projects, guest)
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    TableAudienceChoices()
}

/** Name, "What is one row?" and "Who can see and change it", shared by New table and Table settings.
 * `teamRefusal` says why the whole team cannot be picked. */
@Composable
internal fun TableIdentityFields(
    session: PageSession,
    name: String,
    onName: (String) -> Unit,
    description: String,
    onDescription: (String) -> Unit,
    audience: TableAudience,
    onAudience: (TableAudience) -> Unit,
    choices: TableAudienceChoices,
    teamRefusal: String? = null,
) {
    NessieFormField(session.tables("newTable.name"), isRequired = true) {
        NessieTextField(name, onName, session.tables("newTable.namePlaceholder"))
    }
    NessieFormField(session.tables("newTable.description")) {
        NessieTextField(description, onDescription, session.tables("newTable.descriptionPlaceholder"))
    }
    NessieFormField(session.tables("audience.label")) {
        TableAudiencePicker(session, audience, onAudience, choices, teamRefusal)
    }
}

/** "Who can see and change it": the whole team, or one project's people. */
@Composable
internal fun TableAudiencePicker(
    session: PageSession,
    audience: TableAudience,
    onAudience: (TableAudience) -> Unit,
    choices: TableAudienceChoices,
    teamRefusal: String? = null,
) {
    if (!choices.isGuest) {
        if (teamRefusal != null) {
            NessieText(teamRefusal, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        } else {
            NessieChoiceRow(
                session.tables("audience.team"), audience == TableAudience.Team,
                { onAudience(TableAudience.Team) }, detail = session.tables("audience.teamHelp"),
            )
        }
        NessieChoiceRow(
            session.tables("audience.project"), audience != TableAudience.Team,
            {
                if (audience == TableAudience.Team) {
                    onAudience(TableAudience.Project(choices.projects.firstOrNull()?.id.orEmpty()))
                }
            },
            detail = session.tables("audience.projectHelp"),
        )
    }
    if (audience is TableAudience.Project) {
        NessieSelect(
            session.tables("audience.chooseProject"), audience.id.ifEmpty { null },
            { onAudience(TableAudience.Project(it)) },
            choices.projects.map { NessieOption(it.id, it.name) },
        )
    }
}
