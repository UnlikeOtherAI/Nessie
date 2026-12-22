package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.UUID

internal class IssuerCountry(val code: String, val registration: String, val vat: String, val tax: String, fields: String) {
    val disclosures = fields.split(" ").filter(String::isNotEmpty)
}

private fun issuerPolicy(name: String, modern: Boolean = false) = JSONObject().put("id", "native-$name")
    .put("version", if (modern) "2026-12-20.v2" else "2026-11-08.v1")

private fun issuerRules(value: String, config: JSONObject): Pair<Any, Any> {
    if (value == "retained") return config.get("ruleset") to config.get("retentionPolicy")
    if (value.isEmpty()) return JSONObject.NULL to JSONObject.NULL
    val modern = value.startsWith("v2:")
    val country = value.takeLast(2).lowercase(Locale.ROOT)
    return issuerPolicy(country + (if (modern) "-eu-uk-invoicing" else "-domestic-b2b"), modern) to
        issuerPolicy(country + (if (modern) "-statutory-retention-2026" else "-company-retention-floor"), modern)
}

private fun issuerRuleName(config: JSONObject): String {
    if (config.isNull("ruleset") && config.isNull("retentionPolicy")) return ""
    for (code in listOf("GB", "CZ") + issuerCountries.map { "v2:" + it.code }) {
        val (rules, retention) = issuerRules(code, config)
        if (config.obj("ruleset").financeSame(rules as JSONObject) &&
            config.obj("retentionPolicy").financeSame(retention as JSONObject)) return code
    }
    return "retained"
}

internal class IssuerForm(val base: JSONObject, val form: JSONObject) {
    fun text(key: String) = form.text(key).trim()
    private fun optional(key: String) = text(key).takeIf { it.isNotEmpty() }
    private fun statutory(): JSONObject? {
        val output = JSONObject()
        for (key in disclosures) output.put(key, optional(key))
        for (key in listOf("inLiquidation", "fTaxApproved")) if (form.optBoolean(key)) output.put(key, true)
        return output.takeIf { it.length() > 0 }
    }

    private fun paymentDetails(): JSONObject? {
        val output = JSONObject()
        for (key in payment) {
            val raw = optional(key) ?: continue
            val value = if (key in listOf("iban", "bic")) raw.filterNot { it.isWhitespace() }.uppercase(Locale.ROOT) else raw
            output.put(if (key == "bankAccountHolder") "accountHolder" else key, value)
        }
        return output.takeIf { it.length() > 0 }
    }

    fun appearance(): JSONObject {
        val data = defaults()
        for (key in data.keys().asSequence().toList()) if (!form.isNull(key)) data.put(key, form.get(key))
        for (key in switches) data.put(key, form.getBoolean(key))
        for (key in notes) data.put(key, optional(key) ?: JSONObject.NULL)
        return data.put("accentColor", optional("accentColor") ?: "#152235")
            .put("documentLocale", optional("documentLocale") ?: JSONObject.NULL).put("schemaVersion", 1)
            .put("defaultDueDays", text("defaultDueDays").toIntOrNull() ?: JSONObject.NULL)
            .put("paymentDetails", paymentDetails() ?: JSONObject.NULL)
            .put("statutoryDisclosures", statutory() ?: JSONObject.NULL)
    }

    private fun commercial(): JSONObject? {
        val saved = base.obj("commercialProfile")
        val output = JSONObject(saved.toString())
        for ((key, name) in profile) {
            if (key == "registerEntry" && text(key).isEmpty() && saved.has(name) && saved.isNull(name)) continue
            output.put(name, optional(key))
        }
        output.put("statutoryDisclosures", statutory())
        when (text("vatEnd")) {
            "" -> output.remove("vatStatusValidThrough")
            "open" -> output.put("vatStatusValidThrough", JSONObject.NULL)
            else -> output.put("vatStatusValidThrough", text("vatUntil"))
        }
        if (text("ukMethod").isNotEmpty()) {
            val basis = saved.obj("ukTaxPointBasis")
            require(!basis.isNull("evidenceReference") && text("ukEnd").isNotEmpty())
            output.put("ukTaxPointBasis", JSONObject().put("method", text("ukMethod")).put("validFrom", text("ukFrom"))
                .put("evidenceReference", basis.get("evidenceReference"))
                .put("validThrough", if (text("ukEnd") == "open") JSONObject.NULL else text("ukUntil")))
        } else if (!saved.isNull("ukTaxPointBasis")) output.remove("ukTaxPointBasis")
        return output.takeIf { it.length() > 0 }
    }

    private fun business(): JSONObject {
        val fields = JSONObject()
        val postal = JSONObject()
        for ((key, field) in address) postal.put(field, optional(key))
        val lines = (1..4).mapNotNull { optional("address$it") }
        if (lines.isNotEmpty()) postal.put("lines", JSONArray(lines))
        if (postal.length() > 0) fields.put("postalAddress", postal)
        fields.put("legalName", optional("legalName"))
        for (key in listOf("registrations", "taxRegistrations")) {
            fields.put(key, JSONArray(form.rows(key).map { row ->
                JSONObject().put("scheme", row.text("scheme").trim()).put("value", row.text("value").trim())
            }))
        }
        return fields
    }

