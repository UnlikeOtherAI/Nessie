package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

// Where the last message stands, and the owner's composer. While an approval waits, a message typed here declines it
// and becomes the agent's instruction for what to do instead. Ported from the web's ExecutorConversation.tsx.

/** Whether this reader has a composer for the session: an owner, with something the computer takes. */
internal fun DevSessionContext.canTakeInput(chat: JSONObject) =
    canInteract && (chat.text("sendMode").isNotEmpty() || chat.optBoolean("canInterrupt"))

/** The approval a message declines; one answered from its card is not declined a second time. */
private fun DevSessionContext.declines(chat: JSONObject): JSONObject? {
    if (!canInteract) return null
    return DevRequests.declinedByMessage(chat.rows("requests").filter {
        model.answered[it.id].let { local -> local == null || local == "refused" }
    })
}

@Composable
internal fun DevSessionComposer(context: DevSessionContext, chat: JSONObject) {
    val session = context.session
    val model = context.model
    val params = arrayOf<Pair<String, Any?>>("computer" to context.computer, "program" to context.program)
    fun say(key: String) = session.dev(key, *params)
    val declines = context.declines(chat)
    val sendMode = chat.text("sendMode")
    val sendKind = if (declines == null) sendMode else "answer"
    val draft = model.text
    val held = model.held
    val blocked = held || !context.online

    fun send(kind: String) {
        if (blocked) return
        if (kind != "answer") model.send(kind) else model.decline(declines?.id ?: return)
    }

    if (model.saveFailed) NessieNotice(say("detail.draftNotSaved"), tone = NessieTone.Warning)
    if (sendKind.isNotEmpty()) {
        NessieTextArea(draft, model::edit,
            if (declines != null) say("chat.declinePlaceholder") else say("chat.message"),
            minLines = 1, maxLines = 6, enabled = !held)
    }
    NessieButtonRow {
        if (sendKind.isNotEmpty()) {
            val limit = if (declines != null) 8_000 else 32_000
            NessieButton(say(if (declines != null) "chat.declineSend" else "chat.send.$sendKind"),
                variant = NessieButtonVariant.Primary,
                enabled = !blocked && draft.isNotBlank() && draft.length <= limit, onClick = { send(sendKind) })
        }
        if (chat.optBoolean("canInterrupt")) {
            NessieButton(say("chat.interrupt"), enabled = !blocked, onClick = { send("interrupt") })
        }
    }
    // A message is part of the conversation; a secret pasted into it would be too.
    val secretWaits = chat.rows("requests").any { request ->
        request.text("status") == "pending" && request.optBoolean("answerable") &&
            (request.text("kind") == "secret" || request.rows("questions").any { it.optBoolean("secret") })
    }
    val hint = when {
        !context.online -> say("chat.offlineHint")
        declines != null -> say("chat.hint.decline")
        else -> say("chat.hint." + sendMode.ifEmpty { "managed" })
    }
    CardText(if (secretWaits) "$hint ${say("chat.hint.secret")}" else hint, color = NessieColorRole.InkMuted)
}

@Composable
internal fun DevSessionReceipt(context: DevSessionContext) {
    val session = context.session
    val composer = context.model.composer
    val params = arrayOf<Pair<String, Any?>>("computer" to context.computer, "program" to context.program)
    fun say(key: String) = session.dev(key, *params)
    val delivered = composer.submittedId in context.model.delivered
    DevSessionDelivery(session, context.base, composer,
        describe = { state ->
            when {
                composer.kind == "answer" -> say("request.delivery.$state")
                delivered -> say("chat.delivery.delivered")
                state == "accepted" && composer.kind == "interrupt" -> say("chat.interruptRequested")
                state == "accepted" && composer.code in setOf("input_queued", "queued_natively") ->
                    say("chat.delivery.queued")
                else -> say("chat.delivery.$state")
            }
        },
        describeRefusal = {
            if (composer.kind == "answer") say("request.refusal." + DevRequests.refusalKey(it))
            else say("chat.delivery.failed")
        },
        extra = { state ->
            val sent = composer.sentText
            if (sent.isNotEmpty() && !delivered) CardText(sent)
            if (state == "failed" && sent.isNotEmpty()) {
                NessieButton(say("chat.restore"), onClick = { context.model.edit(sent) })
            }
            if (state == "outcome_unknown" || state == "expired") {
                NessieButton(say("detail.checkDelivery"), onClick = { composer.refetch(session, context.base) })
            }
        })
}
