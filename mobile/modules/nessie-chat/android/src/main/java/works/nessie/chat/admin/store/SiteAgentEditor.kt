package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private fun siteAgentAttribute(value: String): String = value.replace("&", "&amp;")
    .replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&#39;")

/** `/admin/site-agents/:installationId`. */
@Composable
internal fun SiteAgentScreen(session: AdminSession, installationId: String) {
    var row by remember { mutableStateOf<JSONObject?>(null) }
    var draft by remember { mutableStateOf(SiteAgentDraft()) }
    var checked by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var confirming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val path = "$SITE_AGENTS_API/" + segment(installationId)

    suspend fun read() {
        try {
            val answer = session.get(path)
            row = answer
            draft = SiteAgentDraft.of(answer)
            failure = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failure = session.adminText("siteAgents.loadError")
        }
    }

    LaunchedEffect(attempt) {
        if (session.siteAgentsAllowed) read()
    }

    fun save() {
        checked = true
        saved = false
        if (saving || draft.nameError(session) != null || draft.originError(session) != null) return
        saving = true
        error = null
        val body = draft.body()
        scope.launch {
            try {
                session.patch(path, body)
                saved = true
                read()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                error = storeSaid(refused, session.adminText("siteAgents.saveError"))
            } finally {
                saving = false
            }
        }
    }

    fun delete() {
        if (deleting) return
        deleting = true
        error = null
        scope.launch {
            try {
                session.delete(path, JSONObject().put("delete", true))
                session.open("/admin/site-agents")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                error = session.adminText("siteAgents.deleteError")
            } finally {
                deleting = false
            }
        }
    }

    val answer = row
    val name = answer?.text("name").orEmpty()
    AdminScreen(session.page, name.ifEmpty { session.adminText("siteAgents.detailTitle") }) {
        val problem = failure
        when {
            !session.siteAgentsAllowed -> SiteAgentsDenied(session)
            answer != null -> {
                StoreNote(session.adminText("siteAgents.draftExplanation"))
                if (answer.opt("conversationEnabled") == true) {
                    NessieSection {
                        NessieListRow(
                            session.adminText("siteAgents.openAgent"),
                            leading = NessieRowLeading.Icon(NessieIconName.Bot),
                            accessory = NessieRowAccessory.Chevron,
                            onClick = { session.open("/admin/agents/" + segment(answer.text("agentId"))) },
                        )
                    }
                }
                SiteAgentSnippet(session, answer)
                NessieSectionHeader(session.adminText("siteAgents.setupTitle"))
                SiteAgentFields(session, draft, checked) { draft = it }
                StoreBlock {
                    error?.let { NessieNotice(it, tone = NessieTone.Danger) }
                    if (saved) NessieNotice(session.adminText("siteAgents.saved"), tone = NessieTone.Success)
                    val label = if (saving) session.adminText("siteAgents.saving")
                    else session.adminText("siteAgents.save")
                    NessieButton(
                        label, { save() }, variant = NessieButtonVariant.Primary, fullWidth = true,
                        isLoading = saving, enabled = !saving && !deleting,
                    )
                    NessieButton(
                        session.adminText("siteAgents.delete"), { confirming = true }, destructive = true,
                        fullWidth = true, isLoading = deleting, enabled = !saving && !deleting,
                    )
                }
                SiteAgentHostIdentity(session, "$path/host-identity")
            }
            problem != null -> NessieErrorState(problem, onRetry = { attempt++ })
            else -> NessieSpinner()
        }
    }
    NessieConfirm(
        isPresented = confirming,
        title = session.adminText("siteAgents.deleteTitle", "name" to name),
        confirmTitle = session.adminText("siteAgents.delete"),
        cancelTitle = session.adminText("siteAgents.cancel"),
        onConfirm = {
            confirming = false
            delete()
        },
        onDismiss = { confirming = false },
        message = session.adminText("siteAgents.deleteBody"),
    )
}

@Composable
private fun SiteAgentSnippet(session: AdminSession, row: JSONObject) {
    val script = row.text("scriptUrl")
    if (script.isEmpty()) return
    NessieSectionHeader(session.adminText("siteAgents.installTitle"))
    StoreNote(session.adminText("siteAgents.installHelp", "origin" to row.text("frontendOrigin")))
    StoreCodeText(
        session,
        "<script src=\"" + siteAgentAttribute(script) + "\" data-installation=\"" +
            siteAgentAttribute(row.text("publicId")) + "\" defer></script>",
    )
    StoreNote(session.adminText("siteAgents.installBilling"))
}
