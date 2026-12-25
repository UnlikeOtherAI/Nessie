package works.nessie.chat

import android.icu.text.ListFormatter
import android.os.Build
import org.json.JSONObject
import works.nessie.ui.NessieOption

/** What a provider asks for, in Nessie's words where it has them. */
internal object OrgPhoneForm {
    /** Answered through the country the business is registered in. */
    const val AUTHORITY = "business_registration_identifier"
    const val NOTE = "comments"
    val registrations = setOf("business_registration_number", "business_id")
    private val unhinted = registrations + setOf("business_name", "business_website", "first_name", "last_name",
        "email", "address_sids", AUTHORITY, NOTE)
    private val documents = setOf("address", "business_address", "government_issued_document", "passport",
        "utility_bill", "power_of_attorney", "business_registration")
    private val legalForms = mapOf(
        "company" to listOf("COMPANY", "LIMITED_COMPANY", "PRIVATE_COMPANY", "CORPORATION",
            "LIMITED_LIABILITY_CORPORATION"),
        "partnership" to listOf("PARTNERSHIP", "LIMITED_PARTNERSHIP"),
        "sole_trader" to listOf("SOLE_TRADER", "SOLE_PROPRIETOR", "SOLE_PROPRIETORSHIP"),
    )
    private val knownFacts = mapOf("business_name" to "name", "business_registration_number" to "registration",
        "business_id" to "registration", "business_website" to "website", "email" to "email")

    /** `business_registration_number` as "Business registration number". */
    private fun machine(name: String): String =
        name.replace('_', ' ').replace('-', ' ').lowercase().replaceFirstChar { it.uppercase() }

    fun label(session: AdminSession, field: JSONObject): String {
        val name = field.text("key")
        return OrgWords.optional("sms.requirementLabels.$name", session.adminText("sms.requirementLabels.${name}"))
            ?: machine(name)
    }

    fun hint(session: AdminSession, field: JSONObject): String? {
        val name = field.text("key")
        if (name == "phone_number") return session.adminText("sms.representativePhoneHelp")
        return field.text("hint").takeIf { it.isNotEmpty() && name !in unhinted }
    }

    fun options(session: AdminSession, field: JSONObject): List<NessieOption<String>> =
        field.rows("options").map { option ->
            val value = option.text("value")
            val named = OrgWords.optional("sms.requirementOptions.$value",
                session.adminText("sms.requirementOptions.${value}"))
            NessieOption(value, named ?: machine(value))
        }

    fun documentType(session: AdminSession, type: JSONObject): String {
        val value = type.text("value")
        return if (value in documents) session.adminText("sms.documentTypes.${value}") else type.text("label")
    }

    /** A document is named for what proves it: "Government-issued ID or Passport". */
    fun document(session: AdminSession, requirement: JSONObject): String {
        val names = requirement.rows("documentTypes").map { documentType(session, it) }
        return when {
            names.isEmpty() -> requirement.text("label")
            names.size == 1 -> names.first()
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> ListFormatter.getInstance(
                session.page.copy.locale, ListFormatter.Type.OR, ListFormatter.Width.WIDE).format(names)
            else -> names.joinToString(" / ")
        }
    }

    fun accepts(requirement: JSONObject, document: JSONObject): Boolean =
        requirement.rows("documentTypes").any { it.text("value") == document.text("kind") }

    /** The questions that apply to the answers so far. */
    fun asked(application: JSONObject, fields: Map<String, String>): List<JSONObject> =
        application.rows("requirements").filter { row ->
            val condition = row.optJSONObject("when")
            condition == null || fields[condition.text("key")] == condition.text("equals")
        }

    /** What this business already said for a question: its latest answer elsewhere, else its saved details. */
    fun known(name: String, business: JSONObject, desk: OrgPhoneDesk, except: String): String? {
        val earlier = desk.applications.filter { it.text("businessId") == business.id && it.id != except }
            .sortedByDescending { it.text("updatedAt") }.map { it.obj("fields").text(name) }
        val own = knownFacts[name]?.let { business.text(it) }.orEmpty()
        return (earlier + own).map(String::trim).firstOrNull(String::isNotEmpty)
    }

    /** The answer to a legal-form question that the register's own legal form decides. */
    fun legalForm(requirement: JSONObject, form: String): String? {
        val asks = requirement.text("key") in setOf("business_type", "business_entity_type")
        if (requirement.text("type") != "select" || !asks) return null
        val offered = requirement.rows("options").map { it.text("value") }
        return legalForms[form]?.firstOrNull { it in offered }
    }

    /** The document of the business that answers a requirement in this application. */
    fun chosen(requirement: JSONObject, business: JSONObject, sent: List<String>): JSONObject? {
        val accepted = business.rows("documents").filter { accepts(requirement, it) }
        return sent.firstNotNullOfOrNull { id -> accepted.firstOrNull { it.id == id } }
    }

    /** Puts one document in the place of whatever answered the requirement before. */
    fun choose(id: String, requirement: JSONObject, business: JSONObject, draft: OrgPhoneDraft) {
        val accepted = business.rows("documents").filter { accepts(requirement, it) }.map { it.id }
        draft.setDocuments(draft.documentIds.filter { it != id && it !in accepted } + id)
    }
}
