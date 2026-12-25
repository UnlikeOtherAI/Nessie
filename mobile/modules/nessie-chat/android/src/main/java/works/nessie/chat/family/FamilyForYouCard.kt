package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.family.ui.*
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieLoadPhase
import works.nessie.ui.NessiePressable

/**
 * For you: what waits on this person and nothing else, so it needs no heading. For a grown-up, two
 * things at once today; that parents set rules for helpers; the setup steps still to do; and each
 * unread alert with its one action. With nothing waiting the card is not there.
 */
@Composable
internal fun FamilyForYouCard(session: PageSession, state: FamilyHomeState, viewer: FamilyViewer, limit: Int) {
    val scope = rememberCoroutineScope()
    val now by familyClock()
    var all by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    val alerts = state.alerts
    val waiting = (alerts as? NessieLoadPhase.Loaded)?.value.orEmpty().filter { it.text("readAt").isEmpty() }
    val failed = alerts is NessieLoadPhase.Failed
    // What overlaps in what is left of the family's day: a grown-up's to sort out.
    val day = (state.day as? NessieLoadPhase.Loaded)?.value.takeIf { viewer.presentation == FamilyPresentation.GrownUp }
    val clashes = day?.let {
        val left = it.days.firstOrNull()?.entries.orEmpty().filter { entry -> entry.end.after(now) }
        FamilyClashWords.sentences(session, left, null, it.faces, child = false)
    }.orEmpty()
    if (!failed && !state.rulesNotice && !state.setupWaiting && waiting.isEmpty() && clashes.isEmpty() &&
        refusal == null) return

    /** A family has jobs, not assigned work: its own words for the two alerts about them. */
    fun describe(alert: JSONObject): String = when {
        alert.text("kind") == "task_assigned" -> alert.text("actorDisplayName").let { name ->
            if (name.isEmpty()) session.fam("home.forYou.job") else session.fam("home.forYou.jobFrom", "name" to name)
        }
        alert.text("kind") == "task_due" && alert.text("taskId").isNotEmpty() -> session.fam("home.forYou.jobDue")
        else -> alertTitle(alert, session.copy)
    }

    fun open(alert: JSONObject) {
        refusal = null
        scope.launch {
            val read = familyTry {
                session.post("/api/v1/messaging/alerts/read", JSONObject().put("ids", JSONArray(listOf(alert.id))))
            }
            if (read) {
                (state.alerts as? NessieLoadPhase.Loaded)?.let { loaded ->
                    state.alerts = NessieLoadPhase.Loaded(loaded.value.filter { it.id != alert.id })
                }
                session.emit("changed")
            } else {
                refusal = session.fam("home.forYou.readFailed")
            }
        }
        alertDestination(alert)?.let(FamilyAddresses::family)?.let(session::open)
    }

    fun dismissRules() {
        state.rulesNotice = false
        scope.launch {
            val known = familyOptional { session.familySettings("person.dismissedNotices") }
                ?.get("person.dismissedNotices")?.strings("notices").orEmpty().filter { it != FamilyHome.RULES_NOTICE }
            familyTry {
                session.familyWriteSetting("person.dismissedNotices",
                    JSONObject().put("notices", JSONArray((known + FamilyHome.RULES_NOTICE).takeLast(32))))
            }
        }
    }

    Column(Modifier.testTag("family.home.forYou"), verticalArrangement = Arrangement.spacedBy(FamSpace.small)) {
        clashes.forEach { line ->
            FamNotice(line, icon = NessieIconName.Warning, tone = FamNoticeTone.Alert) {
                FamilyDoIt(session.fam("home.lists.open")) { session.open(FamilyPaths.CALENDAR) }
            }
        }
        if (state.rulesNotice) {
            FamNotice(session.fam("home.rules.line")) { FamilyDoIt(session.fam("home.rules.dismiss"), ::dismissRules) }
        }
        if (state.setupWaiting) {
            FamNotice(session.fam("home.forYou.setup")) {
                FamilyDoIt(session.fam("home.forYou.finish")) { session.open(FamilyPaths.SETUP) }
            }
        }
        if (failed) {
            FamFailed(session.fam("home.card.failed"), retryLabel = session.copy("Try again"), retry = {
                scope.launch { state.readForYou(viewer) }
            })
        }
        val fixed = (if (state.setupWaiting) 1 else 0) + (if (state.rulesNotice) 1 else 0)
        val shown = if (all) waiting else waiting.take(maxOf(1, limit - fixed))
        shown.forEach { alert ->
            key(alert.id) {
                NessiePressable({ open(alert) }, feedback = NessieFeedback.Fade) {
                    FamNotice(
                        describe(alert), action = { FamChevron() },
                        note = FamilyDay.instant(alert.text("createdAt"))
                            ?.let { familyAgo(it, now, session.copy.locale) },
                    )
                }
            }
        }
        if (waiting.size > shown.size) {
            FamLink(session.famCount("home.forYou.more", waiting.size - shown.size), { all = true })
        }
        refusal?.let { FamilyRefusal(it) }
    }
}

/** The one thing a notice offers to do. */
@Composable
private fun FamilyDoIt(title: String, onClick: () -> Unit) =
    FamButton(title, onClick, tone = FamButtonTone.Strong, isCompact = true)
