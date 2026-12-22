package works.nessie.ui.gallery

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.delay
import works.nessie.ui.NessieBarAction
import works.nessie.ui.NessieBarLeading
import works.nessie.ui.NessieColorRole
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize
import works.nessie.ui.NessieInlineField
import works.nessie.ui.NessieMenu
import works.nessie.ui.NessieMenuItem
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieRichTextBar
import works.nessie.ui.NessieRichTextEditor
import works.nessie.ui.NessieRichTextStyle
import works.nessie.ui.NessieScreen
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieText
import works.nessie.ui.NessieTopBar
import works.nessie.ui.rememberNessieRichTextState

private const val FOCUS_MOVE_MILLIS = 200L
private const val SIGNATURE = "Robin Marsh\nBrightwater Ltd\n+44 20 7946 0018"
private val MESSAGE = """
    Hello Ana,

    the June invoice is ready. You asked for **two cost centres**, so there are two documents:

    - Design, 40 hours
    - Support, 12 hours

    Tell me if either of them should go to somebody else.
""".trimIndent()

private enum class Address { To, Cc }

/**
 * A letter edited where it stands. Copy this for an email before it is sent, or any page that is
 * written rather than filled in.
 *
 * Structure: a plain `NessieScreen` with no card and no gap between its lines; the heading in
 * `NessieInlineField`s; the text in a `NessieRichTextEditor` of the `Page` style, which is as tall as
 * what is written; the signature right under it, in the same type, because it is part of what is
 * sent. The page scrolls, never the text. `NessieRichTextBar` stands above the keyboard only while the
 * text is edited. Send is the primary action of the top bar and everything else is in More. What is typed
 * saves itself. Cc shows while an address is edited and stays only when it is filled in.
 */
@Composable
internal fun EmailExample(onBack: () -> Unit) {
    val editor = rememberNessieRichTextState()
    var to by remember { mutableStateOf("ana@example.com") }
    var cc by remember { mutableStateOf("") }
    var from by remember { mutableStateOf("robin@example.com") }
    var subject by remember { mutableStateOf("Your invoice for June") }
    var message by remember { mutableStateOf(MESSAGE) }
    var address by remember { mutableStateOf<Address?>(null) }
    var addressing by remember { mutableStateOf(false) }
    fun focus(field: Address, focused: Boolean) {
        if (focused) address = field else if (address == field) address = null
    }
    LaunchedEffect(address) {
        // Moving from To to Cc leaves both of them for a moment.
        if (address == null) delay(FOCUS_MOVE_MILLIS)
        addressing = address != null
    }
    NessieScreen(
        spacing = NessieSpace.s0,
        topBar = {
            NessieTopBar(
                "Ana Novak",
                leading = NessieBarLeading.Back(onBack),
                overflow = listOf(
                    listOf(
                        NessieMenuItem("Schedule", NessieIconName.CalendarClock, onClick = {}),
                        NessieMenuItem("History", NessieIconName.History, onClick = {}),
                    ),
                    listOf(NessieMenuItem("Delete", NessieIconName.Trash, destructive = true, onClick = {})),
                ),
                primary = NessieBarAction(NessieIconName.PaperPlane, "Send", onClick = {}),
            )
        },
        bottomBar = if (!editor.isFocused) null else {
            {
                NessieRichTextBar(
                    editor,
                    richTextExampleLabels,
                    attachments = listOf(
                        NessieMenuItem("Photo library", NessieIconName.Image, onClick = {}),
                        NessieMenuItem("Video", NessieIconName.FileVideo, onClick = {}),
                        NessieMenuItem("Document", NessieIconName.File, onClick = {}),
                    ),
                )
            }
        },
    ) {
        NessieInlineField("To", to, { to = it }, onFocusChange = { focus(Address.To, it) })
        AnimatedVisibility(addressing || cc.isNotEmpty()) {
            NessieInlineField("Cc", cc, { cc = it }, onFocusChange = { focus(Address.Cc, it) })
        }
        NessieInlineField("From") {
            NessieMenu(
                listOf(listOf("robin@example.com", "hello@example.com").map { sender ->
                    NessieMenuItem(sender, isSelected = from == sender) { from = sender }
                }),
                "From",
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    NessieText(from)
                    NessieIcon(NessieIconName.Unfold, size = NessieIconSize.Sm, color = NessieColorRole.InkSubtle)
                }
            }
        }
        NessieInlineField("Subject", subject, { subject = it })
        Spacer(Modifier.height(NessieSpace.s16))
        NessiePageMargin {
            NessieRichTextEditor(
                message,
                { message = it },
                "Message",
                richTextExampleLabels,
                style = NessieRichTextStyle.Page,
                state = editor,
            )
            Spacer(Modifier.height(NessieSpace.s16))
            NessieText(SIGNATURE)
        }
    }
}
