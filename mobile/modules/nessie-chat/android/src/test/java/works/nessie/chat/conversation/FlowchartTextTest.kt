package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import works.nessie.ui.NessieDiagramDirection
import works.nessie.ui.NessieDiagramLine
import works.nessie.ui.NessieDiagramShape
import works.nessie.ui.NessieDiagramTip

class FlowchartTextTest {
    @Test fun readsShapesGroupsLineKindsAndChains() {
        val chart = parseFlowchart(
            """
            ---
            title: Not a node
            ---
            %%{init: {"theme": "dark"}}%%
            graph LR; A([Start]) --> B{"Ready?<br/>Really; sure"}
              B -->|ano| C[(Store)] & D[[Sub]]
              B -- ne --> E((Stop)):::warn
              C -.-> D ==> E
              A-B.c <--> d@{ shape: hex, label: "Six" }
              subgraph one [First #quot;group#quot;]
                direction TB
                C
                subgraph Second
                  E --- g[/lean/]
                end
              end
              one -. later .-> A
              style A fill:#fff
            """.trimIndent(),
        )!!
        assertEquals(NessieDiagramDirection.Rightward, chart.direction)
        assertEquals(listOf("A", "B", "C", "D", "E", "A-B.c", "d", "g"), chart.nodes.map { it.id })
        assertEquals(
            listOf(NessieDiagramShape.Stadium, NessieDiagramShape.Diamond, NessieDiagramShape.Cylinder,
                NessieDiagramShape.Subroutine, NessieDiagramShape.Circle, NessieDiagramShape.Rectangle,
                NessieDiagramShape.Hexagon, NessieDiagramShape.LeanRight),
            chart.nodes.map { it.shape },
        )
        assertEquals("Ready?\nReally; sure", chart.nodes[1].title)
        val solid = NessieDiagramLine.Solid
        assertEquals(
            listOf(solid, solid, solid, solid, NessieDiagramLine.Dotted, NessieDiagramLine.Thick, solid, solid,
                NessieDiagramLine.Dotted),
            chart.links.map { it.line },
        )
        assertEquals(listOf("", "ano", "ano", "ne", "", "", "", "", "later"), chart.links.map { it.label })
        assertEquals(NessieDiagramTip.Arrow, chart.links[6].tail)
        assertEquals(NessieDiagramTip.None, chart.links[7].head)
        assertEquals(listOf("First \"group\"", "Second"), chart.groups.map { it.title })
        assertEquals(listOf(null, "one"), chart.groups.map { it.parent })
        assertEquals(NessieDiagramDirection.Downward, chart.groups.first().direction)
        assertEquals(listOf(null, null, "one", null, "Second", null, null, "Second"), chart.nodes.map { it.group })
    }

    @Test fun anythingElseStaysSource() {
        for (source in listOf("sequenceDiagram\nA->>B: hi", "pie\n\"a\": 1", "flowchart TD", "graph TD\nA -->",
            "graph TD\nsubgraph x\nA", "graph TD\nA[open", "")) assertNull(source, parseFlowchart(source))
    }

    @Test fun aSavedWorkflowFollowsTheDesignerOrItsOrder() {
        val first = JSONObject("""{"id":"a","input":{"workflowDesigner":{"outgoingNodeIds":["c","gone"]}}}""")
        val steps = listOf(first, JSONObject("""{"id":"b"}"""), JSONObject("""{"id":"c"}"""))
        assertEquals(listOf("a" to "c"), workflowArrows(listOf("t"), steps).map { it.source to it.target })
        val plain = steps.drop(1)
        assertEquals(listOf("t" to "b", "b" to "c"), workflowArrows(listOf("t"), plain).map { it.source to it.target })
    }
}
