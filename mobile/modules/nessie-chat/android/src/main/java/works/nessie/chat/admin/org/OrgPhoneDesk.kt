package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The organisation's numbers, applications and businesses (or one team's numbers), read again after every
 * write and every ten seconds.
 */
internal class OrgPhoneDesk(opened: AdminSession, teamId: String? = null) {
    /** Replaced when the grant is renewed, which must not put a half-filled form away. */
    var session by mutableStateOf(opened)
    var directory by mutableStateOf<JSONObject?>(null)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    private val path = OrgPhones.BASE + (teamId?.let { "teams/" + segment(it) } ?: "directory")
    private var asked = 0
    private var shown = 0

    val numbers: List<JSONObject> get() = directory?.rows("numbers").orEmpty()
    val applications: List<JSONObject> get() = directory?.rows("applications").orEmpty()
    val businesses: List<JSONObject> get() = directory?.rows("businesses").orEmpty()

    fun application(id: String): JSONObject? = applications.firstOrNull { it.id == id }
    fun business(id: String): JSONObject? = businesses.firstOrNull { it.id == id }
    fun number(id: String): JSONObject? = numbers.firstOrNull { it.id == id }

    suspend fun read() {
        val turn = ++asked
        try {
            val value = session.get(path)
            // An answer asked for before a write must not undo what the write's own read showed.
            if (turn <= shown) return
            shown = turn
            directory = value
            problem = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            problem = session.adminText("sms.loadFailed")
        }
    }

    suspend fun act(tail: String, body: JSONObject = JSONObject()): JSONObject {
        try {
            val answer = session.post(OrgPhones.BASE + tail, body)
            read()
            return answer
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            read()
            throw error
        }
    }
}

/** Mounts [content] once the directory has been read, and keeps it current. */
@Composable
internal fun OrgPhoneDirectory(
    session: AdminSession, teamId: String? = null, content: @Composable (OrgPhoneDesk) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val desk = remember(session.page.route.owner, teamId) { OrgPhoneDesk(session, teamId) }
    SideEffect { desk.session = session }
    LaunchedEffect(desk, LocalGrantRevision.current) { desk.read() }
    RefreshVisiblePage(session.page, busy = false, interval = 10_000) { scope.launch { desk.read() } }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        desk.problem?.let {
            NessieErrorState(it, layout = NessieStateLayout.Inline, onRetry = { scope.launch { desk.read() } })
        }
        if (desk.directory != null) content(desk)
        else if (desk.problem == null) NessieSpinner()
    }
}

/** The organisation's directory, for whoever administers it on a server that has the provider. */
@Composable
internal fun OrgPhoneAdmin(session: AdminSession, content: @Composable (OrgPhoneDesk) -> Unit) {
    if (session.viewer.isOwnerOrAdmin) OrgPhonesConfigured(session, team = false) {
        OrgPhoneDirectory(session, content = content)
    } else NessieEmptyState(session.adminText("sms.adminRequired"), icon = NessieIconName.Lock)
}

/**
 * Something the provider was asked to do that has not settled, and how to move it on.
 * [number] is the one it is about, when its payment can be continued.
 */
@Composable
internal fun OrgPhoneOperation(desk: OrgPhoneDesk, operation: JSONObject, number: JSONObject? = null) {
    val session = desk.session
    val action = rememberOrgAction(operation.id)
    val kind = operation.text("kind")
    val state = operation.text("state")
    fun run(step: String) = action.run(step, { OrgPhones.message(session, it) }) {
        desk.act("operations/" + segment(operation.id) + "/" + step)
    }
    if (kind == "acquire" && state in setOf("awaiting_payment", "payment_cancellation_pending", "cancelled")) {
        if (number != null) OrgButton(OrgWords.adminPlural("sms.payment.title", session, 1), primary = true) {
            session.open(OrgPhones.wizard(number.text("country"), number.text("applicationId"), "chooseNumber",
                listOf(operation.id)))
        }
        return
    }
    val waiting = state in OrgPhones.moving ||
        state in setOf("reserved", "acquisition_billing_pending", "released_billing_pending")
    if (state != "failed" && !waiting) return
    OrgNote(operationMessage(session, kind, state),
        if (state == "failed") NessieTone.Danger else NessieTone.Warning)
    OrgButton(session.adminText("sms.checkStatus"), loading = action.running == "reconcile",
        enabled = !action.busy) { run("reconcile") }
    if (kind == "routing" || (kind == "submission" && state in setOf("pending", "failed"))) {
        OrgButton(if (kind == "submission") session.adminText("sms.continue")
            else session.adminText("sms.continueSetup"), primary = true, loading = action.running == "resume",
            enabled = !action.busy) { run("resume") }
    }
    OrgProblem(session, action)
}

private fun operationMessage(session: AdminSession, kind: String, state: String): String = when {
    state == "released_billing_pending" -> session.adminText("sms.payment.states.ending")
    state == "acquisition_billing_pending" -> session.adminText("sms.payment.states.refund_required")
    kind == "routing" -> session.adminText("sms.operationRoutingRecovery")
    state == "failed" -> session.adminText("sms.operationFailed")
    state != "pending" -> session.adminText("sms.operationPending")
    kind == "submission" -> session.adminText("sms.operationSubmissionReady")
    else -> session.adminText("sms.operationReady")
}
