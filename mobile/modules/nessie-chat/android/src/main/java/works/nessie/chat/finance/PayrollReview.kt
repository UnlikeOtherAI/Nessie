package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal val PayrollScope.run get() = book.detail
internal val PayrollScope.runPath get() = RUNS_ROOT + "/" + run.id
internal val PayrollScope.runVersion get() = run.getInt("version")
internal val PayrollScope.finished get() = run.text("status") == "finalized"
internal val PayrollScope.draft get() = run.text("status") == "draft"
internal val PayrollScope.correction get() = !run.isNull("correctsPeriodId")
internal val PayrollScope.correctable get() = finished && !correction && book.allows("correct")
internal val PayrollScope.eligible get() = when {
    draft && run.optBoolean("canApprove") && book.allows("approve") -> "approve"
    run.text("status") == "approved" && book.allows("finalize") -> "finalize"
    else -> null
}

internal fun PayrollScope.target(action: String) =
    JSONObject().put("action", action).put("periodId", run.id).put("version", runVersion)

private fun PayrollScope.nextStep(): String {
    if (finished) return "finished"
    if (!draft) return if (eligible == "finalize") "finish" else "waitFinish"
    if (eligible != null) return "approve"
    val needsWork = run.rows("outstandingPeople").isNotEmpty() || run.cardStrings("staleTermEmployeeIds").isNotEmpty()
    if (!needsWork && run.getBoolean("needsOtherApprover")) return "otherApprover"
    if (needsWork || run.rows("entries").isEmpty()) return if (book.allows("entry")) "prepare" else "waitPrepare"
    return "waitApprove"
}

internal fun PageSession.payCount(key: String, value: Int): String {
    val suffix = when {
        copy.locale.language == "cs" && value in 2..4 -> "_few"
        value == 1 || (copy.locale.language == "fr" && value == 0) -> "_one"
        else -> "_other"
    }
    return payroll(key + suffix, "count" to value)
}

@Composable
internal fun PayrollReview(scope: PayrollScope) {
    val session = scope.session
    val run = scope.run
    val tab = session.uri.getQueryParameter("tab") ?: "people"
    if (session.uri.pathSegments.last() == "correct") {
        Correction(scope)
        return
    }
    NessieSection(title = session.payrollTitle(run)) {
        scope.Link("runs", STAFF_ROOT)
        val outside = run.optInt("outsideDepartmentCount")
        if (outside > 0) NessieNotice(session.payroll("outsideDepartments", "count" to outside))
        NessieValueRow(scope.label(run.text("status")), session.payroll("version", "version" to scope.runVersion))
        NessieValueRow(scope.label("payOn"), financeDay(run.text("payOn"), session.copy.locale))
        if (!run.isNull("taxPayOn") && run.text("taxPayOn") != run.text("payOn")) {
            NessieValueRow(scope.label("taxPayOn"), financeDay(run.text("taxPayOn"), session.copy.locale))
        }
        if (scope.correction) {
            NessieNotice(run.text("reason"))
            scope.Link("openOriginal", RUNS_ROOT + "/" + run.text("correctsPeriodId"))
        }
        if (run.cardStrings("staleTermEmployeeIds").isNotEmpty()) NessieNotice(scope.label("staleRunTermsHelp"))
        val outstanding = run.rows("outstandingPeople").size
        if (outstanding > 0) NessieNotice(session.payCount("outstanding", outstanding))
        if (scope.finished && tab != "payments") {
            NessieNotice(session.paySummary(run))
            scope.Link("payments", scope.runPath + "?tab=payments")
        }
    }
    WorkingPapers(scope)
    ReviewActions(scope)
    val changes = run.rows("differences").size + run.rows("participationHistory").size
    PayrollTabs(scope, scope.runPath, listOf("people", "changes", "totals", "payments", "history"), tab, mapOf("changes" to changes))
    when (tab) {
        "payments" -> PayrollPayments(scope)
        "totals" -> PayrollTotals(scope)
        "changes", "history" -> PayrollHistory(scope, tab == "changes")
        else -> PayrollParticipants(scope)
    }
}

@Composable
private fun WorkingPapers(scope: PayrollScope) {
    val session = scope.session
    val allowed = scope.book.access.optBoolean("canExportPapers") && scope.home.optBoolean("canExportPapers")
    if (allowed && scope.finished) {
        val path = "payroll/periods/" + scope.run.id
        val name = "payroll-" + scope.run.id
        FinanceDownload(session, session.finance("cashReports.payrollForAccountant"), "$name.csv", "$path/working-paper.csv", scope.current)
        FinanceDownload(session, session.finance("cashReports.runZip"), "$name.zip", "$path/working-papers", scope.current)
    } else if (allowed || scope.finished) {
        NessieNotice(session.finance(if (allowed) "cashReports.payrollPending" else "cashReports.payrollPermission"))
    }
}

@Composable
private fun Correction(scope: PayrollScope) {
    var reason by remember { mutableStateOf("") }
    FinanceUnsaved(reason.isNotEmpty())
    NessieSection(title = scope.label("correctRun")) {
        scope.Link("period", scope.runPath)
        if (scope.correctable) {
            NessieNotice(scope.session.payrollTitle(scope.run))
            NessieNotice(scope.label("correctionHelp"))
            scope.PayField("reason", reason) { reason = it }
            NessieButton(scope.label("createCorrection"), {
                scope.save(scope.target("correct").put("reason", reason.trim())) { scope.open("$RUNS_ROOT/$it") }
            }, enabled = scope.ready && validSetupText(reason, 250), variant = NessieButtonVariant.Primary)
        } else NessieNotice(scope.label("denied"))
    }
}

@Composable
private fun ReviewActions(scope: PayrollScope) {
    val step = scope.nextStep()
    val session = scope.session
    var review by remember { mutableStateOf<Pair<String, Int>?>(null) }
    NessieSection {
        NessieNotice(scope.label("nextStep.$step"))
        if (step == "otherApprover") {
            NessieListRow(session.finance("access.title"), accessory = NessieRowAccessory.Chevron,
                onClick = { scope.open(session.settingsAddress("access")) })
            if (scope.run.optBoolean("canManageApprovalSettings")) {
                NessieNotice(scope.label("nextStep.futureSettings"))
                scope.Link("nextStep.settings", session.settingsAddress("payroll"))
            }
        }
        val choice = review
        val action = scope.eligible
        if (choice != null) {
            if (choice.first == action && choice.second == scope.runVersion) {
                NessieNotice(scope.label(if (choice.first == "approve") "confirmApprove" else "confirmFinish"))
                NessieButton(scope.label(choice.first), {
                    if (choice.first == scope.eligible && choice.second == scope.runVersion) {
                        scope.save(scope.target(choice.first)) { review = null }
                    }
                }, enabled = scope.ready, variant = NessieButtonVariant.Primary)
            } else NessieNotice(scope.label("changed"))
            NessieButton(scope.label("cancel"), { review = null }, enabled = scope.ready)
        } else if (action != null) {
            NessieButton(scope.label(action), { review = action to scope.runVersion },
                enabled = scope.ready, variant = NessieButtonVariant.Primary)
        }
        if (scope.correctable) scope.Link("correctRun", scope.runPath + "/correct")
        // An import writes to the default business only.
        if (scope.draft && scope.book.allows("entry") && scope.session.defaultFinanceBooks()) {
            scope.Link("import", scope.runPath + "/import")
        }
    }
}
