package works.nessie.chat

import java.text.Collator
import org.json.JSONObject

/*
 * Deciding about what a review found: which findings are on screen, how they are put into groups, and what
 * an import of them would call its epics. The web's `deep-test-triage.ts`, with no screen in it.
 */

internal val SEVERITIES = listOf("critical", "high", "medium", "low")
internal val REVIEW_TRACKS = listOf("security", "decepticon", "architecture")

/** A list for each decision and one of everything; what still needs one comes first. */
internal val FINDING_LISTS = listOf("new", "ticket", "ignored", "all")
internal val LIST_GROUPS = listOf("none", "severity", "rule", "area")
internal val EPIC_GROUPS = listOf("severity", "rule", "area", "review", "none")

/** Below this many there is nothing to search, filter or group. */
private const val FILTERS_FROM = 8

internal data class FindingSummary(
    val id: String,
    val severity: String,
    val title: String = "",
    val confidence: String = "",
    val decision: String = "new",
    val where: String = "",
    val area: String? = null,
    val ruleKey: String? = null,
    val ruleTitle: String? = null,
    val track: String? = null,
    val ticketKey: String? = null,
    val ticketProgress: String = "",
    val ignoredAt: String = "",
    val ignoredBy: String = "",
) {
    companion object {
        fun of(finding: JSONObject): FindingSummary {
            val rule = finding.optJSONObject("rule")
            val ticket = finding.optJSONObject("ticket")
            val ignored = finding.optJSONObject("ignored")
            return FindingSummary(
                id = finding.id, severity = finding.text("severity"), title = finding.text("title"),
                confidence = finding.text("confidence"), decision = finding.text("decision"),
                where = finding.text("where"), area = finding.text("area").ifEmpty { null },
                ruleKey = rule?.text("key"), ruleTitle = rule?.text("title"),
                track = finding.text("track").ifEmpty { null }, ticketKey = ticket?.text("key"),
                ticketProgress = ticket?.text("progress").orEmpty(), ignoredAt = ignored?.text("at").orEmpty(),
                ignoredBy = ignored?.text("by").orEmpty(),
            )
        }
    }
}

/** What the findings tab has been asked to show; an empty value asks for nothing. */
internal data class FindingsQuery(
    val list: String = "",
    val severity: String = "",
    val track: String = "",
    val by: String = "none",
    val group: String = "",
    val search: String = "",
) {
    val filtering get() = search.isNotEmpty() || severity.isNotEmpty() || track.isNotEmpty()
}

internal data class FindingGroup(val by: String, val key: String, val findings: List<FindingSummary>) {
    /** One of its findings, which says what the group is called. */
    val sample get() = findings.first()
}

/** Worst first; within a severity, one rule's findings stay together. */
private fun byUrgency(): Comparator<FindingSummary> {
    val words = Collator.getInstance()
    return compareBy<FindingSummary> { SEVERITIES.indexOf(it.severity) }
        .thenComparator { left, right -> words.compare(left.ruleTitle.orEmpty(), right.ruleTitle.orEmpty()) }
        .thenComparator { left, right -> words.compare(left.where, right.where) }
}

/** The findings one list shows, worst first. */
internal fun findingsShown(
    findings: List<FindingSummary>, list: String, query: FindingsQuery,
): List<FindingSummary> {
    val search = query.search.trim().lowercase()
    return findings.filter { finding ->
        (list == "all" || finding.decision == list) &&
            (query.severity.isEmpty() || finding.severity == query.severity) &&
            (query.track.isEmpty() || finding.track == query.track) &&
            (search.isEmpty() || listOfNotNull(finding.title, finding.where, finding.ruleTitle, finding.ticketKey)
                .any { it.lowercase().contains(search) })
    }.sortedWith(byUrgency())
}

/** Each track has its own groups: a high security finding is not in the architecture's epic. */
internal fun groupKey(finding: FindingSummary, by: String): String {
    val value = when (by) {
        "severity" -> finding.severity
        "rule" -> finding.ruleKey.orEmpty()
        "area" -> finding.area.orEmpty()
        else -> ""
    }
    return "${finding.track.orEmpty()}|$by|${value.take(300)}"
}

