package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** What Start chat will do with who is ticked (`planNewChat` in `admin/src/family/chat/new-chat.ts`). */
internal sealed interface FamilyNewChatPlan {
    data object Empty : FamilyNewChatPlan
    data class OneToOne(val user: String?, val agent: String?) : FamilyNewChatPlan
    data class Group(val users: List<String>, val agents: List<String>) : FamilyNewChatPlan

    /** A helper that only ever chats one to one was picked with others. */
    data class OneToOneOnly(val agent: String) : FamilyNewChatPlan

    companion object {
        fun of(users: List<String>, agents: List<String>, oneToOneOnly: (String) -> Boolean): FamilyNewChatPlan {
            val total = users.size + agents.size
            if (total == 0) return Empty
            if (total == 1) return OneToOne(users.firstOrNull(), agents.firstOrNull())
            agents.firstOrNull(oneToOneOnly)?.let { return OneToOneOnly(it) }
            return Group(users, agents)
        }

        /** A group chat's address: unique, never shown in the family, since its name is its topic. */
        fun groupLabel(): String {
            val letters = "0123456789abcdefghijklmnopqrstuvwxyz"
            return "chat-" + (0 until 8).map { letters.random() }.joinToString("")
        }
    }
}

private data class FamilyNewChatData(
    val viewer: FamilyViewer, val people: List<JSONObject>, val helpers: List<JSONObject>, val projectId: String?,
)

private suspend fun PageSession.familyNewChat(): FamilyNewChatData = coroutineScope {
    val agents = async { familyOptional { projRows("/api/v1/agents") }.orEmpty() }
    val project = async { familyOptional { familyProjectId() } }
    val users = async { projRows("/api/v1/identity/users") }
    val viewer = familyViewer()
    val others = users.await().filter { it.id != route.user && it.text("deactivatedAt").isEmpty() }
    // The helpers this person may already address: every one for a parent, and for anybody their
    // own Nessie and the helpers opened to the family.
    val offered = agents.await().filter {
        (viewer.parent || it.optBoolean("dmAddressable") || it.optBoolean("memberConversations")) &&
            (it.text("agentKind") == "personal_assistant" || !it.optBoolean("systemManaged"))
    }
    FamilyNewChatData(viewer, others, offered, project.await())
}

private suspend fun PageSession.familyStartChat(plan: FamilyNewChatPlan, data: FamilyNewChatData, name: String): String {
    val rooms = "/api/v1/messaging/channels"
    return when (plan) {
        is FamilyNewChatPlan.OneToOne -> post(
            "$rooms/conversations",
            JSONObject().put("agentIds", JSONArray(listOfNotNull(plan.agent)))
                .put("userIds", JSONArray(listOfNotNull(plan.user)))).id
        is FamilyNewChatPlan.Group -> {
            val project = data.projectId ?: return ""
            val room = post(rooms, JSONObject().put("label", FamilyNewChatPlan.groupLabel())
                .put("projectId", project).put("teamId", route.team).put("visibility", "protected"))
            val path = "$rooms/${segment(room.id)}"
            val topic = name.trim().take(120)
            if (topic.isNotEmpty()) exchange(path, "PATCH", JSONObject().put("topic", topic))
            plan.users.forEach { post("$path/members", JSONObject().put("userId", it)) }
            plan.agents.forEach {
                post("/api/v1/agents/${segment(it)}/bindings", JSONObject().put("channelId", room.id))
            }
            room.id
        }
        else -> ""
    }
}

/**
 * `/family/chat/new` — pick people, add helpers, name it if you like. One person or one helper
 * opens the one-to-one chat that already exists; several make a group chat, a closed room in the
 * family's own project. The address can arrive with someone already ticked ("Message Dad" on a
 * person, "Chat" on a helper).
 */
