package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

internal suspend fun PageSession.payrollRun(id: String): JSONObject {
    require(financeId(id))
    val run = get(booked("$FINANCE_API/payroll/periods/$id"))
    val arrays = listOf("entries", "outstandingPeople", "excludedPeople", "participationHistory", "differences")
    require(run.id == id && validPayPeriod(run) && run.text("currency").isNotEmpty())
    require(arrays.all { run.getJSONArray(it).length() == run.rows(it).size })
    run.obj("payments").getJSONArray("batches")
    run.getBoolean("canApprove")
    run.getBoolean("needsOtherApprover")
    val people = arrays.take(3).flatMap { run.rows(it) }
    require(people.map { it.getString("employeeId") }.distinct().size == people.size)
    require(people.all { financeId(it.text("employeeId")) && financeId(it.text("termId")) })
    require(run.rows("entries").all { financeId(it.id) && it.rows("lines").isNotEmpty() })
    payrollTotals(run.rows("entries"))
    return run
}

internal suspend fun PageSession.payrollDetail(): JSONObject {
    val id = uri.pathSegments.getOrNull(4)?.lowercase() ?: return JSONObject()
    if (uri.pathSegments.getOrNull(3) == "runs" && id != "new") return payrollRun(id)
    if (uri.pathSegments.getOrNull(3) != "payslips") return JSONObject()
    require(financeId(id))
    return try {
        val slip = get(booked("$FINANCE_API/payroll/payslips/$id"))
        require(slip.obj("entry").id == id && validPayPeriod(slip.obj("period")))
        require(slip.obj("view").getString("currency") == slip.obj("period").getString("currency"))
        slip.obj("view").getJSONArray("lines")
        slip
    } catch (failure: PageFailure) {
        when (failure.detail?.text("code")) {
            "FINANCE_PAYROLL_OWN_PAYSLIP" -> JSONObject().put("refusal", "ownSlipHelp")
            "FINANCE_PAYROLL_RECIPIENT_CHANGED" -> JSONObject().put("refusal", "recipientChanged")
            else -> throw failure
        }
    }
}

@Composable
internal fun PayrollDestination(scope: PayrollScope) {
    val session = scope.session
    val parts = session.uri.pathSegments
    val id = parts.getOrNull(4)?.lowercase()
    when {
        parts.last() == "import" -> PayrollImport(scope)
        parts.getOrNull(3) == "people" -> PayrollPeople(scope)
        parts.getOrNull(3) == "payslips" && id != null -> StaffPayslip(scope, id)
        id == "new" -> PayrollStart(scope)
        parts.getOrNull(5) == "people" -> PayrollWorker(scope, parts.last().lowercase())
        id != null -> PayrollReview(scope)
        else -> PayrollRuns(scope)
    }
}

@Composable
private fun StaffPayslip(scope: PayrollScope, id: String) {
    val detail = scope.book.detail
    val refusal = detail.text("refusal")
    if (refusal.isEmpty()) {
        val export = listOf(scope.book.access, scope.home).all { "export" in it.cardStrings("actions") }
        val path = if (export) "payroll/payslips/$id/download" else null
        NessieSection { scope.Link("period", RUNS_ROOT + "/" + detail.obj("period").id) }
        FinancePayslipDocument(scope.session, detail.obj("view"), path, scope.current)
    } else NessieSection {
        NessieNotice(scope.label(refusal))
        if (refusal == "ownSlipHelp") scope.Link("ownSlipOpen", "/finance/live/me/payslips/$id")
    }
}
