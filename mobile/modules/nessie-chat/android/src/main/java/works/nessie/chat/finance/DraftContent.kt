package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

internal fun JSONObject.draftAt(path: String): JSONObject {
    var value: Any? = this
    for (key in path.split('.')) value = when (val current = value) {
        is JSONObject -> current.opt(key)
        is JSONArray -> current.opt(key.toInt())
        else -> null
    }
    return value as? JSONObject ?: JSONObject()
}

/** Copy only the path we change. The saved version and any pending request must stay immutable. */
internal fun JSONObject.draftSet(path: String, value: Any?): JSONObject {
    val parts = path.split('.')
    fun set(parent: Any?, offset: Int): Any? {
        if (offset == parts.size) return value
        val key = parts[offset]
        val index = key.toIntOrNull()
        return if (index != null) {
            val rows = parent as? JSONArray ?: JSONArray()
            val next = JSONArray()
            for (i in 0 until rows.length()) next.put(rows.opt(i))
            next.put(index, set(rows.opt(index), offset + 1) ?: JSONObject.NULL)
        } else {
            val fields = parent as? JSONObject ?: JSONObject()
            val next = JSONObject(fields, fields.keys().asSequence().toList().toTypedArray())
            next.put(key, set(fields.opt(key), offset + 1))
        }
    }
    return set(this, 0) as JSONObject
}

internal fun draftEntered(value: Any) = JSONObject().put("value", value).put("source", JSONObject().put("kind", "entered"))

