package works.nessie.chat

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.UUID

internal class LegalEvidence(val filename: String, val statement: JSONObject, val source: JSONObject) {
    companion object {
        suspend fun read(
            session: PageSession, cache: File, document: NumberedDocument, ticket: String, file: JSONObject, signed: Boolean,
        ): LegalEvidence {
            val metadata = session.evidenceMetadata(ticket, file)
            val size = metadata.text("sizeBytes").toInt()
            require(metadata.text("mime") == "application/json" && size in 2..32768)
            val bytes = download(session, cache, ticket, file.id)
            val statement = parse(bytes)
            require(session.active() && bytes.size == size && document.accepts(statement, signed))
            val source = JSONObject().put("attachmentId", file.id).put("source", JSONObject().put("kind", "ticket").put("id", ticket))
                .put("sha256", FinanceCommitment.sha256(bytes))
            return LegalEvidence(file.text("filename"), statement, source)
        }

        suspend fun original(session: PageSession, cache: File, source: JSONObject): ByteArray {
            val ticket = source.obj("source")
            require(ticket.text("kind") == "ticket")
            val bytes = download(session, cache, ticket.id, source.text("attachmentId"))
            require(session.active() && FinanceCommitment.sha256(bytes) == source.text("sha256"))
            parse(bytes)
            return bytes
        }

        private suspend fun download(session: PageSession, cache: File, ticket: String, id: String): ByteArray {
            require(financeId(ticket) && financeId(id))
            val path = "$FINANCE_API/drafts/evidence/ticket/$ticket/files/$id"
            return session.previewAttachment(path, cache, 32768) { file ->
                withContext(Dispatchers.IO) {
                    require(file.length() in 2..32768L)
                    file.readBytes()
                }
            }
        }

        private fun parse(bytes: ByteArray): JSONObject {
            val value = JSONObject(bytes.decodeToString(throwOnInvalidSequence = true))
            val keys = value.keys().asSequence().toSet()
            when (value.text("kind")) {
                "availability" -> {
                    val methods = mapOf("existing_transmission" to "transmitted", "recipient_availability" to "recipient_available",
                        "reasonable_recipient_effort" to "effort_recorded", "planned" to "planned",
                        "preparation" to "prepared", "issuer_download" to "downloaded")
                    val method = value.text("method")
                    val planned = method == "planned"
                    val time = value.text(if (planned) "plannedFor" else "occurredAt")
                    require(keys == setOf("kind", "target", "artifact", "attemptId", "recipient", "method", "outcome",
                        "occurredAt", "plannedFor", "observation") &&
                        value.text("outcome") in setOf(methods.getValue(method), "failed", "unknown") &&
                        financeId(value.text("attemptId")) && value.text("observation").length in 1..2000 &&
                        value.obj("recipient").text("destination").length in 1..500 &&
                        value.isNull(if (planned) "occurredAt" else "plannedFor") && time.endsWith("Z"))
                    Instant.parse(time)
                }
                "responsibility" -> require(keys == setOf("kind", "target", "referenceId", "role", "subject",
                    "signature", "declaration", "statement") &&
                    value.text("role") in setOf("transaction_responsible", "accounting_entry_responsible") &&
                    value.text("statement").length in 1..2000 && value.text("declaration") == "accepted" &&
                    value.text("signature") == "authenticated_application_record")
                "retention" -> {
                    Instant.parse(value.text("occurredAt"))
                    require(value.text("explanation").isNotEmpty())
                }
                else -> throw DraftStateError("invalid")
            }
            return value
        }
    }
}

internal fun NumberedDocument.missingRoles(): List<String> {
    val roles = state.obj("responsibilities")
    return buildList {
        if (roles.isNull("transactionRecordId")) add("transaction_responsible")
        if (roles.isNull("accountingRecordId")) add("accounting_entry_responsible")
    }
}

internal fun NumberedDocument.template(file: JSONObject) = JSONObject().put("kind", "availability")
    .put("target", target).put("artifact", NumberedDocument.reference(file)).put("attemptId", UUID.randomUUID().toString())
    .put("recipient", JSONObject().put("economicDebtorHash", detail.text("economicDebtorHash")).put("destination", ""))
    .put("method", "").put("outcome", "").put("occurredAt", JSONObject.NULL).put("plannedFor", JSONObject.NULL)
    .put("observation", "")

internal fun NumberedDocument.declaration(role: String, text: String) = JSONObject().put("kind", "responsibility")
    .put("target", target).put("referenceId", detail.text("responsibilityReference")).put("subject", detail.text("responsibleSubject"))
    .put("role", role).put("signature", "authenticated_application_record").put("declaration", "accepted").put("statement", text)

internal suspend fun NumberedDocument.record(file: LegalEvidence, session: PageSession, current: () -> Boolean) {
    val statement = file.statement
    require(accepts(statement))
    val previous = if (statement.text("kind") == "availability") latest(statement) else null
    if (previous != null) {
        val last = previous.obj("statement")
        require(!statement.financeSame(last) && last.text("outcome") in setOf("failed", "unknown") &&
            last.text("method") == statement.text("method") && last.obj("artifact").financeSame(statement.obj("artifact")) &&
            last.obj("recipient").financeSame(statement.obj("recipient")))
    }
    val intent = JSONObject().put("contractVersion", 1).put("ledgerId", ledger).put("statement", statement)
        .put("evidence", file.source).put("expectedAttemptRevision", previous?.getInt("revision") ?: 0)
    commit(session, kind + "." + statement.text("kind") + ".record", intent, false, current)
}
