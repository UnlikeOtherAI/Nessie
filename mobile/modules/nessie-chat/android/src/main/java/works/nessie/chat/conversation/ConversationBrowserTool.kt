package works.nessie.chat

import android.icu.text.ListFormatter
import android.os.Build
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** Whose browser a conversation offers: its one tool agent's, or the person's own in a direct message to themselves. */
internal data class BrowserDoorway(
    val agent: JSONObject?,
    /** Personal Chrome sign-ins may not be brought into a dashboard conversation. */
    val allowsImport: Boolean,
)

internal fun browserDoorway(
    channel: JSONObject?, agent: JSONObject?, agents: List<JSONObject>, user: String,
): BrowserDoorway? {
    if (channel == null) return null
    val bound = agents.filter { it.conversationServes(channel.id) }
    val single = agent ?: bound.singleOrNull()
    val allowsImport = channel.text("dashboardId").isEmpty()
    if (single?.optBoolean("browserEnabled") == true) return BrowserDoorway(single, allowsImport)
    val own = bound.isEmpty() && channel.text("type") == "dm" && !channel.optBoolean("isGroupDm") &&
        channel.text("systemChannelType").isEmpty() && channel.text("dmUserId") == user
    return if (own) BrowserDoorway(null, allowsImport) else null
}

