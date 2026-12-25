package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** Table settings: name, what one row is, and who can see the table. */
internal class TableSettingsModel(private val session: PageSession) {
    var name by mutableStateOf("")
    var description by mutableStateOf("")
    var audience by mutableStateOf<TableAudience>(TableAudience.Team)
    var choices by mutableStateOf(TableAudienceChoices())
    var problem by mutableStateOf<String?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    /** Opening a project's table to the whole team is asked about first. */
    var askingWiden by mutableStateOf(false)

    fun prepare(table: TableItem) {
        name = table.name
        description = table.description
        audience = TableAudience.of(table)
        problem = null
    }

    val canSave: Boolean get() = name.trim().isNotEmpty() && audience != TableAudience.Project("") && !busy

    /** Saves what changed. True when there is nothing left to do; a widening asks first. */
    suspend fun save(table: TableItem, widenConfirmed: Boolean): Boolean {
        if (!canSave) return false
        val trimmed = name.trim()
        val audienceChanged = audience != TableAudience.of(table)
        if (audienceChanged && audience == TableAudience.Team && !widenConfirmed) {
            askingWiden = true
            return false
        }
        val nextName = trimmed.takeIf { it != table.name }
        val nextDescription = description.takeIf { it != table.description }
        if (nextName == null && nextDescription == null && !audienceChanged) return true
        busy = true
        problem = null
        try {
            session.updateTable(table.id, nextName, nextDescription, audience.takeIf { audienceChanged })
            return true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
            return false
        } finally {
            busy = false
        }
    }
}

/** The settings sheet's content. */
@Composable
internal fun TableSettingsForm(
    session: PageSession, settings: TableSettingsModel, detail: TableDetail, saved: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    LaunchedEffect(settings) { settings.choices = session.tableAudienceChoices() }
    val refusal = if (detail.table.projectId != null && !detail.access.canWidenToTeam) {
        session.tables(
            "settings.widenNotAllowed",
            "project" to (detail.table.project?.name ?: session.tables("list.aProject")),
        )
    } else null

    TableStack {
        settings.problem?.let { NessieNotice(it, tone = NessieTone.Danger) }
        TableIdentityFields(
            session, settings.name, { settings.name = it }, settings.description, { settings.description = it },
            settings.audience, { settings.audience = it }, settings.choices, refusal,
        )
        NessieText(
            session.tables("settings.agentsCall", "key" to detail.table.key),
            role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle,
        )
    }
    NessieConfirm(
        isPresented = settings.askingWiden,
        title = session.tables("settings.widenTitle", "team" to session.tables("settings.yourTeam")),
        confirmTitle = session.tables("settings.widenConfirm"),
        cancelTitle = session.tables("query.saveView.cancel"),
        onConfirm = {
            settings.askingWiden = false
            scope.launch { if (settings.save(detail.table, widenConfirmed = true)) saved() }
        },
        onDismiss = { settings.askingWiden = false },
        destructive = false,
    )
}
