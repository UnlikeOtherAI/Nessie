package works.nessie.chat

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** Help and the assistant of the screen in front, in one sheet: both where the screen has both, else the one
 * it has (docs/standards/help-and-navigation.md). */
@Composable
internal fun AssistantSheet(page: AssistantPage) {
    val state = AssistantStore.state
    val copy = page.copy
    val help = state.help[page.owner]
    val shown = when {
        help == null -> AssistantView.Chat
        state.enabled -> AssistantStore.view
        else -> AssistantView.Help
    }
    NessieSheet(copy.assistant(if (shown == AssistantView.Chat) "siteAgent.pageAssistant" else "helpRail.title"),
        isPresented = true, onClose = { page.ask("close") }, size = NessieSheetSize.Large, scrolls = false) {
        if (help != null && state.enabled) {
            NessieTabStrip(shown, { page.ask("open", "view" to it.wire) }, listOf(
                NessieTab(AssistantView.Help, copy.assistant("helpRail.title")),
                NessieTab(AssistantView.Chat, copy.assistant("siteAgent.chat"))))
        }
        if (shown == AssistantView.Help && help != null) {
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = NessieSpace.s16)) {
                NessiePageMargin { PageHelpText(copy, help) }
            }
        } else {
            AssistantChat(page, state, Modifier.weight(1f))
        }
    }
}

/** The conversation with the assistant: the web's transcript and composer (`SiteAgentChat.tsx`). */
@Composable
private fun AssistantChat(page: AssistantPage, state: AssistantState, modifier: Modifier) {
    val copy = page.copy
    // A position past the end is the end: the conversation opens at its newest message.
    val scroll = rememberScrollState(Int.MAX_VALUE)
    val following = remember { mutableStateOf(true) }
    var hasNew by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    FollowTranscript(scroll, following) { hasNew = false }
    val last = state.messages.lastOrNull()
    var seen by remember { mutableStateOf<List<Any?>?>(null) }
    LaunchedEffect(last?.id, state.busy, state.candidate, state.saving, state.saved) {
        val now = listOf(last?.id, state.busy, state.candidate, state.saving, state.saved)
        if (seen != null && seen != now) {
            if (last?.mine == true && state.busy) following.value = true
            if (following.value) scroll.scrollTo(scroll.maxValue) else hasNew = true
        }
        seen = now
    }
    Column(modifier) {
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(vertical = NessieSpace.s12)
            .semantics { liveRegion = LiveRegionMode.Polite }) {
            if (state.canTeach) NessiePageMargin { NessieNotice(copy.assistant("siteAgent.teaching")) }
            if (state.messages.isEmpty()) AssistantRow(page, false, copy.assistant("siteAgent.intro"))
            for (message in state.messages) key(message.id) { AssistantRow(page, message.mine, message.content) }
            if (state.busy) NessieSpinner(label = copy.assistant("siteAgent.working"))
            if (state.canTeach && state.candidate.isNotEmpty()) AssistantProcedure(page, state)
            if (state.saved.isNotEmpty()) NessiePageMargin {
                NessieText(copy.assistant(if (state.saved == "saved") "siteAgent.saved" else "siteAgent.refused"),
                    color = NessieColorRole.InkMuted)
            }
        }
        if (hasNew) {
            NessieButton(copy.assistant("siteAgent.latestMessages"), {
                following.value = true
                hasNew = false
                scope.launch { scroll.animateScrollTo(scroll.maxValue) }
            }, Modifier.align(Alignment.CenterHorizontally), icon = NessieIconName.ArrowDown,
                size = NessieButtonSize.Compact)
        }
        if (state.failure.isNotEmpty()) {
            NessiePageMargin(Modifier.padding(vertical = NessieSpace.s8)) { AssistantFailure(page, state.failure) }
        }
        NessiePageMargin(Modifier.padding(vertical = NessieSpace.s8)) {
            NessieComposer(AssistantStore.draft, AssistantStore::write, copy.assistant("siteAgent.placeholder"),
                onSend = { AssistantStore.takeDraft()?.let { page.ask("send", "text" to it) } },
                canSend = if (state.busy) false else null,
                // It stands where Send stands while an answer is on its way, so the next question can be written.
                trailing = if (state.busy) {
                    NessieBarAction(NessieIconName.Stop, copy.assistant("siteAgent.stop")) { page.ask("stop") }
                } else null)
        }
    }
}

/** Keeps the end in sight while the person reads it. Growing is not scrolling: only the person's own movement
 * decides whether they read the end. */
@Composable
private fun FollowTranscript(scroll: ScrollState, following: MutableState<Boolean>, reachedEnd: () -> Unit) {
    val near = with(LocalDensity.current) { NessieSize.touchTarget.roundToPx() }
    val reached by rememberUpdatedState(reachedEnd)
    LaunchedEffect(scroll) {
        var end = scroll.maxValue
        snapshotFlow { scroll.value to scroll.maxValue }.collect { (at, now) ->
            if (now != end) {
                end = now
                if (following.value) scroll.scrollTo(now)
            } else {
                following.value = now - at <= near
                if (following.value) reached()
            }
        }
    }
}

@Composable
private fun AssistantRow(page: AssistantPage, mine: Boolean, text: String) {
    val author = page.copy.assistant(if (mine) "siteAgent.you" else "siteAgent.agent")
    NessieMessageRow(author, time = "", avatar = {
        NessieAvatar(author, icon = if (mine) null else NessieIconName.Bot,
            shape = if (mine) NessieAvatarShape.Circle else NessieAvatarShape.Tile)
    }) {
        // Links go through the page: an address of the app opens in the app.
        val session = remember(page) { page.session() }
        if (session == null) NessieText(text, selectable = true) else TranscriptText(session, text)
    }
}

@Composable
private fun AssistantProcedure(page: AssistantPage, state: AssistantState) {
    NessiePageMargin(Modifier.padding(vertical = NessieSpace.s8)) {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
            NessieDivider()
            NessieText(state.candidate, color = NessieColorRole.InkMuted, selectable = true)
            NessieButton(
                page.copy.assistant(if (state.saving) "siteAgent.reviewing" else "siteAgent.saveProcedure"),
                { page.ask("save") }, isLoading = state.saving,
                enabled = !state.saving && !state.busy && state.saved != "saved")
        }
    }
}

@Composable
private fun AssistantFailure(page: AssistantPage, failure: String) {
    val copy = page.copy
    val session = remember(page) { page.session() }
    when {
        failure == "credits" && session != null -> ConversationCreditNotice(session)
        failure == "credits" -> NessieNotice(copy.assistant("siteAgent.error"), tone = NessieTone.Danger)
        failure == "access" -> NessieNotice(copy.assistant("siteAgent.failure.access"), tone = NessieTone.Danger) {
            NessieLink(copy.assistant("siteAgent.retry"), onClick = { page.ask("retry") })
        }
        failure == "service" -> NessieNotice(copy.assistant("siteAgent.failure.service"), tone = NessieTone.Danger)
        failure == "billing" -> NessieNotice(copy.assistant("siteAgent.failure.billing"), tone = NessieTone.Danger)
        else -> NessieNotice(copy.assistant("siteAgent.failure.connection"), tone = NessieTone.Danger)
    }
}
