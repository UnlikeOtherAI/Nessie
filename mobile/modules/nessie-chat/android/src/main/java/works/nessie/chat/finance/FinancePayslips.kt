package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.payroll(key: String, vararg values: Pair<String, Any?>) =
    finance("financePayroll.$key", *values)

private fun PageSession.period(row: JSONObject) =
    financeDay(row.text("startOn"), copy.locale) + " – " + financeDay(row.text("endOn"), copy.locale)

private suspend fun PageSession.ownSlips(id: String?): JSONObject {
    require(id == null || financeId(id))
    val list = financeRead("me/payslips")
    require(list.opt("available") is Boolean && list.opt("rows") is JSONArray &&
        list.rows("rows").all { financeId(it.id) })
    val expires = parseTime(list.text("verifiedUntil"))?.time ?: 0L
    if (id == null || expires <= System.currentTimeMillis()) return list
    return try {
        val detail = financeRead("me/payslips/$id/detail")
        val view = detail.getJSONObject("view")
        require(view.opt("lines") is JSONArray && view.text("currency").isNotBlank() &&
            requireNotNull(parseTime(detail.text("verifiedUntil"))).time <= expires)
        detail
    } catch (error: PageFailure) {
        if (error.detail?.text("code") == "PAYSLIP_CONFIRMATION_REQUIRED") JSONObject() else throw error
    }
}

@Composable
internal fun FinancePayslips(session: PageSession) {
    val actions = rememberActions()
    val id = session.uri.pathSegments.getOrNull(4)
    val title = if (id == null) session.finance("employee.payslips") else session.payroll("payslip")
    FinanceScreen(session, title, actions) {
        FinanceRead(session, actions, { session.ownSlips(id) }) { data, current ->
            if (data.opt("available") == false) {
                NessieEmptyState(session.payroll("notFound"))
            } else FinanceVerified(session, actions, data.text("verifiedUntil"), current) { valid ->
                if (id != null) FinancePayslipDocument(session, data.obj("view"), "me/payslips/$id", valid)
                else NessieSection(title = session.finance("employee.payslips")) {
                    for (row in data.rows("rows")) {
                        val subtitle = if (row.optBoolean("adjustment")) session.payroll("correction") else null
                        NessieListRow(session.period(row), subtitle = subtitle, accessory = NessieRowAccessory.Chevron,
                            onClick = { if (valid()) session.open("$EMPLOYEE/payslips/" + row.id) })
                    }
                }
            }
        }
    }
}

@Composable
internal fun FinancePayslipDocument(
    session: PageSession, slip: JSONObject, download: String?, current: () -> Boolean,
) {
    val locale = session.copy.locale
    val adjustment = slip.optBoolean("adjustment")
    SecretOnScreen()
    NessieSection(title = session.payroll(if (adjustment) "correction" else "payslip")) {
        NessieValueRow(session.payroll("net"), financeAmount(slip, locale, slip.text("net")))
        slip.text("employer").takeIf { it.isNotBlank() }?.let { NessieValueRow(session.payroll("employer"), it) }
        slip.text("workerName").takeIf { it.isNotBlank() }?.let {
            NessieValueRow(session.payroll("payslipWorkerName"), it)
        }
        NessieValueRow(session.payroll("payNumber"), slip.text("employeeNumber"))
        NessieValueRow(session.payroll("jobTitle"), slip.text("jobTitle"))
        NessieValueRow(session.payroll("period"), session.period(slip))
        NessieValueRow(session.payroll("payOn"), financeDay(slip.text("payOn"), locale))
        NessieValueRow(session.payroll("gross"), financeAmount(slip, locale, slip.text("gross")))
    }
    for (kind in listOf("earning", "deduction", "employerLiability")) {
        val lines = slip.rows("lines").filter { it.text("kind") == kind }
        if (lines.isNotEmpty()) NessieSection(title = session.payroll(kind)) {
            for (line in lines) NessieValueRow(line.text("label"), financeAmount(slip, locale, line.text("amount")))
        }
    }
    val source = when (slip.text("basis")) {
        "calculated" -> "calculated"
        "provider_import" -> "payslipFromProvider"
        else -> "entered"
    }
    NessiePageMargin { NessieNotice(session.payroll(source)) }
    if (download != null) {
        val prefix = if (adjustment) "payslip-adjustment-" else "payslip-"
        val name = prefix + slip.text("startOn") + "-to-" + slip.text("endOn") + ".txt"
        val files = LocalFinanceFiles.current
        NessieSection {
            NessieListRow(session.payroll("download"), subtitle = name, accessory = NessieRowAccessory.Chevron,
                onClick = { if (current()) files.save(session.booked("$FINANCE_API/$download"), name) })
        }
    }
}

