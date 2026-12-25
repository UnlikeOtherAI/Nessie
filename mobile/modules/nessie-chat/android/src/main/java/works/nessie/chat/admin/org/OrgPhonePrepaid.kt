package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

private val creditAmount = Regex("^(?:[1-9]\\d*(?:\\.\\d+)?|0\\.\\d*[1-9]\\d*)$")

/**
 * The key a request is repeated under. It stays while the request is the same, so sending it again does
 * nothing twice.
 */
internal class OrgRequestKey {
    private var signature: String? = null
    private var held = ""

    fun of(vararg parts: Any?): String {
        val asked = parts.joinToString("|")
        if (signature != asked) {
            signature = asked
            held = UUID.randomUUID().toString()
        }
        return held
    }

    fun settle() { signature = null }
}

/** The team credits a number's incoming texts may use. */
@Composable
internal fun OrgNumberPrepaid(desk: OrgPhoneDesk, number: JSONObject) {
    val session = desk.session
    val path = "teams/" + segment(number.text("teamId")) + "/numbers/" + segment(number.id) + "/prepaid"
    val action = rememberOrgAction(number.id)
    val check = rememberOrgAction(number.id)
    OrgLoaded(session, OrgPhones.BASE + path, session.adminText("sms.loadFailed")) { answer, reload ->
        val status = answer.obj("data")
        val incoming = status.text("incoming")
        NessieSection(title = session.adminText("sms.prepaid.title"),
            footer = session.adminText("sms.prepaid.explanation", "team" to number.text("teamName"))) {
            NessieListRow(session.adminText("sms.prepaid.incoming.${incoming}"),
                subtitle = prepaidDetail(session, number, status).ifEmpty { null }, titleLines = 4, subtitleLines = 8)
            val reconcile = {
                check.run("check", { OrgBillings.message(session, it) }) {
                    desk.act("$path/reconcile")
                    reload()
                }
            }
            NessieListRow(session.adminText("sms.checkStatus"),
                leading = NessieRowLeading.Icon(NessieIconName.Refresh),
                onClick = if (action.busy || check.busy) null else reconcile)
        }
        OrgProblem(session, check)
        if (incoming != "retired") ReserveCredits(desk, number, path, action, !check.busy, reload)
    }
}

private fun prepaidDetail(session: AdminSession, number: JSONObject, status: JSONObject): String {
    val recovery = status.text("incomingRecovery")
    val reserved = status.text("reservedCredits")
    val lines = mutableListOf<String>()
    if (recovery.isNotEmpty() && recovery != "clear") {
        lines += session.adminText("sms.prepaid.recovery.${recovery}")
    }
    if (reserved.isNotEmpty()) lines += session.adminText("sms.prepaid.reserved", "credits" to reserved)
    if (number.text("agentId").isNotEmpty()) {
        lines += if (status.text("outgoing") == "active") session.adminText("sms.prepaid.agentActive")
            else session.adminText("sms.prepaid.agentUnavailable")
    }
    return lines.joinToString("\n")
}

@Composable
private fun ReserveCredits(
    desk: OrgPhoneDesk, number: JSONObject, path: String, action: OrgAction, enabled: Boolean, reload: () -> Unit,
) {
    val session = desk.session
    val request = remember(number.id) { OrgRequestKey() }
    var credits by remember { mutableStateOf("") }
    var attempted by remember { mutableStateOf(false) }
    val amount = credits.replace(',', '.')
    val valid = amount.length <= 80 && creditAmount.matches(amount)
    val problem = when {
        !attempted || valid -> null
        credits.isEmpty() -> session.adminText("common.required")
        else -> session.adminText("sms.prepaid.amountGreaterThanZero")
    }
    OrgField(session.adminText("sms.prepaid.additionalCredits"), credits, { credits = it }, required = true,
        help = session.adminText("sms.prepaid.reserveHelp"), error = problem, limit = 80,
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Decimal))
    val failure = action.failure
    if (failure?.orgStatus == 402 && failure.orgCode == "BILLING_SMS_INSUFFICIENT_CREDITS") {
        OrgNote(session.adminText("sms.prepaid.insufficient"), NessieTone.Warning)
        CreditRecovery(session)
    } else OrgProblem(session, action)
    if (action.state == NessieSaveState.Saved && !attempted) {
        OrgNote(session.adminText("sms.prepaid.saved"), NessieTone.Success)
    }
    OrgButton(session.adminText("sms.prepaid.reserve"), primary = true, loading = action.busy, enabled = enabled) {
        attempted = true
        if (valid) {
            val revision = number.optInt("revision")
            val body = orgBody("revision" to revision, "reserveCredits" to amount, "authorizeAgent" to false,
                "idempotencyKey" to request.of(amount, revision, number.text("agentId")))
            action.run("reserve", { OrgBillings.message(session, it) }) {
                desk.act(path, body)
                request.settle()
                credits = ""
                attempted = false
                reload()
            }
        }
    }
}

/** What to do about credits that ran out: a billing manager adds more, anybody else is told who can. */
@Composable
private fun CreditRecovery(session: AdminSession) = OrgLoaded(
    session, OrgBillings.path(session, "/capability"), session.adminText("billing.recovery.unavailable"),
) { answer, _ ->
    if (answer.obj("data").optBoolean("canManageBilling")) {
        OrgButton(session.adminText("billing.recovery.manage")) { session.open("/admin/billing") }
    } else OrgNote(session.adminText("billing.recovery.member"))
}
