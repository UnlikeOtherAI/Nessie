package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

internal class NumberedDocument(val detail: JSONObject) {
    val command get() = detail.obj("preparedCommand")
    val target get() = detail.draftAt("preparation.target")
    val state get() = detail.obj("state")
    val ledger get() = command.text("ledgerId")
    val kind get() = target.text("documentKind")
    val id get() = target.text("documentId")
    val issued get() = state.text("lifecycle") == "issued"
    val number get() = detail.text("number")
    val records get() = state.rows("records")
    val files get() = detail.rows("artifacts").filter { it.text("format") == "pdf" }
    val currentPDFs get() = files.filter { it.text("renderVersion") == FINANCE_RENDER_VERSION }

    companion object {
        suspend fun read(session: PageSession, ledger: String, kind: String, id: String): NumberedDocument {
            val query = mapOf("ledgerId" to ledger, "kind" to kind)
            val data = session.get(clientsQuery("$FINANCE_API/native/preparations/$id", query))
            val document = NumberedDocument(data)
            val state = document.state
            val command = document.command
            val issuer = command.obj("issuer")
            val reference = data.obj("preparation")
            val expected = FinanceCommitment.hash("$kind.prepare", command)
            val states = setOf("issued", "prepared", "availability_outcome_unknown", "recorded_issue_awaiting_finalization")
            LocalDate.parse(data.text("issueDate"))
            val files = data.getJSONArray("artifacts").rows()
            require(session.active() && document.id == id && document.kind == kind && document.ledger == ledger &&
                issuer.text("teamId") == session.route.team && issuer.text("organizationId") == session.route.organization &&
                document.target.text("kind") == "document" && document.target.optInt("version") == 1 &&
                financeId(command.text(if (kind == "invoice") "draftId" else "originalInvoiceId")) &&
                document.target.financeSame(state.obj("target")) && state.text("preparationOperationId") == reference.text("operationId") &&
                financeId(reference.text("operationId")) && reference.text("inputHash") == expected &&
                state.text("lifecycle") in states && document.number.isNotEmpty() &&
                state.text("legalSequence").matches(Regex("0|[1-9][0-9]{0,18}")) &&
                files.size == data.getJSONArray("artifacts").length() && files.all { FinanceArtifact.valid(it, id) } &&
                files.map { it.text("artifactId") }.distinct().size == files.size &&
                state.getJSONArray("records").length() == document.records.size &&
                state.getJSONArray("preparationRecords").length() == state.rows("preparationRecords").size &&
                document.records.map { it.id }.distinct().size == document.records.size)
            return document
        }

        fun reference(artifact: JSONObject) = JSONObject().put("id", artifact.text("artifactId"))
            .put("version", artifact.getInt("documentVersion")).put("sha256", artifact.text("sha256"))
    }

    fun accepts(statement: JSONObject, signed: Boolean = false): Boolean {
        if (!statement.obj("target").financeSame(target)) return false
        if (statement.text("kind") == "responsibility") {
            return (!issued || signed) && detail.text("issuingCountryCode") == "CZ" &&
                statement.text("referenceId") == detail.text("responsibilityReference") && !detail.isNull("responsibilityReference") &&
                statement.text("subject") == detail.text("responsibleSubject")
        }
        val methods = setOf("existing_transmission", "recipient_availability", "reasonable_recipient_effort", "planned")
        return !issued && statement.text("kind") == "availability" && statement.text("method") in methods &&
            statement.obj("recipient").text("economicDebtorHash") == detail.text("economicDebtorHash") &&
            currentPDFs.any { reference(it).financeSame(statement.obj("artifact")) }
    }

    fun latest(statement: JSONObject) = records.filter {
        it.obj("statement").text("kind") == "availability" &&
            it.obj("statement").text("attemptId") == statement.text("attemptId")
    }.maxByOrNull { it.optLong("revision") }

    fun candidate(row: JSONObject): JSONObject? {
        val statement = row.obj("statement")
        if (issued || statement.text("kind") != "availability" || !accepts(statement) || latest(statement)?.id != row.id ||
            !financeId(row.id) || statement.text("outcome") !in setOf("transmitted", "recipient_available") ||
            statement.text("occurredAt").take(10) != detail.text("issueDate")) return null
        val roles = state.obj("responsibilities")
        val ids = if (detail.text("issuingCountryCode") == "CZ") {
            listOf(roles.text("transactionRecordId"), roles.text("accountingRecordId"))
        } else emptyList()
        if (!ids.all(::financeId)) return null
        return JSONObject().put("artifact", statement.obj("artifact")).put("availabilityRecordIds", JSONArray().put(row.id))
            .put("responsibilityRecordIds", JSONArray(ids)).put("contractVersion", 1).put("ledgerId", ledger)
            .put("documentKind", kind).put("preparation", detail.obj("preparation")).put("preparedCommand", command)
            .put("expectedLegalSequence", state.text("legalSequence"))
    }

    suspend fun commit(session: PageSession, action: String, intent: JSONObject, finalize: Boolean, current: () -> Boolean) {
        val input = JSONObject().put("subject", detail.text("responsibleSubject")).put("intent", intent)
        val digest = FinanceCommitment.hash(action, input)
        val key = digest.take(8) + "-" + digest.substring(8, 12) + "-4" + digest.substring(13, 16) +
            "-8" + digest.substring(17, 20) + "-" + digest.substring(20, 32)
        val request = intent.draftSet("key", key)
        val path = "$FINANCE_API/native/legal/" + if (finalize) "finalize" else "records"
        check(current())
        val receipt = session.post(path, request).getJSONObject("receipt")
        if (!current() || (finalize && receipt.text("resultId") != id) ||
            !FinanceCommitment.matches(receipt, action, request)) throw DraftStateError("mismatch")
    }
}
