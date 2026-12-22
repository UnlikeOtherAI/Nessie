package works.nessie.chat

import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal const val NEW_ISSUER_ENTITY = "33aeee0b-08e2-4058-b2e4-80f402f5ab7d"

/** A second company has no ledger until its first save. Both writes lose the initial response. */
internal class ExampleIssuer(
    private var ledger: String?, private var saved: JSONObject?, private val series: JSONArray,
) {
    val ledgerValue: Any get() = ledger?.let { JSONObject().put("id", it) } ?: JSONObject.NULL
    private val logos = mutableMapOf<String, ByteArray>()

    @Synchronized
    fun answer(uri: Uri, body: String?, receipts: MutableMap<String, JSONObject>): Any {
        val configure = uri.lastPathSegment == "issuer"
        if (body == null) {
            check(uri.getQueryParameter("ledgerId") == ledger)
            return if (configure) saved ?: JSONObject.NULL else series
        }
        val input = JSONObject(body)
        val key = input.getString("key")
        check(key !in receipts && (ledger == null || input.text("ledgerId") == ledger))
        val action: String
        val result: String
        val old = saved?.draftAt("configuration.reference")
        if (configure) {
            action = "issuer.configure"
            val ref = input.draftAt("configuration.reference")
            val version = old?.getLong("configurationVersion") ?: 0L
            check(ref.getLong("configurationVersion") == version + 1 && input.getLong("expectedConfigurationVersion") == version)
            check(ref.text("teamId") == SAMPLE_FINANCE_TEAM && ref.text("organizationId") == SAMPLE_FINANCE_ORG)
            result = ref.getString("issuerId")
            check(old == null || old.text("issuerId") == result)
            ledger = input.getString("ledgerId")
            saved = JSONObject().put("configuration", input.getJSONObject("configuration"))
                .put("commercialProfile", input.get("commercialProfile")).put("appearance", input.opt("appearance"))
        } else {
            action = "series.create"
            result = input.getString("seriesId")
            check(old != null && input.obj("issuer").financeSame(old) && issuerSeriesErrors(input).isEmpty())
            series.put(JSONObject().put("id", result).put("ledgerId", ledger).put("issuerId", old.getString("issuerId"))
                .put("prefix", input.getString("prefix")).put("kind", input.getString("kind"))
                .put("firstNumber", input.getString("firstNumber")).put("nextNumber", input.getString("firstNumber")))
        }
        receipts[key] = JSONObject().put("id", UUID.randomUUID().toString()).put("contractVersion", 1)
            .put("ledgerId", ledger).put("key", key).put("inputHash", FinanceCommitment.hash(action, input))
            .put("action", action).put("outcome", "committed").put("resultId", result)
        throw PageFailure("HTTP_503")
    }

    @Synchronized
    fun branding(uri: Uri, options: Map<String, String>, cache: File): String {
        if (options["kind"] == "upload") {
            val file = File(requireNotNull(Uri.parse(options.getValue("uri")).path))
            check(file.parentFile == cache && file.length() in 1..2_097_152L)
            val bytes = file.readBytes()
            val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
            android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            if (bounds.outWidth !in 16..4096 || bounds.outHeight !in 16..4096) {
                throw PageFailure("HTTP_400", JSONObject().put("code", "FINANCE_LOGO_INVALID_DIMENSIONS"))
            }
            val id = UUID.randomUUID().toString()
            logos[id] = bytes
            return JSONObject().put("data", JSONObject().put("attachmentId", id).put("mimeType", bounds.outMimeType)
                .put("width", bounds.outWidth).put("height", bounds.outHeight)
                .put("sha256", FinanceCommitment.sha256(bytes)).put("byteLength", bytes.size)).toString()
        }
        check(options["kind"] == "attachmentPreview")
        val file = File.createTempFile("issuer-", ".tmp", cache)
        if (uri.lastPathSegment == "preview") {
            val payload = JSONObject(options.getValue("body"))
            check(options["method"] == "POST" && payload.text("format") == "pdf" && payload.has("appearance"))
            val doc = PdfDocument()
            try {
                val page = doc.startPage(PdfDocument.PageInfo.Builder(612, 792, 1).create())
                val ink = Paint().apply { textSize = 21f }
                page.canvas.drawText("SAMPLE / " + payload.text("legalName"), 52f, 80f, ink)
                page.canvas.drawText(payload.obj("appearance").text("template") + " / " + payload.text("locale"), 52f, 140f, ink)
                doc.finishPage(page)
                file.outputStream().use { doc.writeTo(it) }
            } finally { doc.close() }
        } else file.writeBytes(logos.getValue(requireNotNull(uri.lastPathSegment)))
        return Uri.fromFile(file).toString()
    }
}
