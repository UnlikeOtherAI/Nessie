package works.nessie.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** The line of addresses that has the caret. */
internal enum class OutboxAddress { To, Cc }

private const val FOCUS_MOVE_MS = 200L

/** A prepared message as the letter it is: who it goes to and from, the subject, the whole text and the
 * signature it leaves with. It has no box around it and does not scroll inside itself. */
@Composable
internal fun OutboxLetter(
    session: PageSession, edit: OutboxEdit, editable: Boolean, senders: List<JSONObject>,
    address: OutboxAddress?, onAddress: (OutboxAddress?) -> Unit,
    editor: NessieRichTextState, signature: ComposerSignature, change: (String, Any) -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    val item = edit.item
    val email = item.text("channel") == "email"
    // A follow-up answers a conversation that already has its people.
    val addressable = editable && email && !item.isNull("requestId")
    val from = edit.text("senderEndpointId").ifEmpty { item.text("endpointId") }
    val fromAddress = senders.find { it.id == from }?.text("address") ?: item.text("from")
    val to = edit.draft["to"] as? String ?: item.obj("recipient").text("address")
    // To, Cc and From stand together while one of them is edited.
    var addressing by remember { mutableStateOf(false) }
    LaunchedEffect(address) {
        // Moving from To to Cc leaves both of them for a moment.
        if (address == null) delay(FOCUS_MOVE_MS)
        addressing = address != null
    }

    if (addressable) {
        OutboxAddressLine(label("b.brief.to"), to, { change("to", it) }) {
            if (it) onAddress(OutboxAddress.To) else if (address == OutboxAddress.To) onAddress(null)
        }
        AnimatedVisibility(addressing || edit.text("cc").isNotEmpty()) {
            OutboxAddressLine(label("b.brief.cc"), edit.text("cc"), { change("cc", it) }) {
                if (it) onAddress(OutboxAddress.Cc) else if (address == OutboxAddress.Cc) onAddress(null)
            }
        }
        NessieInlineField(label("b.brief.from")) {
            if (senders.isEmpty()) NessieText(fromAddress) else NessieMenu(
                // The team's addresses first, then this person's own mailboxes.
                senders.partition { !it.optBoolean("privateMailbox") }.toList().filter { it.isNotEmpty() }.map { rows ->
                    rows.map { row ->
                        NessieMenuItem(row.text("address"), isSelected = row.id == from, id = row.id) {
                            change("senderEndpointId", row.id)
                        }
                    }
                }, label("b.brief.from")) {
                Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                    verticalAlignment = Alignment.CenterVertically) {
                    NessieText(fromAddress, Modifier.weight(1f, fill = false))
                    NessieIcon(NessieIconName.Unfold, size = NessieIconSize.Sm, color = NessieColorRole.InkSubtle)
                }
            }
        }
    } else {
        OutboxFact(label("b.brief.to"), to)
        if (edit.text("cc").isNotEmpty()) OutboxFact(label("b.brief.cc"), edit.text("cc"))
        OutboxFact(label("b.brief.from"), fromAddress)
    }
    if (email && editable) NessieInlineField(label("b.message.subject"), edit.text("subject"), { change("subject", it) })
    else if (email) OutboxFact(label("b.message.subject"), edit.text("subject"))

    NessiePageMargin(Modifier.padding(top = NessieSpace.s16)) {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s24)) {
            val body = edit.text("body")
            when {
                email && editable -> EmailBodyEditor(session, label("b.message.body"), body,
                    NessieRichTextStyle.Page, editor) { change("body", it) }
                email -> TranscriptText(session, body)
                editable -> NessieTextArea(body, { change("body", it) }, label("b.message.body"), maxLines = Int.MAX_VALUE)
                else -> NessieText(body, selectable = true)
            }
            if (email) OutreachPictures(session, body, if (editable) ({ change("body", it) }) else null)
            if (signature.failed || signature.error != null) {
                NessieErrorState(signature.error ?: session.mail("sig.panel.loadError"),
                    layout = NessieStateLayout.Inline, onRetry = signature.reload)
            }
            if (email && signature.active) signature.value?.let {
                Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) { SignaturePreview(session, it) }
            }
        }
    }
}

@Composable
private fun OutboxAddressLine(label: String, value: String, change: (String) -> Unit, onFocus: (Boolean) -> Unit) {
    NessieInlineField(label, value, change, keyboardOptions = KeyboardOptions(
        capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Email,
    ), onFocusChange = onFocus)
}

@Composable
private fun OutboxFact(label: String, value: String) {
    NessieInlineField(label) { NessieText(value, selectable = true) }
}