internal data class DraftContent(val raw: JSONObject = JSONObject()
    .put("schemaVersion", 1).put("billTo", JSONObject.NULL).put("payer", JSONObject.NULL)
    .put("deliveryContact", JSONObject.NULL).put("serviceLocation", JSONObject.NULL).put("issuerIntent", JSONObject())
    .put("currency", JSONObject.NULL).put("issueDate", JSONObject.NULL).put("dueDate", JSONObject.NULL)
    .put("terms", JSONObject.NULL).put("lines", JSONArray()).put("evidence", JSONArray())) {
    operator fun get(path: String) = raw.draftAt(path).text("value")

    fun field(path: String, value: String): DraftContent {
        if (this[path] == value) return this
        val cleared = if (path in document) JSONObject.NULL else null
        return DraftContent(raw.draftSet(path, if (value.isEmpty()) cleared else draftEntered(value)))
    }

    fun select(slot: String, role: String, reference: JSONObject?): DraftContent {
        if (raw.obj(slot).obj("reference").financeSame(reference)) return this
        val party = JSONObject().put("role", role).put("reference", reference)
        if (slot != "deliveryContact") party.put("commercial", JSONObject())
        return DraftContent(raw.draftSet(slot, if (reference == null) JSONObject.NULL else party))
    }

    fun addLine() = DraftContent(raw.draftSet("lines", JSONArray(raw.rows("lines") +
        JSONObject().put("lineId", java.util.UUID.randomUUID().toString()))))

    fun remove(path: String, index: Int) =
        DraftContent(raw.draftSet(path, JSONArray(raw.rows(path).filterIndexed { i, _ -> i != index })))

    fun tax(index: Int, mode: String, rates: List<JSONObject>): DraftContent {
        val value = JSONObject().put("mode", mode)
        if (mode != "none") value.put("components", JSONArray(rates))
        val path = "lines.$index.tax"
        if (raw.draftAt(path).obj("value").financeSame(value)) return this
        return DraftContent(raw.draftSet(path, draftEntered(value)))
    }

    fun normalized(): JSONObject {
        var content = raw
        for (owner in addresses) {
            val path = "$owner.address"
            if (raw.draftAt(owner).isNull("address")) continue
            val fields = raw.draftAt(path)
            val lines = fields.rows("lines")
            val result = fields.draftSet("lines", if (lines.isEmpty()) null else JSONArray(lines))
            content = when {
                result.length() > 0 -> content.draftSet(path, result)
                owner == "serviceLocation" -> content.draftSet(owner, JSONObject.NULL)
                else -> content.draftSet(path, null)
            }
        }
        return content
    }

    fun issues(): Map<String, String> {
        val errors = linkedMapOf<String, String>()
        if (raw.isNull("billTo")) errors["billTo"] = "document"
        if (this["currency"].isNotEmpty() && this["currency"] !in receiptCurrencies) errors["currency"] = "currency"
        for (key in listOf("issueDate", "dueDate")) {
            val day = this[key]
            if (day.isNotEmpty() && (day.length != 10 || runCatching { LocalDate.parse(day).year }.getOrDefault(0) < 1))
                errors[key] = "date"
        }
        if (this["terms"].length > 2000) errors["terms"] = "terms"
        for (key in listOf("name", "phone")) {
            if (this["deliveryContact.$key"].length > 500) errors["deliveryContact.$key"] = "text"
        }
        val email = this["deliveryContact.email"]
        if (email.isNotEmpty() && (email.length > 320 || !mail.matches(email))) errors["deliveryContact.email"] = "email"
        val content = normalized()
        for (owner in addresses) {
            for (key in commercial) if (this["$owner.$key"].length > 500) errors["$owner.$key"] = "text"
            val path = "$owner.address"
            val fields = content.draftAt(path)
            if (fields.length() == 0) continue
            if (fields.rows("lines").isEmpty()) errors["$path.lines.0"] = "addressLines"
            for (key in address) if (this["$path.$key"].length > 500) errors["$path.$key"] = "text"
            val country = this["$path.countryCode"]
            if (country.length != 2 || country.any { it !in 'A'..'Z' }) errors["$path.countryCode"] = "countryCode"
        }
        raw.rows("lines").forEachIndexed { index, row -> checkLine(row, "lines.$index", errors) }
        return errors
    }

    private fun checkLine(row: JSONObject, path: String, errors: MutableMap<String, String>) {
        val text = this["$path.description"]
        if (text.length !in 1..500) errors["$path.description"] = "description"
        val quantity = this["$path.quantity"]
        if (quantity.substringBefore('.').length > 12 || financeDecimal(quantity, 6) != quantity ||
            quantity.none { it in '1'..'9' }) errors["$path.quantity"] = "quantity"
        val price = this["$path.unitPrice"]
        if (financeDecimal(price, 8) != price) errors["$path.unitPrice"] = "unitPrice"
        if (!percent(this["$path.discountPercent"])) errors["$path.discountPercent"] = "discountPercent"
        val tax = row.obj("tax").obj("value")
        val rates = tax.rows("components")
        when (tax.text("mode")) {
            "inclusive" -> if (rates.size != 1) errors["$path.tax"] = "taxComponents"
            "exclusive" -> if (rates.size !in 1..10) errors["$path.tax"] = "taxComponents"
            "none" -> Unit
            else -> errors["$path.tax"] = "tax"
        }
        rates.forEachIndexed { index, rate -> if (!percent(rate.text("ratePercent"))) errors["$path.tax.$index"] = "rate" }
    }

    companion object {
        val addresses = listOf("billTo.commercial", "payer.commercial", "issuerIntent", "serviceLocation")
        val document = listOf("currency", "issueDate", "dueDate", "terms")
        val lineFields = listOf("description", "quantity", "unitPrice", "discountPercent")
        val commercial = listOf("legalName", "registration", "taxIdentifier")
        val address = listOf("lines.0", "lines.1", "locality", "region", "postalCode", "countryCode")
        val slots = listOf("billTo", "payer", "deliveryContact")
        fun rate() = JSONObject().put("componentId", java.util.UUID.randomUUID().toString()).put("ratePercent", "")
        private val mail = Regex("""[^@\s]+@[^@\s]+\.[^@\s]+""")
        private fun percent(value: String) = financeDecimal(value, 6) == value && value.toBigDecimal() <= 100.toBigDecimal()
    }
}
