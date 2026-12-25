package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val RESEARCH = "/api/v1/integrations/products/deep-water/"
private val OVER = listOf("completed", "failed", "cancelled")

/** Whether this team has DeepWater research, and the switch an owner or admin turns it on, off or up to date with. */
@Composable
internal fun AdvancedResearch(session: AdminSession, version: Int) {
    val actions = rememberAdvancedActions(session)
    var turningOff by remember { mutableStateOf(false) }
    var conflict by remember { mutableStateOf<JSONObject?>(null) }
    var refusals by remember { mutableIntStateOf(0) }
    fun refused(error: Exception): String {
        val detail = (error as? PageFailure)?.detail?.obj("details")
        return when {
            advancedStatus(error) == 0 -> session.adminText("deepWater.team.notAnswer")
            advancedCode(error) == "LEDGER_DEEPWATER_ACTIVE_RUNS" -> {
                if (detail == null || detail.id.isEmpty()) session.adminText("deepWater.team.openResearch")
                else {
                    refusals++
                    conflict = detail
                    ""
                }
            }
            advancedStatus(error) == 503 -> session.adminText("deepWater.team.notConfigured")
            advancedStatus(error) == 403 -> session.adminText("deepWater.team.ownerOnly")
            else -> session.adminText("deepWater.team.changeFailed")
        }
    }
    fun change(enabled: Boolean) = actions.run(if (enabled) "on" else "off", recover = { refused(it) }) {
        conflict = null
        session.patch(RESEARCH + "team-enablement", JSONObject().put("enabled", enabled))
        actions.refresh()
    }
    AdvancedRead(
        session, "readiness", session.adminText("deepWater.status.readiness.unreadMessage"),
        version = version to actions.version,
        load = {
            session.envelope("/api/v1/integrations/products").rows("data")
                .firstOrNull { it.text("slug") == "deep-water" } ?: JSONObject()
        },
    ) { product -> ResearchStanding(session, actions, product, { change(true) }) { turningOff = true } }
    AdvancedOutcome(actions)
    conflict?.let { run -> key(run.id) { OpenResearch(session, run, refusals) } }
    NessieConfirm(
        isPresented = turningOff, title = session.adminText("deepWater.team.turnOffTitle"),
        confirmTitle = session.adminText("deepWater.team.control.turnOff"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            turningOff = false
            change(false)
        },
        onDismiss = { turningOff = false }, message = session.adminText("deepWater.team.turnOffBody"),
        destructive = true,
    )
}

@Composable
private fun ResearchStanding(
    session: AdminSession, actions: AdvancedActions, product: JSONObject, turnOn: () -> Unit, turnOff: () -> Unit,
) {
    val state = product.obj("research").text("state").ifEmpty { "unavailable" }
    val enabled = product.obj("teamEnablement").optBoolean("enabled")
    val changes = session.viewer.isOwnerOrAdmin
    AdvancedNotice(
        when (state) {
            "ready" -> session.adminText("deepWater.status.teamOn")
            "team_off" -> if (changes) session.adminText("deepWater.status.readiness.teamOffOwner")
                else session.adminText("deepWater.status.readiness.teamOffMember")
            "contract_outdated" -> if (changes) session.adminText("deepWater.status.readiness.updateOwner")
                else session.adminText("deepWater.status.readiness.updateMember")
            "account_not_linked" -> {
                val message = session.adminText("deepWater.status.readiness.accountNotLinkedMessage")
                if (enabled) session.adminText("deepWater.status.notLinkedPrefix", "message" to message) else message
            }
            else -> session.adminText("deepWater.status.readiness.unavailableMessage")
        },
        tone = if (state == "ready") NessieTone.Success else NessieTone.Info,
    )
    if (changes && (!enabled || state == "contract_outdated")) AdvancedButton(
        when {
            actions.busy == "on" -> session.adminText("deepWater.team.working")
            enabled -> session.adminText("deepWater.team.control.update")
            else -> session.adminText("deepWater.team.control.turnOn")
        },
        variant = NessieButtonVariant.Primary, loading = actions.busy == "on", enabled = actions.busy == null,
        onClick = turnOn,
    )
    if (changes && enabled) AdvancedButton(
        if (actions.busy == "off") session.adminText("deepWater.team.turningOff")
        else session.adminText("deepWater.team.control.turnOff"),
        loading = actions.busy == "off", enabled = actions.busy == null, onClick = turnOff,
    )
}

private enum class AdvancedStanding { Offered, Requested, Failed, Unconfirmed, Stopped }

