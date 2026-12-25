package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PreparationDetail(
    session: PageSession, books: FinanceBooks, document: NumberedDocument, current: () -> Boolean, refresh: () -> Unit,
) {
    val canManage = !document.issued && books.allows(document.kind, "create")
    val artifact = FinanceArtifact(document.ledger, document.kind, document.id, "pdf")
    NessieSection(title = session.preparation("detailTitle", "number" to document.number)) {
        NessieNotice(session.preparation("lifecycle." + document.state.text("lifecycle")))
        NessieValueRow(session.commercial("fields.issueDate"), financeDay(document.detail.text("issueDate"), session.copy.locale))
        if (document.issued) {
            NessieButton(session.preparation("openIssued"), {
                val path = "/finance/live/" + document.kind + "s/" + document.id
                if (current()) session.open(books.entities.path(path))
            })
        }
    }
    ArtifactDownload(session, session.preparation("downloadPdf"), document.number + ".pdf", artifact, current, refresh)
    DocumentProposals(session, books, document.kind, document.id, current, refresh,
        if (document.issued) emptyList() else document.currentPDFs)
    if (document.files.isNotEmpty()) DeliveryProposals(session, books, document, current, refresh)
    if (canManage && session.uri.getQueryParameter("mailProposal") == null) {
        document.currentPDFs.lastOrNull()?.let { pdf ->
            key(pdf.text("artifactId")) { PreparationDelivery(session, document, pdf, current, refresh) }
        }
    }
    EvidenceProposals(session, books, document, current, refresh)
    if (canManage && session.uri.getQueryParameter("evidenceProposal") == null) {
        PreparationEvidence(session, document, current, refresh)
    }
    PreparationHistory(session, document, canManage, current, refresh)
}

@Composable
internal fun ArtifactDownload(
    session: PageSession, title: String, name: String, artifact: FinanceArtifact, current: () -> Boolean, saved: () -> Unit = {},
) {
    val files = LocalFinanceFiles.current
    NessieSection {
        NessieListRow(title, subtitle = name, accessory = NessieRowAccessory.Chevron, onClick = {
            if (current() && !files.busy) files.saveArtifact(name, ArtifactRequest(artifact, current, saved))
        })
    }
}

@Composable
private fun PreparationHistory(
    session: PageSession, document: NumberedDocument, canManage: Boolean, current: () -> Boolean, refresh: () -> Unit,
) {
    val candidates = if (canManage) document.records.filter { document.candidate(it) != null } else emptyList()
    val rows = document.records + document.state.rows("preparationRecords")
    var selected by remember { mutableStateOf("") }
    var confirming by remember { mutableStateOf<JSONObject?>(null) }
    var busy by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    if (rows.isNotEmpty()) NessieSection(title = session.preparation("recordedEvidence")) {
        for (row in rows) {
            EvidenceSummary(session, row.obj("statement"))
            if (candidates.size > 1 && document.candidate(row) != null) {
                NessieSwitchRow(session.preparation("useObservation"), selected == row.id, {
                    if (!busy) {
                        selected = if (it) row.id else ""
                        confirming = null
                    }
                })
            }
        }
    }
    if (!canManage || session.uri.getQueryParameter("proposal") != null) return
    val choice = candidates.singleOrNull() ?: candidates.firstOrNull { it.id == selected }
    val intent = choice?.let { document.candidate(it) }
    NessieSection {
        when {
            failed -> {
                NessieNotice(session.preparation("finalizeFailed"), tone = NessieTone.Warning)
                NessieButton(session.commercial("checkOutcome"), refresh)
            }
            choice != null && intent != null -> {
                if (intent.financeSame(confirming)) {
                    NessieNotice(session.preparation("confirmDetails", "number" to document.number))
                    EvidenceSummary(session, choice.obj("statement"))
                    NessieButton(session.preparation("confirmIssue"), {
                        if (!busy && current() && intent.financeSame(confirming)) {
                            busy = true
                            scope.launch {
                                try {
                                    document.commit(session, document.kind + ".issue", intent, true, current)
                                    if (current()) refresh()
                                } catch (cancelled: CancellationException) { throw cancelled }
                                catch (_: Exception) { failed = true }
                                finally { confirming = null; busy = false }
                            }
                        }
                    }, variant = NessieButtonVariant.Primary, enabled = !busy)
                    NessieButton(session.commercial("back"), { confirming = null }, enabled = !busy)
                } else NessieButton(session.preparation("finalize"), { confirming = intent },
                    variant = NessieButtonVariant.Primary, enabled = !busy)
            }
            candidates.isEmpty() -> {
                val missing = document.detail.text("issuingCountryCode") == "CZ" &&
                    document.state.obj("responsibilities").text("status") != "recorded"
                NessieNotice(session.preparation(if (missing) "responsibilityRequired" else "finalizationRequired"))
            }
            else -> NessieNotice(session.preparation("useObservation"))
        }
    }
}

@Composable
internal fun EvidenceSummary(session: PageSession, statement: JSONObject) {
    @Composable fun fact(key: String, value: String) =
        NessieValueRow(session.preparation(key), value.ifEmpty { session.commercial("notRecorded") })
    when (statement.text("kind")) {
        "availability" -> {
            val time = if (statement.isNull("occurredAt")) "plannedFor" else "occurredAt"
            fact("method", session.preparation("methods." + statement.text("method")))
            fact("outcome", session.preparation("outcomes." + statement.text("outcome")))
            fact("destination", statement.obj("recipient").text("destination"))
            fact(time, statement.text(time))
            fact("statement", statement.text("observation"))
        }
        "responsibility" -> {
            fact("role", session.preparation("roles." + statement.text("role")))
            fact("statement", statement.text("statement"))
        }
        "retention" -> {
            NessieValueRow(session.commercial("fields.reason"), session.preparation("retentionReasons." + statement.text("reason")))
            fact("occurredAt", statement.text("occurredAt"))
            if (!statement.isNull("retainThrough")) {
                NessieValueRow(session.commercial("fields.retentionExtensionThrough"), statement.text("retainThrough"))
            }
            if (!statement.isNull("settlementPeriodEnd")) {
                NessieValueRow(session.commercial("fields.accountingPeriodEnd"), statement.text("settlementPeriodEnd"))
            }
            fact("statement", statement.text("explanation"))
        }
        else -> NessieNotice(session.preparation("unavailable"))
    }
}
