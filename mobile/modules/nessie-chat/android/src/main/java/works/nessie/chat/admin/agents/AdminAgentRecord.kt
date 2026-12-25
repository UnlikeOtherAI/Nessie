package works.nessie.chat

import java.util.Date
import org.json.JSONObject

/** One section of an agent's page. The last four open from Advanced. */
internal enum class AdminAgentSection(val address: String) {
    About("about"), Skills("skills"), Todos("todos"), Helpers("sub-agents"), Schedule("schedule"),
    Advanced("advanced"), Documents("documents"), Memories("memories"), Access("access"), Activity("activity");

    val isSurface: Boolean get() = this in surfaces

    /** The tab that stays chosen while the section is open. */
    val tab: AdminAgentSection get() = if (isSurface) Advanced else this

    fun title(session: AdminSession): String = when (this) {
        About -> session.adminText("agentPage.tabs.about")
        Skills -> session.adminText("agentPage.tabs.skills")
        Todos -> session.adminText("agentPage.tabs.todos")
        Helpers -> session.adminText("agentPage.tabs.subAgents")
        Schedule -> session.adminText("agentPage.tabs.schedule")
        Advanced -> session.adminText("agentPage.tabs.advanced")
        Documents -> session.adminText("agentPage.tabs.documents")
        Memories -> session.adminText("agentPage.tabs.memories")
        Access -> session.adminText("agentPage.tabs.access")
        Activity -> session.adminText("agentPage.tabs.activity")
    }

    /** What the assistant is told about the section a person is looking at. */
    fun context(session: AdminSession): String = when (this) {
        About -> session.adminText("agentPage.assistant.context.about")
        Skills -> session.adminText("agentPage.assistant.context.skills")
        Todos -> session.adminText("agentPage.assistant.context.todos")
        Helpers -> session.adminText("agentPage.assistant.context.subAgents")
        Schedule -> session.adminText("agentPage.assistant.context.schedule")
        Advanced -> session.adminText("agentPage.assistant.context.advanced")
        Documents -> session.adminText("agentPage.assistant.context.documents")
        Memories -> session.adminText("agentPage.assistant.context.memories")
        Access -> session.adminText("agentPage.assistant.context.access")
        Activity -> session.adminText("agentPage.assistant.context.activity")
    }

    companion object {
        val surfaces get() = listOf(Documents, Memories, Access, Activity)

        fun of(address: String?): AdminAgentSection? = entries.firstOrNull { it.address == address }
    }
}

/** An agent as the API describes it, with the rules about who may do what to it. */
internal data class AdminAgentRecord(val value: JSONObject) {
    enum class Ownership { System, Personal, Person, Team }

    val id: String get() = value.id
    val name: String get() = value.text("name")
    val role: String get() = value.text("role")
    val owner: String get() = value.text("ownerUserId")
    val kind: String get() = value.text("agentKind")
    val slug: String get() = value.text("systemSlug")
    val provider: String get() = value.text("provider")
    val isPrivate: Boolean get() = value.text("visibility") == "private"
    val isAssistant: Boolean get() = kind == "personal_assistant"
    val builtIn: Boolean get() = value.optBoolean("systemManaged")
    val todosEnabled: Boolean get() = value.optBoolean("todosEnabled")
    val localBinding: String get() = value.text("localInferenceBindingId")

    val ownership: Ownership
        get() = when {
            builtIn || isAssistant -> Ownership.System
            isPrivate -> Ownership.Personal
            owner.isEmpty() -> Ownership.Team
            else -> Ownership.Person
        }

    fun canEdit(viewer: AdminViewer): Boolean {
        val own = viewer.userId.isNotEmpty() && owner == viewer.userId
        return when (ownership) {
            Ownership.System -> false
            Ownership.Personal -> own
            Ownership.Person -> viewer.isOwnerOrAdmin || own
            Ownership.Team -> true
        }
    }

    /** Somebody else's personal assistant keeps its picture to its owner. */
    fun showsPicture(viewer: AdminViewer): Boolean =
        !isAssistant || viewer.userId.isNotEmpty() && owner == viewer.userId

    fun picture(viewer: AdminViewer): String =
        if (showsPicture(viewer)) value.text("avatarAttachmentId") else ""

    /** Where a private agent talks with its owner. */
    val home: String
        get() = if (!isPrivate) "" else
            value.text("homeChannelId").ifEmpty { value.agentTexts("channelIds").firstOrNull().orEmpty() }

    fun tabs(managed: Boolean): List<AdminAgentSection> {
        val all = AdminAgentSection.entries.filterNot { it.isSurface }
        if (!builtIn) {
            return if (value.text("parentAgentId").isEmpty()) all else all - AdminAgentSection.Helpers
        }
        return all.filter { tab ->
            when (tab) {
                AdminAgentSection.Todos -> isAssistant || slug.isNotEmpty()
                AdminAgentSection.Schedule -> managed
                AdminAgentSection.Helpers -> slug == "delivery-manager"
                else -> true
            }
        }
    }

