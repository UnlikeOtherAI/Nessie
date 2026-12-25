package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TeamDiagramTextTest {
    @Test fun readsNodesAndBothArrows() {
        val diagram = parseTeamDiagram(
            "flowchart TD\n  %% note\n  a[\"Vedoucí: plánuje\"] -->|hledá| b[Rešerše];\n  a -.-> c",
        )!!
        assertEquals(listOf("Vedoucí: plánuje", "Rešerše", "c"), diagram.nodes.map { it.label })
        assertEquals(
            listOf(TeamDiagramLink("a", "b", "hledá", false), TeamDiagramLink("a", "c", "", true)),
            diagram.links,
        )
    }

    @Test fun aLaterMentionKeepsTheLabel() {
        val diagram = parseTeamDiagram("graph LR\na[Lead] --> b --> c\nb[Writer]")!!
        assertEquals(listOf("Lead", "Writer", "c"), diagram.nodes.map { it.label })
    }

    @Test fun anythingElseStaysSource() {
        assertNull(parseTeamDiagram("sequenceDiagram\nA->>B: hi"))
        assertNull(parseTeamDiagram("flowchart TD\n%%{init: {}}%%\na"))
        assertNull(parseTeamDiagram("flowchart TD\na((round))"))
        assertNull(parseTeamDiagram("flowchart TD\na[<b>x</b>]"))
        assertNull(parseTeamDiagram("flowchart TD\n"))
    }
}
