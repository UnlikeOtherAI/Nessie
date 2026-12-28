package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import works.nessie.ui.*

/**
 * What a review found, a list for each decision. A long review is narrowed by severity and read in groups;
 * somebody who may decide ticks findings, or whole groups, and the bar under the page acts on them.
 */
@Composable
internal fun FindingsTab(
    session: PageSession, view: ReviewView, picture: FindingsPicture, empty: @Composable () -> Unit,
    openFinding: (String) -> Unit, openBoard: (() -> Unit)?,
) {
    if (picture.count("all") == 0) {
        empty()
        return
    }
    NessieChipStrip {
        picture.lists.forEach { list ->
            NessieChip(
                session.deep("triage.lists.$list"), isSelected = picture.list == list, count = picture.count(list),
                onClick = { view.choose(list) },
            )
        }
    }
    if (picture.toolbar) FindingsToolbar(session, view, picture)
    if (openBoard != null && picture.list == "ticket" && picture.count("ticket") > 0) {
        NessiePageMargin {
            NessieButton(session.deep("import.openBoard"), onClick = openBoard, size = NessieButtonSize.Compact)
        }
    }
    val words = session.reviewWords
    val open = picture.open
    if (open != null) {
        NessiePageMargin {
            NessieButton(
                session.deep("triage.allGroups"), onClick = { view.openGroup("") }, icon = NessieIconName.ChevronLeft,
                size = NessieButtonSize.Compact,
            )
        }
    }
    val total = if (picture.grouped) picture.groups.size else picture.shown.size
    if (total == 0) {
        NothingListed(session, picture)
        return
    }
    val links: (@Composable () -> Unit)? =
        if (picture.selectable) { { SelectionLinks(session, view, picture) } } else null
    NessieSectionHeader(
        if (open == null) session.deep("findings.label") else groupName(open, words, picture.tracks.size > 1),
        count = picture.shown.size, trailing = links,
    )
    NessieSection {
        if (picture.grouped) {
            picture.groups.take(view.limit).forEach { GroupRow(session, view, picture, it) }
        } else {
            picture.shown.take(view.limit).forEach { FindingRow(session, view, picture, it, openFinding) }
        }
    }
    if (total > view.limit) NessieLoadMore(NessiePagingState.More, onClick = view::more)
}

@Composable
private fun FindingsToolbar(session: PageSession, view: ReviewView, picture: FindingsPicture) {
    val query = picture.query
    NessiePageMargin {
        NessieSearchField(query.search, view::search, placeholder = session.deep("triage.search"))
        // On one line, so that the first findings are on the first screen.
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            NessieSelect(
                session.deep("findings.severity"), value = query.severity, onChange = view::severity,
                options = listOf(NessieOption("", session.deep("triage.allSeverities"))) +
                    SEVERITIES.map { NessieOption(it, session.deep("severity.$it")) },
                modifier = Modifier.weight(1f),
            )
            NessieSelect(
                session.deep("triage.groupBy"), value = query.by, onChange = view::groupBy,
                options = LIST_GROUPS.map { NessieOption(it, session.deep("triage.groupedBy.$it")) },
                modifier = Modifier.weight(1f),
            )
        }
        if (picture.tracks.size > 1) {
            NessieSelect(
                session.deep("reports.track"), value = query.track, onChange = view::track,
                options = listOf(NessieOption("", session.deep("reports.allTracks"))) +
                    picture.tracks.map { NessieOption(it, session.deep("tracks.$it.label")) },
            )
        }
    }
}

@Composable
private fun NothingListed(session: PageSession, picture: FindingsPicture) {
    if (picture.query.filtering || picture.list == "all") {
        NessieEmptyState(session.deep("triage.noneMatch"), icon = NessieIconName.Search)
    } else {
        NessieEmptyState(
            session.deep("triage.empty.${picture.list}.title"),
            message = session.deep("triage.empty.${picture.list}.text"), icon = NessieIconName.ShieldCheck,
        )
    }
}

@Composable
private fun SelectionLinks(session: PageSession, view: ReviewView, picture: FindingsPicture) {
    NessieButtonRow {
        if (view.selecting) {
            NessieLink(session.copy("Select all"), onClick = { view.tick(picture.shown.map { it.id }, true) })
            NessieLink(session.copy("Done"), onClick = view::finishSelecting)
        } else {
            NessieLink(session.copy("Select"), onClick = view::select)
        }
    }
}

/** What became of a finding, or nothing while it is in the list of those to decide. */
private fun PageSession.decisionLine(finding: FindingSummary, list: String): String? = when {
    finding.ticketKey != null -> projDetails(finding.ticketKey, deep("ticket.${finding.ticketProgress}"))
    finding.decision == "ignored" -> ignoredLine(finding.ignoredBy, finding.ignoredAt)
    list == "new" -> null
    else -> deep("findings.ticketPending")
}

