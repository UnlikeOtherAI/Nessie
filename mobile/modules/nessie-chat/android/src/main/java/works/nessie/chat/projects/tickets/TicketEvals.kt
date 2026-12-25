package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/**
 * How a ticket is judged done: ordered tick boxes (docs/standards/ticket-activity.md). Ticking is
 * information only, and the board prints the share ticked under the ticket's priority bars.
 */
@Composable
internal fun TicketEvalsSection(store: TicketStore) {
    val session = store.session
    val scope = rememberCoroutineScope()
    val evals = store.evals?.rows("evals").orEmpty()
    val idle = store.editable && !store.writing
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    val fail = session.ticket("evals.saveError")
    fun edit(change: JSONObject) = store.change(fail) { store.editEval(change) }

    NessieSection(title = session.ticket("evals.title")) {
        when {
            store.evals == null && "evals" in store.failures ->
                TicketFailure(session.ticket("evals.loadError")) { scope.launch { store.readEvals() } }
            store.evals == null -> NessieSpinner()
            evals.isEmpty() -> NessieEmptyState(session.ticket("evals.empty"), icon = NessieIconName.Checklist)
        }
        evals.forEachIndexed { index, eval ->
            val links = eval.rows("links")
            val method = when (eval.obj("liveVerification").text("method")) {
                "http_get" -> "verification.evalHttp"
                "sandbox_ticket" -> "verification.evalSandbox"
                "observed_flow" -> "verification.evalObserved"
                else -> ""
            }
            val said = listOf(
                session.ticket("evals.noDetails").takeIf { eval.text("description").isEmpty() && links.isEmpty() },
                session.proj(method).takeIf { method.isNotEmpty() },
            ).filterNotNull().joinToString(" · ")
            val checked = eval.optBoolean("checked")
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(end = NessieSpace.s8)) {
                NessieChoiceRow(
                    eval.text("title"), isSelected = checked, onClick = {
                        edit(JSONObject().put("action", "update").put("evalId", eval.id).put("checked", !checked))
                    },
                    modifier = Modifier.weight(1f), detail = said.takeIf(String::isNotBlank),
                    kind = NessieChoiceKind.Multiple,
                )
                if (idle) {
                    val name = eval.text("title")
                    val actions = listOfNotNull(
                        NessieMenuItem(
                            session.ticket("evals.edit"), icon = NessieIconName.Pencil,
                            onClick = { editing = JSONObject(eval.toString()) },
                        ),
                        step(session, name, "evals.moveUp", NessieIconName.ArrowUp, idle) {
                            store.change(fail) { store.moveEval(eval.id, true) }
                        }.takeIf { index > 0 },
                        step(session, name, "evals.moveDown", NessieIconName.ArrowDown, idle) {
                            store.change(fail) { store.moveEval(eval.id, false) }
                        }.takeIf { index < evals.lastIndex },
                        NessieMenuItem(
                            session.ticket("evals.removeNamed", "title" to name), icon = NessieIconName.Trash,
                            destructive = true,
                            onClick = { edit(JSONObject().put("action", "remove").put("evalId", eval.id)) },
                        ),
                    )
                    TicketRowMenu(
                        session.ticket("evals.edit") + ", " + name,
                        listOf(links.map { linkItem(session, it, store.onOpenRoute) }, actions),
                    )
                }
            }
        }
        if (idle) {
            NessieListRow(
                session.ticket("evals.add"), leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
            ) { editing = JSONObject().put("title", "").put("description", "").put("links", JSONArray()) }
        }
    }
    editing?.let { eval -> TicketEvalEditor(store, eval) { editing = null } }
}

/** A step up or down the order, named for the reader. */
private fun step(
    session: PageSession, name: String, key: String, icon: NessieIconName, idle: Boolean, move: () -> Unit,
): NessieMenuItem = NessieMenuItem(session.proj(key, "title" to name), icon = icon, enabled = idle, onClick = move)

/** One link of an eval: a path inside Nessie opens in the app, an address in the browser. */
@Composable
private fun linkItem(session: PageSession, link: JSONObject, route: ((String) -> Unit)?): NessieMenuItem {
    val links = LocalUriHandler.current
    val address = link.text("url")
    return NessieMenuItem(
        link.text("label").ifEmpty { address }, icon = NessieIconName.Link,
        onClick = { if (TicketEvalRule.isPath(address) && route != null) route(address) else links.openUri(address) },
    )
}

/** Every change to a ticket's evals goes through one body (`EditTaskEvalsBody`). */
internal suspend fun TicketStore.editEval(change: JSONObject) {
    evals = session.exchange("$taskPath/evals", "PATCH", change).obj("data")
}

/** A step up or down the order; the whole order goes, as it stands with the swap made. */
internal suspend fun TicketStore.moveEval(id: String, up: Boolean) {
    val order = evals?.rows("evals").orEmpty().map { it.id }.toMutableList()
    val from = order.indexOf(id)
    val to = from + if (up) -1 else 1
    if (from in order.indices && to in order.indices) {
        order[from] = order[to]
        order[to] = id
        editEval(JSONObject().put("action", "reorder").put("evalIds", JSONArray(order)))
    }
}
