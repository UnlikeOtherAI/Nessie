package works.nessie.chat

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ReviewTriageTest {
    private val findings = listOf(
        FindingSummary(
            "a", "medium", title = "Retries are missing", where = "src/queue/send.ts:4", area = "src/queue",
            ruleKey = "retry", ruleTitle = "Work is retried", track = "architecture",
        ),
        FindingSummary(
            "b", "high", title = "Prices live twice", where = "src/orders/price.ts:9", area = "src/orders",
            ruleKey = "one-home", ruleTitle = "One home", track = "architecture",
        ),
        FindingSummary(
            "c", "medium", title = "Totals live twice", where = "src/orders/total.ts:2", area = "src/orders",
            ruleKey = "one-home", ruleTitle = "One home", track = "architecture",
        ),
        FindingSummary(
            "d", "low", title = "Screens read storage", where = "src/screens/list.ts:1", decision = "ticket",
            track = "architecture", ticketKey = "PRESS-12",
        ),
    )
    private val words: ReviewWords = { key, values ->
        if (values.isEmpty()) key else key + values.joinToString(",", "(", ")") { "${it.first}=${it.second}" }
    }

    @Test fun whatStillNeedsADecisionComesFirstAndOnlyThatCanBeTicked() {
        val open = FindingsPicture(findings, canDecide = true, FindingsQuery())
        assertEquals("new", open.list)
        assertEquals(listOf("b", "c", "a"), open.shown.map { it.id })
        assertEquals(listOf("new", "ticket", "all"), open.lists)
        assertEquals(listOf("a"), open.selected(setOf("a", "d")).map { it.id })
        assertEquals(listOf("a"), open.acting(setOf("a")).map { it.id })
        assertEquals(3, open.acting(emptySet()).size)

        val reader = FindingsPicture(findings, canDecide = false, FindingsQuery())
        assertEquals("all", reader.list)
        assertFalse(reader.selectable)
        assertTrue(reader.acting(setOf("a")).isEmpty())
    }

    @Test fun searchSeverityAndAnOpenGroupNarrowTheList() {
        fun shown(query: FindingsQuery) = FindingsPicture(findings, true, query).shown.map { it.id }
        assertEquals(listOf("d"), shown(FindingsQuery(list = "all", search = " press-12 ")))
        assertEquals(listOf("b", "c"), shown(FindingsQuery(search = "one home")))
        assertEquals(listOf("c", "a"), shown(FindingsQuery(severity = "medium")))

        val grouped = FindingsPicture(findings, true, FindingsQuery(by = "rule"))
        assertEquals(listOf("architecture|rule|one-home", "architecture|rule|retry"), grouped.groups.map { it.key })
        val inside = FindingsPicture(findings, true, FindingsQuery(by = "rule", group = grouped.groups[0].key))
        assertFalse(inside.grouped)
        assertEquals(listOf("b", "c"), inside.shown.map { it.id })
    }

    @Test fun severityGroupsKeepTheirOrderAndEpicsSayTheirTrack() {
        val bySeverity = findingGroups(findings, "severity")
        assertEquals(listOf("high", "medium", "low"), bySeverity.map { it.sample.severity })
        assertEquals(
            "triage.trackGroup(group=severity.high,track=tracks.architecture.label)",
            epicTitle(bySeverity[0], words),
        )
        assertEquals("severity.high", groupName(bySeverity[0], words))
        assertEquals(
            "import.reviewEpic(track=tracks.architecture.label)",
            epicTitle(findingGroups(findings, "review").single(), words),
        )
        assertEquals("triage.noArea", groupName(findingGroups(listOf(FindingSummary("e", "low")), "area")[0], words))
        assertTrue(findingGroups(findings, "none").isEmpty())
    }

    @Test fun anImportRepeatsItsRequestUntilNothingRemains() = runBlocking {
        val answers = ArrayDeque(
            listOf(
                """{"tickets":[{},{}],"epics":[{"taskId":"one"}],"remaining":1,"boardPath":"/b"}""",
                """{"tickets":[{}],"epics":[{"taskId":"one"}],"remaining":0,"boardPath":"/b"}""",
            ),
        )
        val made = mutableListOf<Int>()
        val result = importFindings(
            listOf("a", "b", "c"), body = { JSONObject().put("findingIds", it) },
            post = { JSONObject(answers.removeFirst()) }, made = { made.add(it) },
        )
        assertEquals(ImportResult(tickets = 3, epics = 1, boardPath = "/b"), result)
        assertEquals(listOf(2, 3), made)

        val stuck = runCatching {
            importFindings(
                listOf("a"), body = { JSONObject().put("findingIds", it) },
                post = { JSONObject("""{"remaining":1}""") }, made = {},
            )
        }
        assertTrue(stuck.exceptionOrNull() is IllegalStateException)
    }

    @Test fun aRepositoryAddressNeverCarriesItsToken() {
        assertFalse(isAddress(RepositoryValue(address = "https://token@example.com/team/shop.git")))
        assertTrue(isAddress(RepositoryValue(address = "git@example.com:team/shop.git", host = "git")))
        assertTrue(isAddress(RepositoryValue(address = "print/shop")))
        assertFalse(isAddress(RepositoryValue(address = "print/shop", host = "git")))

        val saved = SavedRepository("github", "print/shop", "main", hasToken = true)
        assertTrue(RepositoryCheck(RepositoryValue("print/shop"), saved, security = true).complete)
        val moved = RepositoryCheck(RepositoryValue("print/other"), saved, security = true)
        assertTrue(moved.another)
        assertFalse(moved.complete)
    }
}