@Composable
internal fun FamilyNewChatPage(session: PageSession, persons: List<String>, helper: String) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val read = readPage(session.route.owner, actions.version) { session.familyNewChat() }
    val data = read.value
    var people by remember { mutableStateOf(emptySet<String>()) }
    var helpers by remember { mutableStateOf(emptySet<String>()) }
    var seeded by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var starting by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(data) {
        if (data == null || seeded) return@LaunchedEffect
        seeded = true
        people = persons.filter { asked -> data.people.any { it.id == asked } }.toSet()
        helpers = if (data.helpers.any { it.id == helper }) setOf(helper) else emptySet()
    }
    fun helperName(agent: JSONObject) =
        if (agent.text("agentKind") == "personal_assistant") session.fam("chat.nessie") else agent.text("name")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { NessieTopBar(session.fam("chat.new.title"), leading = familyLeading(session)) },
    ) {
        when {
            data == null && read.failed -> NessieErrorState(session.fam("chat.error"), onRetry = actions::refresh)
            data == null -> NessieSkeleton()
            else -> {
                // Ticked people and helpers in the order the screen lists them.
                val plan = FamilyNewChatPlan.of(
                    data.people.map { it.id }.filter { it in people },
                    data.helpers.map { it.id }.filter { it in helpers },
                ) { id ->
                    val agent = data.helpers.firstOrNull { it.id == id }
                    agent == null || agent.optBoolean("dmAddressable") || agent.optBoolean("systemManaged") ||
                        !data.viewer.parent
                }
                NessieSection(title = session.fam("chat.new.who")) {
                    if (data.people.isEmpty()) {
                        NessiePageMargin { NessieText(session.fam("chat.new.nobody"), color = NessieColorRole.InkMuted) }
                    }
                    data.people.forEach { person ->
                        key(person.id) {
                            NessieChoiceRow(
                                person.text("displayName"), person.id in people,
                                { people = if (person.id in people) people - person.id else people + person.id },
                                kind = NessieChoiceKind.Multiple,
                            )
                        }
                    }
                }
                if (data.helpers.isNotEmpty()) {
                    NessieSection(title = session.fam("chat.new.helpers")) {
                        data.helpers.forEach { agent ->
                            key(agent.id) {
                                NessieChoiceRow(
                                    helperName(agent), agent.id in helpers,
                                    { helpers = if (agent.id in helpers) helpers - agent.id else helpers + agent.id },
                                    detail = agent.text("role").ifEmpty { null }, kind = NessieChoiceKind.Multiple,
                                )
                            }
                        }
                    }
                }
                if (plan is FamilyNewChatPlan.OneToOneOnly) {
                    data.helpers.firstOrNull { it.id == plan.agent }?.let { lonely ->
                        NessiePageMargin {
                            NessieNotice(session.fam("chat.new.oneToOneOnly", "name" to helperName(lonely)))
                        }
                    }
                }
                if (plan is FamilyNewChatPlan.Group) {
                    NessiePageMargin {
                        NessieFormField(session.fam("chat.new.name"), help = session.fam("chat.new.nameHint")) {
                            NessieTextField(name, { name = it }, session.fam("chat.new.namePlaceholder"), maxLength = 120)
                        }
                    }
                }
                if (failed) FamilyRefusalLine(session.fam("chat.new.failed"))
                val canStart = plan is FamilyNewChatPlan.OneToOne ||
                    (plan is FamilyNewChatPlan.Group && data.projectId != null)
                NessiePageMargin {
                    NessieButton(
                        session.fam(if (starting) "chat.new.starting" else "chat.new.start"),
                        {
                            starting = true
                            failed = false
                            scope.launch {
                                try {
                                    val channel = session.familyStartChat(plan, data, name)
                                    // The chat that was started or found shows in this screen's place.
                                    if (channel.isEmpty()) failed = true
                                    else session.replace(FamilyPaths.conversation(channel))
                                } catch (error: CancellationException) {
                                    throw error
                                } catch (_: Exception) {
                                    failed = true
                                } finally {
                                    starting = false
                                }
                            }
                        },
                        modifier = Modifier.testTag("family.newChat.start"),
                        variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = starting,
                        enabled = !starting && canStart,
                    )
                }
            }
        }
    }
}
