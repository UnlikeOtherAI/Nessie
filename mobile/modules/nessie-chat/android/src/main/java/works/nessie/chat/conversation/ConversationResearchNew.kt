package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

private const val runs = "/api/v1/integrations/products/deep-water/research-runs"

/** Where a research was asked, so that a new brief for it comes back to the same place. */
internal fun researchRoute(origin: JSONObject): ConversationRoute? {
    val channel = origin.text("channelId")
    val thread = origin.text("threadId")
    if (channel.isEmpty() || thread.isEmpty()) return null
    return ConversationRoute(channel, thread, origin.text("rootMessageId"), "replies", false)
}

/**
 * A new research. What is typed is kept on the device per place, with the key it was last sent with:
 * an answer that was lost may still have opened the brief, and the same key opens that one again.
 * [freshFor] is a research whose permission was withdrawn: its replacement is a creation of its own.
 */
@Composable
internal fun ConversationResearch(
    session: PageSession, route: ConversationRoute?, initialTopic: String, close: () -> Unit, actions: PageActions,
    fresh: Boolean = false, freshFor: String = "",
) {
    val t = session.copy
    var run by remember(session.route.owner) {
        val named = session.uri.getQueryParameter("research")?.takeUnless { fresh || it == "new" }
        mutableStateOf(named.orEmpty())
    }
    if (run.isNotEmpty() && segment(run).isNotEmpty()) {
        ConversationResearchBrief(session, run, close)
        return
    }
    val capability = readPage(session.route.owner, actions.version) {
        session.page("/api/v1/integrations/products").rows("data")
            .firstOrNull { it.text("slug") == "deep-water" }?.obj("research")?.text("state").orEmpty()
    }
    val admin = readPage("research-role", actions.version) {
        session.get("/api/auth/me").obj("user").researchStrings("roleIds").any { it in listOf("admin", "owner") }
    }.value == true
    val place = when {
        route == null -> "personal"
        route.root.isEmpty() -> route.thread
        else -> route.thread + ":" + route.root
    } + if (freshFor.isEmpty()) "" else ":after:$freshFor"
    val store = rememberClientDraftStore(session, "research-new/$place")
    val saved = readPage(store, 0) { store.read() }
    var topic by remember(store) { mutableStateOf(initialTopic) }
    var background by remember(store) { mutableStateOf("") }
    var held by remember(store) { mutableStateOf("" to "") }
    var restored by remember(store) { mutableStateOf(false) }
    LaunchedEffect(saved.value, saved.failed) {
        val draft = saved.value
        if (restored || (draft == null && !saved.failed)) return@LaunchedEffect
        if (draft != null && draft.length() > 0) {
            topic = draft.text("topic")
            background = draft.text("background")
            held = draft.text("sent") to draft.text("actionId")
        }
        restored = true
    }
    fun snapshot() = JSONObject().put("topic", topic).put("background", background)
        .put("sent", held.first).put("actionId", held.second)
    fun keep() {
        if (restored) store.enqueueEdit(snapshot())
    }
    val busy = actions.busy != null
    val ready = capability.value == "ready" && (route == null || route.thread.isNotEmpty())
    val valid = topic.trim().length in 3..20000 && background.trim().length <= 50000
    NessieSheet(t("Research with DeepWater"), true, { if (!busy) close() },
        confirm = NessieSheetAction(t("Plan with DeepWater"), enabled = ready && restored && valid && !busy,
            isLoading = busy) {
            actions.submitRecovering("research", { error ->
                val refusal = researchRefusal(t, error, ResearchAction.Create, admin)
                if (!refusal.retrySame) {
                    held = "" to ""
                    keep()
                }
                refusal.message
            }) {
                val origin = if (route == null) JSONObject().put("kind", "personal") else
                    JSONObject().put("kind", "thread").put("channelId", route.channel).put("threadId", route.thread)
                if (route != null && route.root.isNotEmpty()) origin.put("rootMessageId", route.root)
                val body = JSONObject().put("origin", origin).put("topic", topic.trim())
                if (background.isNotBlank()) body.put("context", background.trim())
                val request = body.toString()
                if (held.first != request) held = request to UUID.randomUUID().toString()
                // Kept before the request leaves.
                store.save(snapshot())
                val response = session.post(runs, body.put("actionId", held.second))
                if (response.id.isEmpty()) throw org.json.JSONException("id")
                store.clear()
                run = response.id
            }
        }) {
        ConversationReadStatus(session, capability, actions)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (ready) {
            NessieFormField(t("What do you want to research?"), isRequired = true,
                help = t("Ask the question you want answered. DeepWater’s research " +
                    "planner will reply with questions and a plan."),
                error = if (topic.isNotBlank() && topic.trim().length !in 3..20000)
                    t("Enter a research question between 3 and 20,000 characters.") else null) {
                NessieTextArea(topic, { topic = it; keep() }, t("Topic"), enabled = !busy)
            }
            NessieFormField(t("Background"), error = if (background.trim().length > 50000)
                t("Use 50,000 characters or fewer.") else null) {
                NessieTextArea(background, { background = it; keep() },
                    t("Optional: who it’s for, what you already know, or what to leave out."), enabled = !busy)
            }
        } else if (capability.value != null) {
            val state = capability.value
            val (title, message) = if (state == "ready") {
                t("Conversation unavailable") to t("conversation.researchUnavailable")
            } else researchReadiness(t, state, admin)
            NessieEmptyState(title, message = message)
            if (admin && state in listOf("team_off", "contract_outdated")) {
                NessieButton(t("Open DeepWater settings"), { close(); session.open("/admin/apps/deep-water") })
            }
            if (state == "account_not_linked") {
                NessieButton(t("Sign in again"), { session.emit("logout") }, variant = NessieButtonVariant.Primary)
            }
        }
    }
}