/** The conversation's cloud browser: the live one with its picture and controls, or the tabs it was left on. */
@Composable
internal fun ConversationBrowserTool(session: PageSession, thread: String, doorway: BrowserDoorway?) {
    val copy = session.copy
    if (doorway == null || thread.isEmpty()) {
        NessieText(copy("This conversation has no browser."), color = NessieColorRole.InkMuted)
        return
    }
    val agent = doorway.agent
    val root = "/api/v1/executors/threads/${segment(thread)}"
    val card = session.uri.getQueryParameter("handoff")?.takeIf(cardUuid::matches).orEmpty()
    val named = session.uri.getQueryParameter("session")?.takeIf { it in setOf("personal", "team", "private") }
    val take = session.uri.getQueryParameter("take")?.takeIf(cardUuid::matches).orEmpty()
    val actions = rememberActions()
    var sessions by remember(thread) { mutableStateOf<List<JSONObject>?>(null) }
    var selected by remember(thread, take) { mutableStateOf(take) }
    var claim by remember(thread) { mutableStateOf("") }
    var handoff by remember(thread, card) { mutableStateOf<JSONObject?>(null) }
    var kind by remember(thread, named) { mutableStateOf(named ?: "personal") }
    var billing by remember(thread) { mutableStateOf(false) }
    val owned = sessions.orEmpty().filter { it.text("agentId") == agent?.id.orEmpty() }
    val shown = sessions.orEmpty().firstOrNull { it.id == selected } ?: owned.firstOrNull() ?: sessions?.firstOrNull()

    suspend fun load() {
        if (!succeeded { sessions = session.get("$root/browser-sessions?active=1").rows("sessions") } &&
            sessions == null
        ) sessions = emptyList()
    }
    suspend fun resume() {
        val resumed = if (agent != null) {
            session.post("$root/agents/${segment(agent.id)}/browser/resume", JSONObject())
        } else session.post("$root/browser/direct/resume", cardJson("session" to kind))
        claim = resumed.text("sessionId")
        selected = claim
        load()
    }
    fun open() {
        billing = false
        actions.submitRecovering("open", { failure ->
            val code = (failure as? PageFailure)?.detail?.text("code").orEmpty()
            billing = code in setOf("BILLING_ACCESS_REQUIRED", "CLOUD_BROWSER_BILLING_PAYMENT_REQUIRED",
                "CLOUD_BROWSER_INSUFFICIENT_CREDITS", "CLOUD_BROWSER_BUDGET_EXCEEDED")
            copy(browserRefusal(code, agent == null))
        }) { resume() }
    }
    LaunchedEffect(thread, actions.version) {
        while (true) {
            load()
            delay(5000)
        }
    }
    // A sign-in card asks for the browser once: bring it back when nothing is running, else claim the running one.
    var arrived by remember(thread, card) { mutableStateOf(false) }
    LaunchedEffect(card, sessions != null) {
        if (arrived || card.isEmpty() || agent == null || sessions == null) return@LaunchedEffect
        arrived = true
        // Without the card this is an ordinary browser view, which already offers every control.
        succeeded {
            val read = session.get("/api/v1/agents/agent-cards/${segment(card)}")
            if (read.text("status") == "open" && read.obj("browserLogin").rows("sites").isNotEmpty()) {
                handoff = read
                val running = owned.firstOrNull()
                if (running == null) open() else {
                    claim = running.id
                    selected = running.id
                }
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
        val sites = handoff?.obj("browserLogin")?.rows("sites").orEmpty()
            .map { it.text("label") }.filter { it.isNotEmpty() }
        if (sites.isNotEmpty() && agent != null) {
            NessieNotice(copy("Sign in to: %@", joinedNames(session, sites)) + " " +
                copy("When you are done, hand the computer back to %@.", agent.text("name")))
        }
        actions.error?.let {
            NessieNotice(it, tone = NessieTone.Danger)
            if (billing) NessieButton(copy("Open Billing"), { session.open("/admin/billing") },
                size = NessieButtonSize.Compact)
        }
        if (sessions == null) {
            NessieSpinner(label = copy("Connecting to the browser…"))
            return@Column
        }
        if (sessions.orEmpty().size > 1) {
            NessieText(copy("Open browsers"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            NessieChipStrip(contentPadding = PaddingValues()) {
                sessions.orEmpty().forEach { item ->
                    NessieChip(item.text("agentName").ifEmpty { copy("Your browser") },
                        isSelected = item.id == shown?.id, onClick = { selected = item.id })
                }
            }
        }
        if (shown != null) {
            key(shown.id) {
                BrowserViewer(
                    session, shown.id, thread, claim == shown.id, take == shown.id,
                    if (card.isEmpty()) "" else agent?.text("name").orEmpty(),
                ) {
                    selected = ""
                    actions.refresh()
                }
            }
        } else {
            if (agent == null) {
                NessieFormField(copy("Which browser to open")) {
                    NessieSelect(
                        copy("Which browser to open"), kind, { kind = it },
                        listOf(NessieOption("personal", copy("Personal")), NessieOption("team", copy("Team")),
                            NessieOption("private", copy("Private"))),
                    )
                }
            }
            val url = if (agent != null) "$root/agents/${segment(agent.id)}/browser/tabs"
                else "$root/browser/direct?session=$kind"
            BrowserRest(session, url, actions.busy == "open", ::open) { rest, reload ->
                BrowserRestSettings(session, thread, doorway, kind, rest, reload)
            }
        }
    }
}

@Composable
private fun BrowserRest(
    session: PageSession, url: String, opening: Boolean, open: () -> Unit,
    settings: @Composable (JSONObject, () -> Unit) -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    val rest = readPage(url, actions.version) { session.get(url) }
    if (rest.failed) NessieErrorState(copy("Couldn’t open the browser."), onRetry = actions::refresh,
        layout = NessieStateLayout.Inline)
    val read = rest.value ?: run {
        if (rest.loading) NessieSpinner(label = copy("Loading…"))
        return
    }
    val tabs = read.rows("tabs")
    val quarantined = read.optBoolean("quarantined")
    if (quarantined) {
        NessieNotice(copy("This team browser holds a sign-in nobody confirmed for the whole team, so its pages " +
            "stay private. Reset it below before opening it."), tone = NessieTone.Warning)
    } else if (tabs.isEmpty()) {
        NessieText(copy("No browser is open in this conversation."), color = NessieColorRole.InkMuted)
    }
    BrowserResting(session, read, if (quarantined || opening) null else open)
    actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
    if (!quarantined) {
        NessieButton(if (opening) copy("Opening…") else copy("Open browser"), open,
            variant = NessieButtonVariant.Primary, isLoading = opening)
    }
    settings(read, actions::refresh)
}

private fun joinedNames(session: PageSession, names: List<String>): String =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ListFormatter.getInstance(session.copy.locale).format(names)
    else names.joinToString(", ")

private fun browserRefusal(code: String, direct: Boolean): String = when (code) {
    "CLOUD_BROWSER_NO_CONNECTION" ->
        "A Nessie instance superuser must set up Cloud browsers before this browser can open."
    "AUTH_FAILED" -> "Ask a Nessie instance superuser to repair the shared browser connection."
    "SESSION_ALREADY_OPEN", "CLOUD_BROWSER_SESSION_ALREADY_OPEN" ->
        if (direct) "Your browser is already open here, or it is starting or stopping. Try again in a moment."
        else "This agent is already using this browser, or it is starting or stopping. Try again in a moment."
    "AGENT_BROWSER_QUARANTINED" -> "This team browser holds a sign-in nobody confirmed for the whole team, so its " +
        "pages stay private. Reset it below before opening it."
    "CLOUD_BROWSER_CAPACITY" -> "All of this team’s browsers are in use. Close one and try again."
    "AGENT_BROWSER_SIGNED_IN_BY_OTHERS" -> "This browser is signed in by someone else, so only they can open it."
    "CLOUD_BROWSER_UNREACHABLE" -> "Browserbase could not be reached. Try opening the browser again."
    "CLOUD_BROWSER_INSUFFICIENT_CREDITS" ->
        "There are not enough prepaid credits for this browser. Add or request credits in Billing."
    "CLOUD_BROWSER_BUDGET_EXCEEDED" ->
        "A spending limit blocks this browser. Review the applicable budget in Billing."
    "BILLING_ACCESS_REQUIRED", "CLOUD_BROWSER_BILLING_PAYMENT_REQUIRED" ->
        "Billing needs attention before this browser can open. Open Billing or contact your organisation " +
            "administrator."
    "CLOUD_BROWSER_BILLING_SETUP_REQUIRED" ->
        "Ask a Nessie instance superuser to review the browser tariff and billing connection in UnlikeOtherAI."
    "CLOUD_BROWSER_BILLING_ACCESS_REQUIRED" -> "Sign in again and check that you can access the selected team."
    "BILLING_ACCESS_UNAVAILABLE", "CLOUD_BROWSER_BILLING_UNAVAILABLE" ->
        "Cloud browser billing is temporarily unavailable. Try again later."
    else -> "Couldn’t open the browser."
}
