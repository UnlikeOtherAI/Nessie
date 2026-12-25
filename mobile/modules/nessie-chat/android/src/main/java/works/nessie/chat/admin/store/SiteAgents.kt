package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal const val SITE_AGENTS_API = "/api/v1/comms/site-agents"

internal val AdminSession.siteAgentsAllowed: Boolean
    get() = viewer.isOwnerOrAdmin && viewer.teamId.isNotEmpty()

/** Why site agents cannot be managed here: not an administrator, or no team chosen. */
@Composable
internal fun SiteAgentsDenied(session: AdminSession) {
    val admin = session.viewer.isOwnerOrAdmin
    val title = if (admin) session.adminText("siteAgents.chooseTeamTitle")
    else session.adminText("siteAgents.adminOnlyTitle")
    val message = if (admin) session.adminText("siteAgents.chooseTeam")
    else session.adminText("siteAgents.adminOnly")
    NessieEmptyState(title, message = message)
}

/** `/admin/site-agents`: every site with its own agent. */
@Composable
internal fun SiteAgentsScreen(session: AdminSession) {
    var revision by remember { mutableIntStateOf(0) }

    AdminScreen(session.page, session.adminText("agents.list.title"), onRefresh = { revision++ }) {
        StoreHomeTabs(session, "/admin/site-agents")
        if (!session.siteAgentsAllowed) {
            SiteAgentsDenied(session)
        } else {
            StoreNote(session.adminText("siteAgents.intro"))
            StoreBlock {
                NessieButton(
                    session.adminText("siteAgents.add"), { session.open("/admin/site-agents/new") },
                    icon = NessieIconName.Plus, variant = NessieButtonVariant.Primary, fullWidth = true,
                )
            }
            StoreLoad(
                revision,
                { JSONObject().put("rows", JSONArray(session.storeRows(SITE_AGENTS_API))) },
                { session.adminText("siteAgents.loadError") },
            ) { data ->
                val rows = data.rows("rows")
                if (rows.isEmpty()) {
                    NessieEmptyState(
                        session.adminText("siteAgents.emptyTitle"),
                        message = session.adminText("siteAgents.empty"),
                    )
                } else {
                    NessieSection {
                        for (row in rows) key(row.id) {
                            NessieListRow(
                                row.text("name"), subtitle = row.text("frontendOrigin"),
                                meta = session.adminText("siteAgents.draftStatus"),
                                leading = NessieRowLeading.Icon(NessieIconName.Bot),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { session.open("/admin/site-agents/" + segment(row.id)) },
                            )
                        }
                    }
                }
            }
        }
    }
}

/** The four things a person says about a site. */
internal data class SiteAgentDraft(
    val name: String = "",
    val origin: String = "",
    val instructions: String = "",
    val enabled: Boolean = false,
) {
    fun nameError(session: AdminSession): String? =
        if (name.isBlank()) session.adminText("siteAgents.requiredField") else null

    fun originError(session: AdminSession): String? {
        val value = origin.trim()
        if (value.isEmpty()) return session.adminText("siteAgents.requiredField")
        val uri = Uri.parse(value)
        val web = uri.scheme?.lowercase() in listOf("http", "https") && !uri.host.isNullOrEmpty()
        return if (web) null else session.adminText("siteAgents.invalidSite")
    }

    fun body(): JSONObject = JSONObject()
        .put("name", name).put("frontendOrigin", origin).put("instructions", instructions)
        .put("conversationEnabled", enabled)

    companion object {
        fun of(row: JSONObject) = SiteAgentDraft(
            row.text("name"), row.text("frontendOrigin"), row.text("instructions"),
            row.opt("conversationEnabled") == true,
        )
    }
}

@Composable
internal fun SiteAgentFields(
    session: AdminSession, draft: SiteAgentDraft, checked: Boolean, change: (SiteAgentDraft) -> Unit,
) {
    val nameError = draft.nameError(session).takeIf { checked }
    val originError = draft.originError(session).takeIf { checked }
    StoreBlock {
        NessieFormField(session.adminText("siteAgents.name"), isRequired = true, error = nameError) {
            NessieTextField(
                draft.name, { change(draft.copy(name = it)) }, session.adminText("siteAgents.name"),
                hasError = nameError != null,
            )
        }
        NessieFormField(
            session.adminText("siteAgents.site"), isRequired = true,
            help = session.adminText("siteAgents.siteHelp"), error = originError,
        ) {
            NessieTextField(
                draft.origin, { change(draft.copy(origin = it)) }, "https://example.com",
                hasError = originError != null,
            )
        }
    }
    NessieSection {
        NessieSwitchRow(
            session.adminText("siteAgents.conversationEnabled"), draft.enabled,
            { change(draft.copy(enabled = it)) },
            detail = session.adminText("siteAgents.conversationHelp"),
        )
    }
    StoreBlock {
        NessieFormField(
            session.adminText("siteAgents.instructions"),
            help = session.adminText("siteAgents.instructionsHelp"),
        ) {
            NessieTextArea(
                draft.instructions, { change(draft.copy(instructions = it)) },
                session.adminText("siteAgents.instructions"), maxLines = 16,
            )
        }
    }
}

/** `/admin/site-agents/new`. */
@Composable
internal fun NewSiteAgentScreen(session: AdminSession) {
    val id = remember { UUID.randomUUID().toString() }
    var draft by remember { mutableStateOf(SiteAgentDraft()) }
    var checked by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun create() {
        checked = true
        if (saving || draft.nameError(session) != null || draft.originError(session) != null) return
        saving = true
        error = null
        val body = draft.body().put("id", id)
        scope.launch {
            try {
                val saved = session.post(SITE_AGENTS_API, body)
                session.open("/admin/site-agents/" + segment(saved.id.ifEmpty { id }))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                error = storeSaid(refused, session.adminText("siteAgents.saveError"))
            } finally {
                saving = false
            }
        }
    }

    AdminScreen(session.page, session.adminText("siteAgents.newTitle")) {
        if (!session.siteAgentsAllowed) {
            SiteAgentsDenied(session)
        } else {
            StoreNote(session.adminText("siteAgents.createIntro"))
            SiteAgentFields(session, draft, checked) { draft = it }
            StoreBlock {
                error?.let { NessieNotice(it, tone = NessieTone.Danger) }
                val label = if (saving) session.adminText("siteAgents.saving")
                else session.adminText("siteAgents.saveSetup")
                NessieButton(
                    label, { create() }, variant = NessieButtonVariant.Primary, fullWidth = true,
                    isLoading = saving, enabled = !saving,
                )
                NessieButton(
                    session.adminText("siteAgents.cancel"), { session.open("/admin/site-agents") },
                    variant = NessieButtonVariant.Plain, fullWidth = true, enabled = !saving,
                )
            }
        }
    }
}
