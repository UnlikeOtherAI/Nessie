package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** `/admin/advanced/agent-store-review/:versionId`: read what was sent, then decide. */
@Composable
internal fun StoreSubmissionScreen(session: AdminSession, versionId: String) {
    var data by remember { mutableStateOf<JSONObject?>(null) }
    var missing by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var tab by remember { mutableStateOf(session.query["tab"] ?: "about") }
    var group by remember { mutableStateOf(session.query["group"].orEmpty()) }
    var item by remember { mutableStateOf<StoreItemTarget?>(null) }
    var opened by remember { mutableStateOf(emptySet<String>()) }
    var asking by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var missingNote by remember { mutableStateOf(false) }
    var deciding by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val path = "/api/v1/agents/agent-store/review/" + segment(versionId)

    LaunchedEffect(attempt, LocalGrantRevision.current) {
        try {
            data = session.get(path)
            failure = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if ((error as? PageFailure)?.detail?.text("code") == "AGENT_STORE_VERSION_NOT_FOUND") {
                missing = true
            } else {
                failure = session.adminText("agentStore.review.submissionLoadError")
            }
        }
    }

    val answer = data
    val instructionsRead = answer?.rows("items").orEmpty()
        .filter { it.text("kind") == "identity" || it.text("kind") == "working_rules" }
        .all { it.id in opened }

    fun decide(decision: String, text: String?) {
        if (deciding || (decision == "approve" && !instructionsRead)) return
        deciding = true
        refused = null
        scope.launch {
            try {
                session.post(
                    "$path/decision",
                    JSONObject().put("decision", decision).put("note", text ?: JSONObject.NULL),
                )
                asking = ""
                session.open("/admin/advanced/agent-store-review")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                refused = session.storeRefusal(error, session.adminText("agentStore.review.decisionError"))
            } finally {
                deciding = false
            }
        }
    }

    fun ask(decision: String) {
        refused = null
        missingNote = false
        note = ""
        asking = decision
    }

    val name = answer?.obj("listing")?.text("name").orEmpty()
    AdminScreen(session.page, name.ifEmpty { session.adminText("agentStore.review.title") }) {
        val problem = failure
        when {
            missing -> NessieEmptyState(session.adminText("agentStore.review.submissionNotFound"))
            answer != null -> {
                val listing = answer.obj("listing")
                val approved = listing.obj("checks").text("reviewedAt").isNotEmpty()
                val outcome = when (answer.text("status")) {
                    "in_review" -> null
                    "rejected" -> session.adminText("agentStore.review.decisionReject")
                    "changes_requested" -> session.adminText("agentStore.review.decisionChanges")
                    else -> if (approved) session.adminText("agentStore.review.decisionApprove")
                        else session.adminText("agentStore.review.decided")
                }
                StoreNote(session.submissionLine(answer))
                if (outcome != null) StoreNote(outcome)
                StoreListingHeader(session, listing, showTrust = outcome == null || approved)
                NessieTabStrip(
                    tab,
                    {
                        tab = it
                        group = ""
                    },
                    listOf(
                        NessieTab("about", session.adminText("agentStore.listing.tabAbout")),
                        NessieTab("inside", session.adminText("agentStore.listing.tabInside")),
                        NessieTab("checks", session.adminText("agentStore.listing.tabChecks")),
                    ),
                )

                fun openGroup(chosen: String) {
                    group = chosen
                    tab = "inside"
                }

                when (tab) {
                    "inside" -> StoreInsideSection(
                        session, answer.rows("items"), group,
                        mark = { entry -> entry.rows("findings").size.takeIf { it > 0 }?.toString() },
                    ) { entry -> item = StoreItemTarget(entry.id, entry.text("title")) }
                    "checks" -> StoreChecksSection(
                        session, listing,
                        reviewOutcome = outcome,
                        showItem = { id, title -> item = StoreItemTarget(id, title) },
                        showInstructions = { openGroup("instructions") },
                    )
                    else -> StoreAboutSection(session, listing) { openGroup(it) }
                }
                if (answer.text("status") == "in_review") {
                    StoreBlock {
                        refused?.takeIf { asking.isEmpty() }?.let {
                            NessieNotice(it, tone = NessieTone.Danger)
                        }
                        if (!instructionsRead) {
                            NessieNotice(
                                session.adminText("agentStore.review.approveHelp"), tone = NessieTone.Neutral,
                            )
                        }
                        val approving = deciding && asking.isEmpty()
                        val approve = if (approving) session.adminText("agentStore.review.approving")
                        else session.adminText("agentStore.review.approve")
                        NessieButton(
                            approve, { decide("approve", null) }, variant = NessieButtonVariant.Primary,
                            fullWidth = true, isLoading = approving, enabled = instructionsRead && !deciding,
                        )
                        NessieButton(
                            session.adminText("agentStore.review.askChanges"), { ask("request_changes") },
                            fullWidth = true, enabled = !deciding,
                        )
                        NessieButton(
                            session.adminText("agentStore.review.reject"), { ask("reject") },
                            destructive = true, fullWidth = true, enabled = !deciding,
                        )
                    }
                }
            }
            problem != null -> NessieErrorState(problem, onRetry = { attempt++ })
            else -> NessieSpinner()
        }
    }

    val open = item
    NessieSheet(
        open?.title.orEmpty(), isPresented = open != null, onClose = { item = null },
        size = NessieSheetSize.Large,
    ) {
        if (open != null) {
            StoreSubmissionItem(session, "$path/items/" + segment(open.id)) { opened = opened + open.id }
        }
    }
    val rejecting = asking == "reject"
    val title = if (rejecting) session.adminText("agentStore.review.reject")
    else session.adminText("agentStore.review.askChanges")
    NessieSheet(title, isPresented = asking.isNotEmpty(), onClose = { if (!deciding) asking = "" }) {
        val label = if (rejecting) session.adminText("agentStore.review.reason")
        else session.adminText("agentStore.review.note")
        val publisher = answer?.text("publisherName").orEmpty()
        StoreBlock {
            refused?.let { NessieNotice(it, tone = NessieTone.Danger) }
            NessieFormField(
                label, isRequired = true,
                help = if (publisher.isEmpty()) session.adminText("agentStore.review.noteHelpUnnamed")
                    else session.adminText("agentStore.review.noteHelp", "person" to publisher),
                error = if (missingNote) session.adminText("agentStore.publish.required") else null,
            ) {
                NessieTextArea(note, { note = it }, label, hasError = missingNote)
            }
            val send = if (deciding) session.adminText("agentStore.review.sending")
            else session.adminText("agentStore.review.send")
            NessieButton(
                send,
                {
                    val value = note.trim().take(2000)
                    missingNote = value.isEmpty()
                    if (value.isNotEmpty()) decide(asking, value)
                },
                destructive = rejecting, fullWidth = true, isLoading = deciding, enabled = !deciding,
            )
        }
    }
}

