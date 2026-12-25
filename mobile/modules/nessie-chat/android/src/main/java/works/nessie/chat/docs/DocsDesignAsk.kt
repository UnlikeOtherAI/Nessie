package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import works.nessie.ui.*

/** How long the designer's answer stands over the page. */
private const val ANSWER_SECONDS = 15

/**
 * Asks the designer for a change without leaving the page: the words go into this person's own conversation about it,
 * the page changes as it is drawn, and the answer is said over it ([say]). The whole conversation is one tap away.
 * [path] is the page of the wireframe on screen; an HTML file is one file and has none.
 */
@Composable
internal fun DocsDesignAsk(
    session: PageSession, page: DocsPage, path: String?, turn: DocsDesignTurn, isPresented: Boolean,
    present: (Boolean) -> Unit, say: (NessieToast) -> Unit,
) {
    val actions = rememberActions()

    // What was typed stays in the sheet, which says what went wrong.
    fun act(work: suspend () -> Unit) = actions.submitRecovering("designer", {
        present(true)
        it.refusal(session.docs("wireframe.chatError"))
    }, work)

    fun open() = act {
        val address = DocsDesignChats.open(session, page, path)
        present(false)
        turn.isReadInChat = true
        session.open(address)
    }

    val visible = pageCanAcknowledge()
    val tell by rememberUpdatedState(say)
    val opens by rememberUpdatedState { open() }
    LaunchedEffect(turn.question, visible) {
        if (!visible) return@LaunchedEffect
        val answer = turn.follow(session) ?: return@LaunchedEffect
        tell(NessieToast(
            answer, actionTitle = session.docs("design.chat"), onAction = { opens() }, seconds = ANSWER_SECONDS,
        ))
    }

    fun send() = act {
        DocsDesignChats.ask(session, page, turn.words.trim(), path)
        turn.words = ""
        present(false)
    }

    if (!isPresented) return
    val focus = remember { FocusRequester() }
    NessieSheet(
        session.docs("wireframe.edit"), isPresented = true,
        onClose = {
            actions.clearError()
            present(false)
        },
        confirm = NessieSheetAction(
            session.docs("design.send"), enabled = turn.words.isNotBlank() && actions.busy == null,
            isLoading = actions.busy != null,
        ) { send() },
    ) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        turn.answer?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Info) } }
        NessiePageMargin {
            NessieFormField(
                session.docs("design.change"),
                help = DocsDesignContext(page.id, page.kind == "package", path).privacy(session.copy),
            ) {
                NessieTextArea(
                    turn.words, { turn.words = it }, session.docs("design.changeExample"),
                    Modifier.focusRequester(focus), minLines = 3, maxLines = 10,
                )
            }
        }
        NessieSection {
            NessieListRow(
                session.docs("design.wholeChat"),
                leading = NessieRowLeading.Icon(NessieIconName.Message, NessieTone.Neutral),
                accessory = NessieRowAccessory.Chevron, onClick = { open() },
            )
        }
        LaunchedEffect(focus) { focus.requestFocus() }
    }
}
