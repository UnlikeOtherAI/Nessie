package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PayrollWorker(scope: PayrollScope, person: String) {
    val run = scope.run
    var editing by remember { mutableStateOf(false) }
    val entry = scope.person("entries", person)
    val excluded = scope.person("excludedPeople", person)
    val participant = entry ?: excluded ?: scope.person("outstandingPeople", person)
    val overlaps = run.rows("overlappingPay").filter { it.text("employeeId") == person }
    val offer = scope.person("overlapReviews", person)?.let {
        JSONObject().put("periodId", it.text("periodId")).put("entryIds", it.optJSONArray("entryIds"))
    }
    val editable = scope.book.allows("entry") && scope.draft && excluded == null && (overlaps.isEmpty() || offer != null)
    PayrollOriginal(scope, entry == null) { original ->
        val prior = original.rows("entries").find { it.text("employeeId") == person }
        val row = participant ?: prior
        if (row == null) {
            NessieEmptyState(scope.label("notFound"))
            return@PayrollOriginal
        }
        NessieSection(title = payName(row)) {
            NessieListRow(scope.session.payrollTitle(run), subtitle = scope.label(run.text("status")),
                accessory = NessieRowAccessory.Chevron, onClick = { scope.open(scope.runPath) })
            if (editable && !editing) {
                NessieButton(scope.label(if (offer == null) "enterAmounts" else "enterRemaining"), { editing = true },
                    enabled = scope.ready, variant = NessieButtonVariant.Primary)
            }
            if (participant != null) PayrollParticipation(scope, participant)
            FollowUp(scope, person)
        }
        if (prior != null) {
            NessieSection { scope.Link("openOriginal", RUNS_ROOT + "/" + original.id) }
            PayLines(scope, prior)
        }
        if (excluded != null) {
            val event = run.rows("participationHistory").lastOrNull { it.text("employeeId") == person }
            if (event != null && !event.isNull("reviewedPay")) NessieSection {
                NessieValueRow(scope.label("payFullyCovered"), event.text("reason"))
                ReviewedPayslips(scope, event.obj("reviewedPay"))
            }
        }
        if (overlaps.isNotEmpty()) {
            Overlaps(scope, person, overlaps, offer, if (editing) null else participant)
        }
        if (editing && editable) {
            PayrollEntryForm(scope, person, entry, offer) { editing = false }
        } else {
            if (entry != null) {
                entry.obj("source").optJSONObject("reviewedPay")?.let { NessieSection { ReviewedPayslips(scope, it) } }
                PayLines(scope, entry)
            } else if (overlaps.isEmpty()) NessieNotice(scope.label(if (excluded != null) "excluded" else "needsAmounts"))
            if (editable && offer == null && !scope.correction) PayrollCalculation(scope, person)
        }
        NessieSection {
            if (scope.book.people.any { it.id == person && it.text("employerId") == run.text("employerId") }) {
                scope.Link("tax", "$PEOPLE_ROOT/$person?tab=tax")
            }
            if (scope.finished && entry != null) scope.Link("openSlip", "$STAFF_ROOT/payslips/" + entry.id)
        }
    }
}

private fun PayrollScope.matchesPeriod(row: JSONObject) =
    listOf("employerId", "startOn", "endOn", "currency").all { row.text(it) == run.text(it) }

@Composable
private fun FollowUp(scope: PayrollScope, person: String) {
    if (scope.home.rows("deferredPeople").none { it.text("periodId") == scope.run.id && it.text("employeeId") == person }) return
    val next = scope.home.rows("periods").find {
        it.isNull("correctsPeriodId") && it.text("status") != "finalized" && scope.matchesPeriod(it)
    }
    if (next != null) scope.Link("openFollowUp", RUNS_ROOT + "/" + next.id)
    else scope.Link("startSamePeriod", "$RUNS_ROOT/new?from=" + scope.run.id + "&person=$person")
}

@Composable
private fun Overlaps(scope: PayrollScope, person: String, rows: List<JSONObject>, offer: JSONObject?, participant: JSONObject?) {
    val hint = when {
        offer != null -> "reviewDeferredBalance"
        rows.any { it.optBoolean("reserved") } -> "deferredElsewhere"
        scope.home.rows("deferredPeople").any { it.text("employeeId") == person && scope.matchesPeriod(it) } -> "finishOverlap"
        else -> "overlapReview"
    }
    NessieSection {
        NessieNotice(scope.label(hint))
        for (row in rows) {
            val prefix = if (row.optBoolean("adjustment")) scope.label("correction") + " · " else ""
            NessieListRow(prefix + scope.session.payPeriod(row), accessory = NessieRowAccessory.Chevron, onClick = {
                val other = RUNS_ROOT + "/" + row.text("periodId") + "/people/$person"
                scope.open(if (row.isNull("entryId")) other else "$STAFF_ROOT/payslips/" + row.text("entryId"))
            })
        }
        if (offer != null && participant != null) PayrollParticipation(scope, participant, offer)
    }
}

@Composable
private fun PayLines(scope: PayrollScope, entry: JSONObject) {
    for (kind in listOf("earning", "deduction", "employerLiability")) {
        val lines = entry.rows("lines").filter { it.text("kind") == kind }
        if (lines.isNotEmpty()) NessieSection(title = scope.label(kind)) {
            for (line in lines) NessieValueRow(line.text("label"), scope.money(line.text("amount")))
        }
    }
    NessieSection {
        NessieValueRow(scope.label("net"), scope.money(entry.text("net")))
        NessieValueRow(scope.label("source"), entry.text("sourceReference"))
        val source = entry.obj("source")
        if (source.text("kind") == "calculated") {
            NessieNotice(scope.session.payroll("rules", "version" to source.text("rulesVersion")))
        } else NessieNotice(scope.label("entered"))
    }
}
