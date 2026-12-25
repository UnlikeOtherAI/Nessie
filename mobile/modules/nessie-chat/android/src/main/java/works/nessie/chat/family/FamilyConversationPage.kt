package works.nessie.chat

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.*
import works.nessie.ui.*

/** What one chat's screen draws from. */
private data class FamilyConversationData(
    /** Null when the person is not in a chat with this address. */
    val chat: FamilyChat?,
    val users: List<JSONObject>,
    val agents: List<JSONObject>,
    val helpers: List<FamilyHelper>,
    val assistant: JSONObject?,
    val notice: String?,
)

private suspend fun PageSession.familyConversation(channelId: String): FamilyConversationData = coroutineScope {
    val people = async { familyOptional { projRows("/api/v1/identity/users") }.orEmpty() }
    val listings = async { familyOptional { familyRecruits() }.orEmpty() }
    val roster = async { familyOptional { projRows("/api/v1/agents?scope=all") }.orEmpty() }
    val mark = async { familyOptional { projObj("/api/v1/identity/channels/${segment(channelId)}/supervision") } }
    // The person's own assistant's chat, when they have one. Reading it never makes one.
    val own = async { familyOptional { projObj("/api/v1/messaging/personal-assistant") } }
    val channels = projRows("/api/v1/messaging/channels")
    val users = people.await()
    val assistant = own.await()
    val personal = assistant?.optJSONObject("agent")?.takeIf { it.id.isNotEmpty() }
    val agents = (listOfNotNull(personal) + roster.await()).filter { it.id.isNotEmpty() }.distinctBy { it.id }
    val chat = FamilyChats.build(channels, users, agents, route.user, assistant?.obj("channel")?.id.orEmpty())
        .firstOrNull { it.id == channelId }
    FamilyConversationData(
        chat, users, agents, FamilyHelpers.build(agents, listings.await()), assistant,
        familyChatNotice(mark.await(), users))
}

/**
 * "Sarah and Tom can read this chat", when they can, and that there are rules for helpers here,
 * when a parent wrote some: only that they exist, never what they say.
 */
private fun PageSession.familyChatNotice(supervision: JSONObject?, users: List<JSONObject>): String? {
    val lines = mutableListOf<String>()
    if (supervision?.optBoolean("readableBySupervisors") == true) {
        val parents = users.filter {
            it.id != route.user && it.text("deactivatedAt").isEmpty() && it.text("role") in setOf("owner", "admin")
        }.map { it.text("displayName").trim() }.filter { it.isNotEmpty() }.take(3)
        lines += if (parents.isEmpty()) fam("shell.supervision.noticeFallback")
            else famCount("shell.supervision.notice", parents.size, "names" to famList(parents))
    }
    if (supervision?.optBoolean("guidanceForYou") == true) lines += fam("shell.memberRules.notice")
    return lines.takeIf { it.isNotEmpty() }?.joinToString("\n")
}

private fun PageSession.familyChatSubtitle(chat: FamilyChat, helpers: List<FamilyHelper>): String? = when {
    chat.kind == FamilyChatKind.Family -> fam("chat.everyone")
    chat.personalAssistant -> fam("chat.nessieRole")
    chat.kind == FamilyChatKind.Helper ->
        helpers.firstOrNull { it.id == chat.helpers.firstOrNull()?.id }?.let { helperJob(it) }?.ifEmpty { null }
    chat.kind == FamilyChatKind.Group -> {
        val names = chat.people.map { FamilyChats.firstWord(it.text("displayName")) }.filter { it.isNotEmpty() } +
            chat.helpers.map { it.text("name") }
        if (names.isEmpty()) null else famList(names)
    }
    else -> null
}

/** Whose first lines an empty chat offers: the person's Nessie, or a helper from Nessie's shelf. */
private fun familyStarterKey(chat: FamilyChat, helpers: List<FamilyHelper>): String? = when {
    chat.kind != FamilyChatKind.Helper -> null
    chat.personalAssistant -> "nessie"
    chat.helpers.size != 1 -> null
    else -> helpers.firstOrNull { it.id == chat.helpers[0].id }?.key
}

/**
 * `/family/chat/:id` — one chat: who it is with, that parents can read it when they can, lines to
 * start with in a helper's empty chat, and the conversation itself, which is the app's own
 * transcript and message box with the family's plain set of tools. A reply address names the
 * thread and the message it answers.
 */
