package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

internal fun issuerCountryDefaults(code: String): Map<String, Any> {
    val spec = invoiceCountries.find { it.code == code } ?: return mapOf("country" to code)
    return buildMap {
        put("country", code)
        put("addressCountry", code)
        put("establishedCountry", code)
        put("currency", spec.currency)
        put("rules", "v2:$code")
        put("territory", spec.territory)
        put("regime", "ordinary")
        put("documentLocale", "")
        if (code != "GB") {
            for (key in listOf("ukMethod", "ukFrom", "ukUntil")) put(key, "")
            put("ukEnd", "open")
        }
    }
}

private fun legalForm(entity: JSONObject): String {
    val kind = entity.text("entityKind")
    val form = entity.text("legalForm").lowercase(Locale.ROOT).replace(".", "")
    return when (entity.text("countryCode")) {
        "GB" -> when {
            kind == "sole_trader" -> "uk_sole_trader"
            kind == "partnership" -> "uk_llp"
            form == "plc" -> "uk_plc"
            else -> "uk_private_limited"
        }
        "CZ" -> when {
            kind == "sole_trader" -> "cz_osvc"
            form == "as" -> "cz_as"
            else -> "cz_sro"
        }
        else -> when {
            kind in listOf("sole_trader", "partnership", "branch") -> "eu_$kind"
            form in listOf("ag", "plc", "sa", "nv", "spa", "as") -> "eu_public_limited"
            else -> "eu_private_limited"
        }
    }
}

internal fun IssuerForm.prefill(entity: JSONObject, touched: JSONArray): Map<String, Any> {
    val code = entity.text("countryCode")
    val spec = issuerCountries.find { it.code == code }
    val patch = issuerCountryDefaults(code).filterKeys { !it.startsWith("uk") }.toMutableMap()
    patch["legalName"] = entity.text("name")
    patch["bankAccountHolder"] = entity.text("name")
    patch["currency"] = entity.text("currency")
    patch["documentLocale"] = invoiceCountries.find { it.code == code }?.locale.orEmpty()
    patch["legalForm"] = legalForm(entity)
    val registered = entity.optBoolean("vatRegistered") || entity.text("vatNumber").isNotEmpty()
    patch["vatStatus"] = if (registered) "registered" else "non_registered"
    fun number(name: String, scheme: String) = entity.text(name).takeIf { it.isNotEmpty() }?.let {
        JSONObject().put("scheme", scheme).put("value", it)
    }
    val company = number("companyRegistrationNumber", spec?.registration ?: "company_number")
    val tax = listOfNotNull(number("vatNumber", spec?.vat ?: "vat"), number("taxId", spec?.tax ?: "tax_id"))
    if (company != null) patch["registrations"] = JSONArray().put(company)
    if (tax.isNotEmpty()) patch["taxRegistrations"] = JSONArray(tax)
    val keys = List(touched.length()) { touched.getString(it) }
    return patch.filterKeys { key ->
        key !in keys && (if (form.optJSONArray(key) != null) form.rows(key).isEmpty() else text(key).isEmpty())
    }
}

internal fun issuerSeriesErrors(value: JSONObject) = buildSet {
    if (value.text("kind") !in listOf("invoice", "credit")) add("kind")
    if (!value.text("prefix").matches(Regex("[A-Z0-9/-]{0,32}"))) add("prefix")
    val first = value.text("firstNumber")
    if (!first.matches(Regex("[1-9][0-9]{0,18}")) || first.toLongOrNull() == null) add("firstNumber")
}

private val limits = mapOf("paymentReferencePrefix" to 40, "paymentInstructions" to 1000, "defaultTerms" to 2000,
    "footerNote" to 2000, "headerNote" to 300, "phone" to 200, "website" to 200, "taxOffice" to 200,
    "tradingName" to 200, "shareCapital" to 200, "placeOfRegistration" to 200,
    "soleShareholderNotice" to 200, "bankAccountHolder" to 200, "bankName" to 200)

private val patterns = mapOf("accentColor" to "#[0-9a-fA-F]{6}", "iban" to "[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}",
    "bic" to "[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?", "ukSortCode" to "[0-9]{2}-?[0-9]{2}-?[0-9]{2}",
    "ukAccountNumber" to "[0-9]{8}", "czAccountNumber" to "([0-9]{1,6}-)?[0-9]{1,10}/[0-9]{4}",
    "defaultDueDays" to "[0-9]{1,3}").mapValues { Regex(it.value) }

internal fun IssuerForm.errors(): Set<String> = buildSet {
    for (key in listOf("registrations", "taxRegistrations")) {
        if (form.rows(key).any { row -> listOf("scheme", "value").any { row.text(it).trim().length !in 1..500 } }) add(key)
    }
    if (text("vatEnd") == "dated" && text("vatUntil").isEmpty()) add("vatUntil")
    if (text("vatEnd") == "dated" && text("vatFrom") > text("vatUntil")) add("vatUntil")
    if (text("ukMethod").isNotEmpty()) {
        if (text("ukFrom").isEmpty()) add("ukFrom")
        if (text("ukEnd").isEmpty()) add("ukEnd")
        if (text("ukEnd") == "dated" && (text("ukUntil").isEmpty() || text("ukUntil") < text("ukFrom"))) add("ukUntil")
    }
    for (key in form.keys()) {
        if (form.opt(key) is String && text(key).length > (limits[key] ?: 500)) add(key)
    }
    for ((key, pattern) in patterns) {
        if (text(key).isEmpty()) continue
        val value = if (key in listOf("iban", "bic")) text(key).filterNot { it.isWhitespace() }.uppercase(Locale.ROOT) else text(key)
        if (!pattern.matches(value)) add(key)
    }
    if ((text("defaultDueDays").toIntOrNull() ?: 0) > 365) add("defaultDueDays")
}
