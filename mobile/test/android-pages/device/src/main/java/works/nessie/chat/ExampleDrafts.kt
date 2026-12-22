package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date

internal const val SAMPLE_DRAFT = "22accf2f-aee1-4794-b4fa-5d74e6f4520c"
internal const val REVIEW_DRAFT = "1d7c2676-36b7-451b-8ad4-7a9bb47661fb"
internal const val LOST_REPLY = "c5b0a97b-7c88-4b74-b199-340b80d26127"
internal const val OTHER_EDIT = "b3f99d6a-85ca-43e8-b386-bfcb1e4552d5"

/** A lost response commits once. A later check must find the receipt without another PUT. */
internal class ExampleDrafts(private val team: String, private val organization: String) {
    private val receipts = mutableMapOf<String, JSONObject>()
    private val removed = mutableSetOf<String>()
    private val records = mutableMapOf(SAMPLE_DRAFT to record(SAMPLE_DRAFT, initial(), 1),
        REVIEW_DRAFT to record(REVIEW_DRAFT, initial(), 1),
        LOST_REPLY to record(LOST_REPLY, initial(), 1), OTHER_EDIT to record(OTHER_EDIT, initial(), 1))

    val commercial by lazy { ExampleCommercial(records) }

    private fun initial(): JSONObject {
        val vector = JSONObject().put("source", "Café/🚉").put("lines", JSONArray().put(true).put(JSONObject.NULL).put(1))
            .put("amount", "12.30")
        check(FinanceCommitment.hash("invoice.prepare", vector) ==
            "6e36dc3fafb9cf00978067607b56d5e8f6404e7ed59de03abab303a549d7db97")
        val invoice = JSONObject().draftSet("calculation.lines", JSONArray().put(
            JSONObject().put("lineId", "rail").put("netAmount", "9007199254740993.40")))
        val basis = JSONObject().put("priorCredits", JSONArray().put(
            JSONObject().put("lineId", "rail").put("netAmount", "9007199254740993.39")))
        check(CommercialFacts(true, JSONObject(), invoice, basis, emptyList()).capacity()?.get("rail") == "0.01")
        val client = JSONObject().put("teamId", team).put("organizationId", organization).put("provider", "deepcrm")
            .put("authorityBindingId", SAMPLE_BINDING).put("nativeObjectId", "firms").put("nativeRecordId", "cedar/uk+4")
        val draft = DraftContent().select("billTo", "business", client)
            .field("billTo.commercial.legalName", "Cedar & Co").field("currency", "GBP")
            .field("terms", "14 days").field("issueDate", "2026-12-01").field("dueDate", "2026-12-15")
            .addLine().field("lines.0.description", "Rail fare").field("lines.0.quantity", "1")
            .field("lines.0.unitPrice", "23.40").field("lines.0.discountPercent", "0")
            .tax(0, "none", emptyList())
        check(draft.issues().isEmpty())
        check(draft.field("lines.0.quantity", "0").issues().keys == setOf("lines.0.quantity"))
        check(draft.field("lines.0.discountPercent", "100.000001").issues().keys == setOf("lines.0.discountPercent"))
        check(draft.tax(0, "inclusive", listOf(DraftContent.rate(), DraftContent.rate())).issues().containsKey("lines.0.tax"))
        check(draft["lines.0.quantity"] == "1")
        return draft.normalized()
    }

    private fun record(id: String, content: JSONObject, revision: Int): JSONObject {
        val result = JSONObject().put("teamId", team).put("organizationId", organization).put("id", id)
            .put("content", content).put("revision", revision).put("savedAt", wireTime(Date())).put("deletedAt", JSONObject.NULL)
        val draft = DraftContent(content)
        if (draft["currency"] == "GBP" && content.rows("lines").size == 1 &&
            draft["lines.0.discountPercent"] == "0" && draft["lines.0.unitPrice"] == "23.40") {
            val quantity = draft["lines.0.quantity"].toBigDecimal()
            val amount = quantity.multiply("23.40".toBigDecimal()).setScale(2, java.math.RoundingMode.HALF_UP).toPlainString()
            result.put("preview", JSONObject().put("currency", "GBP").put("netAmount", amount)
                .put("taxAmount", "0.00").put("grossAmount", amount))
        }
        return result
    }

    @Synchronized
    fun answer(path: String, input: String?): String {
        val uri = Uri.parse(path)
        val id = requireNotNull(uri.lastPathSegment)
        val value = when {
            id == "drafts" -> {
                val rows = JSONArray()
                val filter = uri.getQueryParameter("nativeRecordId")
                val entity = uri.getQueryParameter("entityId")
                for (row in records.values) {
                    if (row.id in listOf(LOST_REPLY, OTHER_EDIT, REVIEW_DRAFT) || entity == "33aeee0b-08e2-4058-b2e4-80f402f5ab7d") continue
                    val party = row.obj("content").obj("billTo")
                    if (filter != null && party.obj("reference").text("nativeRecordId") != filter) continue
                    rows.put(JSONObject(row.toString()).apply { remove("content"); put("billTo", party) })
                    if (rows.length() >= (uri.getQueryParameter("limit")?.toInt() ?: 25)) break
                }
                JSONObject().put("drafts", rows).put("nextAfterId", JSONObject.NULL)
                    .put("financialMeaning", "draft_intent_only").put("coverage", "exhausted")
            }
            uri.pathSegments.contains("receipts") -> JSONObject().put("receipt", receipts[id] ?: JSONObject.NULL)
            !financeId(id) -> throw PageFailure("HTTP_404")
            id in removed -> throw PageFailure("HTTP_410")
            input == null -> records[id] ?: throw PageFailure("HTTP_404")
            else -> write(id, JSONObject(input))
        }
        return JSONObject().put("data", value).toString()
    }

    private fun write(id: String, body: JSONObject): JSONObject {
        val key = body.getString("key")
        val revision = records[id]?.getInt("revision") ?: 0
        check(key !in receipts && body.getString("draftId") == id && body.getInt("expectedRevision") == revision)
        if (id == OTHER_EDIT && revision == 1) {
            records[id] = record(id, DraftContent(initial()).field("terms", "30 days").normalized(), 2)
            throw PageFailure("HTTP_409", JSONObject().put("code", "FINANCE_DRAFT_REVISION_CONFLICT"))
        }
        val action = if (!body.has("content")) "delete" else if (revision == 0) "create" else "save"
        if (action == "delete") {
            removed.add(id)
            records.remove(id)
        } else {
            val content = body.getJSONObject("content")
            check(DraftContent(content).issues().isEmpty() && content.obj("billTo").obj("reference").text("teamId") == team)
            records[id] = record(id, content, revision + 1)
        }
        val receipt = JSONObject().put("key", key).put("draftId", id).put("outcome", "committed")
            .put("revision", revision + 1).put("action", action)
        receipts[key] = receipt
        if (id == LOST_REPLY && revision == 1) throw PageFailure("HTTP_503")
        return JSONObject().put("receipt", receipt).put("replayed", false)
    }
}