    val surfaces: List<AdminAgentSection>
        get() = if (builtIn) listOf(AdminAgentSection.Access) else AdminAgentSection.surfaces

    fun status(session: AdminSession): String = when (value.text("status")) {
        "thinking" -> session.adminText("agents.identity.status.thinking")
        "executing" -> session.adminText("agents.identity.status.executing")
        "waiting_approval" -> session.adminText("agents.identity.status.waiting_approval")
        "waiting_input" -> session.adminText("agents.identity.status.waiting_input")
        "error" -> session.adminText("agents.identity.status.error")
        "offline" -> session.adminText("agents.identity.status.offline")
        else -> session.adminText("agents.identity.status.idle")
    }

    /** Who runs the agent, as the list says it. */
    fun ownerLine(session: AdminSession): String {
        if (builtIn) return session.adminText("agents.ownership.providedByNessie")
        val person = value.optJSONObject("owner") ?: return session.adminText("agents.overhaul.managedByTeam")
        val name = AdminAgentPeople.name(person.text("displayName"))
            ?: session.adminText("agents.ownership.unnamedMember")
        val owned = session.adminText("agents.ownership.ownedByNamed", "name" to name)
        if (person.text("ownerState") != "deactivated") return owned
        return owned + " · " + session.adminText("agents.ownership.noLongerMember")
    }
}

internal object AdminAgentPeople {
    private val gaps = Regex("""[._\-\s]+""")

    /** A person's name, or their address made readable when that is all there is. */
    fun name(raw: String, email: String = ""): String? {
        val asserted = raw.trim()
        if (asserted.isNotEmpty() && !isAddress(asserted)) return asserted
        val address = email.ifEmpty { asserted }.trim()
        val words = address.substringBeforeLast('@').substringBefore('+').split(gaps).filter { it.isNotEmpty() }
        if (words.isEmpty()) return null
        return words.joinToString(" ") { it.replaceFirstChar(Char::uppercase) }
    }

    private fun isAddress(value: String): Boolean {
        val parts = value.split('@')
        return parts.size == 2 && parts.none { it.isEmpty() } && value.none { it.isWhitespace() }
    }
}

/** Whether the computer behind an agent's model answers, in the words of the web's availability label. */
internal data class AdminAgentAvailability(val label: String, val repair: Boolean) {
    companion object {
        /** Only an agent that runs on a computer, or a built-in one that may, has something to say. */
        fun appliesTo(agent: AdminAgentRecord): Boolean =
            runsLocally(agent) || agent.builtIn && (agent.isAssistant || agent.slug == "agent-designer")

        private fun runsLocally(agent: AdminAgentRecord): Boolean =
            agent.provider in setOf("local/ollama", "executor/chatgpt") || agent.localBinding.isNotEmpty()

        fun of(
            session: AdminSession, value: JSONObject, agent: AdminAgentRecord, canRepair: Boolean,
        ): AdminAgentAvailability? {
            val inference = value.optJSONObject("inference")
            val reason = value.text("reason")
            if (inference == null && (!runsLocally(agent) || reason == "unconfigured")) return null
            val current = parseTime(value.text("validUntil"))?.after(Date()) == true
            val state = if (current) value.text("availability") else "unknown"
            val shown = when {
                state == "offline" && reason == "needs_reauthorization" -> "reselect"
                state == "offline" && reason == "not_shared" -> "notShared"
                state == "online" && reason == "busy" -> "busy"
                state == "online" -> if (inference?.optBoolean("sharedWithTeam") == true) "shared" else "online"
                state == "offline" -> "offline"
                else -> "unknown"
            }
            val mayRepair = state != "online" && (canRepair || agent.builtIn)
            if (inference?.text("provider").orEmpty().ifEmpty { agent.provider } == "executor/chatgpt") {
                val label = when (shown) {
                    "reselect" -> session.adminText("agents.availability.chatgpt.reselect")
                    "notShared", "offline" -> session.adminText("agents.availability.chatgpt.offline")
                    "unknown" -> session.adminText("agents.availability.chatgpt.unknown")
                    else -> session.adminText("agents.availability.chatgpt.online")
                }
                return AdminAgentAvailability(label, mayRepair)
            }
            val computer = inference?.text("computerLabel").orEmpty()
            val label = when (shown) {
                "reselect" -> session.adminText("agents.availability.reselect")
                "notShared" -> session.adminText("agents.availability.notShared")
                "busy" -> session.adminText("agents.availability.busy")
                "shared" -> session.adminText("agents.availability.shared", "computer" to computer)
                "online" -> session.adminText("agents.availability.online")
                "offline" -> session.adminText("agents.availability.offline")
                else -> session.adminText("agents.availability.unknown")
            }
            return AdminAgentAvailability(label, mayRepair && shown != "notShared")
        }
    }
}
