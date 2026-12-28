package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/** The screen that Help and the assistant speak about: its [owner] in the core, and a session to read with. */
internal class AssistantPage(
    val owner: String, val copy: PageCopy, val session: () -> PageSession?, private val send: (String) -> Unit,
) {
    fun ask(what: String, vararg more: Pair<String, String>) = send(AssistantStore.request(what, *more))
}

/** Null where a screen is not a page of its own: a list beside the page it opened, or a sheet. */
internal val LocalAssistantPage = compositionLocalOf<AssistantPage?> { null }

/** Draws a screen with its Help and assistant: the button in its [PageTopBar], and the sheet it opens. */
@Composable
internal fun WithAssistant(page: AssistantPage, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalAssistantPage provides page, content = content)
    val state = AssistantStore.state
    if (state.open != null && state.front == page.owner) AssistantSheet(page)
}

/** The bar of a page, with the one Help or Assistant button every page has when there is something behind it. */
@Composable
internal fun PageTopBar(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    leading: NessieBarLeading? = null,
    actions: List<NessieBarAction> = emptyList(),
    overflow: List<List<NessieMenuItem>> = emptyList(),
    primary: NessieBarAction? = null,
) {
    val shell = shellControls()
    var drawn = actions
    val more = overflow.toMutableList()
    val root = LocalShellRoot.current?.takeIf {
        leading is NessieBarLeading.Back && LocalPagePalette.current["stackRoot"] == "true"
    }
    root?.let { more += teamItems(it.copy, it.ask) }
    shell?.recents?.let { more += listOf(it) }
    // The library's bar draws two actions. What does not fit goes under More: a tab root's Alerts first.
    for (action in listOfNotNull(shell?.alerts, assistantDoorway())) {
        if (drawn.size < 2) drawn = drawn + action
        else more += listOf(barItem(action))
    }
    NessieTopBar(title, modifier, subtitle, root?.let { teamLeading(it.copy, it.ask) } ?: leading, actions = drawn,
        overflow = more, primary = primary)
}

/** What a [PageTopBar] adds to a page's own controls, for a page whose bar has no room beside them. */
@Composable
internal fun pageBarItems(): List<NessieMenuItem> {
    val shell = shellControls()
    return listOfNotNull(shell?.alerts, assistantDoorway()).map(::barItem) + listOfNotNull(shell?.recents)
}

private fun barItem(action: NessieBarAction) = NessieMenuItem(
    if (action.badge > 0) "${action.label} · ${action.badge}" else action.label, action.icon, onClick = action.onClick)

/** Whether a [PageTopBar] draws the button here. */
@Composable
internal fun hasAssistantDoorway(): Boolean {
    val page = LocalAssistantPage.current ?: return false
    return page.owner in AssistantStore.state.offered || page.owner in AssistantStore.state.help
}

@Composable
private fun assistantDoorway(): NessieBarAction? {
    val page = LocalAssistantPage.current?.takeIf { hasAssistantDoorway() } ?: return null
    val state = AssistantStore.state
    val chat = page.owner in state.offered
    val help = page.owner in state.help
    val label = page.copy.assistant(if (chat) "siteAgent.chat" else "helpRail.show")
    return NessieBarAction(if (help) NessieIconName.CircleHelp else NessieIconName.Message, label) {
        val view = if (chat && (!help || AssistantStore.view == AssistantView.Chat)) AssistantView.Chat
            else AssistantView.Help
        page.ask("open", "view" to view.wire)
    }
}

/** Names the help of a page whose address does not say enough. Its button and sheet are the shared ones. */
@Composable
internal fun NamedPageHelp(topic: String?) {
    val page = LocalAssistantPage.current ?: return
    LaunchedEffect(page.owner, AssistantStore.state.session, topic) {
        if (topic == null) page.ask("helps") else page.ask("helps", "topic" to topic)
    }
}

/** The web's words around Help and the assistant (`helpRail.*` and `siteAgent.*`). */
internal fun PageCopy.assistant(key: String) = text("Assistant", key)
