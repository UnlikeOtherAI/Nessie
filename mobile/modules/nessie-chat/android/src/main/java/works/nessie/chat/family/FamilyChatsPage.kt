package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.dp
import java.util.UUID
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.*

internal enum class FamilyChatKind { Family, Group, Person, Helper }

/**
 * One of the person's chats (`admin/src/family/chat/chat-list.ts`). A chat is an existing
 * conversation: the family chat is the team's main room, a group chat is any other room or group
 * conversation the person is in, and a one-to-one chat is a direct message with a person or with
 * a helper. Nothing here reads a name to decide what a row is.
 */
internal data class FamilyChat(
    val channel: JSONObject,
    val kind: FamilyChatKind,
    /** The other people in it, for its default name. */
    val people: List<JSONObject>,
    val helpers: List<JSONObject>,
    /** The person's own assistant's chat: drawn as the family's Nessie. */
    val personalAssistant: Boolean,
) {
    val id: String get() = channel.id
    val unread: Int get() = channel.optInt("unreadCount")

    /** When it last moved: its newest message, or when it was made. */
    val lastActivity: String get() = channel.text("lastMessageAt").ifEmpty { channel.text("createdAt") }
}

internal object FamilyChats {
    /**
     * Rooms and conversations that belong to another surface are not chats, and neither are the
     * homes of the app's own work agents: every system conversation but the person's assistant's.
     */
    private fun isChat(channel: JSONObject): Boolean {
        val system = channel.text("systemChannelType")
        return channel.text("archivedAt").isEmpty() && channel.text("dashboardId").isEmpty() &&
            channel.text("scope") != "clients" && (system.isEmpty() || system == "personal_assistant") &&
            (channel.text("type") == "dm" || channel.optBoolean("viewerIsMember"))
    }

    private fun kind(channel: JSONObject, main: String?, helpers: List<JSONObject>): FamilyChatKind = when {
        channel.id == main -> FamilyChatKind.Family
        channel.text("type") == "standard" || channel.optBoolean("isGroupDm") -> FamilyChatKind.Group
        channel.text("systemChannelType").isNotEmpty() || helpers.isNotEmpty() -> FamilyChatKind.Helper
        channel.text("dmUserId").isEmpty() -> FamilyChatKind.Group
        else -> FamilyChatKind.Person
    }

    private fun JSONObject.isIn(channel: String) = channel in strings("channelIds")

    /** The family chat first, then every other chat, newest first. */
    fun build(
        channels: List<JSONObject>, users: List<JSONObject>, agents: List<JSONObject>, viewer: String,
        assistantChannel: String,
    ): List<FamilyChat> {
        val main = familyMainChat(channels)?.id
        return channels.filter(::isChat).map { channel ->
            val helpers = agents.filter { it.isIn(channel.id) }
            val direct = if (channel.text("type") == "dm") channel.text("dmUserId") else ""
            val others = if (direct.isEmpty()) users.filter { it.id != viewer && it.isIn(channel.id) }
                else users.filter { it.id == direct }
            FamilyChat(
                channel, kind(channel, main, helpers), others, helpers,
                personalAssistant = (assistantChannel.isNotEmpty() && channel.id == assistantChannel) ||
                    channel.text("systemChannelType") == "personal_assistant",
            )
        }.sortedWith(
            compareBy<FamilyChat> { it.kind != FamilyChatKind.Family }
                .thenByDescending { it.lastActivity }.thenBy { it.id })
    }

    private val whitespace = Regex("""\s+""")
    private val blockMark = Regex("""^(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)""")
    private val link = Regex("""!?\[([^\]]*)]\([^)]*\)""")
    private val inlineMark = Regex("""(\*\*|__|`|~~)""")

    fun firstWord(text: String): String = text.trim().split(whitespace).firstOrNull().orEmpty()

    /** A message as one line of plain text (`plainLine` in `admin/src/family/chat/last-line.ts`). */
    fun plainLine(content: String): String {
        val line = content.lineSequence().map(String::trim).firstOrNull { it.isNotEmpty() }.orEmpty()
        return line.replace(blockMark, "").replace(link, "$1").replace(inlineMark, "").replace(whitespace, " ").trim()
    }
}

