package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** `/admin/advanced/agent-templates`: the agents Nessie offers every team. */
@Composable
internal fun AgentTemplatesScreen(session: AdminSession) {
    var uploading by remember { mutableStateOf(false) }
    var creating by remember { mutableStateOf(false) }
    var keys by remember { mutableStateOf<List<String>?>(null) }
    var revision by remember { mutableIntStateOf(0) }

    AdminScreen(session.page, session.adminText("agentStore.templates.title"), onRefresh = { revision++ }) {
        StoreNote(session.adminText("agentStore.templates.description"))
        StoreBlock {
            NessieButton(
                session.adminText("agentStore.templates.upload"), { uploading = true },
                icon = NessieIconName.Upload, variant = NessieButtonVariant.Primary, fullWidth = true,
            )
            NessieButton(
                session.adminText("agentStore.templates.new"), { creating = true }, icon = NessieIconName.Plus,
                fullWidth = true, enabled = keys != null,
            )
        }
        StoreLoad(
            revision,
            {
                session.get(AGENT_TEMPLATES_API).also { data ->
                    keys = data.rows("templates").map { it.text("key") }
                }
            },
            { session.adminText("agentStore.templates.loadError") },
        ) { data ->
            val rows = data.rows("templates")
            if (rows.isEmpty()) {
                NessieEmptyState(session.adminText("agentStore.templates.empty"))
            } else {
                NessieSection {
                    for (row in rows) key(row.text("key")) { AgentTemplateListRow(session, row) }
                }
            }
        }
    }
    NessieSheet(
        session.adminText("agentStore.templates.uploadDialog.title"), isPresented = uploading,
        onClose = { uploading = false }, size = NessieSheetSize.Large,
    ) {
        AgentTemplateUploadSheet(session, null) { key ->
            uploading = false
            session.open(agentTemplatePath(key) + "?tab=check")
        }
    }
    NessieSheet(
        session.adminText("agentStore.templates.newDialog.title"), isPresented = creating,
        onClose = { creating = false }, size = NessieSheetSize.Large,
    ) {
        AgentTemplateNewForm(session, keys.orEmpty()) { creating = false }
    }
}

@Composable
private fun AgentTemplateListRow(session: AdminSession, row: JSONObject) {
    val count = row.optInt("agentCount")
    val state = agentTemplateState(row.text("live"), row.opt("hasUnpublishedChanges") == true)
    val facts = storeJoined(
        listOf(
            session.adminText("agentStore.templates.placementShort." + row.text("placement")),
            if (row.text("interface") == "family") session.adminText("agentStore.templates.familyTeams") else "",
            session.adminText("agentStore.templates.state." + state),
        ),
    )
    val comes = if (count > 1) session.storeComesWith(count - 1) else ""
    NessieListRow(
        row.text("name"), subtitle = storeJoined(listOf(comes, row.text("summary"), facts), "\n"),
        leading = NessieRowLeading.Avatar(row.text("name"), shape = NessieAvatarShape.Tile),
        accessory = NessieRowAccessory.Chevron, subtitleLines = 8,
        onClick = { session.open(agentTemplatePath(row.text("key"))) },
    )
}

/** Start a template with its lead agent; its sub-agents are added on the next page. */
@Composable
private fun AgentTemplateNewForm(session: AdminSession, keys: List<String>, close: () -> Unit) {
    var name by remember { mutableStateOf("") }
    var role by remember { mutableStateOf("") }
    var placement by remember { mutableStateOf("store") }
    var summary by remember { mutableStateOf("") }
    var instructions by remember { mutableStateOf("") }
    var checked by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun missing(value: String): String? =
        if (checked && value.isBlank()) session.adminText("agentStore.templates.required") else null

    fun create() {
        checked = true
        if (saving || listOf(name, role, summary, instructions).any { it.isBlank() }) return
        saving = true
        error = null
        val key = agentTemplateSlug(name, keys.toSet(), 40)
        val draft = agentTemplateStarting(key, placement, name, role, summary, instructions)
        scope.launch {
            try {
                val detail = session.put(
                    "$AGENT_TEMPLATES_API/" + segment(key),
                    JSONObject().put("package", draft).put("revision", 0),
                )
                close()
                session.open(agentTemplatePath(detail.text("key").ifEmpty { key }))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                error = agentTemplateProblems(refused, session.adminText("agentStore.templates.saveFailed"))
            } finally {
                saving = false
            }
        }
    }

    @Composable
    fun line(label: String, value: String, help: String?, change: (String) -> Unit) {
        val problem = missing(value)
        NessieFormField(label, isRequired = true, help = help, error = problem) {
            NessieTextField(value, change, label, hasError = problem != null)
        }
    }

    @Composable
    fun area(label: String, value: String, help: String, change: (String) -> Unit) {
        val problem = missing(value)
        NessieFormField(label, isRequired = true, help = help, error = problem) {
            NessieTextArea(value, change, label, maxLines = 14, hasError = problem != null)
        }
    }

    StoreNote(session.adminText("agentStore.templates.newDialog.intro"))
    StoreBlock {
        line(session.adminText("agentStore.templates.agent.name"), name, null) { name = it }
        line(
            session.adminText("agentStore.templates.agent.role"), role,
            session.adminText("agentStore.templates.agent.roleHelp"),
        ) { role = it }
        NessieFormField(session.adminText("agentStore.templates.listing.placement")) {
            NessieSelect(
                session.adminText("agentStore.templates.listing.placement"), placement, { placement = it },
                listOf(
                    NessieOption("store", session.adminText("agentStore.templates.placement.store")),
                    NessieOption("sub_agent", session.adminText("agentStore.templates.placement.sub_agent")),
                ),
            )
        }
        area(
            session.adminText("agentStore.templates.listing.summary"), summary,
            session.adminText("agentStore.templates.listing.summaryHelp"),
        ) { summary = it }
        area(
            session.adminText("agentStore.templates.agent.instructions"), instructions,
            session.adminText("agentStore.templates.agent.instructionsHelp"),
        ) { instructions = it }
        error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        val label = if (saving) session.adminText("agentStore.templates.saving")
        else session.adminText("agentStore.templates.newDialog.create")
        NessieButton(
            label, { create() }, variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = saving,
            enabled = !saving,
        )
        NessieButton(
            session.adminText("agentStore.templates.cancel"), close, variant = NessieButtonVariant.Plain,
            fullWidth = true, enabled = !saving,
        )
    }
}
