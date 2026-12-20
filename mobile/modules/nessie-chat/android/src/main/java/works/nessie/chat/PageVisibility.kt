package works.nessie.chat

import android.view.ViewTreeObserver
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import kotlinx.coroutines.delay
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

/** Revalidate on return without treating a picker or dialog as a new launch.
 * A slow write or read holds at most one pending refresh. */
@Composable
internal fun RefreshVisiblePage(
    session: PageSession, busy: Boolean, interval: Long? = null, refresh: () -> Unit,
) {
    val view = LocalView.current
    val presented = LocalPagePresented.current
    var resumed by remember(view) { mutableStateOf(false) }
    val blocked by rememberUpdatedState(busy)
    val reload by rememberUpdatedState(refresh)
    var appeared by remember(session.route.owner) { mutableStateOf(false) }
    DisposableEffect(view) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { _, _ ->
            resumed = lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == true
        }
        lifecycle?.addObserver(observer)
        onDispose { lifecycle?.removeObserver(observer) }
    }
    LaunchedEffect(session.route.owner, presented, resumed, interval) {
        if (!presented || !resumed) return@LaunchedEffect
        val returning = appeared
        appeared = true
        if (!returning) delay(interval ?: return@LaunchedEffect)
        while (session.active()) {
            snapshotFlow { blocked }.first { !it }
            if (session.active()) reload()
            delay(interval ?: break)
        }
    }
}

/** An editor inside a page owns the current user interaction until dismissal. */
@Composable
internal fun HoldLaunchPush(session: PageSession, editing: Boolean) {
    if (!editing || LocalPagePalette.current["restoring"] != "true") return
    DisposableEffect(session.route.owner) {
        session.emit("defer-push", "true")
        onDispose { session.emit("defer-push", "false") }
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
