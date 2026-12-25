package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * One finding in the order somebody fixing it needs: what is wrong, the code that proves it, how it would be
 * used, what it would cost, how to fix it and how to know the fix worked. [commit] is what the review read.
 */
@Composable
internal fun SecurityFinding(session: PageSession, finding: JSONObject, commit: String) {
    val severity = finding.text("severity")
    NessiePageHeader(
        finding.text("title"), subtitle = finding.text("statement"),
        trailing = { NessiePill(session.deep("severity.$severity"), tone = deepSeverityTone(severity)) },
    )
    if (finding.text("confidence") == "unchecked") {
        val key = finding.optJSONObject("ticket")?.text("key").orEmpty()
        NessiePageMargin {
            NessieNotice(
                if (key.isEmpty()) session.deep("finding.needsYou")
                else session.deep("finding.needsYouTicket", "key" to key),
                tone = NessieTone.Warning,
            )
        }
    }
    FindingFacts(session, finding, severity)
    FindingProse(session, "finding.found", finding.words("found"))
    val evidence = finding.rows("evidence")
    if (evidence.isNotEmpty()) {
        NessieSectionHeader(session.deep("finding.evidence"))
        NessiePageMargin { NessieNotice(session.deep("finding.evidenceText")) }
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
private fun FindingFacts(session: PageSession, finding: JSONObject, severity: String) {
    val scoring = finding.obj("scoring")
    fun score(key: String) = session.deep("finding.outOfFive", "value" to scoring.opt(key))
    NessieSection {
        NessiePageMargin {
            NessiePill(session.deep("confidence.${finding.text("confidence")}"), outlined = true)
        }
        NessieListRow(session.deep("finding.facts.where"), subtitle = finding.text("where"))
        NessieListRow(
            session.deep("finding.facts.fixBy"),
            subtitle = session.deep(
                "finding.facts.fixByValue", "date" to session.copy.date(finding.text("fixBy")),
                "target" to session.deep("finding.target.$severity"),
            ),
        )
        NessieListRow(
            session.deep("finding.facts.found"),
            accessory = NessieRowAccessory.Value(session.copy.date(finding.text("foundAt"))),
        )
        NessieListRow(session.deep("finding.facts.rule"), subtitle = finding.text("rule"))
        NessieListRow(
            session.deep("finding.facts.scores"),
            subtitle = session.deep(
                "finding.facts.scoresValue", "exploitability" to score("exploitability"),
                "exposure" to score("exposure"), "impact" to score("impact"),
            ),
        )
    }
}

@Composable
private fun FindingProse(session: PageSession, title: String, paragraphs: List<String>) {
    if (paragraphs.isEmpty()) return
    NessiePageMargin {
        NessieCard {
            NessieCardHeader(session.deep(title))
            paragraphs.forEach { NessieText(it) }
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
