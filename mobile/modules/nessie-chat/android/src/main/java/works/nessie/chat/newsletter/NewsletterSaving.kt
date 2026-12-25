package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import works.nessie.ui.*

/** Both the toolbar and Android Back consult the same guard while an editor is mounted. */
internal class NewsletterExit {
    var intercept: (() -> Unit)? = null

    /** The builder's bar while an email is edited; the screen draws it under the page. */
    var bar by mutableStateOf<(@Composable () -> Unit)?>(null)

    fun back(session: PageSession) {
        val handler = intercept
        if (handler != null) handler() else session.emit("back")
    }
}

internal data class NewsletterSnapshot(val body: String, val subject: String, val intro: String) {
    fun changedFields(saved: NewsletterSnapshot) = buildMap {
        if (subject != saved.subject) put("subject", subject)
        if (intro != saved.intro) put("previewText", intro)
    }

    /** Provider normalisation applies only to fields the writer has not changed again. */
    fun reconcile(sent: NewsletterSnapshot, received: NewsletterSnapshot) = copy(
        subject = if (subject == sent.subject) received.subject else subject,
        intro = if (intro == sent.intro) received.intro else intro,
    )
}

/** Done or opening settings can join an autosave in progress. Regular autosaves let
 * the next keystroke start its own debounce after the current receipt. */
internal inline fun writeNewsletterEdits(
    shouldDrain: () -> Boolean,
    snapshot: () -> NewsletterSnapshot,
    saved: () -> NewsletterSnapshot,
    write: (NewsletterSnapshot) -> Unit,
) {
    do {
        val sent = snapshot()
        if (sent == saved()) return
        write(sent)
    } while (shouldDrain())
}

@Composable
internal fun NewsletterSaving(
    session: PageSession, exit: NewsletterExit, actions: PageActions,
    draft: NewsletterSnapshot, dirty: Boolean, ready: Boolean, failed: Boolean,
    campaignAddress: String, canFinish: Boolean, save: (String?) -> Unit,
) {
    var leaving by remember(exit) { mutableStateOf(false) }
    val writing = actions.busy == "save"
    val guarded = dirty || writing
    HoldLaunchPush(session, guarded)
    if (guarded) {
        DisposableEffect(exit) {
            exit.intercept = { leaving = true }
            onDispose { exit.intercept = null }
        }
    }
    PageBackHandler(session, guarded) { leaving = !leaving }
    // The debounce is cancellable. The request itself lives in PageActions so typing
    // cannot cancel an in-flight PUT before its new base revision is recorded.
    val idle = actions.busy == null
    // A failed autosave pauses the debounce. Keep an open Back prompt available
    // so the writer can retry, discard or return to the draft.
    LaunchedEffect(draft, dirty, ready, idle, failed, leaving) {
        if (leaving && !guarded) {
            leaving = false
            session.open(campaignAddress)
        } else if (dirty && ready && idle && !failed && !leaving) {
            delay(800)
            if (session.active()) save(null)
        }
    }
    if (leaving && guarded) {
        fun label(key: String) = newsletterCopy(session, key)
        NessieActions(label("native.unsaved"), true, { leaving = false }, listOf(
            NessieMenuItem(label("native.save"), enabled = canFinish) { save(campaignAddress) },
            NessieMenuItem(label("native.discard"), destructive = true, enabled = idle) { session.open(campaignAddress) },
            NessieMenuItem(label("actions.cancel")) {},
        ))
    }
}
