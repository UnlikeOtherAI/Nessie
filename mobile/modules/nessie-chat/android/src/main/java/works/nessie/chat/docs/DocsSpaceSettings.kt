package works.nessie.chat

import android.text.format.Formatter
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private class DocsSpaceFacts(
    val space: JSONObject, val people: List<DocsPerson>, val agents: List<JSONObject>,
    val projectName: String, val folderUsage: JSONObject, val totalUsage: JSONObject,
) {
    val projectFolder = space.obj("metadata").optBoolean("projectDocuments")

    /** A project's folder, an agent's home and a person's own documents stay. */
    val deletable = space.optBoolean("canWrite") && !projectFolder &&
        !space.obj("metadata").optBoolean("personal") && space.text("ownerAgentId").isEmpty()
}

private suspend fun facts(session: PageSession, spaceId: String): DocsSpaceFacts {
    val space = DocsApi.space(session, spaceId)
    val manages = space.optBoolean("canManageAccess")
    val projectName = if (space.obj("metadata").optBoolean("projectDocuments")) {
        session.projRows("/api/v1/tasks/projects").firstOrNull { it.id == space.text("projectId") }
            ?.text("name").orEmpty()
    } else {
        ""
    }
    return DocsSpaceFacts(
        space,
        if (manages) DocsApi.teamPeople(session) else emptyList(),
        if (manages) session.projRows("/api/v1/agents") else emptyList(),
        projectName,
        DocsApi.storage(session, "space", spaceId),
        DocsApi.storage(session, "organization"),
    )
}

/** A folder's settings. Each one is saved as it changes. */
@Composable
internal fun DocsSpaceSettings(
    session: PageSession, spaceId: String,
    /** Called once the folder has been deleted. */
    deleted: () -> Unit,
) {
    val actions = rememberActions()
    val read = readPage("docs-space:$spaceId", actions.version) { facts(session, spaceId) }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    val found = read.value
    if (found == null) {
        if (read.loading) NessieSkeleton(variant = NessieSkeletonVariant.List)
        else NessieErrorState(session.docs("share.loadFailed"), onRetry = actions::refresh)
        return
    }
    fun save(changes: JSONObject) {
        actions.submitRecovering("space", { it.refusal(session.docs("space.saveError")) }) {
            DocsApi.updateSpace(session, spaceId, changes)
            actions.refresh()
        }
    }
    DocsSpaceNaming(session, spaceId, found, actions)
    if (found.space.optBoolean("canManageAccess")) DocsSpaceAccess(session, found, ::save)
    DocsSpaceStorage(session, found)
    if (found.deletable) DocsSpaceDelete(session, spaceId, found, actions, deleted)
}

@Composable
private fun DocsSpaceNaming(session: PageSession, spaceId: String, found: DocsSpaceFacts, actions: PageActions) {
    var name by remember(spaceId) { mutableStateOf(found.space.text("name")) }
    var details by remember(spaceId) { mutableStateOf(found.space.text("description")) }
    // What the server holds, so the same words are not sent twice.
    var saved by remember(spaceId) { mutableStateOf(name to details) }
    LaunchedEffect(name, details) {
        delay(1_000)
        val changes = JSONObject()
        val title = name.trim()
        if (!found.projectFolder && title.isNotEmpty() && title != saved.first) changes.put("name", title)
        val text = details.trim()
        if (text != saved.second) changes.put("description", text.ifEmpty { JSONObject.NULL })
        if (changes.length() == 0) return@LaunchedEffect
        try {
            DocsApi.updateSpace(session, spaceId, changes)
            saved = title.ifEmpty { saved.first } to text
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            actions.submitRecovering("space", { it.refusal(session.docs("space.saveError")) }) { throw error }
        }
    }
    if (found.projectFolder) {
        NessiePageMargin {
            NessieFormField(session.docs("space.projectFolder"), help = session.docs("space.projectFolderName")) {
                NessieText(found.projectName)
            }
        }
    } else {
        NessiePageMargin {
            NessieFormField(
                session.docs("space.name"), isRequired = true,
                error = if (name.isBlank()) session.docs("space.nameRequired") else null,
            ) {
                NessieTextField(name, { name = it }, session.docs("space.name"))
            }
        }
    }
    NessiePageMargin {
        NessieFormField(session.docs("space.description")) {
            NessieTextArea(details, { details = it }, session.docs("space.optionalDescription"))
        }
    }
}

