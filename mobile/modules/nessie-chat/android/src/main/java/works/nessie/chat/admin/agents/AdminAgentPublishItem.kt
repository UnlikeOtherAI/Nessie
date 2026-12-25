package works.nessie.chat

import org.json.JSONObject
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieTone

/** How the parts of a version being published are sorted, named and marked. */
internal object AdminAgentPublishItem {
    enum class Group(val kinds: Set<String>) {
        Listing(setOf("listing")), Instructions(setOf("identity", "working_rules")), Documents(setOf("document")),
        Learned(setOf("memory")), Checklists(setOf("checklist")), Schedules(setOf("schedule"));

        fun title(session: AdminSession): String = when (this) {
            Listing -> session.adminText("agentStore.publish.groupListing")
            Instructions -> session.adminText("agentStore.publish.groupInstructions")
            Documents -> session.adminText("agentStore.publish.groupDocuments")
            Learned -> session.adminText("agentStore.publish.groupLearned")
            Checklists -> session.adminText("agentStore.publish.groupChecklists")
            Schedules -> session.adminText("agentStore.publish.groupSchedules")
        }
    }

    /** What a part asks of its publisher, the most pressing first. */
    enum class Mark(val icon: NessieIconName, val tone: NessieTone) {
        Fix(NessieIconName.CircleAlert, NessieTone.Danger),
        Unprepared(NessieIconName.CircleAlert, NessieTone.Danger),
        Decide(NessieIconName.CircleHelp, NessieTone.Warning),
        Busy(NessieIconName.Clock, NessieTone.Neutral),
        Clean(NessieIconName.CheckCircle, NessieTone.Success),
        Excluded(NessieIconName.Minus, NessieTone.Neutral);

        fun label(session: AdminSession): String = when (this) {
            Fix -> session.adminText("agentStore.publish.markFix")
            Unprepared -> session.adminText("agentStore.publish.markUnprepared")
            Decide -> session.adminText("agentStore.publish.markDecide")
            Busy -> session.adminText("agentStore.publish.markBusy")
            Clean -> session.adminText("agentStore.publish.markClean")
            Excluded -> session.adminText("agentStore.publish.markExcluded")
        }
    }

    fun editable(version: JSONObject): Boolean = version.text("status") in setOf("draft", "changes_requested")

    /** Whether the server is still working on this part. */
    fun busy(item: JSONObject): Boolean = item.text("state") in setOf("pending", "checking")

    fun title(session: AdminSession, item: JSONObject): String =
        if (item.text("kind") == "listing") session.adminText("agentStore.publish.listingItemTitle")
        else item.text("title")

    fun mark(item: JSONObject): Mark {
        val findings = item.rows("findings")
        return when {
            !item.optBoolean("included") -> Mark.Excluded
            busy(item) -> Mark.Busy
            item.text("state") == "unprepared" -> Mark.Unprepared
            findings.any { it.text("requirement") == "fix" } -> Mark.Fix
            findings.any { it.text("requirement") == "decide" && !it.agentHolds("decision") } -> Mark.Decide
            else -> Mark.Clean
        }
    }

    fun ordered(items: List<JSONObject>): List<JSONObject> =
        items.sortedWith(compareBy({ mark(it).ordinal }, { it.agentWhole("position") }))

    /** How many names, numbers and links were taken out. */
    fun removed(value: JSONObject): Int {
        val counts = value.obj("removed")
        return listOf("people", "organisations", "links", "numbers", "other").sumOf { counts.agentWhole(it) }
    }

    /** Changes whenever the part has to be read again. */
    fun revision(item: JSONObject): String {
        val facts = listOf(
            item.text("state"), if (item.optBoolean("included")) "in" else "out",
            if (item.optBoolean("edited")) "edited" else "prepared",
        )
        val findings = item.rows("findings").map { it.id + if (it.agentHolds("decision")) ":kept" else "" }
        return (facts + findings).joinToString("|")
    }

    /** The findings with those that hold the publishing back first. */
    fun findings(detail: JSONObject): List<JSONObject> {
        val order = mapOf("fix" to 0, "decide" to 1, "note" to 2)
        return detail.rows("findings")
            .sortedWith(compareBy({ order[it.text("requirement")] ?: 2 }, { it.agentWhole("start") }))
    }

    /** A finding with a little of the text around it. The server counts in UTF-16, as Kotlin does. */
    fun passage(text: String, finding: JSONObject): String {
        var from = (finding.agentWhole("start") - AROUND).coerceIn(0, text.length)
        var to = (finding.agentWhole("end") + AROUND).coerceIn(from, text.length)
        if (to == from) return ""
        if (from > 0 && text[from].isLowSurrogate()) from--
        if (to < text.length && text[to].isLowSurrogate()) to++
        return (if (from > 0) "…" else "") + text.substring(from, to) + if (to < text.length) "…" else ""
    }

    /**
     * What the agent held against what will be published, line by line. Very long texts are shown one after the other.
     */
    fun changes(before: String, after: String): List<JSONObject> {
        val old = split(before)
        val new = split(after)
        if (old.size.toLong() * new.size > MOST_CELLS) {
            return old.map { line("removed", it) } + new.map { line("added", it) }
        }
        val width = new.size + 1
        val lengths = IntArray((old.size + 1) * width)
        for (row in old.indices.reversed()) {
            for (column in new.indices.reversed()) {
                lengths[row * width + column] =
                    if (old[row] == new[column]) lengths[(row + 1) * width + column + 1] + 1
                    else maxOf(lengths[(row + 1) * width + column], lengths[row * width + column + 1])
            }
        }
        val lines = mutableListOf<JSONObject>()
        var row = 0
        var column = 0
        while (row < old.size && column < new.size) {
            when {
                old[row] == new[column] -> {
                    lines += line("same", old[row])
                    row++
                    column++
                }
                lengths[(row + 1) * width + column] >= lengths[row * width + column + 1] ->
                    lines += line("removed", old[row++])
                else -> lines += line("added", new[column++])
            }
        }
        return lines + old.drop(row).map { line("removed", it) } + new.drop(column).map { line("added", it) }
    }

    private fun line(kind: String, text: String): JSONObject = JSONObject().put("kind", kind).put("text", text)

    private fun split(text: String): List<String> = text.replace("\r\n", "\n").replace('\r', '\n').split('\n')

    private const val AROUND = 80
    private const val MOST_CELLS = 4_000_000L
}
