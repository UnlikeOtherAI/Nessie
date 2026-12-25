package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** What the official business register says about the registration typed. */
private class RegisterMatch(private val draft: OrgPhoneDraft) {
    var match by mutableStateOf<JSONObject?>(null)
        private set
    var checking by mutableStateOf(false)
        private set

    /** The registration whose legal name is already in the form, given by the person or by the register. */
    var applied: String? = null

    /** The registered office, offered when an address has to be added. */
    val office: Map<String, String>? get() {
        val found = match ?: return null
        if (found.optJSONObject("address") == null) return null
        return found.orgTexts("address") + ("customerName" to found.text("legalName"))
    }

    /** Checks the number quietly. A match fills the legal name and form, which stay editable. */
    suspend fun lookUp(country: String, number: String, questions: () -> List<JSONObject>) {
        match = null
        checking = false
        if (country.length != 2 || number.length !in 2..32) return
        delay(600)
        checking = true
        val found = read(country, number)
        checking = false
        match = found ?: return
        val asked = "$country $number"
        if (applied == asked) return
        applied = asked
        for (row in questions()) {
            val name = row.text("key")
            if (name == "business_name") draft.set(name, found.text("legalName"))
            else OrgPhoneForm.legalForm(row, found.text("legalForm"))?.let { draft.set(name, it) }
        }
    }

    private suspend fun read(country: String, number: String): JSONObject? = try {
        val path = OrgPhones.BASE + "registers/" + segment(country) + "/" + Uri.encode(number)
        draft.desk.session.get(path).optJSONObject("match")
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }
}

/** What the provider asks about the business. Answers save by themselves; Next has them checked. */
@Composable
internal fun OrgPhoneRequirements(
    draft: OrgPhoneDraft, application: JSONObject, business: JSONObject, back: (() -> Unit)?, saved: () -> Unit,
) {
    val desk = draft.desk
    val session = desk.session
    val register = remember(draft) { RegisterMatch(draft) }
    var editing by remember { mutableStateOf<String?>(null) }
    fun questions() = OrgPhoneForm.asked(draft.application, draft.fields).filter {
        !it.optBoolean("internal") || it.text("key") == OrgPhoneForm.AUTHORITY
    }
    val shown = questions()
    val country = draft.edits.registeredCountry ?: business.text("country")
    val asks = shown.firstOrNull { it.text("key") in OrgPhoneForm.registrations }?.text("key").orEmpty()
    val number = draft.answer(asks).trim()
    LaunchedEffect(draft) {
        if (draft.answer("business_name").isNotBlank()) register.applied = "$country $number"
        fillKnown(draft, application, business, shown)
        if (application.text("status") == "draft" && application.rows("issues").isNotEmpty()) {
            // Only the findings are wanted: a refusal here changes nothing on screen.
            draft.run { row -> refreshQuietly(desk, row.id) }
        }
        draft.schedule()
    }
    LaunchedEffect(country, number) { register.lookUp(country, number, ::questions) }

    draft.error?.let { OrgNote(it, NessieTone.Danger) }
    val names = shown.map { it.text("key") }
    for ((index, issue) in application.rows("issues").filter { it.text("key") !in names }.withIndex()) key(index) {
        OrgNote(issue.text("message"), NessieTone.Danger)
    }
    for (row in shown) key(row.text("key")) {
        Question(draft, application, business, register, row, country) { editing = row.text("key") }
    }
    OrgPhoneDraftStatus(draft)
    OrgButton(if (back == null) session.adminText("sms.continue") else session.adminText("sms.next"),
        primary = true, loading = draft.saving) {
        draft.run { row ->
            val body = orgBody("fields" to row.obj("fields"), "documentIds" to row.orgStrings("documentIds"),
                "revision" to row.optInt("revision"))
            if (country.isNotEmpty()) body.put("registeredCountry", country)
            desk.act("applications/" + segment(row.id) + "/save", body)
            saved()
        }
    }
    if (back != null) OrgButton(session.adminText("sms.back"), enabled = !draft.saving, onClick = back)
    val requirement = shown.firstOrNull { it.text("key") == editing }
    if (requirement != null) NessieSheet(OrgPhoneForm.document(session, requirement), true, { editing = null },
        size = NessieSheetSize.Large) {
        OrgPhoneDocument(draft, application, business, requirement, register.office, country) { editing = null }
    }
}

