package works.nessie.chat

import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class FamilyOpened(val open: FamilyOpenChat?, val assistant: JSONObject)

/** The thread and reply root an address names (`/family/chat/:id/threads/:t/replies/:r`). */
private suspend fun PageSession.openFamilyChat(): FamilyOpened {
    val parts = uri.pathSegments
    val channelId = parts.getOrNull(2).orEmpty()
    val channels = projRows("/api/v1/messaging/channels")
    val users = projRows("/api/v1/identity/users")
    val roster = projRows("/api/v1/agents?scope=all")
    val assistant = projObj("/api/v1/messaging/personal-assistant")
    val viewer = familyViewer()
    val personal = assistant.obj("agent").takeIf { it.id.isNotEmpty() }
    val agents = (roster + listOfNotNull(personal)).distinctBy { it.id }
    // Every room is read, so the family chat is told from another public room.
    val chat = FamilyChats.build(channels, users, agents, viewer.userId, assistant.obj("channel").id)
        .firstOrNull { it.id == channelId } ?: return FamilyOpened(null, assistant)
    val reply = parts.size == 7
    val thread = if (reply) parts[4] else chat.channel.text("defaultThreadId")
    if (thread.isEmpty()) return FamilyOpened(null, assistant)
    return FamilyOpened(
        FamilyOpenChat(chat, chat.channel, users, agents, viewer, thread, if (reply) parts[6] else ""), assistant)
}

/**
 * `/family/chat/:id` — one chat and its reply threads: the existing conversation, with its
 * messages, composer, files, reactions and cards, under the family's own header.
 */
@Composable
internal fun FamilyConversationPage(session: PageSession) {
    val actions = rememberActions()
    val read = readPageWithPolicy(session.uri.path.orEmpty(), actions.version, clearOnAccessLoss = true) {
        session.openFamilyChat()
    }
    val open = read.value?.open
    val back = NessieBarLeading.Back { session.emit("back") }
    if (open == null) {
        NessieScreen(
            surface = NessieScreenSurface.Grouped,
            topBar = { NessieTopBar(session.fam("chat.title"), leading = back) },
        ) {
            when {
                read.loading && !read.failed -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
                read.failed -> NessieErrorState(session.fam("chat.error"), onRetry = actions::refresh)
                else -> NessieEmptyState(session.fam("chat.missing"), icon = NessieIconName.Message)
            }
        }
        return
    }
    FamilyConversation(session, open, read.value?.assistant ?: JSONObject(), actions, back)
}

@Composable
private fun FamilyConversation(
    session: PageSession,
    open: FamilyOpenChat,
    assistant: JSONObject,
    actions: PageActions,
    back: NessieBarLeading,
) {
    val route = ConversationRoute(open.chat.id, open.thread, open.root, "", false)
    val channel = open.channel
    val agent = if (channel.text("type") == "dm" && channel.optBoolean("isGroupDm"))
        open.agents.singleOrNull { it.conversationServes(open.chat.id) }
        else directAgent(channel, open.agents, assistant)
    // A family calls its assistant Nessie, whatever its row is named (`assistant-name.ts`).
    val agents = conversationRoster(open.agents, null, true, session.copy)
    var dialog by remember(session.route.owner, open.chat.id) { mutableStateOf<FamilyChatDialog?>(null) }
    val namedCall = session.uri.getQueryParameter("incomingCall")?.takeIf(cardUuid::matches)
    LaunchedEffect(session.route.owner, namedCall) {
        if (namedCall != null) IncomingCalls.present(namedCall, open.chat.id)
    }
    val list = rememberLazyListState()
    val draft = rememberConversationDraft(session, route)
    val controller = rememberConversationTranscript(session, route, true, actions)
    SideEffect {
        controller.soleAgent = if (open.chat.kind == FamilyChatKind.Helper) agent?.id.orEmpty() else ""
    }
    val canWrite = channel.optBoolean("viewerCanPost", true) && channel.optBoolean("viewerIsMember", true)
    val placeholder = session.familyChatPlaceholder(open)
    NessieScreen(
        scrolls = false,
        topBar = {
            NessieTopBar(
                session.familyChatName(open.chat),
                subtitle = session.familyChatSubtitle(open).ifEmpty { null },
                leading = back,
                overflow = familyChatMenu(session, open, actions) { dialog = it },
            )
        },
        bottomBar = if (controller.withdrawn || !canWrite) null else {
            {
                NessieBottomBar {
                    ConversationWaiting(session, route, controller)
                    SteeringThreadRow(session, route, agents,
                        steeringReach(controller.runs.values, route.root, controller.soleAgent, session.route.user))
                    ConversationComposer(session, route, channel, agent, false, agents, draft, controller,
                        family = true, placeholder = placeholder)
                }
            }
        },
    ) {
        ChatSupervisionNotice(session, open.chat.id, family = true, supervised = open.viewer.supervised)
        actions.error?.let { FamilyRefusalLine(it) }
        FamilyChatManage(session, open, dialog, { dialog = null }, actions::refresh)
        val portraits = rememberPictures(session)
        val starter = open.starterKey
        val starters: (@Composable () -> Unit)? =
            if (starter == null) null else { { FamilyChatStarters(session, open, starter) } }
        CompositionLocalProvider(LocalTranscriptPictures provides portraits) {
            ConversationTranscript(
                session, route, channel, agents, controller, list, draft,
                empty = starters,
                family = true,
            )
        }
    }
}

private fun familyChatMenu(
    session: PageSession,
    open: FamilyOpenChat,
    actions: PageActions,
    show: (FamilyChatDialog) -> Unit,
): List<List<NessieMenuItem>> {
    if (open.root.isNotEmpty()) return emptyList()
    val member = open.channel.optBoolean("viewerIsMember", true)
    val muted = open.channel.optBoolean("muted")
    val mute = if (!member) emptyList() else listOf(
        NessieMenuItem(session.copy(if (muted) "Unmute" else "Mute"), icon = NessieIconName.Mute) {
            actions.submit("mute", session.fam("chat.manage.failed")) {
                session.exchange("/api/v1/messaging/channels/${segment(open.chat.id)}/notifications", "PATCH",
                    JSONObject().put("muted", !muted))
                actions.refresh()
            }
        })
    val manage = if (!open.managed) emptyList() else listOf(
        NessieMenuItem(session.fam("chat.manage.rename"), icon = NessieIconName.Pencil) {
            show(FamilyChatDialog.Rename)
        },
        NessieMenuItem(session.fam("chat.manage.addPeople"), icon = NessieIconName.Users) {
            show(FamilyChatDialog.Add)
        },
        NessieMenuItem(session.fam("chat.manage.leave"), destructive = true) { show(FamilyChatDialog.Leave) },
    )
    return listOf(mute, manage).filter { it.isNotEmpty() }
}
