package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The live leases on one machine, as its administrators see them: which agent holds a reach
 *  into local apps, for which conversation when the reader may know it, and until when. The list
 *  answers only the machine's administrators; everybody else draws nothing. Mirrors DevMachineLeases.swift. */
@Composable
internal fun DevMachineLeases(session: PageSession, machine: String, actions: PageActions) {
    val read = readPage(machine, actions.version) {
        session.page("/api/v1/executors/${segment(machine)}/leases").rows("data")
    }
    val leaseActions = rememberActions()
    var ended by remember(machine) { mutableStateOf<Set<String>>(emptySet()) }
    val leases = read.value?.filter { it.id !in ended }.orEmpty()
    if (leases.isEmpty()) return
    val endError = session.copy.text("Dev", "lease.endFailed")
    NessieSection(title = session.copy.text("Dev", "lease.machineSection")) {
        leases.forEach { lease ->
            val agent = lease.obj("agent").text("name")
            val until = lease.text("expiresAt")
            NessieCard {
                NessieCardHeader(agent.ifEmpty { session.copy.text("Dev", "lease.agent") })
                NessieText(
                    listOf(session.copy.text("Dev", "lease.localApps"),
                        session.copy.text("Dev", "lease.until", "time" to session.copy.date(until)))
                        .joinToString(" · "),
                    role = NessieTextRole.Caption)
                val conversation = lease.optJSONObject("conversation")
                if (conversation != null && conversation.text("label").isNotEmpty()) {
                    NessieText(conversation.text("label"), role = NessieTextRole.Caption)
                }
                leaseActions.error?.let { NessieErrorState(endError, layout = NessieStateLayout.Inline) }
                PageButton(session.copy.text("Dev", "lease.end"), leaseActions.busy == null, margin = false) {
                    leaseActions.submit(lease.id, endError) {
                        session.post("/api/v1/executors/executor-leases/${segment(lease.id)}/end", JSONObject())
                        ended = ended + lease.id
                        leaseActions.refresh()
                    }
                }
            }
        }
    }
}
