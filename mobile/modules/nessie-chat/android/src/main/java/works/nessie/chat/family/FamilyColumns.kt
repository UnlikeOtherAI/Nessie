package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import works.nessie.ui.*

private const val WIDE_DP = 700

/** A tablet: what stacks on a phone, such as the family's cards, sits side by side and uses the whole width. */
@Composable
internal fun wideScreen(): Boolean = LocalConfiguration.current.screenWidthDp >= WIDE_DP

@Composable
internal fun familyScreenWidth(): NessieScreenWidth =
    if (wideScreen()) NessieScreenWidth.Full else NessieScreenWidth.Readable

/** The two columns of a wide screen; on a phone they stack, the left one first. */
@Composable
internal fun FamilyColumns(left: @Composable () -> Unit, right: @Composable () -> Unit) {
    if (wideScreen()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) { left() }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) { right() }
        }
    } else {
        left()
        right()
    }
}

/** Cards of one kind: two across on a tablet, one under the other on a phone. */
@Composable
internal fun <T> FamilyCardGrid(items: List<T>, card: @Composable (T) -> Unit) {
    if (wideScreen()) {
        items.chunked(2).forEach { row ->
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                row.forEach { Column(Modifier.weight(1f)) { card(it) } }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    } else {
        items.forEach { card(it) }
    }
}
