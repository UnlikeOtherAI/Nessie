package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Where the ticket's delivery and its live checks stand (docs/standards/ticket-work.md): the merged
 * and deployed revisions, what each declared check found, and the ways to check again.
 */
@Composable
internal fun TicketLiveVerification(store: TicketStore) {
    val session = store.session
    val scope = rememberCoroutineScope()
    val verification = store.verification
    if (verification == null) {
        if ("verification" in store.failures) {
            TicketFailure(session.ticket("verification.checkError")) { scope.launch { store.readVerification() } }
        }
        return
    }
    val state = verification.text("state")
    if (state.isEmpty()) return
    val canCheck = store.editable
    NessieCard {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            NessieText(session.ticket("verification.title"), role = NessieTextRole.Heading)
            NessiePill(session.proj("verification.states.$state"), tone = liveTone(state))
        }
        if (state != "verified") WorkNote(session.proj("verification.help.$state"))
        if (canCheck && verification.optJSONArray("testingAgents") != null) {
            VerificationAuthority(store, verification)
        }
        MergedDelivery(session, verification)
        CheckedFlows(session, verification.obj("proof"))
        VerificationActions(store, verification, canCheck)
    }
}

private fun liveTone(state: String): NessieTone = when (state) {
    "target_required", "blocked" -> NessieTone.Warning
    "awaiting_deployment", "awaiting_verification" -> NessieTone.Info
    "failed" -> NessieTone.Danger
    "verified" -> NessieTone.Success
    else -> NessieTone.Neutral
}

private fun outcomeTone(outcome: String): NessieTone = when (outcome) {
    "passed" -> NessieTone.Success
    "failed" -> NessieTone.Danger
    else -> NessieTone.Warning
}

/** Who recorded the merge, where it was deployed and which revisions that is. */
@Composable
private fun MergedDelivery(session: PageSession, verification: JSONObject) {
    val links = LocalUriHandler.current
    val proof = verification.optJSONObject("proof")
    val attested = proof?.text("mergeAttestationId").orEmpty()
    if (verification.obj("authority").optJSONObject("merge") != null && (proof == null || attested.isNotEmpty())) {
        val recorder = verification.text("mergeRecorder")
        val said = if (recorder.isEmpty()) session.ticket("verification.authority.recorded")
        else session.ticket("verification.authority.recordedBy", "name" to recorder)
        WorkNote(said + " · " + session.ticket("verification.authority.hostUnconfirmed"))
    }
    if (verification.optBoolean("standaloneMergeAllowed") &&
        proof?.text("deploymentIssue") == "revision_mismatch" && attested.isNotEmpty()
    ) {
        NessieText(session.ticket("verification.authority.replacementHelp"), role = NessieTextRole.Footnote)
    }
    val environment = verification.text("environment")
    val address = Uri.parse(environment)
    if (address.scheme in setOf("https", "http")) {
        NessieLink(
            session.ticket("verification.environment") + " · " + (address.host ?: environment),
            onClick = { links.openUri(environment) },
        )
    }
    for ((key, label) in listOf("mergedSha" to "verification.merged", "deployedSha" to "verification.deployed")) {
        val sha = proof?.text(key).orEmpty()
        if (sha.isNotEmpty()) NessieValueRow(session.ticket(label), sha.take(12), isMonospaced = true)
    }
}

@Composable
private fun CheckedFlows(session: PageSession, proof: JSONObject) {
    proof.rows("flows").forEach { flow ->
        val outcome = flow.text("outcome")
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            ) {
                NessieText(flow.text("title"), role = NessieTextRole.BodyStrong)
                NessiePill(session.proj("verification.outcomes.$outcome"), tone = outcomeTone(outcome))
            }
            val reason = flow.text("reason")
            if (reason.isNotEmpty()) {
                NessieText(session.proj("verification.reasons.$reason"), role = NessieTextRole.Footnote)
            }
            WorkNote(flow.text("detail"))
        }
    }
}

/** Check again, or set the target up when there is none. */
@Composable
private fun VerificationActions(store: TicketStore, verification: JSONObject, canCheck: Boolean) {
    val session = store.session
    val state = verification.text("state")
    val project = verification.text("projectId")
    val route = store.onOpenRoute
    if (state == "target_required") {
        if (project.isNotEmpty() && route != null) {
            NessieLink(
                session.ticket("verification.openSettings"),
                onClick = { route(projPath(project, "settings") + "?section=verification") },
            )
        }
        return
    }
    if (!canCheck || verification.opt("canRecheck") == false) return
    val proof = verification.obj("proof")
    val deployed = proof.text("deployedSha")
    val observations = verification.rows("observations")
    if (verification.optJSONArray("testingAgents") != null && observations.isNotEmpty() && deployed.isNotEmpty() &&
        proof.text("deploymentIssue").isEmpty() && state != "verified"
    ) {
        key(deployed) {
            ObservedFlows(store, observations) { seen -> store.checkLive(seen, deployed) }
        }
    }
    NessieButton(
        session.ticket("verification.check"), onClick = { store.checkLive(null, deployed) },
        size = NessieButtonSize.Compact, isLoading = store.writing, enabled = !store.writing,
    )
}

