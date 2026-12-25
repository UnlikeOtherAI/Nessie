package works.nessie.chat

import android.content.ContentResolver
import android.util.Base64
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val DOCUMENT_LIMIT = 5_000_000L
private val documentFiles = arrayOf("application/pdf", "image/jpeg", "image/png")

/** The document that answers one requirement: one the business already has, or a new one. */
@Composable
internal fun OrgPhoneDocument(
    draft: OrgPhoneDraft, application: JSONObject, business: JSONObject, requirement: JSONObject,
    office: Map<String, String>?, registeredCountry: String, done: () -> Unit,
) {
    val session = draft.desk.session
    var adding by remember { mutableStateOf(false) }
    val chosen = OrgPhoneForm.chosen(requirement, business, draft.documentIds)
    if (chosen != null && !adding) {
        NessieSection {
            NessieListRow(chosen.text("name"), subtitle = chosen.text("reason").ifEmpty { null },
                meta = OrgPhones.status(session, chosen.text("status")),
                leading = NessieRowLeading.Icon(NessieIconName.File), subtitleLines = 6)
        }
        OrgButton(session.adminText("sms.replaceDocument")) { adding = true }
        OrgButton(session.adminText("sms.done"), primary = true, onClick = done)
        return
    }
    val ready = business.rows("documents").filter {
        it.text("status") == "ready" && it.id != chosen?.id && OrgPhoneForm.accepts(requirement, it)
    }
    if (ready.isNotEmpty()) NessieSection(title = session.adminText("sms.selectDocument")) {
        for (document in ready) key(document.id) {
            NessieListRow(document.text("name"), leading = NessieRowLeading.Icon(NessieIconName.File), onClick = {
                OrgPhoneForm.choose(document.id, requirement, business, draft)
                done()
            })
        }
    }
    NewDocument(draft, application, business, requirement, office, registeredCountry) {
        adding = false
        done()
    }
    if (chosen != null) {
        OrgButton(session.adminText("sms.cancel"), enabled = !draft.saving) { adding = false }
    }
}

@Composable
private fun NewDocument(
    draft: OrgPhoneDraft, application: JSONObject, business: JSONObject, requirement: JSONObject,
    office: Map<String, String>?, registeredCountry: String, saved: () -> Unit,
) {
    val desk = draft.desk
    val session = desk.session
    val resolver = LocalContext.current.contentResolver
    val types = requirement.rows("documentTypes")
    var kind by remember { mutableStateOf(types.firstOrNull()?.text("value").orEmpty()) }
    var typed by remember { mutableStateOf(emptyMap<String, String>()) }
    var file by remember { mutableStateOf<OrgFile?>(null) }
    var refused by remember { mutableStateOf(false) }
    var sent by remember { mutableStateOf(false) }
    val type = types.firstOrNull { it.text("value") == kind }
    val fields = type?.rows("fields").orEmpty()

    // One answer, one input: what the application itself asks is not asked again here.
    fun isAnswered(name: String) =
        application.rows("requirements").any { it.text("key") == name && it.text("type") != "document" }
    fun value(name: String): String = if (isAnswered(name)) draft.answer(name)
        else typed[name] ?: OrgPhoneForm.known(name, business, desk, application.id).orEmpty()
    val complete = type != null && fields.all { !it.optBoolean("required") || value(it.text("key")).isNotBlank() }

    if (types.size > 1) {
        OrgSelect(session.adminText("sms.documentType"), kind,
            types.map { NessieOption(it.text("value"), OrgPhoneForm.documentType(session, it)) }) {
            kind = it
            typed = emptyMap()
        }
    }
    OrgNote(session.adminText("sms.documentFileUnknown"))
    file?.let { held -> NessiePageMargin { NessieAttachmentPill(held.name, onRemove = { file = null }) } }
    OrgFileButton(session.adminText("sms.uploadFor", "document" to OrgPhoneForm.document(session, requirement)),
        documentFiles, DOCUMENT_LIMIT, busy = draft.saving, refused = { refused = true }) {
        refused = false
        file = it
    }
    if (refused) OrgNote(session.adminText("sms.liveInvalidDocument"), NessieTone.Danger)
    for (field in fields) key(kind, field.text("key")) {
        val name = field.text("key")
        if (field.text("type") == "address") {
            OrgPhoneAddress(desk, application, business, value(name), label = OrgPhoneForm.label(session, field),
                office = office, defaultCountry = registeredCountry) { typed = typed + (name to it) }
        } else if (!isAnswered(name)) {
            OrgField(OrgPhoneForm.label(session, field), value(name), { typed = typed + (name to it) },
                required = field.optBoolean("required"), help = OrgPhoneForm.hint(session, field))
        }
    }
    val problem = draft.error
    if (sent && problem != null) OrgNote(problem, NessieTone.Danger)
    OrgButton(if (file == null) session.adminText("sms.saveDocument") else session.adminText("sms.uploadDocument"),
        primary = true, loading = draft.saving, enabled = complete) {
        val held = file
        val attributes = JSONObject()
        for (field in fields) {
            val answer = value(field.text("key"))
            val isAddress = field.text("type") == "address"
            attributes.put(field.text("key"),
                if (isAddress) JSONArray(listOf(answer).filter(String::isNotEmpty)) else answer)
        }
        sent = true
        draft.run { row ->
            val body = orgBody("name" to (held?.name ?: type?.text("label").orEmpty()), "kind" to kind,
                "attributes" to attributes, "revision" to row.optInt("revision"))
            if (held != null) body.put("contentType", held.mime).put("contentBase64", encoded(resolver, held))
            val made = desk.act("applications/" + segment(row.id) + "/documents", body)
            if (made.id.isNotEmpty()) {
                OrgPhoneForm.choose(made.id, requirement, desk.business(business.id) ?: business, draft)
                saved()
            }
        }
    }
}

private suspend fun encoded(resolver: ContentResolver, file: OrgFile): String = withContext(Dispatchers.IO) {
    val bytes = checkNotNull(resolver.openInputStream(file.uri)).use { it.readBytes() }
    Base64.encodeToString(bytes, Base64.NO_WRAP)
}
