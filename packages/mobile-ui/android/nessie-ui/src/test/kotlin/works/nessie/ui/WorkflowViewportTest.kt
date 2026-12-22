package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import org.junit.Assert.assertEquals
import org.junit.Test

class WorkflowViewportTest {
    @Test
    fun zoomKeepsThePointBetweenTheFingersStationary() {
        val camera = WorkflowViewport(0.5f, Offset(14f, 23f))
        val screen = Offset(28f, 36f)
        assertEquals(Offset(28f, 26f), camera.world(screen))
        assertEquals(2f, camera.scaled(4f, screen).zoom, 0f)
        assertEquals(0.2f, camera.scaled(0f, screen).zoom, 0f)
        assertEquals(screen, camera.scaled(1f, screen).screen(camera.world(screen)))
    }

    @Test
    fun fitIncludesBranchesAndNegativeCoordinates() {
        val node = NessieWorkflowNode("sort", Offset(-304f, -80f), "Sort", ports = listOf("Left", "Right"))
        val size = Offset(400f, 300f)
        val fit = WorkflowViewport.fit(listOf(node), size)
        assertEquals(1f, WorkflowViewport.fit(emptyList(), size).zoom, 0f)
        assertEquals(1f, fit.zoom, 0f)
        assertEquals(size / 2f, fit.screen(node.position + Offset(NessieSize.workflowWidth.value, node.height) / 2f))
        assertEquals(NessieSize.workflowPort.value, node.anchor(1).y - node.anchor(0).y, 0f)
        assertEquals(0.2f, WorkflowViewport.fit(listOf(node), Offset(80f, 60f)).zoom, 0f)
    }
}
