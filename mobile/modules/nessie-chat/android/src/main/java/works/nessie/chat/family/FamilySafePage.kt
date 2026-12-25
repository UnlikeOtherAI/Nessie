package works.nessie.chat

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.view.WindowManager
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** One read held only while its screen is composed: no page cache and no kept copy (the Safe, a child's chats). */
internal data class FamilyUncachedRead<T>(val value: T? = null, val failed: Boolean = false)

/** A refusal or a removal clears what was drawn; any other failure keeps it. */
@Composable
internal fun <T> familyUncachedRead(key: Any, version: Int, load: suspend () -> T): FamilyUncachedRead<T> {
    var state by remember(key) { mutableStateOf(FamilyUncachedRead<T>()) }
    LaunchedEffect(key, version) {
        if (state.failed) state = FamilyUncachedRead()
        state = try {
            FamilyUncachedRead(withContext(PageReadMode(forceNetwork = true)) { load() })
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (state.value != null && !error.accessLost) state else FamilyUncachedRead(failed = true)
        }
    }
    return state
}

private fun Context.familySafeActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.familySafeActivity()
    else -> null
}

/** While the Safe is on screen it is left out of screenshots and the app switcher's picture. */
@Composable
private fun FamilySafeWindow() {
    val context = LocalContext.current
    val presented = LocalPagePresented.current
    DisposableEffect(context, presented) {
        val window = context.familySafeActivity()?.window
        val flag = WindowManager.LayoutParams.FLAG_SECURE
        val added = presented && window != null && window.attributes.flags and flag == 0
        if (added) window?.addFlags(flag)
        onDispose { if (added) window?.clearFlags(flag) }
    }
}

/** `/family/safe` — logins and important papers, for parents and the grown-ups they let in. */
@Composable
internal fun FamilySafePage(session: PageSession) {
    FamilySafeWindow()
    SecretOnScreen()
    val actions = rememberActions()
    var tab by remember(session.route.owner) {
        val asked = session.uri.getQueryParameter("tab")
        mutableStateOf(FamilySafeTab.entries.firstOrNull { it.name.equals(asked, true) } ?: FamilySafeTab.Logins)
    }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    val say: (String) -> Unit = { toast = NessieToast(it) }
    val home = familyUncachedRead(session.route.owner, actions.version) { session.familySafeHome() }
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
        topBar = {
            NessieTopBar(session.famHouse("safe.title"), leading = NessieBarLeading.Back { session.emit("back") })
        },
    ) {
        val value = home.value
        val projectId = value?.projectId
        when {
            value == null && home.failed ->
                NessieErrorState(session.famHouse("safe.error"), onRetry = { actions.refresh() })
            value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            projectId == null -> NessieEmptyState(session.famHouse("safe.closed"), icon = NessieIconName.Lock)
            else -> {
                val parent = value.viewer.parent
                val shown = if (!parent && tab == FamilySafeTab.People) FamilySafeTab.Logins else tab
                NessiePageMargin {
                    NessieNotice(
                        session.famHouse(if (parent) "safe.subtitleParent" else "safe.subtitleGrownUp"),
                        tone = NessieTone.Info,
                    )
                }
                val options = buildList {
                    add(NessieOption(FamilySafeTab.Logins, session.famHouse("safe.tabs.logins")))
                    add(NessieOption(FamilySafeTab.Documents, session.famHouse("safe.tabs.documents")))
                    if (parent) add(NessieOption(FamilySafeTab.People, session.famHouse("safe.tabs.people")))
                }
                NessiePageMargin {
                    NessieSegmentedControl(session.famHouse("safe.tabs.label"), shown, { tab = it }, options)
                }
                when (shown) {
                    FamilySafeTab.Logins -> FamilySafeLoginList(session, actions, projectId, say)
                    FamilySafeTab.Documents -> FamilySafeDocuments(session, actions, projectId, say)
                    FamilySafeTab.People -> FamilySafeKeepers(session, actions, projectId)
                }
            }
        }
    }
}