/** What a person saw of the flows only a person can perform, recorded flow by flow. */
@Composable
private fun ObservedFlows(store: TicketStore, flows: List<JSONObject>, record: (JSONArray) -> Unit) {
    val session = store.session
    var outcomes by remember { mutableStateOf(emptyMap<String, String>()) }
    var details by remember { mutableStateOf(emptyMap<String, String>()) }
    val seen = flows.mapNotNull { flow ->
        val detail = details[flow.id].orEmpty().trim()
        if (detail.isEmpty()) return@mapNotNull null
        val outcome = outcomes[flow.id] ?: "passed"
        val row = JSONObject().put("evalId", flow.id).put("outcome", outcome).put("detail", detail.take(4_000))
        if (outcome == "blocked") row.put("reason", flow.text("possibleBlock"))
        row
    }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
        flows.forEach { flow ->
            val block = flow.text("possibleBlock")
            val choices = listOf("passed", "failed")
                .map { NessieOption(it, session.proj("verification.outcomes.$it")) } +
                if (block.isEmpty()) emptyList()
                else listOf(NessieOption("blocked", session.proj("verification.reasons.$block")))
            NessieFormField(flow.text("title")) {
                NessieSelect(
                    flow.text("title"), outcomes[flow.id] ?: "passed",
                    { outcomes = outcomes + (flow.id to it) }, choices,
                )
            }
            val observed = session.ticket("verification.observedResult")
            NessieFormField(observed) {
                NessieTextArea(
                    details[flow.id].orEmpty(), { details = details + (flow.id to it) }, observed,
                    minLines = 2, maxLines = 6,
                )
            }
        }
        NessieButton(
            session.ticket("verification.recordResult"), onClick = { record(JSONArray(seen)) },
            size = NessieButtonSize.Compact, isLoading = store.writing,
            enabled = !store.writing && seen.size == flows.size,
        )
    }
}

/** Who may vouch for this delivery: a merge recorded by hand, and the agent that tests it. */
@Composable
private fun VerificationAuthority(store: TicketStore, verification: JSONObject) {
    val session = store.session
    val authority = verification.obj("authority")
    val merge = authority.obj("merge")
    val held = authority.obj("tester")
    val agents = verification.rows("testingAgents")
    var expanded by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    // The fields start as the ticket holds them; what is typed after that is the person's own.
    var pullRequest by remember { mutableStateOf(merge.text("pullRequestUrl")) }
    var mergedSha by remember { mutableStateOf(merge.text("mergedSha")) }
    var writer by remember { mutableStateOf(held.text("writerAgentId")) }
    var tester by remember { mutableStateOf(held.text("agentId")) }
    val sha = mergedSha.trim().lowercase()
    // A full commit id, the one form the server takes.
    val shaValid = sha.length == 40 && sha.all { it.isDigit() || it in 'a'..'f' }
    fun save(change: JSONObject) {
        saved = false
        store.changeVerificationAuthority(change) { saved = true }
    }
    val plain = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false)

    NessieDisclosure(session.ticket("verification.authority.title"), expanded, { expanded = it }) {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
            if (verification.optBoolean("standaloneMergeAllowed")) {
                WorkNote(session.ticket("verification.authority.hostUnconfirmed"))
                NessieFormField(session.ticket("verification.authority.pullRequest"), isRequired = true) {
                    NessieTextField(
                        pullRequest, { pullRequest = it }, "https://",
                        keyboardOptions = plain.copy(keyboardType = KeyboardType.Uri),
                    )
                }
                val merged = session.ticket("verification.merged")
                NessieFormField(merged, isRequired = true) {
                    NessieTextField(mergedSha, { mergedSha = it }, merged, keyboardOptions = plain)
                }
                val action = if (authority.optJSONObject("merge") == null) "recordMerge" else "recordReplacement"
                NessieButton(
                    session.ticket("verification.authority.$action"),
                    onClick = {
                        save(
                            JSONObject().put("action", "record_merge").put("pullRequestUrl", pullRequest)
                                .put("mergedSha", sha),
                        )
                    },
                    size = NessieButtonSize.Compact, isLoading = store.writing,
                    enabled = pullRequest.isNotEmpty() && shaValid && !store.writing,
                )
            }
            val writerLabel = session.ticket("verification.authority.writer")
            NessieFormField(writerLabel) {
                NessieSelect(
                    writerLabel, writer, { writer = it },
                    listOf(NessieOption("", session.ticket("verification.authority.externalWriter"))) +
                        agents.map { NessieOption(it.id, it.text("name")) },
                )
            }
            val testerLabel = session.ticket("verification.authority.tester")
            NessieFormField(testerLabel, isRequired = true) {
                NessieSelect(
                    testerLabel, tester, { tester = it },
                    listOf(NessieOption("", session.ticket("verification.none"))) +
                        agents.filter { it.id != writer }.map { NessieOption(it.id, it.text("name")) },
                )
            }
            NessieButtonRow {
                NessieButton(
                    session.ticket("verification.authority.assign"),
                    onClick = {
                        val writing: Any = writer.ifEmpty { JSONObject.NULL }
                        save(
                            JSONObject().put("action", "assign_tester").put("agentId", tester)
                                .put("writerAgentId", writing),
                        )
                    },
                    size = NessieButtonSize.Compact, isLoading = store.writing,
                    enabled = tester.isNotEmpty() && tester != writer && !store.writing,
                )
                if (authority.optJSONObject("tester") != null) {
                    NessieButton(
                        session.ticket("verification.authority.remove"),
                        onClick = {
                            save(JSONObject().put("action", "remove_tester"))
                            tester = ""
                        },
                        size = NessieButtonSize.Compact, isLoading = store.writing, enabled = !store.writing,
                    )
                }
            }
            if (saved) {
                NessieText(
                    session.proj("boardSettings.saved"), role = NessieTextRole.Footnote,
                    color = NessieColorRole.SuccessText,
                )
            }
        }
    }
}
