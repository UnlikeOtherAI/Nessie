package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** The files an agent works from and the model its reader pays for, read before its page can be drawn. */
internal class AdminAgentFiles(val session: AdminSession, val agent: AdminAgentRecord) {
    var documents by mutableStateOf(JSONObject())
        private set
    var failed by mutableStateOf(false)
        private set
    var funding by mutableStateOf<JSONObject?>(null)
        private set
    var settled by mutableStateOf(false)
        private set

    /** Everybody may choose the model for their own conversations, also of an agent they may not change. */
    val modelOnly: Boolean = agent.builtIn || !agent.canEdit(session.viewer)

    /** A built-in agent's instructions come with its record. The others' are in documents that must be readable. */
    val readable: Boolean
        get() = agent.builtIn ||
            !failed && documents.obj("space").opt("canRead") != false && documents.agentHolds("coreDocuments")

    suspend fun load() {
        if (settled) return
        coroutineScope {
            launch { readDocuments() }
            launch { readFunding() }
        }
        settled = true
    }

    suspend fun readDocuments() {
        if (agent.builtIn) return
        try {
            documents = session.get(AdminAgentPath.agent(agent.id, "/docs"))
            failed = false
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            failed = true
        }
    }

    private suspend fun readFunding() {
        if (!modelOnly) return
        funding = try {
            session.get(AdminAgentAutosave.fundingPath(agent))
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            null
        }
    }
}

private class InstructionChoice(val label: String, val body: JSONObject)

/** What an agent is told, and what its instruction files need before anybody can write them again. */
@Composable
internal fun AdminAgentInstructions(form: AdminAgentForm, files: AdminAgentFiles, writable: Boolean) {
    val session = files.session
    val agent = files.agent
    val scope = rememberCoroutineScope()
    val actions = rememberAdminAgentActions(session)
    var choice by remember { mutableStateOf<InstructionChoice?>(null) }
    val core = files.documents.obj("core")
    val space = files.documents.optJSONObject("space")
    val pending = if (core.text("state") == "draft_pending") core.rows("files") else emptyList()
    if (writable) AdminAgentIdentityFields(form)
    when {
        !agent.builtIn && space != null && !space.optBoolean("canRead") ->
            AdminAgentNote(session.adminText("agentPage.instructions.noDocumentAccess"))
        core.text("state") == "restore_required" && !files.failed -> Restoring(files, core)
        !form.instructionsReadable ->
            AdminAgentNote(session.adminText("agentPage.instructions.loadError"), tone = NessieTone.Danger) {
                NessieButton(
                    session.adminText("agentPage.instructions.retry"), { scope.launch { files.readDocuments() } },
                    size = NessieButtonSize.Compact,
                )
            }
        else -> {
            if (space?.optBoolean("canRead") == true) {
                for (file in pending) key(file.text("pageId")) {
                    val allowed = core.optBoolean("canEdit") && writable
                    WaitingFile(session, space.id, file, allowed, enabled = actions.busy == null) { choice = it }
                }
                actions.refusal?.let { refusal ->
                    AdminAgentNote(
                        when (refusal.agentStatus) {
                            403 -> session.adminText("common.forms.forbidden")
                            409 -> session.adminText("agentPage.instructions.changed")
                            else -> session.adminText("common.forms.actionFailed")
                        },
                        tone = NessieTone.Danger, onDismiss = { actions.clear() },
                    )
                }
            }
            if (core.text("state") == "long" || core.optBoolean("long")) {
                AdminAgentNote(session.adminText("agentPage.instructions.longAdvice"))
            }
            val roles = pending.map { it.text("role") }
            AdminAgentBehaviourFields(
                form, readOnly = !writable, instructionsLocked = "identity" in roles,
                styleLocked = "working_rules" in roles,
            )
        }
    }
    val chosen = choice
    NessieConfirm(
        isPresented = chosen != null, title = chosen?.label.orEmpty(),
        confirmTitle = session.adminText("agentPage.instructions.confirmChoice"),
        cancelTitle = session.adminText("common.cancel"), destructive = false,
        onConfirm = {
            if (chosen != null) actions.run("reconcile") {
                session.post(AdminAgentPath.agent(agent.id, "/core-documents/reconcile"), chosen.body)
                files.readDocuments()
            }
        },
        onDismiss = { choice = null },
    )
}