/**
 * What a chat is called. A name the family gave it is the room's topic, free text in any language;
 * a chat nobody named is called by who is in it.
 */
internal fun PageSession.familyChatName(chat: FamilyChat): String {
    val given = chat.channel.text("topic").trim()
    val label = chat.channel.text("label")
    return when {
        chat.kind == FamilyChatKind.Family -> given.ifEmpty { fam("chat.familyChat") }
        chat.personalAssistant -> fam("chat.nessie")
        chat.kind == FamilyChatKind.Person ->
            chat.people.firstOrNull()?.text("displayName")?.trim().orEmpty().ifEmpty { label }
        chat.kind == FamilyChatKind.Helper -> chat.helpers.firstOrNull()?.text("name").orEmpty().ifEmpty { label }
        given.isNotEmpty() -> given
        else -> {
            val names = chat.people.map { person ->
                FamilyChats.firstWord(person.text("displayName")).ifEmpty { fam("chat.someone") }
            } + chat.helpers.map { it.text("name") }
            if (names.isEmpty()) fam("chat.you") else names.joinToString(fam("chat.listSeparator"))
        }
    }
}

/**
 * The line a chat's row shows: its newest readable message and who wrote it. A message this person
 * may not read, or a deleted one, shows nothing rather than an older line in its place, which
 * would say something newer exists.
 */
internal fun PageSession.familyLastLine(
    messages: List<JSONObject>, chat: FamilyChat, agents: List<JSONObject>, viewer: String,
): String {
    val none = fam("chat.lastLine.none")
    val newest = messages.lastOrNull { it.text("role") != "system" && it.text("rootMessageId").isEmpty() }
    if (newest == null || newest.text("deletedAt").isNotEmpty() || newest.optBoolean("restricted")) return none
    val plain = FamilyChats.plainLine(copy.messageText(newest))
    if (plain.isEmpty() && newest.optInt("attachmentCount") < 1) return none
    val text = plain.ifEmpty { fam("chat.lastLine.file") }
    val agent = newest.text("agentId")
    val author = newest.text("userId").ifEmpty { newest.obj("author").id }
    if (agent.isEmpty() && author == viewer) return fam("chat.lastLine.mine", "text" to text)
    if (chat.kind != FamilyChatKind.Family && chat.kind != FamilyChatKind.Group) return text
    val name = if (agent.isEmpty()) {
        FamilyChats.firstWord(newest.obj("author").text("displayName"))
    } else {
        agents.firstOrNull { it.id == agent }?.text("name").orEmpty()
    }
    return if (name.isEmpty()) text else fam("chat.lastLine.theirs", "name" to name, "text" to text)
}

private data class FamilyChatsData(
    val chats: List<FamilyChat>, val agents: List<JSONObject>, val helpers: List<FamilyHelper>,
    val colours: Map<String, FamPersonColour>, val viewer: String,
)

private suspend fun PageSession.familyChats(): FamilyChatsData = coroutineScope {
    val users = async { familyOptional { projRows("/api/v1/identity/users") }.orEmpty() }
    // Colours are given out over the family's own roster, as on every other screen.
    val roster = async { familyOptional { familyUsers() }.orEmpty() }
    val agents = async { familyOptional { projRows("/api/v1/agents?scope=all") }.orEmpty() }
    val listings = async { familyOptional { familyRecruits() }.orEmpty() }
    // The person's own assistant's chat, when they have one. Reading it never makes one.
    val assistant = async {
        familyOptional { projObj("/api/v1/messaging/personal-assistant").obj("channel").id }.orEmpty()
    }
    val channels = projRows("/api/v1/messaging/channels")
    val helpers = agents.await()
    val people = users.await()
    FamilyChatsData(
        FamilyChats.build(channels, people, helpers, route.user, assistant.await()), helpers,
        FamilyHelpers.build(helpers, listings.await()), FamilyColours.of(roster.await()), route.user)
}

