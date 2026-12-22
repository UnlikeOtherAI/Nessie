package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

internal class InvoiceCountry(values: List<String>) {
    val code = values[0]
    val currency = values[1]
    val locale = values[2]
    val territory = values[3]
    val method = values[4]
    val rateSource = values[5]
    val territories = values[6].split(' ')
    val forms = values[7].split(' ')
    val locales = values[8].split(' ')
}

internal class CommercialField(val key: String, val type: String, val optional: Boolean, values: String) {
    val options = values.split(" ").filter(String::isNotEmpty)
    fun shown(fields: JSONObject) =
        key != "recipientTaxIdentifierValue" || fields.text("recipientTaxIdentifierStatus") == "allocated"

    fun valid(fields: JSONObject): Boolean {
        if (!shown(fields)) return true
        val value = fields.text(key)
        return when {
            value.isEmpty() -> optional && key != "recipientTaxIdentifierValue"
            type == "calendar" -> value.length == 10 && runCatching { LocalDate.parse(value) }.isSuccess
            options.isNotEmpty() -> value in options
            key == "fxRate" -> positive(value, 12)
            key == "reason" -> value.isNotBlank() && value.trim().length <= 500
            else -> value.isNotBlank() && value.length <= 4000
        }
    }
}

private fun positive(value: String, scale: Int) =
    financeDecimal(value, scale) == value && value.any { it in '1'..'9' }

internal class CommercialFacts(
    val credit: Boolean, val issuer: JSONObject, val record: JSONObject, val basis: JSONObject, val series: List<JSONObject>,
) {
    val groups get() = if (credit) creditFieldGroups else invoiceFieldGroups
    val reference get() = issuer.draftAt("configuration.reference")
    val currency get() = record.draftAt("content.currency").text("value")

    fun capacity(): Map<String, String>? {
        if (!credit) return emptyMap()
        val lines = record.obj("calculation").rows("lines")
        val prior = basis.rows("priorCredits")
        if (lines.size != prior.size || lines.size !in 1..1000) return null
        val remaining = mutableMapOf<String, String>()
        for (line in lines) {
            val id = line.text("lineId")
            if (id.isEmpty() || id in remaining) return null
            val used = prior.firstOrNull { it.text("lineId") == id } ?: return null
            val total = financeDecimal(line.text("netAmount"), 3)?.toBigDecimal() ?: return null
            val taken = financeDecimal(used.text("netAmount"), 3)?.toBigDecimal() ?: return null
            if (taken > total) return null
            remaining[id] = (total - taken).toPlainString()
        }
        return remaining
    }

    fun command(input: JSONObject, key: String): JSONObject? {
        val fields = input.obj("fields")
        val selected = series.firstOrNull { it.id == fields.text("seriesId") } ?: return null
        if (!groups.flatten().all { it.valid(fields) }) return null
        val command = JSONObject().put("contractVersion", 1).put("key", key).put("ledgerId", selected.text("ledgerId"))
            .put("seriesId", selected.id).put("issuer", reference)
        if (credit) {
            command.put("originalInvoiceId", record.id).put("expectedCorrectionSequence", basis.text("expectedCorrectionSequence"))
                .put("issueDate", fields.text("issueDate")).put("reason", fields.text("reason").trim())
                .put("lines", reductions(input) ?: return null).put("correction", answers(fields))
        } else {
            command.put("draftId", record.id).put("expectedDraftRevision", record.getLong("revision"))
                .put("expectedDraftHash", basis.text("draftHash")).put("facts", invoiceFacts(fields) ?: return null)
        }
        return command
    }

    private fun reductions(input: JSONObject): JSONArray? {
        val available = capacity() ?: return null
        val rows = input.rows("lines").filter { it.optBoolean("selected") }
        if (rows.isEmpty() || rows.map { it.text("lineId") }.distinct().size != rows.size) return null
        val lines = JSONArray()
        for (row in rows) {
            val id = row.text("lineId")
            val limit = available[id]?.toBigDecimal() ?: return null
            val amount = row.text("netAmount")
            val quantity = row.text("quantity")
            if (!positive(amount, 3) || amount.toBigDecimal() > limit || !positive(quantity, 6) ||
                quantity.substringBefore('.').length > 12) return null
            lines.put(JSONObject().put("lineId", id).put("netAmount", amount).put("quantity", quantity))
        }
        return lines
    }

    private fun answers(fields: JSONObject): JSONObject {
        val result = JSONObject()
        for (field in groups.flatten()) {
            val key = field.key
            if (key.startsWith("fx") || key.startsWith("recipientTaxIdentifier") || key in setOf("reason", "issueDate")) continue
            val value = fields.text(key)
            if (key == "awarenessDate" && value.isEmpty()) continue
            result.put(key, when {
                field.options == listOf("yes", "no") -> value == "yes"
                value.isEmpty() -> JSONObject.NULL
                else -> value
            })
        }
        return result
    }

    private fun invoiceFacts(fields: JSONObject): JSONObject? {
        val facts = JSONObject(issuer.obj("commercialProfile").toString())
        val entered = answers(fields)
        for (key in entered.keys()) facts.put(key, entered.get(key))
        issuer.obj("appearance").opt("statutoryDisclosures")?.takeUnless { it == JSONObject.NULL }?.let {
            facts.put("statutoryDisclosures", it)
        }
        val status = fields.text("recipientTaxIdentifierStatus")
        val tax = JSONObject().put("status", status)
        if (status == "allocated") tax.put("value", fields.text("recipientTaxIdentifierValue"))
        facts.put("recipientTaxIdentifier", tax)
        val keys = listOf("fxSourceCurrency", "fxTargetCurrency", "fxRate", "fxRateDate")
        facts.put("localTaxFx", JSONObject.NULL)
        if ((keys + "fxRateSource").any { fields.text(it).isNotEmpty() }) {
            if (keys.any { fields.text(it).isEmpty() }) return null
            val code = issuer.obj("configuration").text("issuingCountryCode")
            val country = invoiceCountries.firstOrNull { it.code == code }
            val method = if (code == "GB") facts.text("ukVatFxMethod").ifEmpty { "other" } else country?.method ?: "ecb"
            val source = fields.text("fxRateSource").trim().ifEmpty { country?.rateSource.orEmpty().ifEmpty { "Central bank rate" } }
            facts.put("localTaxFx", JSONObject().put("method", method).put("sourceCurrency", fields.text("fxSourceCurrency"))
                .put("targetCurrency", fields.text("fxTargetCurrency")).put("sourceUnits", "1").put("targetUnits", fields.text("fxRate"))
                .put("effectiveDate", fields.text("fxRateDate")).put("sourceReference", source))
        }
        return facts
    }
}