/** The groups of these findings: by severity in its own order, otherwise the largest first. */
internal fun findingGroups(findings: List<FindingSummary>, by: String): List<FindingGroup> {
    if (by == "none") return emptyList()
    val groups = findings.groupBy { groupKey(it, by) }.map { (key, members) -> FindingGroup(by, key, members) }
    if (by == "severity") return groups.sortedBy { SEVERITIES.indexOf(it.sample.severity) }
    val words = Collator.getInstance()
    return groups.sortedWith(
        compareByDescending<FindingGroup> { it.findings.size }
            .thenComparator { left, right -> words.compare(left.key, right.key) },
    )
}

/** How many of these there are at each severity, worst first, without the ones there are none of. */
internal fun severityCounts(findings: List<FindingSummary>): List<Pair<String, Int>> =
    SEVERITIES.map { severity -> severity to findings.count { it.severity == severity } }.filter { it.second > 0 }

/** What the findings tab draws for a query: the list, its rows or its groups, and what may be ticked. */
internal class FindingsPicture(
    private val findings: List<FindingSummary>, canDecide: Boolean, val query: FindingsQuery,
) {
    val list = query.list.ifEmpty { if (canDecide && count("new") > 0) "new" else "all" }
    val lists = FINDING_LISTS.filter { it == "new" || it == "all" || it == list || count(it) > 0 }
    private val filtered = findingsShown(findings, list, query)
    private val everyGroup = findingGroups(filtered, query.by)

    /** The group the reader opened. */
    val open = everyGroup.firstOrNull { it.key == query.group }
    val grouped = query.by != "none" && open == null
    val groups = if (grouped) everyGroup else emptyList()

    /** Everything the filters leave, or the open group's share of it. */
    val shown = open?.findings ?: filtered
    val tracks = REVIEW_TRACKS.filter { kind -> findings.any { it.track == kind } }
    val selectable = canDecide && (list == "new" || list == "ignored")
    val toolbar = count(list) >= FILTERS_FROM || query.filtering || query.by != "none"

    fun count(list: String): Int = if (list == "all") findings.size else findings.count { it.decision == list }

    /** A finding that has since been given a ticket, or that another list shows, does not count as ticked. */
    fun selected(ticked: Set<String>): List<FindingSummary> =
        if (selectable) findings.filter { it.decision == list && it.id in ticked } else emptyList()

    /** What the decision bar acts on: what is ticked, or everything still to decide. */
    fun acting(ticked: Set<String>): List<FindingSummary> =
        selected(ticked).ifEmpty { if (selectable && list == "new") shown else emptyList() }
}

/** The review's words, so the names below can be checked without a screen. */
internal typealias ReviewWords = (String, Array<out Pair<String, Any?>>) -> String

private fun ReviewWords.say(key: String, vararg values: Pair<String, Any?>): String = this(key, values)

/** What a group of findings is called; with its track where a page shows several. */
internal fun groupName(group: FindingGroup, words: ReviewWords, withTrack: Boolean = false): String {
    val sample = group.sample
    val name = when (group.by) {
        "area" -> sample.area ?: words.say("triage.noArea")
        "rule" -> sample.ruleTitle ?: words.say("triage.noRule")
        "severity" -> words.say("severity.${sample.severity}")
        else -> words.say("triage.by.review")
    }
    val track = sample.track
    if (!withTrack || track == null) return name
    return words.say("triage.trackGroup", "group" to name, "track" to words.say("tracks.$track.label"))
}

/** The epic an import makes for a group, as the board will name it. */
internal fun epicTitle(group: FindingGroup, words: ReviewWords): String {
    val title = if (group.by != "review") groupName(group, words, withTrack = true) else {
        val track = group.sample.track?.let { words.say("tracks.$it.label") } ?: words.say("title")
        words.say("import.reviewEpic", "track" to track)
    }
    return title.take(200)
}
