package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val RULES_NOTICE = "member-guidance"
private const val DISMISSED_KEY = "person.dismissedNotices"
private const val FIRST_RUN_KEY = "person.firstRun"

private data class FamilyHomeSettings(val setupWaits: Boolean, val dismissed: List<String>)

private suspend fun PageSession.familyHomeSettings(account: JSONObject): FamilyHomeSettings {
    val rows = projObj("/api/v1/workflows/settings/scoped?keys=$DISMISSED_KEY,$FIRST_RUN_KEY&scope=user")
        .rows("settings")
    fun value(key: String) = rows.firstOrNull { it.text("key") == key }?.obj("value") ?: JSONObject()
    return FamilyHomeSettings(
        setupWaits = !familySetupFinished(account, value(FIRST_RUN_KEY)),
        dismissed = value(DISMISSED_KEY).strings("notices"),
    )
}

/**
 * Whether parents wrote rules for this person, learnt from their chats with helpers: only that they
 * exist, never what they say.
 */
private suspend fun PageSession.familyGuided(chats: List<FamilyChat>): Boolean =
    chats.filter { it.kind == FamilyChatKind.Helper }.any { chat ->
        familyOptional { projObj("/api/v1/identity/channels/${segment(chat.id)}/supervision") }
            ?.optBoolean("guidanceForYou") == true
    }

/** A family has jobs, not assigned work: its own words for the two alerts about them. */
private fun PageSession.familyAlertLine(alert: JSONObject): String {
    val actor = alert.text("actorDisplayName")
    return when {
        alert.text("kind") == "task_assigned" ->
            if (actor.isEmpty()) famHome("home.forYou.job") else famHome("home.forYou.jobFrom", "name" to actor)
        alert.text("kind") == "task_due" && alert.text("taskId").isNotEmpty() -> famHome("home.forYou.jobDue")
        else -> alertTitle(alert, copy)
    }
}

/**
 * For you: what waits on this person, and nothing else — unread alerts, the setup steps still to do
 * and, for a child, that parents set rules for helpers. With nothing waiting there is no card.
 */
@Composable
internal fun FamilyHomeForYou(
    session: PageSession, account: JSONObject, chats: List<FamilyChat>, limit: Int, version: Int,
) {
    val scope = rememberCoroutineScope()
    val actions = rememberActions()
    var all by remember { mutableStateOf(false) }
    var dismissedHere by remember { mutableStateOf(false) }
    val owner = session.route.owner
    val refresh = version + actions.version
    val alerts = readPage("$owner:alerts", refresh) {
        session.projRows("/api/v1/messaging/alerts?limit=20&unread=true").filter { it.text("readAt").isEmpty() }
    }
    // Both are the person's own settings. While they are unread neither line is shown.
    val settings = readPage("$owner:home-settings", refresh) { session.familyHomeSettings(account) }.value
    val guided = readPage("$owner:guided:${chats.joinToString { it.id }}", version) {
        session.familyGuided(chats)
    }.value == true
    val rulesShown = guided && !dismissedHere && settings != null && RULES_NOTICE !in settings.dismissed
    val setupWaits = settings?.setupWaits == true
    val waiting = alerts.value
    if (waiting == null) {
        if (alerts.failed) FamilyHomeWaiting(session, session.famHome("home.forYou.title"), true, actions::refresh)
        return
    }
    if (waiting.isEmpty() && !setupWaits && !rulesShown) return

    val fixed = (if (setupWaits) 1 else 0) + (if (rulesShown) 1 else 0)
    val shown = if (all) waiting else waiting.take(maxOf(1, limit - fixed))
    val count = waiting.size + fixed
    val badge: (@Composable () -> Unit)? =
        if (count > 1) ({ NessiePill(count.toString(), tone = NessieTone.Accent) }) else null

    fun dismissRules() {
        val notices = ((settings?.dismissed.orEmpty()) + RULES_NOTICE).takeLast(32)
        dismissedHere = true
        scope.launch {
            val kept = familyTry {
                session.exchange(
                    "/api/v1/workflows/settings/scoped/$DISMISSED_KEY", "PUT",
                    JSONObject().put("locked", false).put("scope", "user")
                        .put("value", JSONObject().put("notices", JSONArray(notices))))
            }
            // Not remembered: the line comes back, so the person can dismiss it again.
            if (!kept) dismissedHere = false
        }
    }

    fun open(alert: JSONObject) {
        actions.submit(alert.id, session.famHome("home.forYou.readFailed")) {
            session.post("/api/v1/messaging/alerts/read", JSONObject().put("ids", JSONArray().put(alert.id)))
            actions.refresh()
        }
        alertDestination(alert)?.let(session::open)
    }

    FamilyHomeCard(session.famHome("home.forYou.title"), badge) {
        if (rulesShown) {
            NessieListRow(session.famHome("home.rules.line"), titleLines = 3)
            NessiePageMargin { NessieLink(session.famHome("home.rules.dismiss"), ::dismissRules) }
        }
        if (setupWaits) {
            NessieListRow(
                session.famHome("home.forYou.setup"), titleLines = 3,
                accessory = NessieRowAccessory.Pill(session.famHome("home.forYou.finish"), NessieTone.Accent),
                onClick = { session.open(FamilyPaths.SETUP) },
            )
        }
        shown.forEach { alert ->
            key(alert.id) {
                NessieListRow(
                    session.familyAlertLine(alert), subtitle = session.copy.date(alert.text("createdAt")),
                    leading = NessieRowLeading.Dot(), accessory = NessieRowAccessory.Chevron, titleLines = 3,
                    onClick = { open(alert) },
                )
            }
        }
        if (waiting.size > shown.size) {
            NessiePageMargin {
                NessieLink(session.famHomeCount("home.forYou.more", waiting.size - shown.size), { all = true })
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
    }
}
