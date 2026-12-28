package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** One finding, what was decided about it, and its ticket on the board; in either of a review's homes. */
@Composable
internal fun ReviewFindingPage(session: PageSession, projectId: String, findingId: String, security: Boolean) {
    val actions = rememberActions()
    val project = "$DEEP_TEST/projects/${segment(projectId)}"
    val path = "$project/findings/${segment(findingId)}"
    val read = readPageWithPolicy(projectId to findingId, actions.version, true) { session.projObj(path) }
    RefreshVisiblePage(session, actions.busy != null, refresh = actions::refresh)
    val data = read.value

    // A project of the other kind has its findings at their own address.
    val elsewhere = data != null && data.optBoolean("security") != security
    LaunchedEffect(elsewhere) {
        if (elsewhere) session.emit("replace", "${reviewPath(projectId, !security)}/findings/${segment(findingId)}")
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.deep(if (security) "title" else "architecture.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
    ) {
        when {
            data == null && read.loading || elsewhere -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            data == null -> NessieErrorState(
                session.proj("common.forms.actionFailed"), onRetry = actions::refresh,
            )
            else -> {
                val finding = data.obj("finding")
                val key = finding.optJSONObject("ticket")?.text("key").orEmpty()
                val ignored = finding.optJSONObject("ignored") != null
                val canEdit = data.optBoolean("canEdit")
                val failed = session.proj("common.forms.actionFailed")
                SecurityFinding(session, finding, data.text("commit"), security)
                actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
                if ((canEdit || key.isNotEmpty()) && !ignored) {
                    NessiePageMargin {
                        NessieButton(
                            if (key.isEmpty()) session.deep("finding.createTicket")
                            else session.deep("finding.openTicket", "key" to key),
                            onClick = {
                                actions.submitRecovering("deep-ticket", session.deepFailure(failed)) {
                                    val made = session.post("$path/ticket", JSONObject())
                                    session.open(cardQuery(made.text("boardPath"), "task" to made.text("taskId")))
                                }
                            },
                            variant = NessieButtonVariant.Primary, fullWidth = true,
                            isLoading = actions.busy == "deep-ticket", enabled = actions.busy == null,
                        )
                    }
                }
                if (canEdit && key.isEmpty()) {
                    NessiePageMargin {
                        NessieButton(
                            session.deep(if (ignored) "triage.restore" else "triage.ignore"),
                            onClick = {
                                actions.submitRecovering("deep-ignore", session.deepFailure(failed)) {
                                    val body = JSONObject().put("findingIds", JSONArray(listOf(findingId)))
                                    session.post("$project/findings/ignore", body.put("ignored", !ignored))
                                    actions.refresh()
                                }
                            },
                            fullWidth = true, isLoading = actions.busy == "deep-ignore",
                            enabled = actions.busy == null,
                        )
                    }
                }
            }
        }
    }
}

/**
 * One finding in the order somebody fixing it needs: what is wrong, the code that proves it, how it would be
 * used, what it would cost, how to fix it and how to know the fix worked. [commit] is what the review read,
 * and [example] is made-up data, which alone is scored.
 */
@Composable
internal fun SecurityFinding(
    session: PageSession, finding: JSONObject, commit: String, security: Boolean, example: Boolean = false,
) {
    val severity = finding.text("severity")
    val title = finding.text("title")
    // The title is often the whole statement, and is not said twice.
    val statement = finding.text("statement").takeIf { it.trimEnd('.') != title.trimEnd('.') }
    NessiePageHeader(title)
    // Under the title, not beside it: a finding's title is a sentence and needs the whole width.
    NessiePageMargin {
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            NessiePill(session.deep("severity.$severity"), tone = deepSeverityTone(severity))
            NessiePill(session.deep("confidence.${finding.text("confidence")}"), outlined = true)
        }
        if (statement != null) NessieText(statement)
    }
    if (finding.text("confidence") == "unchecked") {
        val key = if (example) "" else finding.optJSONObject("ticket")?.text("key").orEmpty()
        NessiePageMargin {
            NessieNotice(
                if (key.isEmpty()) session.deep("finding.needsYou")
                else session.deep("finding.needsYouTicket", "key" to key),
                tone = NessieTone.Warning,
            )
        }
    }
    FindingFacts(session, finding, severity, security, example)
    FindingProse(session, "finding.found", finding.words("found"))
    val evidence = finding.rows("evidence")
    if (evidence.isNotEmpty()) {
        NessieSectionHeader(session.deep("finding.evidence"))
        NessiePageMargin {
            NessieText(
                session.deep("finding.evidenceText"),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
        }
        evidence.forEach { CodeExcerpt(session, it, commit) }
    }
    val path = finding.words("path")
    if (path.isNotEmpty()) {
        NessieSection(title = session.deep("finding.path")) {
            path.forEachIndexed { index, step -> NessieListRow("${index + 1}. $step", titleLines = 8) }
        }
    }
    FindingProse(session, "finding.impact", finding.words("impact"))
    FindingProse(session, "finding.fix", finding.words("fix"))
    finding.optJSONObject("fixExample")?.let { CodeExcerpt(session, it, "") }
    val checklist = finding.rows("checklist")
    if (checklist.isNotEmpty()) {
        NessieSection(
            title = session.deep("finding.checklist"), footer = session.deep("finding.checklistText"),
        ) {
            checklist.forEach { item ->
                val state = when {
                    item.isNull("passed") -> "open"
                    item.optBoolean("passed") -> "passed"
                    else -> "failed"
                }
                NessieListRow(
                    item.text("text"), titleLines = 6,
                    accessory = NessieRowAccessory.Pill(
                        session.deep("finding.check.$state"),
                        when (state) {
                            "passed" -> NessieTone.Success
                            "failed" -> NessieTone.Danger
                            else -> NessieTone.Neutral
                        },
                    ),
                )
            }
        }
    }
    val opinion = finding.obj("secondOpinion")
    // A serious finding that nobody has looked at twice has nothing to report yet.
    if (opinion.text("state") == "none" && severity in setOf("critical", "high")) return
    val said = when (opinion.text("state")) {
        "agreed" -> session.deep("finding.secondOpinion.agreed") + " " + opinion.text("text")
        "lowered" -> session.deep(
            "finding.secondOpinion.lowered", "from" to session.deep("severity.${opinion.text("from")}"),
            "to" to session.deep("severity.$severity"),
        ) + " " + opinion.text("text")
        else -> session.deep("finding.secondOpinion.none")
    }
    FindingProse(session, "finding.secondOpinion.title", listOf(said))
}

@Composable
private fun FindingFacts(
    session: PageSession, finding: JSONObject, severity: String, security: Boolean, example: Boolean,
) {
    val scoring = finding.obj("scoring")
    fun score(key: String) = session.deep("finding.outOfFive", "value" to scoring.opt(key))
    val ticket = finding.optJSONObject("ticket")
    val ignored = finding.optJSONObject("ignored")
    NessieSection {
        finding.text("where").takeIf { it.isNotEmpty() }?.let {
            NessieListRow(session.deep("finding.facts.where"), subtitle = it)
        }
        // Only a vulnerability has a time to be fixed in; how code is built is improved when the team plans it.
        if (security) {
            NessieListRow(
                session.deep("finding.facts.fixBy"),
                subtitle = session.deep(
                    "finding.facts.fixByValue", "date" to session.copy.date(finding.text("fixBy")),
                    "target" to session.deep("finding.target.$severity"),
                ),
            )
        }
        NessieListRow(
            session.deep("finding.facts.found"), subtitle = session.copy.date(finding.text("foundAt")),
        )
        NessieListRow(
            session.deep(if (ignored != null) "findings.decision" else "finding.facts.ticket"),
            subtitle = when {
                ticket != null -> projDetails(ticket.text("key"), session.deep("ticket.${ticket.text("progress")}"))
                ignored != null -> session.ignoredLine(ignored.text("by"), ignored.text("at"))
                else -> session.deep("findings.ticketPending")
            },
        )
        finding.optJSONObject("rule")?.let {
            NessieListRow(session.deep("finding.facts.rule"), subtitle = it.text("title"))
        }
        // DeepTest does not score a finding yet: a real one's numbers only restate its severity.
        if (example) {
            NessieListRow(
                session.deep("finding.facts.scores"),
                subtitle = session.deep(
                    "finding.facts.scoresValue", "exploitability" to score("exploitability"),
                    "exposure" to score("exposure"), "impact" to score("impact"),
                ),
            )
        }
    }
}

@Composable
private fun FindingProse(session: PageSession, title: String, paragraphs: List<String>) {
    if (paragraphs.isEmpty()) return
    NessiePageMargin {
        NessieCard {
            NessieCardHeader(session.deep(title))
            // The code names it quotes stay words here: the marks around them are only noise.
            paragraphs.forEach { NessieText(it.replace("`", "")) }
        }
    }
}

/** A few lines of the reviewed code, numbered as in the file, with the lines the finding is about marked. */
@Composable
private fun CodeExcerpt(session: PageSession, excerpt: JSONObject, commit: String) {
    val start = excerpt.optInt("startLine")
    val lines = excerpt.words("lines")
    val marked = excerpt.optJSONArray("highlight")?.let { it.optInt(0)..it.optInt(1) }
    val numbered = lines.mapIndexed { offset, line ->
        val number = start + offset
        "$number${if (marked != null && number in marked) " ▸ " else "   "}$line"
    }
    NessiePageMargin {
        NessieText(
            excerpt.text("path") + " · " + session.deep(
                "finding.lines", "from" to start, "to" to start + maxOf(lines.size - 1, 0),
            ),
            role = NessieTextRole.Caption, color = NessieColorRole.InkMuted,
        )
        NessieCodeBlock(numbered.joinToString("\n"), wraps = false)
        if (commit.isNotEmpty()) {
            NessieText(
                session.deep(
                    if (excerpt.optBoolean("verified")) "finding.evidenceVerified" else "finding.evidenceUnverified",
                    "commit" to commit,
                ),
                role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
            )
        }
    }
}