private suspend fun refreshQuietly(desk: OrgPhoneDesk, applicationId: String) {
    try {
        desk.act("applications/" + segment(applicationId) + "/refresh")
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        return
    }
}

/** Offers what this business already said, and the documents it already proved. */
private fun fillKnown(
    draft: OrgPhoneDraft, application: JSONObject, business: JSONObject, questions: List<JSONObject>,
) {
    for (row in questions) {
        val name = row.text("key")
        if (row.text("type") == "document") {
            val ready = business.rows("documents").firstOrNull {
                it.text("status") == "ready" && OrgPhoneForm.accepts(row, it)
            }
            if (ready != null && OrgPhoneForm.chosen(row, business, draft.documentIds) == null) {
                OrgPhoneForm.choose(ready.id, row, business, draft)
            }
        } else if (!row.optBoolean("internal") && draft.answer(name).isBlank()) {
            OrgPhoneForm.known(name, business, draft.desk, application.id)?.let { draft.set(name, it) }
        }
    }
}

@Composable
private fun Question(
    draft: OrgPhoneDraft, application: JSONObject, business: JSONObject, register: RegisterMatch,
    row: JSONObject, country: String, edit: () -> Unit,
) {
    val session = draft.desk.session
    val name = row.text("key")
    val type = row.text("type")
    val issue = application.rows("issues").firstOrNull { it.text("key") == name }?.text("message")
    when {
        name == OrgPhoneForm.AUTHORITY -> NessieSection {
            OrgPickRow(session, session.adminText("sms.registeredIn"), country,
                remember(session.page.copy) { OrgPhones.countries(session) },
                empty = session.adminText("sms.selectCountry")) { draft.setRegisteredCountry(it) }
        }
        type == "document" -> {
            val chosen = OrgPhoneForm.chosen(row, business, draft.documentIds)
            NessieSection(footer = row.text("hint").ifEmpty { null }) {
                NessieListRow(OrgPhoneForm.document(session, row), subtitle = chosen?.text("name"),
                    meta = chosen?.let { OrgPhones.status(session, it.text("status")) },
                    leading = NessieRowLeading.Icon(NessieIconName.File), accessory = NessieRowAccessory.Chevron,
                    onClick = edit)
            }
        }
        type == "select" -> OrgSelect(OrgPhoneForm.label(session, row), draft.answer(name),
            OrgPhoneForm.options(session, row), help = OrgPhoneForm.hint(session, row)) { draft.set(name, it) }
        name == OrgPhoneForm.NOTE -> {
            ReviewNote(draft, issue)
            return
        }
        else -> {
            val help = listOfNotNull(OrgPhoneForm.hint(session, row), when {
                name !in OrgPhoneForm.registrations -> null
                register.checking -> session.adminText("sms.registerChecking")
                register.match != null -> session.adminText("sms.registerFound")
                else -> null
            }).joinToString("\n")
            OrgField(OrgPhoneForm.label(session, row), draft.answer(name), { draft.set(name, it) },
                required = row.optBoolean("required"), help = help.ifEmpty { null }, error = issue, limit = 2000,
                keyboard = if (type == "email") OrgEmailKeyboard else KeyboardOptions.Default)
            return
        }
    }
    // These answers have no field to stand under.
    if (issue != null) OrgNote(issue, NessieTone.Danger)
}

@Composable
private fun ReviewNote(draft: OrgPhoneDraft, issue: String?) {
    val session = draft.desk.session
    var noting by remember { mutableStateOf(false) }
    val note = draft.answer(OrgPhoneForm.NOTE)
    if (!noting && note.isEmpty()) {
        OrgButton(session.adminText("sms.addNote")) { noting = true }
        return
    }
    // A note begun before stays open when it is emptied.
    LaunchedEffect(Unit) { noting = true }
    NessiePageMargin {
        NessieFormField(session.adminText("sms.noteForReview"), help = session.adminText("sms.noteForReviewHelp"),
            error = issue) {
            NessieTextArea(note, { draft.set(OrgPhoneForm.NOTE, it) }, session.adminText("sms.noteForReview"))
        }
    }
}