    fun command(scope: JSONObject, key: String): JSONObject {
        val original = base.obj("configuration")
        val version = original.obj("reference").optLong("configurationVersion")
        val reference = scope.getJSONObject("reference").draftSet("configurationVersion", version + 1)
        val (rules, retention) = issuerRules(text("rules"), original)
        val configuration = JSONObject().put("reference", reference).put("business", business()).put("schemaVersion", 1)
            .put("issuingCountryCode", optional("country") ?: JSONObject.NULL).put("defaultCurrencyCode", optional("currency") ?: JSONObject.NULL)
            .put("ruleset", rules).put("retentionPolicy", retention)
        val data = JSONObject().put("configuration", configuration).put("contractVersion", 1)
            .put("expectedConfigurationVersion", version).put("ledgerId", scope.getString("ledgerId"))
            .put("key", key).put("commercialProfile", commercial() ?: JSONObject.NULL)
        val style = appearance()
        if (!base.isNull("appearance") || !style.financeSame(IssuerForm(JSONObject(), fields(JSONObject())).appearance())) {
            data.put("appearance", style)
        }
        return data
    }

    companion object {
        val payment = listOf("bankAccountHolder", "bankName", "iban", "bic", "ukSortCode", "ukAccountNumber", "czAccountNumber",
            "paymentReferencePrefix", "paymentInstructions")
        val disclosures = listOf("tradingName", "registerEntry", "placeOfRegistration", "managingDirectors", "shareCapital",
            "taxOffice", "latePaymentTerms", "soleShareholderNotice", "smallBusinessExemptionNotice", "website", "phone")
        val switches = listOf("showLineNumbers", "showUnitPrice", "showDiscountColumn", "showTaxBreakdown", "showPaymentDetails")
        val notes = listOf("defaultTerms", "headerNote", "footerNote")
        private fun defaults() = JSONObject().put("template", "classic").put("accentColor", "#152235").put("paperSize", "A4")
            .put("logoPlacement", "left").put("logoSize", "medium").put("documentLocale", JSONObject.NULL).put("logo", JSONObject.NULL)
        val profile = mapOf("legalForm" to "legalForm", "establishedCountry" to "issuerEstablishedCountryCode",
            "territory" to "territory", "regime" to "regime", "enterpriseSizeTier" to "enterpriseSizeTier",
            "ukVatFxMethod" to "ukVatFxMethod", "vatStatus" to "vatStatus", "vatFrom" to "vatStatusValidFrom",
            "contact" to "issuerContact", "registerEntry" to "czechRegisterEntry")
        val address = mapOf("locality" to "locality", "region" to "region", "postalCode" to "postalCode", "addressCountry" to "countryCode")

        fun fields(base: JSONObject): JSONObject {
            val config = base.obj("configuration")
            val business = config.obj("business")
            val postal = business.obj("postalAddress")
            val commercial = base.obj("commercialProfile")
            val basis = commercial.obj("ukTaxPointBasis")
            val fields = appearanceFields(base)
            for ((key, name) in profile) if (!commercial.isNull(name)) fields.put(key, commercial.get(name))
            for ((key, name) in address) fields.put(key, postal.text(name))
            val lines = postal.optJSONArray("lines") ?: JSONArray()
            for (i in 0 until lines.length()) fields.put("address" + (i + 1), lines.getString(i))
            for (key in listOf("registrations", "taxRegistrations")) fields.put(key, business.optJSONArray(key) ?: JSONArray())
            return fields.put("legalName", business.text("legalName")).put("country", config.text("issuingCountryCode"))
                .put("currency", config.text("defaultCurrencyCode")).put("rules", issuerRuleName(config))
                .put("vatUntil", commercial.text("vatStatusValidThrough")).put("vatEnd", end(commercial, "vatStatusValidThrough"))
                .put("ukMethod", basis.text("method")).put("ukFrom", basis.text("validFrom"))
                .put("ukUntil", basis.text("validThrough")).put("ukEnd", end(basis, "validThrough"))
        }

        private fun end(value: JSONObject, name: String) = when {
            !value.has(name) -> ""
            value.isNull(name) -> "open"
            else -> "dated"
        }

        private fun appearanceFields(base: JSONObject): JSONObject {
            val style = base.obj("appearance")
            val pay = style.obj("paymentDetails")
            val extra = style.optJSONObject("statutoryDisclosures") ?: base.draftAt("commercialProfile.statutoryDisclosures")
            val fields = defaults()
            for (key in fields.keys().asSequence().toList()) if (!style.isNull(key)) fields.put(key, style.get(key))
            for (key in notes) fields.put(key, style.text(key))
            for (key in switches) fields.put(key, base.isNull("appearance") || style.optBoolean(key))
            for (key in payment) fields.put(key, pay.text(if (key == "bankAccountHolder") "accountHolder" else key))
            for (key in disclosures) fields.put(key, extra.text(key))
            for (key in listOf("fTaxApproved", "inLiquidation")) fields.put(key, extra.optBoolean(key))
            val days = if (base.isNull("appearance")) "14" else if (style.isNull("defaultDueDays")) "" else style.getInt("defaultDueDays").toString()
            return fields.put("defaultDueDays", days)
        }

        fun series(scope: JSONObject, key: String): JSONObject {
            val draft = scope.obj("series")
            return JSONObject().put("contractVersion", 1).put("key", key).put("ledgerId", scope.getString("ledgerId"))
                .put("seriesId", UUID.randomUUID().toString()).put("issuer", scope.getJSONObject("reference"))
                .put("kind", draft.text("kind")).put("prefix", draft.text("prefix")).put("firstNumber", draft.text("firstNumber"))
                .put("numberingPolicy", issuerPolicy("issuer-series-no-reuse"))
        }
    }
}