@Composable
private fun DocsSpaceAccess(session: PageSession, found: DocsSpaceFacts, save: (JSONObject) -> Unit) {
    val members = found.space.strings("memberUserIds")
    val agentMembers = found.space.strings("memberAgentIds")
    val restricted = found.space.optBoolean("writeRestricted")
    /** Restricted editing always keeps the person restricting it among the editors. */
    fun withMe(ids: List<String>, keep: Boolean) =
        JSONArray(if (keep && session.route.user !in ids) ids + session.route.user else ids)

    NessieSection(title = session.docs("space.visibility")) {
        for (value in listOf("private", "channel", "team", "project", "organization")) {
            NessieChoiceRow(
                session.docs("space.visibility.$value"), found.space.text("visibility") == value,
                onClick = { save(JSONObject().put("visibility", value)) },
                detail = session.docs("space.visibilityDetail.$value"),
            )
        }
    }
    NessieSwitchRow(
        session.docs("space.restrictEditing"), restricted,
        onChange = { on ->
            save(JSONObject().put("writeRestricted", on).put("memberUserIds", withMe(members, on)))
        },
        detail = session.docs("space.restrictDetail"),
    )
    NessieSection(title = session.docs("space.people")) {
        if (found.people.isEmpty()) {
            NessieEmptyState(session.docs("share.noPeople"), icon = NessieIconName.Users)
        }
        for (person in found.people) {
            val chosen = person.id in members
            NessieChoiceRow(
                person.name, chosen,
                onClick = {
                    val next = if (chosen) members - person.id else members + person.id
                    save(JSONObject().put("memberUserIds", withMe(next, restricted)))
                },
                kind = NessieChoiceKind.Multiple,
            )
        }
    }
    NessieSection(title = session.docs("space.agents")) {
        if (found.agents.isEmpty()) {
            NessieEmptyState(session.docs("space.noAgents"), icon = NessieIconName.Bot)
        }
        for (agent in found.agents) {
            val chosen = agent.id in agentMembers
            NessieChoiceRow(
                agent.text("name"), chosen,
                onClick = {
                    val next = if (chosen) agentMembers - agent.id else agentMembers + agent.id
                    save(JSONObject().put("memberAgentIds", JSONArray(next)))
                },
                kind = NessieChoiceKind.Multiple,
            )
        }
    }
}

@Composable
private fun DocsSpaceStorage(session: PageSession, found: DocsSpaceFacts) {
    val context = LocalContext.current
    fun bytes(usage: JSONObject): String {
        fun format(name: String) =
            usage.text(name).toLongOrNull()?.let { Formatter.formatFileSize(context, it) }
        val used = format("usedBytes") ?: return ""
        return format("limitBytes")?.let { "$used / $it" } ?: used
    }
    NessieSection {
        val used = bytes(found.folderUsage)
        if (used.isNotEmpty()) NessieValueRow(session.docs("space.storageFolder"), used)
        val total = bytes(found.totalUsage)
        if (total.isNotEmpty()) NessieValueRow(session.docs("space.storageTotal"), total)
    }
}

@Composable
private fun DocsSpaceDelete(
    session: PageSession, spaceId: String, found: DocsSpaceFacts, actions: PageActions, deleted: () -> Unit,
) {
    var asking by remember { mutableStateOf(false) }
    NessiePageMargin {
        NessieButton(
            session.docs("space.delete"), { asking = true }, icon = NessieIconName.Trash, destructive = true,
            fullWidth = true,
        )
    }
    NessieConfirm(
        isPresented = asking,
        title = session.docs("space.deleteTitle", "name" to found.space.text("name")),
        message = session.docs("space.deleteBody"),
        confirmTitle = session.docs("space.delete"),
        cancelTitle = session.docs("action.cancel"),
        onConfirm = {
            actions.submitRecovering("delete", { it.refusal(session.docs("error.actionFailed")) }) {
                DocsApi.deleteSpace(session, spaceId)
                deleted()
            }
        },
        onDismiss = { asking = false },
    )
}
