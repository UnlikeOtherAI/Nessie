package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class FamilyNewChatData(
    val people: List<JSONObject>,
    val helpers: List<JSONObject>,
    val home: JSONObject?,
    val parent: Boolean,
)

private sealed interface FamilyNewChatPlan {
    object Empty : FamilyNewChatPlan
    data class OneToOne(val people: List<String>, val helpers: List<String>) : FamilyNewChatPlan
    data class Group(val people: List<String>, val helpers: List<String>) : FamilyNewChatPlan
    /** A helper that only ever chats one to one was picked with others. */
    data class OneToOneOnly(val helper: JSONObject) : FamilyNewChatPlan
}

private fun planNewChat(data: FamilyNewChatData, people: Set<String>, helpers: Set<String>): FamilyNewChatPlan {
    val users = data.people.map { it.id }.filter { it in people }
    val agents = data.helpers.filter { it.id in helpers }
    val total = users.size + agents.size
    if (total == 0) return FamilyNewChatPlan.Empty
    if (total == 1) return FamilyNewChatPlan.OneToOne(users, agents.map { it.id })
    val alone = agents.firstOrNull {
        it.optBoolean("dmAddressable") || it.optBoolean("systemManaged") || !data.parent
    }
    if (alone != null) return FamilyNewChatPlan.OneToOneOnly(alone)
    return FamilyNewChatPlan.Group(users, agents.map { it.id })
}

private const val LABEL_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz"

/**
 * `/family/chat/new` — pick people, add helpers, name it if you like. One person or one helper
 * opens the existing one-to-one conversation; several make a group chat, a closed room in the
 * family's own project. `?person=` and `?helper=` arrive with a choice already made.
 */
@Composable
internal fun FamilyNewChatPage(session: PageSession) {
    val actions = rememberActions()
    val start = rememberActions()
    val read = readPage(session.route.owner, actions.version) {
        val viewer = session.familyViewer()
        FamilyNewChatData(
            familyChoosablePeople(session.projRows("/api/v1/identity/users"), viewer.userId),
            familyChoosableHelpers(session.projRows("/api/v1/agents?scope=all"), viewer.parent),
            familyMainChat(session.projRows("/api/v1/messaging/channels")),
            viewer.parent,
        )
    }
    var people by remember(session.route.owner) {
        mutableStateOf(session.uri.getQueryParameters("person").toSet())
    }
    var helpers by remember(session.route.owner) {
        mutableStateOf(session.uri.getQueryParameters("helper").toSet())
    }
    var name by remember(session.route.owner) { mutableStateOf("") }
    // The group made by a start that then failed, so a second press finishes it.
    var made by remember(session.route.owner) { mutableStateOf("") }
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(session.fam("chat.new.title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
    ) {
        val data = read.value
        if (data == null) {
            if (read.failed) NessieErrorState(session.fam("chat.error"), onRetry = actions::refresh)
            else NessieSkeleton(variant = NessieSkeletonVariant.List)
            return@NessieScreen
        }
        val plan = planNewChat(data, people, helpers)
        if (data.people.isEmpty()) NessiePageMargin { NessieNotice(session.fam("chat.new.nobody")) }
        FamilyChoiceList(session, data.people, data.helpers, people, helpers, { people = it }, { helpers = it })
        if (plan is FamilyNewChatPlan.Group) NessiePageMargin {
            NessieFormField(session.fam("chat.new.name"), help = session.fam("chat.new.nameHint")) {
                NessieTextField(name, { name = it }, session.fam("chat.new.namePlaceholder"), maxLength = 120)
            }
        }
        if (plan is FamilyNewChatPlan.OneToOneOnly) NessiePageMargin {
            NessieNotice(session.fam("chat.new.oneToOneOnly", "name" to session.familyHelperName(plan.helper)))
        }
        start.error?.let { FamilyRefusalLine(it) }
        val ready = data.home != null &&
            (plan is FamilyNewChatPlan.OneToOne || plan is FamilyNewChatPlan.Group)
        NessiePageMargin {
            NessieButton(
                session.fam(if (start.busy != null) "chat.new.starting" else "chat.new.start"),
                {
                    val home = data.home
                    if (home != null) start.submit("start", session.fam("chat.new.failed")) {
                        val channel = when (plan) {
                            is FamilyNewChatPlan.OneToOne -> session.post(
                                "/api/v1/messaging/channels/conversations",
                                JSONObject().put("userIds", org.json.JSONArray(plan.people))
                                    .put("agentIds", org.json.JSONArray(plan.helpers)),
                            ).id
                            is FamilyNewChatPlan.Group -> {
                                if (made.isEmpty()) {
                                    val suffix = (1..8).map { LABEL_ALPHABET.random() }.joinToString("")
                                    made = session.post(
                                        "/api/v1/messaging/channels",
                                        JSONObject().put("label", "chat-$suffix")
                                            .put("projectId", home.text("projectId"))
                                            .put("teamId", home.text("teamId")).put("visibility", "protected"),
                                    ).id
                                }
                                val topic = name.trim().take(120)
                                if (topic.isNotEmpty()) session.exchange(
                                    "/api/v1/messaging/channels/${segment(made)}", "PATCH",
                                    JSONObject().put("topic", topic))
                                session.familyAddToChat(made, plan.people, plan.helpers)
                                made
                            }
                            else -> ""
                        }
                        if (channel.isNotEmpty()) session.open(FamilyPaths.conversation(channel))
                    }
                },
                variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = start.busy != null,
                enabled = ready && start.busy == null,
            )
        }
    }
}
