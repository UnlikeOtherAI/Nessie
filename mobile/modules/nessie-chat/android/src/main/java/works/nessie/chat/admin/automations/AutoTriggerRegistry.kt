package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/** Whom a new trigger wakes when the editor is opened from somewhere, and what it already knows. */
internal data class AutoTriggerTarget(
    val agentId: String = "",
    val installationId: String = "",
    val channelId: String = "",
    val name: String = "",
    /** The space, folder and pages a document trigger is opened on. */
    val document: AutoDocumentForm? = null,
    /** The person has nothing to choose: it was opened from that very agent or workflow. */
    val locked: Boolean = true,
) {
    companion object {
        fun installation(id: String) = AutoTriggerTarget(installationId = id)
    }
}

/** The names behind a trigger's ids: agents, conversations and workflows (`useTriggerRegistry`). */
internal class AutoTriggerRegistry(private val session: AdminSession) {
    var agents by mutableStateOf(emptyList<AutoValue>())
        private set
    var channels by mutableStateOf(emptyList<AutoValue>())
        private set
    var installations by mutableStateOf(emptyList<AutoValue>())
        private set
    var projects by mutableStateOf(emptyList<AutoValue>())
        private set
    var templates by mutableStateOf(emptyList<AutoValue>())
        private set

    /** The editor chooses its first agent and conversation from these, so it waits for them. */
    var loaded by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set

    suspend fun load() = coroutineScope {
        failed = false
        val admin = session.viewer.isOwnerOrAdmin
        val assistant = async { read("/api/v1/messaging/personal-assistant") }
        val rooms = async { read("/api/v1/messaging/channels") }
        val work = async { read("/api/v1/tasks/projects") }
        val placed = async { if (admin) read("/api/v1/workflows/workflow-installations?limit=100") else null }
        val designs = async { if (admin) read("/api/v1/workflows?limit=100") else null }
        val agentList = read("/api/v1/agents")
        val channelList = rooms.await()
        val mine = assistant.await()?.get("agent") ?: AutoValue.NULL
        val known = work.await()
        val installed = placed.await()
        val designed = designs.await()
        if (agentList == null || channelList == null) {
            failed = !loaded
            return@coroutineScope
        }
        // The agents list leaves out the person's own assistant, which holds triggers too.
        val listed = agentList.items
        agents = if (mine.id.isEmpty() || listed.any { it.id == mine.id }) listed else listed + mine
        channels = channelList.items
        projects = known?.items ?: projects
        installations = installed?.items ?: installations
        templates = designed?.items ?: templates
        loaded = true
    }

    private suspend fun read(path: String): AutoValue? = try {
        session.autoRead(path)
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Exception) {
        null
    }

    /** The same registry, with fewer to choose from. */
    fun narrowed(agents: List<AutoValue>, channels: List<AutoValue>): AutoTriggerRegistry {
        val registry = AutoTriggerRegistry(session)
        registry.agents = agents
        registry.channels = channels
        registry.projects = projects
        registry.loaded = true
        return registry
    }

    fun agent(id: String): AutoValue? = if (id.isEmpty()) null else agents.firstOrNull { it.id == id }
    fun channel(id: String): AutoValue? = if (id.isEmpty()) null else channels.firstOrNull { it.id == id }

    /** "Nightly digest · 1a2b3c4d". */
    fun installationName(installation: AutoValue): String {
        val short = installation.id.take(8)
        val template = templates.firstOrNull { it.id == installation["workflowTemplateId"].text }
        val name = Auto.filled(template?.get("name")?.text)
            ?: return session.adminText("triggers.target.workflow", "id" to short)
        return "$name · $short"
    }

    /** Whom a trigger wakes and where, in one line (`formatTriggerTarget`). */
    fun target(trigger: AutoValue): String {
        val agentId = trigger["agentId"].text
        if (agentId.isNotEmpty()) {
            val name = agent(agentId)?.get("name")?.text.orEmpty().ifEmpty { trigger["agentName"].text }
            if (name.isEmpty()) return session.adminText("triggers.target.agent", "id" to agentId.take(8))
            val channel = channel(trigger["targetChannelId"].text) ?: return name
            return session.adminText(
                "triggers.target.agentInChannel", "agent" to name, "channel" to channelName(channel))
        }
        val workflow = trigger["workflowInstallationId"].text
        if (workflow.isEmpty()) return session.adminText("triggers.target.unassigned")
        installations.firstOrNull { it.id == workflow }?.let { return installationName(it) }
        return session.adminText("triggers.target.workflowLower", "id" to workflow.take(8))
    }

    /** The name a person knows an agent by: a built-in one by its product name (`agentDisplayName`). */
    fun agentName(agent: AutoValue): String = when (if (agent["systemManaged"].yes) agent["systemSlug"].text else "") {
        "app-release-agent" -> session.adminText("agents.identity.blueprints.appReleaseAgent")
        "agent-designer" -> session.adminText("agents.identity.blueprints.agentDesigner")
        "dashboard-designer" -> session.adminText("agents.identity.blueprints.dashboardDesigner")
        "delivery-manager" -> session.adminText("agents.identity.blueprints.deliveryManager")
        "cfo" -> session.adminText("agents.identity.blueprints.cfo")
        else -> if (agent["agentKind"].text == "personal_assistant") {
            session.adminText("agents.personalAssistant.title")
        } else {
            agent["name"].text
        }
    }

    companion object {
        /** Channels of the same name in two projects are told apart by their project. */
        fun channelName(channel: AutoValue): String {
            val label = channel["label"].text
            if (channel["type"].text == "dm") return label
            val project = channel["projectName"].text
            return if (channel["scope"].text == "project" && project.isNotEmpty()) "$project / #$label" else "#$label"
        }

        /** An ordinary, live, public channel of a project: everybody who reads a ticket or document can open it. */
        fun isProjectRoom(channel: AutoValue): Boolean =
            channel["type"].text == "standard" && channel["systemChannelType"].text.isEmpty() &&
                !channel["isGroupDm"].yes && channel["scope"].text != "standalone" &&
                channel["visibility"].text == "public" && channel["archivedAt"].text.isEmpty()

        /** A room whose repository can be connected from it (`isRepositorySetupChannel`). */
        fun isRepositoryRoom(channel: AutoValue?): Boolean = channel != null &&
            channel["type"].text == "standard" && channel["scope"].text == "project" &&
            channel["projectId"].text.isNotEmpty() && channel["systemChannelType"].text.isEmpty() &&
            channel["archivedAt"].text.isEmpty() && !channel["isGroupDm"].yes
    }
}
