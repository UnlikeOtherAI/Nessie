package works.nessie.ui

import androidx.compose.ui.graphics.vector.PathParser
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkTest {
    @Test
    fun everyLayerOfEveryMarkIsReadAsAPath() {
        for (name in NessieMarkName.entries) {
            assertTrue(name.name, name.layers.isNotEmpty())
            for (layer in name.layers) {
                assertTrue(name.name, PathParser().parsePathString(layer.path).toNodes().isNotEmpty())
                assertTrue(name.name, layer.fill != null || layer.stroke != null)
            }
        }
    }
}
