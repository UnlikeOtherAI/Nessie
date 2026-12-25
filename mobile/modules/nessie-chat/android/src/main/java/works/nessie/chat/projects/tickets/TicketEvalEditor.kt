package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val LINK_LIMIT = 10
private val addressKeys = KeyboardOptions(
    keyboardType = KeyboardType.Uri, autoCorrectEnabled = false, capitalization = KeyboardCapitalization.None,
)

/**
 * Making or changing an eval: what to check, how, and where it leads. It is saved as one change when
 * the editor's action is pressed, and stays open with the refusal when that is refused.
 */
@Composable
internal fun TicketEvalEditor(store: TicketStore, eval: JSONObject, close: () -> Unit) {
    val session = store.session
    val live = eval.obj("liveVerification")
    var title by remember { mutableStateOf(eval.text("title")) }
    var description by remember { mutableStateOf(eval.text("description")) }
    var method by remember { mutableStateOf(live.text("method")) }
    var path by remember { mutableStateOf(live.text("path")) }
    var expected by remember { mutableStateOf(live.text("expectedText")) }
    var block by remember { mutableStateOf(live.text("possibleBlock")) }
    var links by remember { mutableStateOf(eval.rows("links").map { it.text("url") to it.text("label") }) }
    val idle = !store.writing
    val creating = eval.text("id").isEmpty()
    val titleHeld = title.isBlank()
    val linksValid = links.all { TicketEvalRule.valid(it.first) }
    val probeValid = method != "http_get"
        || (TicketEvalRule.valid(path) && path.startsWith("/") && expected.isNotBlank())
    val canSave = !titleHeld && linksValid && probeValid && idle

    NessieSheet(
        if (creating) session.ticket("evals.newEval") else title.ifBlank { session.ticket("evals.evalTitle") },
        true, close,
        confirm = NessieSheetAction(
            session.proj(if (creating) "evals.add" else "evals.doneEditing"), enabled = canSave, isLoading = !idle,
        ) {
            store.change(session.ticket("evals.saveError")) {
                store.editEval(evalChange(eval, title.trim(), description, links, method, path, expected, block))
                close()
            }
        },
    ) {
        TicketLine("evals.evalTitle", title, { title = it }, session, required = true)
        val descriptionLabel = session.ticket("evals.description")
        NessiePageMargin {
            NessieFormField(descriptionLabel) {
                NessieTextArea(
                    description, { description = it }, session.ticket("evals.descriptionPlaceholder"), enabled = idle,
                )
            }
        }
        TicketEvalDeclaration(
            session, live.length() > 0, method, path, expected, block, idle,
            setPath = { path = it }, setExpected = { expected = it }, setBlock = { block = it },
        ) { method = it }
        NessieSectionHeader(session.ticket("evals.links"))
        NessieSection {
            links.forEachIndexed { index, _ ->
                TicketEvalLink(session, links, index, idle) { links = it }
            }
            if (links.size < LINK_LIMIT) {
                val add = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent)
                NessieListRow(session.ticket("evals.addLink"), leading = add) { links = links + ("" to "") }
            }
        }
    }
}

/**
 * How a live check is made (`LiveEvalDeclaration`): a page that answers, a sandbox ticket, or a flow
 * a person performs. Declared once, it stays, so the plain checklist is not offered again.
 */
