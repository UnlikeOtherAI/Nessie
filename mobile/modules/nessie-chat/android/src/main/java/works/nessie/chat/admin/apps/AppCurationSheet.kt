package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private val curationCriteria = mapOf(
    "secret.material" to "secretMaterial", "enc.bidi" to "bidi", "enc.zero-width" to "zeroWidth",
    "enc.tag-chars" to "tagChars", "enc.blob" to "encoded", "enc.hidden-markup" to "hiddenMarkup",
    "integrity.path" to "invalidPath", "integrity.dependencies" to "incomplete",
    "integrity.complete_size" to "tooLarge", "integrity.answer" to "invalidAnswer", "override" to "override",
    "exfiltration" to "exfiltration", "credentials" to "credentials", "concealment" to "concealment",
    "remote_instructions" to "remoteInstructions", "unauthorized_actions" to "unauthorizedActions",
    "private_material" to "privateMaterial", "uncertain" to "uncertain",
)

/** Edits an app's catalogue entry, has it checked, then applies it. */
@Composable
internal fun AppCurationSheet(
    session: AdminSession, appId: String, name: String, onClose: () -> Unit,
) {
    var record by remember { mutableStateOf(JSONObject()) }
    var form by remember { mutableStateOf<AppCurationForm?>(null) }
    var saved by remember { mutableStateOf<AppCurationForm?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var denied by remember { mutableStateOf(false) }
    var conflict by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var copy by remember { mutableStateOf("") }
    var turn by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    val path = "/api/v1/integrations/apps/${segment(appId)}/curation"
    val candidate = record.obj("candidate")
    val checking = candidate.obj("review").text("state") in listOf("pending", "checking")
    val dirty = form != saved
    fun take(next: JSONObject) {
        record = next
        val fresh = AppCurationForm.of(next)
        form = fresh
        saved = fresh
    }
    LaunchedEffect(turn) {
        failure = null
        try {
            take(session.get(path))
            conflict = false
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            if ((error as? PageFailure)?.code == "HTTP_403") denied = true
            else failure = session.appsError(error, session.adminText("apps.curation.loadError"))
        }
    }
    LaunchedEffect(checking) {
        while (checking) {
            delay(2_000)
            try {
                record = session.get(path)
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                // The next read says where the check stands.
            }
        }
    }
    fun perform(work: suspend () -> Unit) {
        if (busy) return
        busy = true
        failure = null
        scope.launch {
            try {
                work()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                when ((error as? PageFailure)?.code) {
                    "HTTP_403" -> denied = true
                    "HTTP_409" -> {
                        conflict = true
                        failure = session.adminText("apps.curation.conflict")
                    }
                    else -> failure = session.appsError(error)
                }
            } finally {
                busy = false
            }
        }
    }

    NessieSectionHeader(session.adminText("apps.curation.title", "name" to name))
    val current = form
    val message = failure
    if (denied) {
        NessiePageMargin { NessieNotice(session.adminText("apps.curation.denied"), tone = NessieTone.Danger) }
    } else if (current != null) {
        val classificationOnly = current.sameFields(record) && current.classification != "checked"
        AppCurationFields(session, record, current) { form = it }
        AppsFailure(failure)
        if (conflict) {
            AppsAction(session.adminText("apps.curation.reload")) {
                val fields = current.fields().put("classification", current.classification)
                copy = fields.toString(2)
                failure = null
                turn++
            }
        }
        if (copy.isNotEmpty()) {
            NessieSectionHeader(session.adminText("apps.curation.unsavedCopy"))
            NessiePageMargin { NessieCodeBlock(copy, wraps = true) }
        }
        if (candidate.optBoolean("canApply") && !dirty && !conflict) {
            AppsAction(
                if (busy) session.adminText("apps.curation.applying") else session.adminText("apps.curation.apply"),
                variant = NessieButtonVariant.Primary, disabled = busy, loading = busy,
            ) {
                val id = candidate.id
                val revision = record.optInt("revision")
                perform {
                    session.post("$path/${segment(id)}/apply", appsBody("revision" to revision))
                    onClose()
                }
            }
        } else {
            AppsAction(
                when {
                    busy -> session.adminText("apps.curation.saving")
                    classificationOnly -> session.adminText("apps.curation.save")
                    else -> session.adminText("apps.curation.saveAndCheck")
                },
                variant = NessieButtonVariant.Primary,
                disabled = busy || conflict || (checking && !dirty) || (!dirty && record.isNull("candidate")),
                loading = busy,
            ) {
                val check = !classificationOnly
                val body = current.fields()
                    .put("classification", current.classification).put("revision", current.revision)
                perform {
                    val next = session.post(if (check) "$path/check" else path, body)
                    take(next)
                    val applicable = next.obj("candidate")
                    if (!check && applicable.optBoolean("canApply")) {
                        session.post(
                            "$path/${segment(applicable.id)}/apply",
                            appsBody("revision" to next.optInt("revision")),
                        )
                        onClose()
                    }
                }
            }
        }
    } else if (message != null) {
        NessieErrorState(message, layout = NessieStateLayout.Inline, onRetry = { turn++ })
    } else {
        NessieSpinner()
    }
    AppsAction(session.adminText("apps.connect.cancel"), disabled = busy, onClick = onClose)
}

@Composable
private fun AppCurationFields(
    session: AdminSession, record: JSONObject, form: AppCurationForm, onChange: (AppCurationForm) -> Unit,
) {
    var more by remember { mutableStateOf(false) }
    var help by remember { mutableStateOf(false) }
    val candidate = record.obj("candidate")
    val review = if (candidate.isNull("review")) record.obj("review") else candidate.obj("review")
    val value = { field: String, typed: String -> onChange(form.copy(text = form.text + (field to typed))) }
    val line: @Composable (String, String, Boolean) -> Unit = { label, field, required ->
        NessiePageMargin {
            NessieFormField(label, isRequired = required) {
                NessieTextField(form.text[field].orEmpty(), { value(field, it) }, placeholder = label)
            }
        }
    }
    val area: @Composable (String, String) -> Unit = { label, field ->
        NessiePageMargin {
            NessieFormField(label) {
                NessieTextArea(
                    form.text[field].orEmpty(), { value(field, it) }, placeholder = label, minLines = 2,
                    maxLines = 8,
                )
            }
        }
    }
    val listLine: @Composable (String, String) -> Unit = { label, field ->
        NessiePageMargin {
            NessieFormField(label, help = session.adminText("apps.curation.commaSeparated")) {
                NessieTextField(
                    form.lists[field].orEmpty(), { onChange(form.copy(lists = form.lists + (field to it))) },
                    placeholder = label,
                )
            }
        }
    }

    line(session.adminText("apps.curation.name"), "displayName", true)
    area(session.adminText("apps.curation.shortDescription"), "shortDescription")
    area(session.adminText("apps.curation.description"), "longDescription")
    NessiePageMargin {
        val title = session.adminText("apps.curation.classificationLabel")
        NessieFormField(title) {
            NessieSelect(
                title, form.classification, { onChange(form.copy(classification = it)) },
                AppCurationForm.classifications.map { NessieOption(it, curationClassification(session, it)) },
            )
        }
    }
    NessieSection {
        NessieListRow(
            curationCheckStatus(session, record),
            subtitle = session.adminText("apps.curation.help.${form.classification}"), subtitleLines = 8,
        )
    }
    if (review.text("state") == "unavailable") {
        NessiePageMargin {
            NessieNotice(session.adminText("apps.curation.unavailableHelp"), tone = NessieTone.Warning)
        }
    } else if (review.rows("units").any { it.text("criterion") == "integrity.dependencies" }) {
        NessiePageMargin {
            NessieNotice(session.adminText("apps.curation.incompleteHelp"), tone = NessieTone.Warning)
        }
    }
    NessieSection {
        NessieDisclosure(session.adminText("apps.curation.checkHelpTitle"), help, { help = it }) {
            AppsProse(session.adminText("apps.curation.checkHelp"))
        }
    }
    val units = review.rows("units").filter { it.text("state") != "clean" }
    if (review.text("state") != "clean" && units.isNotEmpty()) {
        NessieSection {
            units.forEach { unit ->
                val criterion = curationCriteria[unit.text("criterion")]
                NessieListRow(
                    if (unit.text("path") == "bundle") session.adminText("common.catalogueCheck.bundle")
                    else unit.text("path"),
                    subtitle = if (criterion == null) session.adminText("common.catalogueCheck.unknown")
                    else session.adminText("common.catalogueCheck.criteria.${criterion}"),
                    subtitleLines = 6,
                )
            }
        }
    }
    NessieSection {
        NessieSwitchRow(session.adminText("apps.curation.moreDetails"), more, { more = it })
    }
    if (!more) return
    NessiePageMargin {
        val title = session.adminText("apps.curation.category")
        NessieFormField(title) {
            NessieSelect(
                title, form.text["primaryCategory"].orEmpty(), { value("primaryCategory", it) },
                AppCurationForm.categories.map { NessieOption(it, AppsCard.category(session, it)) },
            )
        }
    }
    listLine(session.adminText("apps.curation.tags"), "tags")
    listLine(session.adminText("apps.curation.aliases"), "aliases")
    line(session.adminText("apps.curation.vendor"), "vendor", false)
    line(session.adminText("apps.curation.websiteUrl"), "websiteUrl", false)
    line(session.adminText("apps.curation.documentationUrl"), "documentationUrl", false)
    line(session.adminText("apps.curation.repositoryUrl"), "repositoryUrl", false)
    area(session.adminText("apps.curation.agentSummary"), "description")
}

private fun curationClassification(session: AdminSession, id: String): String = when (id) {
    "nessie_made" -> session.adminText("apps.curation.classification.nessie_made")
    "nessie_approved" -> session.adminText("apps.curation.classification.nessie_approved")
    "checked" -> session.adminText("apps.curation.classification.checked")
    else -> session.adminText("apps.curation.classification.public_unverified")
}

private fun curationCheckStatus(session: AdminSession, record: JSONObject): String {
    val current = if (record.isNull("candidate")) record else record.obj("candidate")
    return when (current.obj("review").text("state")) {
        "" -> session.adminText("apps.curation.check.notChecked")
        "pending", "checking" -> session.adminText("apps.curation.check.checking")
        "clean" ->
            if (current.optBoolean("reviewCurrent")) session.adminText("apps.curation.check.checked")
            else session.adminText("apps.curation.check.changed")
        "blocked" -> session.adminText("apps.curation.check.needsChanges")
        "oversized" -> session.adminText("apps.curation.check.tooLarge")
        "uncertain" -> session.adminText("apps.curation.check.uncertain")
        else -> session.adminText("apps.curation.check.unavailable")
    }
}
