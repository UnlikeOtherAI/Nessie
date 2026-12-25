package works.nessie.chat

import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File

/** No network. Simulate an accepted message and a separate transmission record for the same frozen PDF. */
internal class ExamplePreparation {
    private val number = "INV-1042"
    private val operation = "cfa2714a-7b21-470c-a55f-c391a13626f9"
    private val artifactId = "c470e635-476d-4d66-a142-8c306d19a47a"
    private val senderId = "29757c33-95b1-4ed7-a2b9-b7dd3a7861f4"
    private val recipient = "billing@cedar.example"
    private val sender = "studio@maple.example"
    private val day = "2026-12-01"
    private val now = day + "T14:00:00.000Z"
    private val target = JSONObject().put("kind", "document").put("documentKind", "invoice")
        .put("documentId", SAMPLE_PREPARATION).put("version", 1).put("evidenceHash", "a".repeat(64))
    private val pdf by lazy {
        val output = ByteArrayOutputStream()
        val file = PdfDocument()
        try {
            val page = file.startPage(PdfDocument.PageInfo.Builder(612, 792, 1).create())
            val ink = Paint().apply { textSize = 20f }
            page.canvas.drawText("Maple Studio   /   $number", 52f, 68f, ink)
            page.canvas.drawText("Cedar & Co   /   Rail fare   GBP 23.40", 52f, 135f, ink)
            file.finishPage(page)
            file.writeTo(output)
        } finally {
            file.close()
        }
        output.toByteArray()
    }
    private val artifact by lazy {
        JSONObject().put("artifactId", artifactId).put("documentId", SAMPLE_PREPARATION)
            .put("documentVersion", 1).put("renderVersion", FINANCE_RENDER_VERSION)
            .put("inputHash", "b".repeat(64)).put("format", "pdf").put("sha256", FinanceCommitment.sha256(pdf))
            .put("byteLength", pdf.size).put("customerAvailability", "not_asserted")
    }
    var command = JSONObject().put("ledgerId", SAMPLE_FINANCE_LEDGER).put("draftId", SAMPLE_DRAFT)
        .put("issuer", JSONObject().put("teamId", SAMPLE_FINANCE_TEAM).put("organizationId", SAMPLE_FINANCE_ORG))
    private var issued = false
    private var attempt: JSONObject? = null
    private val records = JSONArray()

    fun download(path: String, cache: File): String {
        val uri = Uri.parse(path)
        check(uri.getQueryParameter("ledgerId") == SAMPLE_FINANCE_LEDGER &&
            uri.getQueryParameter("artifactId") == artifactId && uri.getQueryParameter("documentId") == SAMPLE_PREPARATION)
        val file = File.createTempFile("sample-", ".pdf", cache)
        file.writeBytes(pdf)
        return Uri.fromFile(file).toString()
    }

    fun answer(path: String, body: String?): JSONObject {
        val route = Uri.parse(path).path.orEmpty().substringAfter("/native/")
        val data = body?.let { JSONObject(it) }
        return when (route) {
            "preparations" -> {
                val uri = Uri.parse(path)
                val rows = JSONArray()
                if (uri.getQueryParameter("kind") == "invoice" && uri.getQueryParameter("draftId") in listOf(null, SAMPLE_DRAFT) &&
                    (!issued || uri.getQueryParameter("state") == null)) {
                    rows.put(JSONObject().put("documentId", SAMPLE_PREPARATION).put("number", number)
                        .put("state", if (issued) "issued" else "prepared"))
                }
                JSONObject().put("preparations", rows).put("nextCursor", JSONObject.NULL)
            }
            "preparations/$SAMPLE_PREPARATION" -> detail()
            "artifacts/prepare" -> artifact
            "preparations/$SAMPLE_PREPARATION/email" -> {
                if (data != null) {
                    check(attempt == null && data.text("senderId") == senderId && data.text("sender") == sender &&
                        data.text("recipient") == recipient && data.text("pdfSha256") == artifact.text("sha256"))
                    attempt = JSONObject().put("senderId", senderId).put("from", sender).put("to", recipient)
                        .put("subject", number).put("body", data.text("body")).put("canRetry", false)
                        .put("state", "accepted").put("observedAt", now)
                }
                status()
            }
            "preparations/$SAMPLE_PREPARATION/email/record" -> {
                check(data?.text("artifactId") == artifactId && attempt?.text("state") == "accepted")
                val statement = NumberedDocument(detail()).template(artifact).draftSet("recipient.destination", recipient)
                    .put("method", "existing_transmission").put("outcome", "transmitted").put("occurredAt", now)
                    .put("observation", "Accepted by the mail server.")
                records.put(JSONObject().put("id", "7ea178a0-f3ed-4976-b55b-cb478a1eff60")
                    .put("revision", 1).put("statement", statement))
                attempt?.put("state", "recorded")
                status()
            }
            "legal/finalize" -> {
                check(!issued && data != null && records.length() == 1 && data.text("expectedLegalSequence") == "1")
                check(data.getJSONArray("availabilityRecordIds").getString(0) == records.getJSONObject(0).id)
                check(data.obj("artifact").financeSame(NumberedDocument.reference(artifact)))
                issued = true
                val receipt = JSONObject().put("id", "82eba5d7-7f50-406a-8c4e-9a42c1e7ab34").put("contractVersion", 1)
                    .put("ledgerId", SAMPLE_FINANCE_LEDGER).put("outcome", "committed").put("key", data.text("key"))
                    .put("action", "invoice.issue").put("resultId", SAMPLE_PREPARATION)
                    .put("inputHash", FinanceCommitment.hash("invoice.issue", data))
                JSONObject().put("receipt", receipt)
            }
            else -> throw PageFailure("HTTP_404")
        }
    }

    private fun detail(): JSONObject {
        val phase = if (issued) "issued" else if (records.length() > 0) "recorded_issue_awaiting_finalization" else "prepared"
        val setup = JSONObject().put("target", target).put("operationId", operation)
            .put("inputHash", FinanceCommitment.hash("invoice.prepare", command))
        val state = JSONObject().put("target", target).put("preparationOperationId", operation).put("lifecycle", phase)
            .put("legalSequence", if (issued) "2" else records.length().toString()).put("records", records)
            .put("preparationRecords", JSONArray()).put("responsibilities", JSONObject().put("status", "missing"))
        return JSONObject().put("preparation", setup).put("preparedCommand", command).put("number", number)
            .put("issueDate", day).put("issuingCountryCode", "GB").put("responsibleSubject", "me")
            .put("economicDebtorHash", "e".repeat(64)).put("artifacts", JSONArray().put(artifact)).put("state", state)
    }

    private fun status() = JSONObject().put("ledgerId", SAMPLE_FINANCE_LEDGER).put("documentId", SAMPLE_PREPARATION)
        .put("artifactId", artifactId).put("recipient", recipient).put("number", number).put("filename", "$number.pdf")
        .put("senders", JSONArray().put(JSONObject().put("id", senderId).put("address", sender)))
        .put("blocked", JSONObject.NULL).put("attempt", attempt ?: JSONObject.NULL)
}
