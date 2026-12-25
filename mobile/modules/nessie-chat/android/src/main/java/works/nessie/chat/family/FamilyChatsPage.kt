package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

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

/** [portraits] says which hired helper is which of the family's own, by agent id. */
private data class FamilyChatsData(
    val chats: List<FamilyChat>, val agents: List<JSONObject>, val viewer: String,
    val portraits: Map<String, String>,
)

private suspend fun PageSession.familyChats(): FamilyChatsData = coroutineScope {
    val users = async { familyOptional { projRows("/api/v1/identity/users") }.orEmpty() }
    val agents = async { familyOptional { projRows("/api/v1/agents?scope=all") }.orEmpty() }
    // The person's own assistant's chat, when they have one. Reading it never makes one.
    val assistant = async {
        familyOptional { projObj("/api/v1/messaging/personal-assistant").obj("channel").id }.orEmpty()
    }
    val recruits = async {
        familyOptional { projObj("/api/v1/agents/recruits").rows("recruits") }.orEmpty()
    }
    val channels = projRows("/api/v1/messaging/channels")
    val helpers = agents.await()
    val portraits = FamilyHelper.all(helpers, recruits.await())
        .mapNotNull { helper -> helper.recruitKey?.let { helper.id to it } }.toMap()
    FamilyChatsData(
        FamilyChats.build(channels, users.await(), helpers, route.user, assistant.await()), helpers, route.user,
        portraits)
}

private const val CHATS_LIVE_INTERVAL = 60_000L

/**
 * `/family/chat` — every chat the person is in, in one list: the family chat first, then the rest
 * newest first, each with its name, last line and unread count. New chat stands at the top. A chat
 * opens as the page's own conversation, pushed in the same stack.
 */
@Composable
internal fun FamilyChatsPage(session: PageSession) {
    // On a tablet the list stands in its own column; the screen beside it opens the family chat,
    // as the web does (`FamilyChatPage.tsx`).
    val picksOne = LocalPagePalette.current["besideList"] == "true"
    val current = LocalPagePalette.current["current"]
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) { session.familyChats() }
    val data = read.value
    val pictures = rememberPictures(session)
    // Opening a chat reads it, so the list beside it is read again for its counts.
    LaunchedEffect(current) { if (current != null && data != null) actions.refresh() }
    // A message, a read or a new room moves the list while it is open, as it does on the web.
    InboxLive(session, "family-chats", CHATS_LIVE_INTERVAL, read.loading) { actions.refresh() }
    LaunchedEffect(picksOne, data) {
        val family = data?.chats?.firstOrNull { it.kind == FamilyChatKind.Family }
        // Only while nothing is open beside the list, as the web opens it at the section's own address.
        if (picksOne && current == null && family != null) session.open(FamilyPaths.conversation(family.id))
    }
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

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(session.fam("chat.title"), actions = listOf(
                NessieBarAction(NessieIconName.Plus, session.fam("chat.newChat")) {
                    session.open(FamilyPaths.NEW_CHAT)
                },
            ))
        },
    ) {
        when {
            data == null && read.failed -> NessieErrorState(session.fam("chat.error"), onRetry = actions::refresh)
            data == null -> NessieSkeleton()
            picksOne -> NessieEmptyState(
                session.fam("chat.title"), message = session.fam("chat.pick"), icon = NessieIconName.Message)
            data.chats.isNotEmpty() -> NessieSection {
                data.chats.forEach { chat ->
                    key(chat.id) {
                        val name = session.familyChatName(chat)
                        val unread = chat.unread
                        val isSelected = current?.substringBefore('?')?.let {
                            val address = FamilyPaths.conversation(chat.id)
                            it == address || it.startsWith("$address/")
                        } == true
                        NessieListRow(
                            name,
                            subtitle = lines[chat.id],
                            leading = familyChatPicture(
                                chat, name, data.portraits, pictures, data.viewer, isSelected),
                            accessory = if (unread > 0) NessieRowAccessory.Badge(unread) else NessieRowAccessory.Chevron,
                            isEmphasized = unread > 0,
                            isSelected = isSelected,
                            titleLines = 1,
                            subtitleLines = 1,
                            accessibilityLabel = familyDetails(
                                name, lines[chat.id], if (unread > 0) session.famCount("chat.unread", unread) else null),
                            onClick = { session.open(FamilyPaths.conversation(chat.id)) },
                        )
                    }
                }
            }
        }
    }
}
