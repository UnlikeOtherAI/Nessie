package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.NessieSwitchRow

/** A setting's switch: it moves as soon as it is pressed and moves back when the server refuses ([refused]). */
@Composable
internal fun ClientsSwitchRow(
    title: String, value: Boolean, onChange: (Boolean) -> Unit, refused: String?, detail: String? = null,
    accepting: Boolean = true, isBusy: Boolean = false, lockedReason: String? = null,
) {
    var pressed by remember(value) { mutableStateOf<Boolean?>(null) }
    LaunchedEffect(refused) { if (refused != null) pressed = null }
    NessieSwitchRow(title, pressed ?: value, { wanted ->
        if (accepting && !isBusy) {
            pressed = wanted
            onChange(wanted)
        }
    }, detail = detail, isBusy = isBusy, lockedReason = lockedReason)
}
