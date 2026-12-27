package works.nessie.chat

import android.view.ViewTreeObserver
import androidx.activity.compose.BackHandler
import java.util.concurrent.CopyOnWriteArrayList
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

/** Drop confidential reads when covered. Each resume gets a distinct key
 * even if Compose skipped the frame between pause and resume. */
@Composable
internal fun visibleReadKey(): Any? {
    if (!LocalPagePresented.current) return null
    val view = LocalView.current
    var key by remember(view) { mutableStateOf<Any?>(null) }
    DisposableEffect(view) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> key = Any()
                Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_DESTROY -> key = null
                else -> Unit
            }
        }
        lifecycle?.addObserver(observer)
        onDispose { lifecycle?.removeObserver(observer) }
    }
    return key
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
    if (!editing) return
    DisposableEffect(session.route.owner) {
        session.emit("defer-push", "true")
        onDispose { session.emit("defer-push", "false") }
    }
}

// ReactActivity sends hardware Back to JS before it can reach the Activity's
// Compose dispatcher. Only the presented owner can consume a local dismissal.
internal object PageBackActions {
    private class Entry(val owner: String, val handler: () -> Boolean)

    /** In the order they registered: two panes of one owner may each hold one, and the newest answers. */
    private val entries = CopyOnWriteArrayList<Entry>()

    fun register(owner: String, handler: () -> Boolean): () -> Unit {
        val entry = Entry(owner, handler)
        entries.add(entry)
        return { entries.remove(entry) }
    }

    fun consume(owner: String): Boolean = entries.lastOrNull { it.owner == owner }?.handler?.invoke() == true
}

@Composable
internal fun PageBackHandler(session: PageSession, enabled: Boolean, dismiss: () -> Unit) {
    val view = LocalView.current
    val presented = LocalPagePresented.current
    val current by rememberUpdatedState(dismiss)
    BackHandler(enabled = presented && enabled) { current() }
    if (!presented || !enabled) return
    DisposableEffect(view, session.route.owner) {
        var attached = true
        val unregister = PageBackActions.register(session.route.owner) {
            session.active() && view.post {
                if (attached && session.active() && view.isAttachedToWindow) current()
            }
        }
        onDispose {
            attached = false
            unregister()
        }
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
