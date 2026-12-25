package works.nessie.chat

import androidx.compose.runtime.*
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

internal fun JSONObject.orgTexts(name: String): Map<String, String> {
    val held = obj(name)
    return held.keys().asSequence().associateWith { held.text(it) }
}

/** Answers typed into an application and not yet taken by the server. */
internal data class OrgPhoneEdits(
    val fields: Map<String, String> = emptyMap(),
    val documentIds: List<String>? = null,
    val contactEmail: String? = null,
    val registeredCountry: String? = null,
) {
    val isEmpty: Boolean get() = this == OrgPhoneEdits()

    fun stored(): JSONObject = orgBody("fields" to JSONObject(fields)).apply {
        if (documentIds != null) put("documentIds", JSONArray(documentIds))
        if (contactEmail != null) put("contactEmail", contactEmail)
        if (registeredCountry != null) put("registeredCountry", registeredCountry)
    }

    companion object {
        fun of(stored: JSONObject) = OrgPhoneEdits(stored.orgTexts("fields"),
            if (stored.has("documentIds")) stored.orgStrings("documentIds") else null,
            stored.opt("contactEmail") as? String, stored.opt("registeredCountry") as? String)
    }
}

private val emailShape = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")

/**
 * One application's answers: kept on the phone as they are typed, saved shortly after, and written one
 * request at a time so that each carries the revision the one before it made.
 */
internal class OrgPhoneDraft(
    val desk: OrgPhoneDesk,
    private val opened: JSONObject,
    restored: OrgPhoneEdits,
    private val store: ClientDraftStore,
    private val scope: CoroutineScope,
) {
    var edits by mutableStateOf(restored)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    private var running by mutableIntStateOf(0)
    private val lane = Mutex()
    private var timer: Job? = null

    /** Edits the server refused. They are sent again only once they change, or when asked to. */
    private var rejected: OrgPhoneEdits? = null

    /** The application as the server last answered it. */
    val application: JSONObject get() = desk.application(opened.id) ?: opened
    val saving: Boolean get() = running > 0
    val fields: Map<String, String> get() = application.orgTexts("fields") + edits.fields
    val documentIds: List<String> get() = edits.documentIds ?: application.orgStrings("documentIds")

    /** The address typed or saved; null when nobody gave one yet. */
    val contactEmail: String? get() = edits.contactEmail ?: application.text("contactEmail").ifEmpty { null }

    val status: String get() = when {
        saving -> desk.session.adminText("sms.saving")
        edits.isEmpty && error == null -> desk.session.adminText("sms.draftSaved")
        else -> desk.session.adminText("sms.draftOnDevice")
    }

    fun answer(name: String): String = fields[name].orEmpty()

    fun set(name: String, value: String) {
        if (fields[name] != value) update(edits.copy(fields = edits.fields + (name to value.take(2000))))
    }

    fun setDocuments(ids: List<String>) = update(edits.copy(documentIds = ids))
    fun setContactEmail(email: String) = update(edits.copy(contactEmail = email.take(320)))
    fun setRegisteredCountry(country: String) = update(edits.copy(registeredCountry = country))

    private fun update(changed: OrgPhoneEdits) {
        edits = changed
        store.enqueueEdit(changed.stored())
        schedule()
    }

    /** Saves once typing rests. */
    fun schedule() {
        timer?.cancel()
        if (!OrgPhones.isEditable(application) || edits.isEmpty || edits == rejected) return
        timer = scope.launch {
            delay(800)
            if (!saving) run()
        }
    }

    /** Saves what is typed, then runs [operation] with the application that save made. */
    fun run(operation: suspend (JSONObject) -> Unit = {}) {
        running++
        scope.launch {
            try {
                lane.withLock { attempt(operation) }
            } finally {
                running--
            }
            if (!saving) schedule()
        }
    }

    private suspend fun attempt(operation: suspend (JSONObject) -> Unit) {
        try {
            save()
            operation(application)
            error = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (caught: Exception) {
            rejected = edits
            error = OrgPhones.message(desk.session, caught)
        }
    }

    private suspend fun save() {
        val sent = edits
        val row = application
        val moving = row.obj("operation").text("state") in OrgPhones.moving
        if (!OrgPhones.isEditable(row) || moving || sent.isEmpty) return
        val email = sent.contactEmail?.trim()?.takeIf(::isEmail)
        if (sent.fields.isEmpty() && sent.documentIds == null && email == null && sent.registeredCountry == null) {
            // Half an address: nothing here can be saved yet.
            rejected = sent
            return
        }
        val body = orgBody("fields" to JSONObject(fields), "documentIds" to documentIds,
            "revision" to row.optInt("revision"))
        if (email != null) body.put("contactEmail", email)
        if (!sent.registeredCountry.isNullOrEmpty()) body.put("registeredCountry", sent.registeredCountry)
        desk.act("applications/" + segment(row.id) + "/draft", body)
        // What was typed meanwhile stays; only what the server took is settled.
        val now = edits
        edits = OrgPhoneEdits(
            fields = now.fields.filter { (name, value) -> sent.fields[name] != value },
            documentIds = now.documentIds.takeIf { it != sent.documentIds },
            contactEmail = now.contactEmail.takeIf { email == null || it != sent.contactEmail },
            registeredCountry = now.registeredCountry.takeIf { it != sent.registeredCountry })
        store.enqueueEdit(edits.stored())
        rejected = null
    }

    companion object {
        fun isEmail(text: String): Boolean = emailShape.matches(text)
    }
}

/** The draft of [application], or null for the moment it takes to read what this phone kept of it. */
@Composable
internal fun rememberOrgPhoneDraft(desk: OrgPhoneDesk, application: JSONObject): OrgPhoneDraft? {
    val scope = rememberCoroutineScope()
    val store = rememberClientDraftStore(desk.session.page, "sms-application/" + application.id)
    var draft by remember(store) { mutableStateOf<OrgPhoneDraft?>(null) }
    LaunchedEffect(store) {
        val kept = try {
            store.read()
        } catch (_: IOException) {
            JSONObject()
        } catch (_: JSONException) {
            JSONObject()
        }
        draft = OrgPhoneDraft(desk, application, OrgPhoneEdits.of(kept), store, scope)
    }
    return draft
}