/**
 * A chat's picture: the whole family for the family chat, the other person or the helper for a
 * one-to-one chat, and the first two in it for a group chat, one over the other's corner.
 */
@Composable
private fun FamilyChatMark(session: PageSession, chat: FamilyChat, data: FamilyChatsData) {
    val person = @Composable { user: JSONObject, size: FamDiscSize ->
        FamilyDisc(session, user.id, user.text("displayName"), data.colours[user.id], size)
    }
    val everyone = @Composable { FamDisc(session.wholeFamily(), size = FamDiscSize.Large) }
    // As wide as a person's disc, so every name in the list starts on one line.
    val helper = @Composable { picture: @Composable () -> Unit ->
        Box(Modifier.size(FamDiscSize.Large.side), contentAlignment = Alignment.Center) { picture() }
    }
    val agent = chat.helpers.firstOrNull()
    when {
        chat.kind == FamilyChatKind.Family -> everyone()
        chat.personalAssistant -> helper { FamilyNessieAvatar(session) }
        chat.kind == FamilyChatKind.Group && chat.people.size > 1 -> Box(Modifier.size(FamDiscSize.Large.side)) {
            person(chat.people[0], FamDiscSize.Regular)
            Box(
                Modifier.align(Alignment.BottomEnd).background(LocalFamPalette.current.page, CircleShape).padding(2.dp),
            ) { person(chat.people[1], FamDiscSize.Regular) }
        }
        chat.people.isNotEmpty() -> person(chat.people[0], FamDiscSize.Large)
        agent != null -> helper {
            FamilyHelperAvatar(agent.text("name"), data.helpers.firstOrNull { it.id == agent.id }?.key)
        }
        else -> everyone()
    }
}

/**
 * `/family/chat` — every chat the person is in, in one list: the family chat first, then the rest
 * newest first, each with its name, last line and unread count. New chat stands at the top. A chat
 * opens as the page's own conversation, pushed in the same stack.
 */
@Composable
internal fun FamilyChatsPage(session: PageSession) {
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) { session.familyChats() }
    // Read again when the person comes back to this screen: what it shows may have changed.
    RefreshVisiblePage(session, read.loading) { actions.refresh() }
    val data = read.value
    val lines = remember(session.route.owner) { mutableStateMapOf<String, String>() }

    // Each row's last line, read from the newest page of the chat's own thread.
    LaunchedEffect(data) {
        val loaded = data ?: return@LaunchedEffect
        loaded.chats.forEach { chat ->
            val thread = chat.channel.text("defaultThreadId")
            if (runCatching { UUID.fromString(thread) }.isFailure) return@forEach
            launch {
                val messages = familyOptional {
                    session.projRows("/api/v1/messaging/threads/${segment(thread)}/messages")
                } ?: return@launch
                lines[chat.id] = session.familyLastLine(
                    messages.sortedBy { it.text("createdAt") }, chat, loaded.agents, loaded.viewer)
            }
        }
    }

    FamilyScreen(
        session, session.fam("chat.title"), onRefresh = { actions.refresh() },
        action = FamilyHeaderAction(session.fam("chat.newChat"), tag = "family.chats.new") {
            session.open(FamilyPaths.NEW_CHAT)
        },
    ) {
        FamilyStack {
            FamilyLoad(session, read, session.fam("chat.error"), rows = 6, retry = actions::refresh) { loaded ->
                FamRows(loaded.chats) { chat ->
                    val name = session.familyChatName(chat)
                    val unread = chat.unread
                    val waiting = if (unread > 0) session.famCount("chat.unread", unread) else null
                    FamRow(
                        name,
                        if (waiting == null) Modifier else Modifier.semantics { stateDescription = waiting },
                        line = lines[chat.id], isNew = unread > 0,
                        onClick = { session.open(FamilyPaths.conversation(chat.id)) },
                        mark = { FamilyChatMark(session, chat, loaded) },
                        trailing = if (unread > 0) ({ FamBadge(unread) }) else null,
                    )
                }
            }
        }
    }
}