@Composable
internal fun FamilyConversationPage(session: PageSession, channelId: String, replyThread: String, replyRoot: String) {
    val actions = rememberActions()
    val read = readPage(channelId, actions.version) { session.familyConversation(channelId) }
    val data = read.value
    val chat = data?.chat
    val agents = data?.agents.orEmpty()
    val helpers = data?.helpers.orEmpty()
    var sheet by remember { mutableStateOf<FamilyChatSheet?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    // A chat the family made can be renamed, grown and left by whoever may manage it; the family
    // chat and a one-to-one cannot.
    val manages = chat != null && chat.kind == FamilyChatKind.Group && chat.channel.text("type") == "standard" &&
        chat.channel.optBoolean("viewerCanManage")
    val title = chat?.let { session.familyChatName(it) } ?: session.fam("chat.title")
    val thread = if (replyRoot.isEmpty()) chat?.channel?.text("defaultThreadId").orEmpty() else replyThread
    val route = ConversationRoute(channelId, thread, replyRoot, "", false)
    val agent = chat?.let { known ->
        if (known.channel.text("type") == "dm" && known.channel.optBoolean("isGroupDm")) {
            agents.singleOrNull { it.conversationServes(channelId) }
        } else directAgent(known.channel, agents, data?.assistant)
    }
    val list = rememberLazyListState()
    val draft = rememberConversationDraft(session, route)
    val controller = rememberConversationTranscript(session, route, chat != null && thread.isNotEmpty(), actions)
    val writes = chat != null && thread.isNotEmpty() && !controller.withdrawn &&
        chat.channel.optBoolean("viewerCanPost", true) && chat.channel.optBoolean("viewerIsMember", true)
    NessieScreen(
        modifier = Modifier.testTag("family.conversation"),
        // A family chat stands on the page's own colour, as every other family screen does.
        surface = NessieScreenSurface.Grouped,
        scrolls = chat == null || thread.isEmpty(),
        toast = toast,
        onDismissToast = { toast = null },
        topBar = {
            NessieTopBar(
                title,
                subtitle = chat?.takeIf { replyRoot.isEmpty() }?.let { session.familyChatSubtitle(it, helpers) },
                leading = familyLeading(session),
                overflow = if (!manages) emptyList() else listOf(listOf(
                    NessieMenuItem(session.fam("chat.manage.rename"), NessieIconName.Pencil) {
                        sheet = FamilyChatSheet.Rename
                    },
                    NessieMenuItem(session.fam("chat.manage.addPeople"), NessieIconName.PersonAdd) {
                        sheet = FamilyChatSheet.Add
                    },
                    NessieMenuItem(session.fam("chat.manage.leave"), NessieIconName.SignOut, destructive = true) {
                        sheet = FamilyChatSheet.Leave
                    },
                )),
            )
        },
        bottomBar = if (!writes) null else ({
            NessieBottomBar {
                ConversationWaiting(session, route, controller)
                ConversationComposer(
                    session, route, chat.channel, agent, false, agents, draft, controller, family = true,
                    placeholder = if (chat.kind == FamilyChatKind.Family) session.fam("chat.composer.family")
                        else session.fam("chat.composer.chat", "name" to title),
                )
            }
        }),
    ) {
        when {
            data == null -> FamilyStack {
                FamilyLoad(session, read, session.fam("chat.error"), rows = 6, retry = actions::refresh) {}
            }
            chat == null -> FamilyStack {
                FamEmpty(session.fam("chat.missing"), icon = NessieIconName.Conversations) {
                    FamButton(
                        session.fam("chat.backToChats"), { session.replace(FamilyPaths.CHATS) },
                        tone = FamButtonTone.Quiet,
                    )
                }
            }
            thread.isEmpty() -> NessieEmptyState(session.copy("Conversation unavailable"))
            else -> {
                data?.notice?.let {
                    NessiePageMargin(Modifier.padding(vertical = 6.dp)) {
                        FamText(
                            it, FamType.Small, Modifier.fillMaxWidth(), colour = LocalFamPalette.current.inkMuted,
                            align = TextAlign.Center,
                        )
                    }
                }
                val starters = familyStarterKey(chat, helpers).takeIf {
                    replyRoot.isEmpty() && controller.ready && !controller.failed && controller.rows.isEmpty()
                }
                if (starters != null) FamilyChatStarters(session, starters, thread) { controller.refresh++ }
                val portraits = remember(session) { TranscriptPictures(session) }
                CompositionLocalProvider(LocalTranscriptPictures provides portraits) {
                    ConversationTranscript(session, route, chat.channel, agents, controller, list, draft)
                }
            }
        }
    }
    if (chat != null) {
        FamilyChatManage(
            session, chat, data?.users.orEmpty(), helpers, sheet, { sheet = null },
            changed = actions::refresh, left = { session.replace(FamilyPaths.CHATS) },
            refused = { toast = NessieToast(it) })
    }
}

/** A starter is said as the person's own message; the conversation then shows it and the answer. */
@Composable
private fun FamilyChatStarters(session: PageSession, key: String, thread: String, said: () -> Unit) {
    val scope = rememberCoroutineScope()
    var sending by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    fun say(line: String) {
        sending = true
        refusal = null
        scope.launch {
            try {
                session.familySay(line, thread)
                said()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                refusal = session.fam("chat.manage.failed")
            } finally {
                sending = false
            }
        }
    }

    refusal?.let { NessiePageMargin { FamilyRefusal(it) } }
    NessiePageMargin(Modifier.testTag("family.conversation.starters")) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 480.dp).padding(vertical = FamSpace.pad),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                familyHelperPortrait(key)?.let {
                    Image(it, contentDescription = null, Modifier.height(FamSize.discHero))
                }
                FamText(
                    session.fam(if (key == "nessie") "chat.nessieRole" else "helpers.helper.$key.about"), FamType.Body,
                    Modifier.widthIn(max = 420.dp).padding(top = FamSpace.inner),
                    colour = LocalFamPalette.current.inkMuted, align = TextAlign.Center,
                )
                FamText(
                    session.fam("chat.starters.title"), FamType.Strong,
                    Modifier.padding(top = FamSpace.page, bottom = FamSpace.tight).semantics { heading() },
                )
                listOf("one", "two", "three").forEach { which ->
                    val line = session.fam("chat.starters.$key.$which")
                    FamButton(
                        line, { say(line) }, Modifier.padding(top = FamSpace.small), tone = FamButtonTone.Quiet,
                        isWide = true, enabled = !sending,
                    )
                }
            }
        }
    }
}
