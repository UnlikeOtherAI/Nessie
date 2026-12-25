package works.nessie.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import works.nessie.ui.*

/**
 * A typed setting that saves as the person stops typing: a value that does not pass is held with its
 * rule under the box.
 */
@Composable
internal fun AccountsSetting(
    title: String, value: String, save: (String) -> Unit, help: String? = null, placeholder: String = title,
    limit: Int = 2000, rule: String? = null, multiline: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Text, valid: (String) -> Boolean = { true },
) {
    var draft by remember(value) { mutableStateOf(value) }
    val current by rememberUpdatedState(save)
    val passes by rememberUpdatedState(valid)
    fun commit() {
        if (draft != value && passes(draft)) current(draft)
    }
    LaunchedEffect(draft) {
        delay(1_000)
        commit()
    }
    // A page left within that second still keeps what was typed.
    val leaving by rememberUpdatedState(::commit)
    DisposableEffect(Unit) { onDispose { leaving() } }
    AccountsField(title, draft, { draft = it.take(limit) }, help = help, placeholder = placeholder,
        error = rule.takeIf { draft != value && !valid(draft) }, multiline = multiline, keyboard = keyboard)
}

/** A button that copies, and says it has. */
@Composable
internal fun AccountsCopy(title: String, done: String, value: String) {
    val context = LocalContext.current
    var copied by remember(value) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (!copied) return@LaunchedEffect
        delay(2_000)
        copied = false
    }
    PageButton(if (copied) done else title) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText(title, value))
        copied = true
    }
}
