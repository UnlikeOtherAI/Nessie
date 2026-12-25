package works.nessie.chat

import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.dp
import org.json.JSONObject
import works.nessie.ui.*

/** The part of the window a transcript's own list occupies, in window coordinates. Null where unknown. */
internal val LocalTranscriptViewport = staticCompositionLocalOf<Rect?> { null }

/** How much of [frame] lies inside [viewport], from 0 to 1. An unknown viewport hides nothing. */
internal fun transcriptVisibleFraction(frame: Rect?, viewport: Rect?): Float {
    if (frame == null || frame.width <= 0f || frame.height <= 0f) return 0f
    if (viewport == null) return 1f
    val width = minOf(frame.right, viewport.right) - maxOf(frame.left, viewport.left)
    val height = minOf(frame.bottom, viewport.bottom) - maxOf(frame.top, viewport.top)
    if (width <= 0f || height <= 0f) return 0f
    return minOf(1f, width * height / (frame.width * frame.height))
}

internal fun PageFailure.status() = code.takeIf { it.startsWith("HTTP_") }?.removePrefix("HTTP_")?.toIntOrNull()

/** What a refusal's status means, in the web form's own words; the card's sentence for the rest. */
internal fun Exception.refusalKey(fallback: String): String = when ((this as? PageFailure)?.status()) {
    401 -> "Your session has expired. Sign in again."
    403 -> "You do not have permission to do that."
    502, 503, 504 -> "The service is temporarily unavailable. Try again in a moment."
    else -> fallback
}

/** Only the server's own notice identifies a credit refusal. */
internal fun conversationCreditRefusal(message: JSONObject): Boolean =
    message.text("role") == "assistant" &&
        message.obj("metadata").obj("orchestrationNotice").text("kind") == "credits_exhausted"

/**
 * A reply built from sources not everyone can reach. Whoever cannot reach them reads why the reply is
 * missing. Whoever can may share this one reply, or stand up a rule for this agent in this channel when
 * the material is not private. The server alone decides whether either does anything.
 */
@Composable
internal fun ConversationRestricted(
    session: PageSession, message: JSONObject, shared: Boolean, onRefresh: () -> Unit,
) {
    val t = session.copy
    val actions = rememberActions()
    var granted by remember(message.id) { mutableStateOf(false) }
    var duration by remember(message.id) { mutableStateOf("10m") }
    val standing = message.optBoolean("canShareStanding")
    fun grant(rule: Boolean) {
        // One press, one grant: the reply's exact words for a single share, or the duration for a rule.
        val body = if (rule) cardJson("duration" to duration, "kind" to "scope")
            else cardJson("expectedContent" to message.text("content"), "kind" to "message")
        actions.submitRecovering("grant", { t(it.refusalKey("Could not share this reply.")) }) {
            session.post("/api/v1/workflows/messages/${segment(message.id)}/disclosure-grants", body)
            granted = true
            onRefresh()
        }
    }
    NessieCard {
        NessieText(t(if (shared) "This reply used sources that aren’t available to everyone who can read this channel."
            else "This reply used sources you don’t have access to, so it isn’t shown."))
        when {
            !shared -> NessieText(t("Ask someone with access to share it."), role = NessieTextRole.Caption,
                color = NessieColorRole.InkMuted)
            granted -> Unit
            else -> {
                NessieButtonRow {
                    NessieButton(t("Share this reply"), onClick = { grant(false) }, enabled = actions.busy == null,
                        isLoading = actions.busy == "grant")
                    if (standing && actions.busy == null) {
                        NessieSelect(t("How long to allow this"), duration, { duration = it },
                            disclosureDurations.map { (value, title) -> NessieOption(value, t(title)) },
                            Modifier.widthIn(max = 220.dp))
                        NessieButton(t("Always allow here"), onClick = { grant(true) })
                    }
                }
                if (!standing) NessieText(t("This material is private, so it can only be shared one reply at a time."),
                    role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            }
        }
        actions.error?.let { NessieText(it, role = NessieTextRole.Caption, color = NessieColorRole.DangerText) }
    }
}

private val disclosureDurations = listOf(
    "10m" to "for 10 minutes", "today" to "for the rest of today", "30d" to "for 30 days",
    "forever" to "until I revoke it",
)

/**
 * Why an agent could not answer for lack of credits, and the one thing this person can do about it.
 * A billing manager is sent to billing; everyone else is told to ask their team admin. What the person
 * may do comes from the server, never from a role read here.
 */
@Composable
internal fun ConversationCreditNotice(session: PageSession) {
    val t = session.copy
    val actions = rememberActions()
    val capability = readPage(session.route.owner to "billing-capability", actions.version) {
        session.get("/api/v1/billing-platform/billing/capability")
    }
    // Coming back from billing, or after a minute: the person's role may have changed meanwhile.
    RefreshVisiblePage(session, capability.loading, 60_000L, actions::refresh)
    NessieNotice(t("We’ve run out of tokens, so we can’t process AI requests right now. Please top up to continue."),
        tone = NessieTone.Warning) {
        val value = capability.value
        when {
            capability.failed -> {
                NessieText(t("We can’t check billing access right now."))
                NessieLink(t("Try again"), onClick = actions::refresh)
            }
            value == null -> Unit
            value.optBoolean("canManageBilling") -> NessieLink(t("Go to billing"), onClick = { session.open("/admin/billing") })
            else -> NessieText(t("Please contact your team admin to resolve the issue."))
        }
    }
}
