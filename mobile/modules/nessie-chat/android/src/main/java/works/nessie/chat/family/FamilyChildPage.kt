package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private enum class FamilyChildTab(val key: String) {
    Chats("chats"), Rules("rules"), Helpers("helpers"), Settings("settings")
}

/**
 * `/family/parents/children/:userId` — one child: their chats with helpers, read-only, the house
 * rules, the helpers and hours they have, and their settings. A phone shows an open chat (or what
 * helpers remembered) as a screen of its own; a tablet keeps it beside the chats.
 */
@Composable
internal fun FamilyChildPage(session: PageSession) {
    val parts = session.uri.pathSegments
    val userId = parts.getOrNull(3).orEmpty()
    val addressed: FamilyChildOpen? = when (parts.getOrNull(4)) {
        "memories" -> FamilyChildOpen.Memories
        "chats" -> parts.getOrNull(5)?.let { FamilyChildOpen.Chat(it) }
        else -> null
    }
    val owner = session.route.owner
    val actions = rememberActions()
    val wide = familyWide()
    val presented = LocalPagePresented.current
    var tab by remember(owner) {
        val asked = session.uri.getQueryParameter("tab")
        mutableStateOf(FamilyChildTab.entries.firstOrNull { it.key == asked } ?: FamilyChildTab.Chats)
    }
    var open by remember(owner) { mutableStateOf(addressed) }
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(owner, presented) {
        while (presented) {
            delay(30_000)
            tick++
        }
    }
    val roster = readPageWithPolicy("$owner:family-child", actions.version, clearOnAccessLoss = true) {
        session.familyRoster(invitations = false)
    }
    val child = roster.value?.members?.firstOrNull { it.userId == userId && it.role == FamilyMemberRole.Child }
    // A child's chats are never kept, on the device or between screens.
    val chats = familyUncachedRead("$owner:family-child-chats:${child?.userId}", actions.version + tick) {
        if (child == null) JSONObject()
        else session.projObj("${familySupervisionPath(child.userId)}/conversations")
    }
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("parents.child.$key", *values)
    fun chat(threadId: String) =
        chats.value?.rows("items")?.firstOrNull { it.text("threadId") == threadId }

    val pushed = addressed.takeIf { !wide }
    val title = when {
        roster.value == null -> session.famHouse("parents.loading")
        child == null -> word("missingTitle")
        pushed == FamilyChildOpen.Memories -> word("memoriesTitle", "name" to child.name)
        pushed is FamilyChildOpen.Chat ->
            chat(pushed.threadId)?.let { session.familyChatTitle(it) } ?: word("chatTitle")
        else -> child.name
    }

    val feed: @Composable (FamilyMember, String) -> Unit = { member, threadId ->
        val found = chat(threadId)
        key(threadId) {
            FamilyChildFeed(session, member.userId, threadId, found)
            if (found != null) FamilyChatHouseRule(session, member, found.rows("agents"))
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = familyScreenWidth(),
        onRefresh = { actions.refresh() },
        topBar = { NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") }) },
    ) {
        when {
            roster.value == null && roster.failed ->
                NessieErrorState(session.famHouse("parents.error"), onRetry = { actions.refresh() })
            roster.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            child == null -> {
                NessieEmptyState(word("missing"), icon = NessieIconName.Users)
                NessiePageMargin {
                    NessieButton(
                        session.famHouse("parents.backToParents"), { session.open(FamilyPaths.PARENTS) },
                        variant = NessieButtonVariant.Secondary, fullWidth = true,
                    )
                }
            }
            pushed != null -> {
                // The reader says it is read-only on every screen it has, not only beside the list.
                NessiePageMargin {
                    NessieNotice(session.famHome("shell.supervision.reader.readOnly", "name" to child.name))
                }
                when (pushed) {
                    FamilyChildOpen.Memories -> FamilyChildMemories(session, child.userId, child.name)
                    is FamilyChildOpen.Chat -> feed(child, pushed.threadId)
                }
            }
            else -> {
                NessieSection {
                    FamilyColourMarked(listOf(child.colour)) {
                        NessieListRow(
                            child.name, subtitle = session.familyAgeLine(child),
                            leading = familyMemberPicture(session, child),
                        )
                    }
                }
                NessiePageMargin {
                    NessieSegmentedControl(
                        word("tabsLabel", "name" to child.name), tab, { tab = it },
                        FamilyChildTab.entries.map { NessieOption(it, word("tabs.${it.key}")) },
                    )
                }
                when (tab) {
                    FamilyChildTab.Chats -> {
                        val list: @Composable () -> Unit = {
                            FamilyChildChatList(
                                session, chats, child.name, open.takeIf { wide }, { actions.refresh() },
                            ) { next ->
                                if (wide) {
                                    open = next
                                } else {
                                    val base = FamilyPaths.child(child.userId)
                                    session.open(when (next) {
                                        FamilyChildOpen.Memories -> "$base/memories"
                                        is FamilyChildOpen.Chat -> "$base/chats/${segment(next.threadId)}"
                                    })
                                }
                            }
                        }
                        if (wide) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                                Column(
                                    Modifier.weight(2f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s16),
                                ) { list() }
                                Column(
                                    Modifier.weight(3f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s16),
                                ) {
                                    when (val shown = open) {
                                        is FamilyChildOpen.Chat -> feed(child, shown.threadId)
                                        FamilyChildOpen.Memories ->
                                            FamilyChildMemories(session, child.userId, child.name)
                                        null -> NessieEmptyState(
                                            session.famHome("shell.supervision.reader.choose"),
                                            icon = NessieIconName.Message,
                                        )
                                    }
                                }
                            }
                        } else {
                            list()
                        }
                    }
                    FamilyChildTab.Rules -> FamilyChildRules(session, child)
                    FamilyChildTab.Helpers -> FamilyChildHelpers(session, child)
                    FamilyChildTab.Settings -> FamilyChildSettings(session, child) { actions.refresh() }
                }
            }
        }
    }
}