internal fun PageSession.ignoredLine(by: String, at: String): String =
    if (by.isEmpty()) deep("findings.ignoredOn", "date" to copy.date(at))
    else deep("findings.ignoredBy", "name" to by, "date" to copy.date(at))

@Composable
private fun FindingRow(
    session: PageSession, view: ReviewView, picture: FindingsPicture, finding: FindingSummary,
    openFinding: (String) -> Unit,
) {
    val severity = session.deep("severity.${finding.severity}")
    // "Needs your review" says it by itself; the other two are said of something.
    val confidence = session.deep("confidence.${finding.confidence}").let {
        if (finding.confidence == "unchecked") it else session.deep("findings.confidenceValue", "confidence" to it)
    }
    if (view.selecting && picture.selectable) {
        val ticked = finding.id in view.ticked
        NessieChoiceRow(
            finding.title, isSelected = ticked, onClick = { view.tick(listOf(finding.id), !ticked) },
            detail = projDetails(severity, finding.where, confidence), kind = NessieChoiceKind.Multiple,
        )
        return
    }
    NessieListRow(
        finding.title,
        subtitle = projDetails(finding.where, confidence),
        meta = session.decisionLine(finding, picture.list),
        leading = NessieRowLeading.Dot(deepSeverityTone(finding.severity)),
        accessory = NessieRowAccessory.Pill(severity, deepSeverityTone(finding.severity)),
        onClick = { openFinding(finding.id) },
    )
}

/** A group with its count and its worst severity; a tap opens it in place. */
@Composable
private fun GroupRow(
    session: PageSession, view: ReviewView, picture: FindingsPicture, group: FindingGroup,
) {
    val name = groupName(group, session.reviewWords, picture.tracks.size > 1)
    val counts = severityCounts(group.findings)
    // Groups of one severity each would only say it twice.
    val severities = if (group.by == "severity") "" else projDetails(
        *counts.map { (severity, count) ->
            session.deep("projects.openCount", "count" to count, "severity" to session.deep("severity.$severity"))
        }.toTypedArray(),
    )
    val worst = deepSeverityTone(counts.firstOrNull()?.first.orEmpty())
    if (!view.selecting || !picture.selectable) {
        NessieListRow(
            name, subtitle = severities.ifEmpty { null }, leading = NessieRowLeading.Dot(worst),
            accessory = NessieRowAccessory.Value(group.findings.size.toString()),
            onClick = { view.openGroup(group.key) },
        )
        return
    }
    val ticked = group.findings.count { it.id in view.ticked }
    val all = ticked == group.findings.size
    NessieRowLayout(
        leading = {
            NessiePressable(
                onClick = { view.tick(group.findings.map { it.id }, !all) },
                modifier = Modifier.size(NessieSize.touchTarget), role = Role.Checkbox, label = name,
                isSelected = all, contentAlignment = Alignment.Center,
            ) {
                NessieSelectionMark(NessieChoiceKind.Multiple, isOn = all, isMixed = !all && ticked > 0)
            }
        },
        trailing = {
            NessieIconButton(
                NessieIconName.ChevronRight, session.copy("Open"), onClick = { view.openGroup(group.key) },
            )
        },
    ) {
        NessieText(name)
        NessieText(
            projDetails(group.findings.size.toString(), severities),
            role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
        )
    }
}

/** How many there are to decide, or are ticked, and what can be done with them. */
@Composable
internal fun DecisionBar(
    session: PageSession, view: ReviewView, picture: FindingsPicture, busy: Boolean,
    createTickets: (List<FindingSummary>) -> Unit, ignore: (List<FindingSummary>, Boolean) -> Unit,
) {
    val selected = picture.selected(view.ticked)
    // With nothing ticked, the one thing offered is a ticket for everything still to decide.
    val acting = picture.acting(view.ticked)
    NessieBottomBar {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            NessieText(
                if (selected.isEmpty()) session.projCount("deepTest.triage.undecided", acting.size)
                else session.copy("%lld selected", selected.size),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
            if (view.selecting && selected.isEmpty()) {
                NessieText(
                    session.deep("triage.hint"), role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle,
                )
            }
            NessieButtonRow {
                if (selected.isNotEmpty()) {
                    NessieButton(
                        session.deep("triage.clear"), onClick = { view.tick(view.ticked.toList(), false) },
                        variant = NessieButtonVariant.Plain, enabled = !busy,
                    )
                    NessieButton(
                        session.deep(if (picture.list == "new") "triage.ignore" else "triage.restore"),
                        onClick = { ignore(selected, picture.list == "new") }, enabled = !busy,
                    )
                }
                // Quiet until something is ticked: most people want tickets for some of it, not for all.
                val all = selected.isEmpty()
                NessieButton(
                    session.projCount("deepTest.triage.${if (all) "createAll" else "createSelected"}", acting.size),
                    onClick = { createTickets(acting) }, enabled = !busy,
                    variant = if (all) NessieButtonVariant.Secondary else NessieButtonVariant.Primary,
                )
            }
        }
    }
}
