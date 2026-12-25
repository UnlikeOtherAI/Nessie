package works.nessie.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** One thing a screen reader stops at: words, a heading, a picture, or something that can be pressed. */
internal data class DrawnSpot(
    val frame: Rect, val label: String, val level: Int? = null, val role: DrawnRole? = null,
    val action: String? = null,
) {
    companion object {
        /** Everything to stop at, in reading order: what lies over the page comes first. */
        fun read(scene: DrawnScene): List<DrawnSpot> {
            val spots = mutableListOf<DrawnSpot>()
            scene.layers.asReversed().forEach { look(it, null, pressed = false, spots) }
            look(scene.root, null, pressed = false, spots)
            return spots.filter { it.label.isNotEmpty() && it.frame.width > 0 && it.frame.height > 0 }
        }

        private fun look(place: DrawnPlace, outer: Int?, pressed: Boolean, spots: MutableList<DrawnSpot>) {
            val box = place.box
            if (box.silent) return
            val level = box.level ?: outer
            if (box.action != null) {
                spots += DrawnSpot(place.frame, box.spoken, level, box.role ?: DrawnRole.Button, box.action)
            }
            val spoken = pressed || box.action != null
            if (box.runs != null) {
                if (!spoken) spots += DrawnSpot(place.frame, box.spoken, level, box.role)
                val inside = place.frame.inside(place.chrome(place.frame.width)).topLeft
                place.lines?.links().orEmpty().distinctBy { it.action to it.words }.forEach { link ->
                    spots += DrawnSpot(
                        link.frame.translate(inside), link.words, role = DrawnRole.Link, action = link.action)
                }
            } else if (!spoken && box.role == DrawnRole.Image) {
                spots += DrawnSpot(place.frame, box.label.orEmpty(), role = DrawnRole.Image)
            }
            place.children.forEach { look(it, level, spoken, spots) }
        }
    }
}

/** Clear places over a drawn page that TalkBack reads and presses. */
@Composable
internal fun BoxScope.DrawnSpots(spots: List<DrawnSpot>, view: WorkflowViewport, onAction: ((String) -> Unit)?) {
    spots.forEach { spot ->
        val place = view.screen(spot.frame.topLeft)
        val size = spot.frame.size * view.zoom
        Box(Modifier.align(AbsoluteAlignment.TopLeft).absoluteOffset(place.x.dp, place.y.dp)
            .size(size.width.dp, size.height.dp).semantics {
                contentDescription = spot.label
                if (spot.role == DrawnRole.Image) role = Role.Image
                if (spot.level != null) heading()
                if (spot.action != null && onAction != null) {
                    role = Role.Button
                    onClick {
                        onAction(spot.action)
                        true
                    }
                }
            })
    }
}
