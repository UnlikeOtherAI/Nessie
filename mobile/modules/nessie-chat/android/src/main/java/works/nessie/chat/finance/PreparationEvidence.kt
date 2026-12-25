package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun PreparationEvidence(
    session: PageSession, document: NumberedDocument, current: () -> Boolean, refresh: () -> Unit,
    proposed: String? = null, signed: (JSONObject?) -> Unit = {},
) {
    val files = LocalFinanceFiles.current
    val cache = LocalContext.current.cacheDir
    val scope = rememberCoroutineScope()
    var picking by remember { mutableStateOf(false) }
    var role by remember { mutableStateOf("") }
    var text by remember { mutableStateOf("") }
    var file by remember { mutableStateOf<LegalEvidence?>(null) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    FinanceUnsaved(text.isNotEmpty() || file != null)
    val roles = proposed?.let { listOf(it) } ?: document.missingRoles()
    val selected = role.takeIf { it in roles } ?: roles.firstOrNull().orEmpty()
    val canSign = document.detail.text("issuingCountryCode") == "CZ" && selected.isNotEmpty() &&
        !document.detail.isNull("responsibilityReference")
    val words = text.trim()
    val latest by rememberUpdatedState(words)
    val enabled = !busy && !files.busy
    fun clear() { signed(null); file = null; error = "" }
    fun title(key: String) = session.preparation(key)
    fun export(name: String, value: JSONObject) {
        if (enabled && current()) files.saveBytes(name, (value.toString(2) + "\n").toByteArray())
    }
    DisposableEffect(Unit) { onDispose { signed(null) } }
    NessieSection(title = title("addEvidence")) {
        if (proposed == null) {
            val artifact = document.currentPDFs.lastOrNull()
            if (artifact != null) {
                NessieNotice(title("templateHint"), title = title("templateTitle"))
                NessieNotice(title("templateFields"))
                NessieButton(title("downloadTemplate"), {
                    export("availability-template.json", document.template(artifact))
                }, enabled = enabled)
            } else NessieNotice(title("artifactRequired"))
        }
        if (canSign) {
            NessieNotice(title("declarationHint"), title = title("responsibilityTitle"))
            NessieFormField(title("role"), isRequired = true) {
                NessieSelect(session.commercial("choose"), selected, { role = it; clear() },
                    roles.map { NessieOption(it, title("roles.$it")) }, enabled = enabled)
            }
            NessieTextArea(text, { if (!busy) { text = it; clear() } }, title("statement"))
            NessieButton(title("downloadDeclaration"), {
                export("responsibility-statement.json", document.declaration(selected, words))
            }, enabled = enabled && words.length in 1..2000)
        }
        if (proposed == null || canSign) {
            if (picking) {
                FinanceEvidencePicker(session, rememberActions(), current) { ticket, row ->
                    try {
                        val evidence = LegalEvidence.read(session, cache, document, ticket, row, proposed != null)
                        check(current() && picking)
                        if (proposed != null) {
                            require(evidence.statement.financeSame(document.declaration(proposed, latest)))
                            signed(JSONObject().put("text", latest).put("source", evidence.source))
                        }
                        file = evidence
                        picking = false
                        error = ""
                    } catch (cancelled: CancellationException) { throw cancelled }
                    catch (_: Exception) { error = "invalidFile" }
                }
                NessieButton(session.commercial("close"), { picking = false })
            } else {
                NessieButton(session.finance("evidence.chooseFile"), { clear(); picking = true },
                    enabled = enabled && (proposed == null || words.length in 1..2000))
            }
        }
        file?.let { evidence ->
            NessieNotice(session.preparation("reviewFile", "name" to evidence.filename))
            EvidenceSummary(session, evidence.statement)
            if (proposed == null) NessieButton(title("recordEvidence"), {
                if (!busy && current()) {
                    busy = true
                    error = ""
                    scope.launch {
                        try {
                            document.record(evidence, session, current)
                            if (current()) refresh()
                        } catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { error = "recordFailed" }
                        finally { busy = false }
                    }
                }
            }, variant = NessieButtonVariant.Primary, enabled = enabled)
        }
        if (error.isNotEmpty()) NessieNotice(title(error), tone = NessieTone.Warning)
    }
}

@Composable
internal fun EvidenceProposals(
    session: PageSession, books: FinanceBooks, document: NumberedDocument, current: () -> Boolean, refresh: () -> Unit,
) {
    val query = mapOf("kind" to document.kind, "documentId" to document.id)
    val path = clientsQuery("native/document-evidence-proposals", query)
    val target = session.uri.getQueryParameter("evidenceProposal")?.lowercase()
    val manage = books.allows(document.kind, "create")
    var declaration by remember { mutableStateOf<JSONObject?>(null) }
    var intent by remember { mutableStateOf("") }
    fun payload(row: JSONObject) = declaration?.takeIf {
        intent == row.text("intentHash") && row.obj("review").isNull("statement") && row.obj("review").text("role").isNotEmpty()
    }
    fun accepts(row: JSONObject): Boolean {
        val review = row.obj("review")
        val subject = review.text("subject")
        val suffix = if (subject == "retention") ".extend" else ".record"
        return subject in setOf("availability", "responsibility", "retention") &&
            row.text("operation") == "finance.native." + document.kind + "." + subject + suffix &&
            review.text("ledgerId") == document.ledger && review.obj("target").financeSame(document.target) &&
            review.text("documentNumber") == document.number
    }
    FinanceProposalFeed(session, path, session.preparation("addEvidence"), target, current, refresh, ::accepts, { row ->
        manage && (!row.obj("review").isNull("statement") || payload(row) != null)
    }, { row ->
        session.preparation(when (row.obj("review").text("subject")) {
            "availability" -> "observationTitle"
            "retention" -> "retention"
            else -> "responsibilityTitle"
        })
    }, { id ->
        session.open(books.entities.path(clientsQuery(requireNotNull(session.uri.encodedPath), mapOf("evidenceProposal" to id))))
    }, declaration = ::payload, refusal = { session.preparation("unavailable") }) { row, valid ->
        val review = row.obj("review")
        val evidence = review.obj("evidence")
        val role = review.text("role")
        NessieSection(title = review.text("documentNumber")) {
            review.optJSONObject("statement")?.let { EvidenceSummary(session, it) }
            if (evidence.obj("source").text("kind") == "ticket") EvidenceOriginal(session, evidence, valid)
        }
        if (manage && row.text("status") == "pending" && role.isNotEmpty()) {
            key(row.text("intentHash")) {
                PreparationEvidence(session, document, valid, refresh, role) {
                    intent = row.text("intentHash")
                    declaration = it
                }
            }
        }
    }
}

@Composable
private fun EvidenceOriginal(session: PageSession, evidence: JSONObject, current: () -> Boolean) {
    val cache = LocalContext.current.cacheDir
    val files = LocalFinanceFiles.current
    val actions = rememberActions()
    NessieButton(session.preparation("downloadOriginal"), {
        if (current()) actions.submit("file", session.preparation("downloadFailed")) {
            val bytes = LegalEvidence.original(session, cache, evidence)
            if (current()) files.saveBytes("evidence.json", bytes)
        }
    }, enabled = !files.busy && actions.busy == null)
    actions.error?.let { NessieNotice(it, tone = NessieTone.Warning) }
}
