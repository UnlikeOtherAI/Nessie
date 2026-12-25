package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

// The close key and viewer addresses are live reads and never enter DevSnapshots.
@Composable
internal fun DevSessionAccess(
    session: PageSession, machine: String, id: String, base: String, canShare: Boolean, actions: PageActions,
) {
    val collection = base.substringBeforeLast("/")
    val accessPath = "/api/v1/executors/${segment(machine)}/access"
    val closeActions = rememberActions()
    val list = readPageWithPolicy(base, closeActions.version, clearOnAccessLoss = true) {
        coroutineScope {
            val accessJob = async { session.get(accessPath) }
            val collectionJob = async {
                try { session.get(collection) }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { null }
            }
            val access = accessJob.await()
            if (access.text("executorId") == machine && access.optBoolean("canManage")) {
                collectionJob.await() ?: session.get(collection)
            } else {
                collectionJob.cancel()
                JSONObject()
            }
        }
    }
    RefreshVisiblePage(session, list.loading, 20_000L, closeActions::refresh)
    val record = list.value?.takeIf { !list.failed }?.rows("sessions")?.find { it.text("sessionId") == id }
    val ticket = record?.obj("ticketWork")?.obj("ticket")
    if (ticket != null && ticket.text("taskId").isNotEmpty()) NessieListRow(
        ticket.text("title"), accessory = NessieRowAccessory.Chevron, onClick = {
            session.open("/projects/${segment(ticket.text("projectId"))}/board?task=${segment(ticket.text("taskId"))}")
        })
    val row = record?.takeIf { list.value?.optBoolean("canClose") == true }
        ?.takeIf { it.text("origin") != "external" &&
            it.text("status") !in setOf("closed", "failed") && it.text("ownerKey").isNotBlank() }
    var closing by remember(base) { mutableStateOf(false) }
    if (row != null) {
        val pending = closing || row.optBoolean("closing")
        NessieButton(session.dev(if (pending) "watch.closing" else "watch.close"),
            enabled = !pending && actions.busy == null, onClick = {
                actions.submit("close", session.dev("watch.closeFailed")) {
                    session.post("$collection/close", cardJson("sessionId" to id, "ownerKey" to row.text("ownerKey")))
                    closing = true
                    closeActions.refresh()
                    actions.refresh()
                }
            })
    }
    if (canShare) {
        var expanded by remember(base) { mutableStateOf(false) }
        NessieButton(session.dev(if (expanded) "common.cancel" else "chat.share"), enabled = actions.busy == null,
            onClick = { expanded = !expanded })
        if (expanded) DevSessionViewers(session, "$base/shares", actions)
    }
}

@Composable
private fun DevSessionViewers(session: PageSession, path: String, actions: PageActions) {
    var email by remember(path) { mutableStateOf("") }
    var revision by remember(path) { mutableIntStateOf(0) }
    val read = readPageWithPolicy(path, revision, clearOnAccessLoss = true) { session.page(path).rows("data") }
    val enabled = actions.busy == null
    NessieCard {
        NessieNotice(session.dev("executors.sharing.description"))
        NessieTextField(email, { if (enabled) email = it }, session.dev("executors.sharing.email"))
        NessieButton(session.dev("executors.sharing.add"), enabled = enabled && email.isNotBlank(), onClick = {
            actions.submit("share", session.dev("executors.sharing.error")) {
                session.exchange(path, "POST", cardJson("email" to email.trim()))
                email = ""
                revision++
            }
        })
        when {
            read.failed -> {
                NessieNotice(session.dev("executors.sharing.loadError"))
                NessieButton(session.dev("monitor.retry"), onClick = { revision++ })
            }
            read.loading -> NessieNotice(session.dev("executors.sharing.loading"))
            read.value.isNullOrEmpty() -> NessieNotice(session.dev("executors.sharing.private"))
            else -> read.value.orEmpty().forEach { viewer ->
                NessieListRow(viewer.text("email"), subtitle = viewer.text("displayName"))
                NessieButton(session.dev("executors.sharing.remove"), enabled = enabled, onClick = {
                    actions.submit("remove", session.dev("executors.sharing.error")) {
                        session.exchange("$path/${segment(viewer.text("userId"))}", "DELETE")
                        revision++
                    }
                })
            }
        }
        NessieNotice(session.dev("executors.sharing.doorway"))
    }
}