@Composable
private fun TicketEvalDeclaration(
    session: PageSession, declared: Boolean, method: String, path: String, expected: String, block: String,
    idle: Boolean, setPath: (String) -> Unit, setExpected: (String) -> Unit, setBlock: (String) -> Unit,
    choose: (String) -> Unit,
) {
    val checks = listOf(
        "verification.evalChecklist" to "", "verification.evalHttp" to "http_get",
        "verification.evalSandbox" to "sandbox_ticket", "verification.evalObserved" to "observed_flow",
    ).filter { !declared || it.second.isNotEmpty() }
    NessiePageMargin {
        NessieFormField(session.ticket("verification.evalMethod")) {
            NessieSelect(
                session.ticket("verification.evalChecklist"), method.takeIf(String::isNotEmpty), choose,
                checks.map { NessieOption(it.second, session.proj(it.first)) }, enabled = idle,
            )
        }
    }
    if (method == "http_get") {
        val http = TicketEvalRule.valid(path) && path.startsWith("/") && expected.isNotBlank()
        TicketLine("verification.evalPath", path, setPath, session, hasError = !http, address = true)
        TicketLine("verification.evalExpectedText", expected, setExpected, session, hasError = !http)
    }
    if (method == "observed_flow") {
        val blocks = listOf(
            "" to "verification.none", "human_click" to "verification.reasons.human_click",
            "hardware" to "verification.reasons.hardware",
            "external_credential" to "verification.reasons.external_credential",
        )
        NessiePageMargin {
            NessieFormField(session.ticket("verification.evalPossibleBlock")) {
                NessieSelect(
                    session.ticket("verification.none"), block.takeIf(String::isNotEmpty), setBlock,
                    blocks.map { NessieOption(it.first, session.proj(it.second)) }, enabled = idle,
                )
            }
        }
    }
}

/** One link of the eval being edited: its address, which must lead somewhere, and its name. */
@Composable
private fun TicketEvalLink(
    session: PageSession, links: List<Pair<String, String>>, index: Int, idle: Boolean,
    set: (List<Pair<String, String>>) -> Unit,
) {
    val (address, name) = links[index]
    val valid = TicketEvalRule.valid(address)
    val at = (index + 1).toString()
    val typed = address.isNotEmpty() && !valid
    Column(Modifier.padding(NessieSpace.s16)) {
        val urlLabel = session.ticket("evals.linkUrlFor", "number" to at)
        NessieFormField(urlLabel, error = session.ticket("evals.linkUrlInvalid").takeIf { typed }) {
            NessieTextField(
                address, { set(links.toMutableList().apply { set(index, it to name) }) },
                session.ticket("evals.linkUrlPlaceholder"), keyboardOptions = addressKeys, hasError = typed,
                enabled = idle,
            )
        }
        val nameLabel = session.ticket("evals.linkLabelFor", "number" to at)
        NessieFormField(nameLabel) {
            NessieTextField(
                name, { set(links.toMutableList().apply { set(index, address to it) }) },
                session.ticket("evals.linkLabel"), enabled = idle,
            )
        }
        NessieButton(
            session.ticket("evals.removeLink", "number" to at), { set(links.filterIndexed { i, _ -> i != index }) },
            variant = NessieButtonVariant.Plain, size = NessieButtonSize.Compact, destructive = true, enabled = idle,
        )
    }
}

/** A labelled field with one line in it. */
@Composable
private fun TicketLine(
    key: String, value: String, set: (String) -> Unit, session: PageSession, required: Boolean = false,
    hasError: Boolean = false, address: Boolean = false,
) {
    NessiePageMargin {
        val label = session.proj(key)
        NessieFormField(label, isRequired = required) {
            NessieTextField(
                value, set, label, hasError = hasError, enabled = true,
                keyboardOptions = if (address) addressKeys else KeyboardOptions.Default,
            )
        }
    }
}

/** The change that makes or saves an eval, as the server reads it. */
private fun evalChange(
    eval: JSONObject, title: String, description: String, links: List<Pair<String, String>>, method: String,
    path: String, expected: String, block: String,
): JSONObject {
    val kept = JSONArray(links.filter { TicketEvalRule.valid(it.first) }.map { (address, name) ->
        JSONObject().put("label", if (name == address) "" else name).put("url", address)
    })
    val change = JSONObject().put("title", title).put("description", description).put("links", kept)
    val check = when (method) {
        "http_get" -> JSONObject().put("method", method).put("path", path).put("expectedStatus", 200)
            .put("expectedText", expected)
        "observed_flow" -> JSONObject().put("method", method).put("mutates", false)
            .put("possibleBlock", block.takeIf(String::isNotEmpty))
        else -> method.takeIf(String::isNotEmpty)?.let { JSONObject().put("method", it) }
    }
    check?.let { change.put("liveVerification", it) }
    return if (eval.text("id").isEmpty()) change.put("action", "add").put("checked", false)
    else change.put("action", "update").put("evalId", eval.id)
}