/** The research that keeps DeepWater as it is, and the way to stop it. Its topic is never shown here. */
@Composable
private fun OpenResearch(session: AdminSession, run: JSONObject, refusals: Int) {
    val actions = rememberAdvancedActions(session)
    val path = RESEARCH + "research-runs/" + segment(run.id)
    // A cancel whose answer was lost keeps its id, so trying again is never a second cancel.
    var actionId by remember { mutableStateOf(UUID.randomUUID().toString()) }
    var requester by remember { mutableStateOf("") }
    var watched by remember { mutableStateOf(JSONObject()) }
    var unreadable by remember { mutableStateOf(false) }
    var askedAt by remember { mutableStateOf<Int?>(null) }
    var stopped by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        val person = run.text("requestedByUserId")
        if (person.isNotEmpty()) requester = AdvancedActors.read(session).people[person].orEmpty()
        while (!stopped && watched.text("status") !in OVER) {
            try {
                watched = session.get(path)
                unreadable = false
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refusal: Exception) {
                unreadable = advancedStatus(refusal) == 404
            }
            delay(5_000)
        }
    }
    val asked = askedAt
    val standing = when {
        stopped || watched.text("status") in OVER -> AdvancedStanding.Stopped
        watched.optJSONObject("cancelFailure") != null -> AdvancedStanding.Failed
        asked == null -> AdvancedStanding.Offered
        unreadable && refusals > asked -> AdvancedStanding.Unconfirmed
        else -> AdvancedStanding.Requested
    }
    val who = if (run.text("originKind") == "agent") session.adminText("deepWater.team.anAgent")
        else requester.ifEmpty { session.adminText("deepWater.team.someone") }
    AdvancedNotice(
        openSentence(session, standing, who, openPlace(session, run.text("status"))),
        tone = if (standing == AdvancedStanding.Stopped) NessieTone.Success else NessieTone.Warning,
    )
    if (standing == AdvancedStanding.Failed) AdvancedNotice(
        cancelFailure(session, watched.obj("cancelFailure").text("code")), tone = NessieTone.Danger,
    )
    AdvancedOutcome(actions)
    if (standing != AdvancedStanding.Stopped && standing != AdvancedStanding.Requested) AdvancedButton(
        when {
            actions.busy != null -> session.adminText("deepWater.team.cancelling")
            standing == AdvancedStanding.Offered -> session.adminText("deepWater.team.cancel")
            else -> session.adminText("deepWater.team.cancelAgain")
        },
        destructive = true, loading = actions.busy != null,
    ) {
        actions.run("cancel", recover = {
            if (settles(it)) actionId = UUID.randomUUID().toString()
            cancelRefusal(session, it)
        }) {
            val answer = session.post("$path/cancel", JSONObject().put("actionId", actionId))
            actionId = UUID.randomUUID().toString()
            askedAt = refusals
            if (answer.text("status") in OVER + "warning") stopped = true
        }
    }
}

private fun openSentence(session: AdminSession, standing: AdvancedStanding, who: String, where: String): String =
    when (standing) {
        AdvancedStanding.Offered ->
            session.adminText("deepWater.team.openCanCancel", "who" to who, "where" to where)
        AdvancedStanding.Requested -> session.adminText("deepWater.team.openCancelRequested", "who" to who)
        AdvancedStanding.Failed ->
            session.adminText("deepWater.team.openCancelFailed", "who" to who, "where" to where)
        AdvancedStanding.Unconfirmed -> session.adminText("deepWater.team.openCancelUnconfirmed", "who" to who)
        AdvancedStanding.Stopped -> session.adminText("deepWater.team.openStopped", "who" to who)
    }

private fun openPlace(session: AdminSession, status: String): String = when (status) {
    "drafting" -> session.adminText("deepWater.team.openStatus.drafting")
    "needs_setup" -> session.adminText("deepWater.team.openStatus.needsSetup")
    "queued" -> session.adminText("deepWater.team.openStatus.queued")
    "running" -> session.adminText("deepWater.team.openStatus.running")
    else -> session.adminText("deepWater.team.openStatus.open")
}

private fun cancelFailure(session: AdminSession, code: String): String = when (code) {
    "unavailable" -> session.adminText("deepWater.errors.cancelFailure.unavailable")
    "identity_required" -> session.adminText("deepWater.errors.cancelFailure.identityRequired")
    "not_ready" -> session.adminText("deepWater.errors.cancelFailure.notReady")
    "forbidden" -> session.adminText("deepWater.errors.cancelFailure.forbidden")
    else -> session.adminText("deepWater.errors.cancelFailure.other")
}

/** Whether a refusal was an answer. Without one the same cancel may be sent again. */
private fun settles(error: Exception): Boolean =
    advancedStatus(error) in 1..499 || advancedCode(error) == "DEEP_WATER_NOT_READY"

private fun cancelRefusal(session: AdminSession, error: Exception): String = when {
    advancedStatus(error) == 0 -> session.adminText("deepWater.brief.noAnswer")
    !settles(error) -> session.adminText("deepWater.brief.tryAgain")
    else -> when (advancedCode(error)) {
        "DEEP_WATER_BRIEF_BUSY" -> session.adminText("deepWater.brief.busyCancel")
        "DEEP_WATER_TEAM_MISMATCH" -> session.adminText("deepWater.brief.teamMismatch")
        "DEEP_WATER_NOT_READY" -> session.adminText("deepWater.brief.notReady")
        "DEEP_WATER_RESEARCH_NOT_FOUND" -> session.adminText("deepWater.brief.notAvailable")
        "DEEP_WATER_RUN_NOT_CANCELLABLE" -> session.adminText("deepWater.brief.cannotCancel")
        else -> session.adminText("deepWater.brief.couldNotDo")
    }
}
