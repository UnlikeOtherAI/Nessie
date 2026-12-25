package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import works.nessie.ui.*

/**
 * Another mailbox, the person's own: the web's mailbox form (`MailboxConnectionForm`), which the work
 * app's accounts draw too. The server finds the mail servers from the address and password; when it
 * cannot, the form asks for one server, then the one leg still missing, then every setting by hand.
 */
@Composable
internal fun FamilySetupMailbox(session: PageSession) {
    val actions = rememberActions()
    var adding by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    // The mailboxes this person connected themselves. When they cannot be read, the row still offers one.
    val addresses = familyUncachedRead(session.route.owner, actions.version) {
        session.projObj("/api/v1/comms/mailbox-connections").rows("connections")
            .filter { it.text("scope") == "user" && it.text("ownerUserId") == session.route.user }
            .map { it.text("address") }
    }.value.orEmpty()
    val name = session.fam("setup.email.other.name")
    NessieListRow(
        name, subtitle = if (addresses.isEmpty()) session.fam("setup.email.other.detail") else addresses.joinToString(", "),
        leading = NessieRowLeading.Icon(NessieIconName.Mail), subtitleLines = 4,
    )
    FamilyCardBlock {
        val label = session.fam("setup.email.connectNamed", "name" to name)
        NessieButton(
            session.fam(if (addresses.isEmpty()) "setup.email.connect" else "setup.email.other.another"),
            { adding = true }, Modifier.testTag("family.setup.mailbox").semantics { contentDescription = label },
        )
    }
    NessieSheet(name, isPresented = adding, onClose = { if (!busy) adding = false }, size = NessieSheetSize.Large) {
        MailboxConnectForm(
            session,
            connected = {
                adding = false
                actions.refresh()
            },
            onBusy = { busy = it },
        )
    }
}