/** A required file somebody archived, which its manager can bring back. */
@Composable
private fun Restoring(files: AdminAgentFiles, core: JSONObject) {
    val session = files.session
    val actions = rememberAdminAgentActions(session)
    val allowed = core.optBoolean("canRestore")
    val busy = actions.busy != null
    NessieSection(
        title = session.adminText("agentPage.instructions.restoreTitle"),
        footer = session.adminText("agentPage.instructions.restoreDescription"),
    ) {
        for (file in core.rows("files")) key(file.text("pageId")) {
            NessieListRow(
                file.text("filename"),
                subtitle = when {
                    !allowed -> session.adminText("agentPage.instructions.restoreOwner")
                    busy -> session.adminText("agentPage.instructions.restoring")
                    else -> session.adminText("agentPage.instructions.restoreFile")
                },
                leading = NessieRowLeading.Icon(NessieIconName.Undo),
                onClick = if (!allowed || busy) null else ({
                    actions.run("restore") {
                        val body = agentBody(
                            "role" to file.text("role"), "pageId" to file.text("pageId"),
                            "expectedPublishedVersionId" to file.text("versionId"),
                        )
                        session.post(AdminAgentPath.agent(files.agent.id, "/core-documents/restore"), body)
                        files.readDocuments()
                    }
                }),
            )
        }
    }
    if (actions.problem != null) {
        AdminAgentNote(
            session.adminText("agentPage.instructions.restoreFailed"), tone = NessieTone.Danger,
            onDismiss = { actions.clear() },
        )
    }
}

/** A newer draft of a file, and the two things that can become of it. */
@Composable
private fun WaitingFile(
    session: AdminSession, space: String, file: JSONObject, allowed: Boolean, enabled: Boolean,
    choose: (InstructionChoice) -> Unit,
) {
    val draft = file.optJSONObject("draft")
    val name = if (file.text("role") == "identity") "AGENTS.md" else "personality.md"
    val published = session.adminText(
        "agentPage.instructions.published", "file" to name,
        "version" to file.agentWhole("publishedVersionNumber").toString(),
    )
    AdminAgentNote(published, tone = NessieTone.Warning) {
        if (draft == null || !allowed) {
            NessieText(
                session.adminText("agentPage.instructions.draftOwner"), role = NessieTextRole.Label,
                color = NessieColorRole.InkMuted,
            )
        }
    }
    if (draft == null) return
    val version = "version" to draft.agentWhole("versionNumber").toString()
    val date = "date" to session.agentWords.date(draft.text("createdAt"))
    val address = AdminAgentPath.query(
        "/knowledge-base/spaces/" + segment(space) + "/items/" + segment(file.text("pageId")),
        "versionId" to draft.text("versionId"), "draftRevision" to draft.agentWhole("draftRevision").toString(),
    )
    NessieSection {
        NessieListRow(
            session.adminText("agentPage.instructions.openDraft"),
            subtitle = if (draft.text("authorType") == "user") {
                session.adminText("agentPage.instructions.userDraft", version, date)
            } else {
                session.adminText("agentPage.instructions.agentDraft", version, date)
            },
            leading = NessieRowLeading.Icon(NessieIconName.Document), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(address) },
        )
    }
    if (!allowed) return
    fun decide(action: String, label: String) = choose(
        InstructionChoice(
            label,
            agentBody(
                "role" to file.text("role"), "pageId" to file.text("pageId"), "action" to action,
                "expectedPublishedVersionId" to file.text("expectedPublishedVersionId"),
                "expectedLatestVersionId" to draft.text("versionId"),
                "expectedDraftRevision" to draft.agentWhole("draftRevision"),
            ),
        ),
    )
    val use = session.adminText("agentPage.instructions.useDraft", version)
    val keep = session.adminText("agentPage.instructions.keepPublished")
    AdminAgentButton(use, enabled = enabled) { decide("publish_draft", use) }
    AdminAgentButton(keep, enabled = enabled) { decide("keep_published", keep) }
}
