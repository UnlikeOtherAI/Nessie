package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADMIN_RETAINED = "/api/v1/executors/retained-t3-import"

private data class AdminComputerRetainedData(
    val computer: String,
    val offers: List<JSONObject>,
    val enrollments: List<JSONObject>,
    val grants: List<JSONObject>,
)

/** Which permission is open: an issuer enrollment or an import grant. */
internal data class AdminComputerRetainedOpen(val id: String, val grant: Boolean = false)

/**
 * The writes of one retained import sheet. A request keeps its id across retries, and a refusal is the
 * person's own account or team.
 */
internal class AdminComputerRetainedWrites(
    val session: AdminSession,
    val actions: PageActions,
) {
    private val requests = mutableMapOf<String, String>()

    fun requestId(key: String): String = requests.getOrPut(key) { UUID.randomUUID().toString() }

    fun run(id: String, failure: String, work: suspend () -> Unit) {
        val denied = session.adminText("executors.retainedImport.denied")
        actions.submitRecovering(id, { error ->
            if ((error as? PageFailure)?.code == "HTTP_403") denied else failure
        }) {
            try {
                work()
            } finally {
                actions.refresh()
            }
        }
    }

    fun write(id: String, work: suspend () -> Unit) =
        run(id, session.adminText("executors.retainedImport.requestFailed"), work)

    fun revoke(tail: String) = write("revoke") { session.delete(ADMIN_RETAINED + tail) }
}

/** Bringing a computer's older T3 history in. Every approval here is the person's own. */
@Composable
internal fun AdminComputerRetainedImport(
    session: AdminSession,
    computerId: String,
    enrollmentId: String,
    grantId: String,
) {
    val actions = rememberActions()
    val writes = remember(actions) { AdminComputerRetainedWrites(session, actions) }
    var open by remember {
        mutableStateOf(
            when {
                enrollmentId.isNotEmpty() && grantId.isEmpty() -> AdminComputerRetainedOpen(enrollmentId)
                grantId.isNotEmpty() && enrollmentId.isEmpty() -> AdminComputerRetainedOpen(grantId, true)
                else -> null
            },
        )
    }
    if (session.query.containsKey("retainedEnrollment") && session.query.containsKey("retainedGrant")) {
        NessiePageMargin {
            NessieNotice(
                session.adminText("executors.retainedImport.invalidReview"), tone = NessieTone.Warning,
            )
        }
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    AdminComputerLoad(
        session, key = actions.version, every = 5_000,
        failure = session.adminText("executors.retainedImport.unavailable"),
        load = { session.readRetained(computerId) },
    ) { data ->
        val chosen = open
        val grant = if (chosen?.grant == true) data.grants.firstOrNull { it.text("grantId") == chosen.id } else null
        val issuer = if (chosen?.grant == false) {
            data.enrollments.firstOrNull { it.text("enrollmentId") == chosen.id }
        } else null
        val close = { open = null }
        when {
            grant != null -> AdminComputerGrantReview(session, grant, writes, close)
            issuer != null -> AdminComputerIssuerReview(session, data.computer, issuer, writes, { open = it }, close)
            else -> AdminComputerRetainedList(session, data.offers, data.enrollments, data.grants, writes) {
                open = it
            }
        }
    }
}

private suspend fun AdminSession.readRetained(computerId: String): AdminComputerRetainedData {
    val query = "?executorId=" + adminQuery(computerId)
    val discovery = get("$ADMIN_RETAINED/issuers$query")
    val grants = computerRows("$ADMIN_RETAINED/grants$query")
    val computer = get(adminComputerPath(computerId))
    return AdminComputerRetainedData(
        computer = computer.text("label"),
        offers = discovery.rows("offers").filter { it.text("executorId") == computerId },
        enrollments = discovery.rows("enrollments").filter {
            it.obj("challenge").text("executorId") == computerId
        },
        grants = grants.filter { it.obj("challenge").text("executorId") == computerId },
    )
}
