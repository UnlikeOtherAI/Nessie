package works.nessie.chat

import android.view.ViewTreeObserver
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import kotlinx.coroutines.flow.first

/** An automatic redirect can be requested during composition, before the host accepts events. */
@Composable
internal fun PageRedirect(session: PageSession, address: String) {
    val visible = rememberUpdatedState(LocalPagePresented.current)
    LaunchedEffect(session.route.owner, address) {
        snapshotFlow { visible.value }.first { it }
        session.open(address)
    }
}

/** A retained destination, covered sheet, or background activity isn't a reader. */
@Composable
internal fun pageCanAcknowledge(): Boolean {
    val view = LocalView.current
    var foreground by remember(view) { mutableStateOf(false) }
    DisposableEffect(view) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        fun update(focused: Boolean) {
            foreground = focused && lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true
        }
        val observer = LifecycleEventObserver { _, _ -> update(view.hasWindowFocus()) }
        val focus = ViewTreeObserver.OnWindowFocusChangeListener { update(it) }
        val tree = view.viewTreeObserver
        tree.addOnWindowFocusChangeListener(focus)
        lifecycle?.addObserver(observer)
        update(view.hasWindowFocus())
        onDispose {
            lifecycle?.removeObserver(observer)
            if (tree.isAlive) tree.removeOnWindowFocusChangeListener(focus)
        }
    }
    return LocalPagePresented.current && foreground
}
