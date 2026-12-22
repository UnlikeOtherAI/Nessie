package works.nessie.chat

import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieMenuItem

/** Everything a person can do with a prepared message besides sending it now. */
internal class OutboxMore(
    private val session: PageSession, private val edit: OutboxEdit, private val editable: Boolean,
    private val canSend: Boolean, private val signature: ComposerSignature,
    private val show: (OutboxPanel) -> Unit, private val schedule: () -> Unit, private val skip: () -> Unit,
) {
    private val item = edit.item
    private val email = item.text("channel") == "email"
    private fun label(key: String) = outreachCopy(session, key)

    fun sections(): List<List<NessieMenuItem>> = listOf(
        if (editable) answers() else emptyList(),
        if (editable && email) listOf(tracking()) + signing() else emptyList(),
        reading(),
        if (editable) listOf(NessieMenuItem(label("b.actions.skip"), NessieIconName.MinusCircle, onClick = skip))
        else emptyList(),
    ).filter { it.isNotEmpty() }

    private fun answers() = listOfNotNull(
        NessieMenuItem(label("b.actions.schedule"), NessieIconName.CalendarClock, enabled = canSend, onClick = schedule),
        if (item.isNull("agent")) null
        else NessieMenuItem(label("b.actions.sendBack"), NessieIconName.Reply) { show(OutboxPanel.SendBack) },
    )

    private fun tracking(): NessieMenuItem {
        val title = label("b.tracking.label")
        if (item.text("trackingDisabledBy") == "team") {
            return NessieMenuItem("$title: ${label("b.tracking.teamOff")}", NessieIconName.EyeOff) {
                session.open("/comms/email-tracking")
            }
        }
        val allowed = item.optBoolean("trackingAllowed", true)
        val on = allowed && edit.draft["trackOpens"] != false
        return NessieMenuItem(title, NessieIconName.Eye, enabled = allowed, isSelected = on) {
            edit.draft += "trackOpens" to !on
        }
    }

    private fun signing() = listOfNotNull(
        if (signature.choices.isEmpty()) null
        else NessieMenuItem(label("s.library.myChoice"), NessieIconName.PencilLine) { show(OutboxPanel.Signature) },
        if (!signature.canTurnOn) null
        else NessieMenuItem(label("s.compose.turnOn"), NessieIconName.PencilLine) { signature.turnOn() },
        if (!signature.canAdd) null
        else NessieMenuItem(label("s.compose.addCompany"), NessieIconName.PencilLine) { signature.add() },
    )

    private fun reading(): List<NessieMenuItem> {
        val prepared = item.obj("agentMessage").outboxFields()
        val changed = prepared.any { (key, value) -> edit.draft[key] != value }
        return listOfNotNull(
            if (!editable || !changed) null
            else NessieMenuItem(label("b.message.restore"), NessieIconName.Undo) { edit.draft += prepared },
            if (item.optInt("contentVersion") <= 1 && item.text("status") !in listOf("scheduled", "sending", "sent")) null
            else NessieMenuItem(label("b.history.title"), NessieIconName.History) { show(OutboxPanel.History) },
            if (item.text("reason").isEmpty() && item.rows("findings").isEmpty() && item.rows("evidence").isEmpty()) null
            else NessieMenuItem(label("b.brief.title"), NessieIconName.CircleHelp) { show(OutboxPanel.Reasons) },
        )
    }
}