private fun AdminSession.submissionLine(data: JSONObject): String {
    val person = data.text("publisherName")
    val organization = data.text("organizationName")
    val date = storeDate(data.text("submittedAt"))
    val number = data.optInt("number")
    if (person.isEmpty() || organization.isEmpty()) {
        val sent = adminText("agentStore.review.sentOn", "date" to date, "number" to number)
        return storeJoined(listOf(person, organization, sent))
    }
    return adminText(
        "agentStore.review.sentBy", "date" to date, "number" to number,
        "organization" to organization, "person" to person,
    )
}

/** The passage around a finding. Offsets count UTF-16 units, as the server measured them. */
private fun storePassage(text: String, start: Int, end: Int): String {
    val from = minOf(maxOf(0, start - 80), text.length)
    val to = maxOf(from, minOf(text.length, end + 80))
    return (if (from > 0) "…" else "") + text.substring(from, to) + (if (to < text.length) "…" else "")
}

private val storeRequirementOrder = mapOf("fix" to 0, "decide" to 1, "note" to 2)

private fun AdminSession.storeFindingInfo(finding: JSONObject): String {
    val requirement = when (finding.text("requirement")) {
        "fix" -> adminText("agentStore.publish.requirementFix")
        "decide" -> adminText("agentStore.publish.requirementDecide")
        else -> adminText("agentStore.publish.requirementNote")
    }
    val decision = finding.optJSONObject("decision")
    val kept = when {
        decision == null -> ""
        decision.opt("byViewer") == true ->
            adminText("agentStore.publish.keptByYou", "date" to storeDate(decision.text("keptAt")))
        else -> adminText("agentStore.publish.keptBySomeone", "date" to storeDate(decision.text("keptAt")))
    }
    val line = adminText("agentStore.publish.line", "line" to finding.optInt("line"))
    return storeJoined(listOf(requirement, line, kept))
}

/** One item as its reviewer reads it: what was flagged, then the whole text. */
@Composable
private fun StoreSubmissionItem(session: AdminSession, path: String, read: () -> Unit) {
    var expanded by remember { mutableStateOf(emptySet<String>()) }

    fun toggle(id: String, open: Boolean) {
        expanded = if (open) expanded + id else expanded - id
    }

    StoreLoad(
        path, { session.get(path) }, { session.adminText("agentStore.listing.itemLoadError") },
    ) { data ->
        val text = data.text("text")
        val findings = data.rows("findings").sortedWith(
            compareBy<JSONObject> { storeRequirementOrder[it.text("requirement")] ?: 3 }
                .thenBy { it.optInt("start") },
        )
        if (findings.isNotEmpty()) {
            NessieSection(title = session.adminText("agentStore.review.keptHeading")) {
                for (finding in findings) key(finding.id) {
                    NessieListRow(
                        session.storeFindingSentence(
                            finding.text("detector"), "reviewer", finding.text("match"),
                        ),
                        subtitle = session.storeFindingInfo(finding), titleLines = 6, subtitleLines = 4,
                    )
                    val passage = finding.id + "-passage"
                    NessieDisclosure(
                        session.adminText("agentStore.publish.showPassage"), passage in expanded,
                        { toggle(passage, it) },
                    ) {
                        NessieCodeBlock(storePassage(text, finding.optInt("start"), finding.optInt("end")))
                    }
                    val rationale = finding.text("rationale")
                    if (rationale.isNotEmpty()) {
                        val reason = finding.id + "-reason"
                        NessieDisclosure(
                            session.adminText("agentStore.publish.whyFlagged"), reason in expanded,
                            { toggle(reason, it) },
                        ) {
                            NessieNotice(rationale, tone = NessieTone.Neutral)
                        }
                    }
                }
            }
        }
        StoreCodeText(session, text)
        LaunchedEffect(path) { read() }
    }
}
