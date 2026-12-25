package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import java.util.UUID
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private const val ACTIVE_RUNS = "LEDGER_DEEPWATER_ACTIVE_RUNS"

/** Where DeepWater stands for this team, and the owner's switch for it. */
@Composable
internal fun AppResearchBlock(session: AdminSession) {
    var product by remember { mutableStateOf(JSONObject()) }
    var state by remember { mutableStateOf("") }
    var unread by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    var confirming by remember { mutableStateOf(false) }
    var conflict by remember { mutableStateOf<JSONObject?>(null) }
    val cancelRequested = remember { mutableStateMapOf<String, Int>() }
    var refusals by remember { mutableIntStateOf(0) }
    val write = rememberAppsWrite(session)
    val owner = session.viewer.isOwnerOrAdmin
    val enabled = product.obj("teamEnablement").optBoolean("enabled")
    LaunchedEffect(turn) {
        try {
            val list = session.envelope("/api/v1/integrations/products").rows("data")
            product = list.firstOrNull { it.text("slug") == "deep-water" } ?: JSONObject()
            state = product.obj("research").text("state")
            unread = state.isEmpty()
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            unread = true
        }
    }
    fun change(value: Boolean) {
        write.run(session.adminText("deepWater.team.changeFailed")) {
            try {
                session.patch(
                    "/api/v1/integrations/products/deep-water/team-enablement", appsBody("enabled" to value),
                )
                conflict = null
                turn++
            } catch (error: PageFailure) {
                val details = error.details
                if (error.appsCode == ACTIVE_RUNS && details != null && details.id.isNotEmpty()) {
                    refusals++
                    conflict = details
                } else {
                    write.failure = appResearchRefusal(session, error)
                }
            }
        }
    }
    AppsStack {
        if (unread) {
            NessieErrorState(
                session.adminText("deepWater.status.readiness.unreadMessage"),
                title = session.adminText("deepWater.status.readiness.unreadTitle"),
                layout = NessieStateLayout.Inline, onRetry = { turn++ },
            )
        } else if (state.isNotEmpty()) {
            NessiePageMargin { NessieNotice(appResearchStatus(session, state, owner, enabled)) }
            if (owner) {
                if (!enabled) {
                    AppsAction(
                        session.adminText("deepWater.team.control.turnOn"),
                        variant = NessieButtonVariant.Primary, loading = write.busy,
                    ) { change(true) }
                } else {
                    if (state == "contract_outdated") {
                        AppsAction(
                            session.adminText("deepWater.team.control.update"),
                            variant = NessieButtonVariant.Primary, loading = write.busy,
                        ) { change(true) }
                    }
                    AppsAction(session.adminText("deepWater.team.control.turnOff"), disabled = write.busy) {
                        confirming = true
                    }
                }
            }
            AppsFailure(write.failure)
            val run = conflict
            if (run != null) {
                key(run.id, refusals) {
                    AppResearchConflict(
                        session, run,
                        canCancel = product.obj("research").optBoolean("viewerCanChangeTeam"),
                        requestedAt = cancelRequested[run.id], refusals = refusals,
                    ) { cancelRequested[run.id] = refusals }
                }
            }
        } else {
            NessieSpinner()
        }
    }
    NessieConfirm(
        confirming, session.adminText("deepWater.team.turnOffTitle"),
        confirmTitle = session.adminText("deepWater.team.control.turnOff"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = { change(false) }, onDismiss = { confirming = false },
        message = session.adminText("deepWater.team.turnOffBody"),
    )
}

private fun appResearchStatus(session: AdminSession, state: String, owner: Boolean, enabled: Boolean): String =
    when (state) {
        "ready" -> session.adminText("deepWater.status.teamOn")
        "team_off" ->
            if (owner) session.adminText("deepWater.status.readiness.teamOffOwner")
            else session.adminText("deepWater.status.readiness.teamOffMember")
        "contract_outdated" ->
            if (owner) session.adminText("deepWater.status.readiness.updateOwner")
            else session.adminText("deepWater.status.readiness.updateMember")
        "account_not_linked" -> {
            val message = session.adminText("deepWater.status.readiness.accountNotLinkedMessage")
            if (enabled) session.adminText("deepWater.status.notLinkedPrefix", "message" to message) else message
        }
        else -> session.adminText("deepWater.status.readiness.unavailableMessage")
    }

private fun appResearchRefusal(session: AdminSession, failure: PageFailure): String {
    if (failure.appsCode == ACTIVE_RUNS) return session.adminText("deepWater.team.openResearch")
    return when {
        !failure.code.startsWith("HTTP_") -> session.adminText("deepWater.team.notAnswer")
        failure.code == "HTTP_503" -> session.adminText("deepWater.team.notConfigured")
        failure.code == "HTTP_403" -> session.adminText("deepWater.team.ownerOnly")
        else -> session.adminText("deepWater.team.changeFailed")
    }
}

/** The research that stands in the way of a change: what it is doing and, for those who may, its cancel. */
@Composable
private fun AppResearchConflict(
    session: AdminSession, run: JSONObject, canCancel: Boolean, requestedAt: Int?, refusals: Int,
    onRequested: () -> Unit,
) {
    var view by remember { mutableStateOf<JSONObject?>(null) }
    var unreadable by remember { mutableStateOf(false) }
    var stopped by remember { mutableStateOf(false) }
    var requester by remember { mutableStateOf("") }
    var actionId by remember { mutableStateOf(UUID.randomUUID().toString()) }
    val write = rememberAppsWrite(session)
    val path = "/api/v1/integrations/products/deep-water/research-runs/${segment(run.id)}"
    LaunchedEffect(Unit) {
        try {
            view = session.get(path)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            unreadable = (error as? PageFailure)?.code == "HTTP_404"
        }
        val userId = run.text("requestedByUserId")
        if (userId.isEmpty()) return@LaunchedEffect
        try {
            val users = session.envelope("/api/v1/identity/users").rows("data")
            requester = users.firstOrNull { it.id == userId }?.let(::appsLabel).orEmpty()
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            requester = ""
        }
    }
    val current = view
    val standing = when {
        stopped || current?.text("status") in listOf("completed", "failed", "cancelled") -> "stopped"
        current != null && !current.isNull("cancelFailure") -> if (canCancel) "cancelFailed" else "cannotCancel"
        requestedAt != null ->
            if (unreadable && refusals > requestedAt && canCancel) "cancelUnconfirmed" else "cancelRequested"
        canCancel -> "canCancel"
        else -> "cannotCancel"
    }
    val who = if (run.text("originKind") == "agent") {
        session.adminText("deepWater.team.anAgent")
    } else {
        requester.ifEmpty { session.adminText("deepWater.team.someone") }
    }
    val place = when (run.text("status")) {
        "drafting" -> session.adminText("deepWater.team.openStatus.drafting")
        "needs_setup" -> session.adminText("deepWater.team.openStatus.needsSetup")
        "queued" -> session.adminText("deepWater.team.openStatus.queued")
        "running" -> session.adminText("deepWater.team.openStatus.running")
        else -> session.adminText("deepWater.team.openStatus.open")
    }
    val values = arrayOf<Pair<String, Any?>>("who" to who, "where" to place)
    val sentence = when (standing) {
        "canCancel" -> session.adminText("deepWater.team.openCanCancel", *values)
        "cancelRequested" -> session.adminText("deepWater.team.openCancelRequested", *values)
        "cancelFailed" -> session.adminText("deepWater.team.openCancelFailed", *values)
        "cancelUnconfirmed" -> session.adminText("deepWater.team.openCancelUnconfirmed", *values)
        "stopped" -> session.adminText("deepWater.team.openStopped", *values)
        else -> session.adminText("deepWater.team.openCannotCancel", *values)
    }
    NessiePageMargin { NessieNotice(sentence, tone = NessieTone.Warning) }
    if (standing == "cancelFailed") {
        val failure = when (current?.obj("cancelFailure")?.text("code")) {
            "unavailable" -> session.adminText("deepWater.errors.cancelFailure.unavailable")
            "identity_required" -> session.adminText("deepWater.errors.cancelFailure.identityRequired")
            "not_ready" -> session.adminText("deepWater.errors.cancelFailure.notReady")
            "forbidden" -> session.adminText("deepWater.errors.cancelFailure.forbidden")
            else -> session.adminText("deepWater.errors.cancelFailure.other")
        }
        NessiePageMargin { NessieNotice(failure, tone = NessieTone.Danger) }
    }
    if (standing == "canCancel" || standing == "cancelFailed" || standing == "cancelUnconfirmed") {
        AppsAction(
            when {
                write.busy -> session.adminText("deepWater.team.cancelling")
                standing == "canCancel" -> session.adminText("deepWater.team.cancel")
                else -> session.adminText("deepWater.team.cancelAgain")
            },
            destructive = true, disabled = write.busy,
        ) {
            write.run(session.adminText("deepWater.errors.cancelFailure.other")) {
                val answer = session.post("$path/cancel", appsBody("actionId" to actionId))
                actionId = UUID.randomUUID().toString()
                onRequested()
                if (answer.text("status") in listOf("cancelled", "completed", "failed", "warning")) stopped = true
            }
        }
    }
    AppsFailure(write.failure)
}