/** End the document's lifetime even if another renewal is still pending. */
@Composable
internal fun FinanceVerified(
    session: PageSession, actions: PageActions, until: String, current: () -> Boolean,
    content: @Composable (() -> Boolean) -> Unit,
) {
    val end = remember(until) { parseTime(until)?.time ?: 0L }
    var expired by remember(end) { mutableStateOf(end <= System.currentTimeMillis()) }
    LaunchedEffect(end) {
        delay((end - System.currentTimeMillis()).coerceAtLeast(0L))
        expired = true
    }
    if (expired || end <= System.currentTimeMillis()) PayrollConfirmation(session, actions, current)
    else content { current() && !expired && System.currentTimeMillis() < end }
}

@Composable
internal fun PayrollConfirmation(
    session: PageSession, actions: PageActions, current: () -> Boolean, verified: () -> Unit = actions::refresh,
) {
    var challenge by remember { mutableStateOf<JSONObject?>(null) }
    var first by remember { mutableStateOf("") }
    var second by remember { mutableStateOf("") }
    val needsSecond = challenge?.optBoolean("twoFactorRequired") == true
    val ready = actions.busy == null
    fun confirm(send: Boolean) {
        if (!current() || !ready) return
        val body = JSONObject()
        if (!send) {
            val proof = JSONObject().put("challengeId", challenge?.text("challengeId")).put("code", first)
            if (needsSecond) proof.put("twoFactorCode", second)
            body.put("verification", proof)
        }
        first = ""
        second = ""
        actions.submit("confirm", session.finance("employee.verificationError")) {
            val data = session.post("$FINANCE_API/me/payslips/verification", body)
            if (!current()) return@submit
            if (send) {
                require(financeId(data.text("challengeId")) && data.opt("twoFactorRequired") is Boolean &&
                    parseTime(data.text("expiresAt")) != null)
                challenge = data
            } else {
                challenge = null
                verified()
            }
        }
    }
    NessiePageMargin {
        NessieNotice(session.finance("employee.codeHelp"), title = session.finance("employee.confirm"))
        if (challenge != null) {
            if (ready && actions.error == null) NessieNotice(session.finance("employee.codeSent"))
            PayrollCode(session.finance("employee.code"), first, ready) { first = it }
            if (needsSecond) PayrollCode(session.finance("employee.second"), second, ready) { second = it }
        }
        NessieButton(session.finance(if (challenge == null) "employee.sendCode" else "employee.verify"),
            { confirm(challenge == null) }, variant = NessieButtonVariant.Primary, fullWidth = true,
            enabled = ready && (challenge == null || (first.length == 6 && (!needsSecond || second.length == 6))))
        if (challenge != null) NessieButton(session.finance("employee.resend"), { confirm(true) },
            enabled = ready, fullWidth = true)
    }
}

@Composable
private fun PayrollCode(label: String, value: String, enabled: Boolean, change: (String) -> Unit) {
    SecretOnScreen(value.isNotEmpty())
    NessieFormField(label, isRequired = true) {
        NessieTextField(value, { raw -> change(raw.filter { it in '0'..'9' }.take(6)) },
            label, isSecure = true, maxLength = 6, enabled = enabled)
    }
}
