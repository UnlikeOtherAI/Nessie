package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** Typed finance input on screen, and the leave that waits for the person's answer. */
internal class FinanceLeave {
    private var held by mutableIntStateOf(0)
    var pending by mutableStateOf<(() -> Unit)?>(null)
    val dirty get() = held > 0

    fun go(leave: () -> Unit) {
        if (dirty) pending = leave else leave()
    }

    fun hold(): () -> Unit {
        held++
        return { held-- }
    }
}

private val LocalFinanceLeave = staticCompositionLocalOf<FinanceLeave?> { null }

/** A form declares that leaving would drop something the person typed. */
@Composable
internal fun FinanceUnsaved(dirty: Boolean) {
    val leave = LocalFinanceLeave.current ?: return
    if (!dirty) return
    DisposableEffect(leave) {
        val release = leave.hold()
        onDispose(release)
    }
}

/** Every way off a finance page that the person takes goes through this. */
@Composable
internal fun financeLeave(): (() -> Unit) -> Unit {
    val leave = LocalFinanceLeave.current
    return { move -> leave?.go(move) ?: move() }
}

@Composable
internal fun FinanceLeaveGuard(session: PageSession, content: @Composable () -> Unit) {
    val leave = remember(session) { FinanceLeave() }
    CompositionLocalProvider(LocalFinanceLeave provides leave, content = content)
    PageBackHandler(session, leave.dirty) { leave.go { session.emit("back") } }
    HoldLaunchPush(session, leave.dirty)
    val move = leave.pending
    NessieConfirm(
        isPresented = move != null,
        title = session.finance("agentPage.save.leaveTitle"),
        confirmTitle = session.finance("agentPage.save.discard"),
        cancelTitle = session.finance("agentPage.save.stay"),
        onConfirm = { move?.invoke() },
        onDismiss = { leave.pending = null },
    )
}
