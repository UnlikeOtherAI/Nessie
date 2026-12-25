package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

private data class MailFolderKind(val title: String, val icon: NessieIconName)

private val mailFolderKinds = mapOf(
    "inbox" to MailFolderKind("Inbox", NessieIconName.Inbox),
    "flagged" to MailFolderKind("Flagged", NessieIconName.Flag),
    "drafts" to MailFolderKind("Drafts", NessieIconName.File),
    "sent" to MailFolderKind("Sent", NessieIconName.Send),
    "archive" to MailFolderKind("Archive", NessieIconName.Archive),
    "junk" to MailFolderKind("Junk", NessieIconName.ShieldAlert),
    "trash" to MailFolderKind("Trash", NessieIconName.Trash),
)

/** A folder the provider names for everyone is named in the person's language. */
internal fun PageSession.mailFolderTitle(folder: JSONObject): String =
    mailFolderKinds[folder.text("role")]?.let { copy(it.title) }
        ?: folder.text("name").ifEmpty { folder.text("label").ifEmpty { folder.id } }

@Composable
private fun readMailFolders(session: PageSession, account: AndroidMailAccount, actions: PageActions): Read<JSONObject> {
    val route = account.endpoint + "/folders"
    return readPageWithPolicy(route, actions.version, clearOnAccessLoss = true) { session.readMail(route) }
}

/** The name of the open folder. Its id is the provider's own and says nothing to a person. */
@Composable
internal fun mailFolderTitle(
    session: PageSession, account: AndroidMailAccount, actions: PageActions, folder: String?,
): String {
    val inbox = session.mail("inbox")
    if (folder == null || folder.equals("INBOX", true)) return inbox
    val folders = readMailFolders(session, account, actions).value?.rows("folders").orEmpty()
    return folders.firstOrNull { it.id == folder }?.let(session::mailFolderTitle) ?: session.copy("Folder")
}

/** The folders of one mailbox to choose from, with what waits unread in each. */
@Composable
internal fun MailFolders(
    session: PageSession, account: AndroidMailAccount, actions: PageActions, current: String? = null,
    pick: (String) -> Unit,
) {
    val result = readMailFolders(session, account, actions)
    if (result.failed) {
        NessieErrorState(
            session.mail("inbox.foldersLoadFailed"), layout = NessieStateLayout.Inline, onRetry = actions::refresh,
        )
    }
    if (result.loading && result.value == null) NessieSpinner(label = session.copy("Loading…"))
    result.value?.rows("folders")
        ?.filter { it.optBoolean("selectable", true) || it.text("role") == "inbox" }
        ?.forEach { row ->
            val id = row.id.ifEmpty { row.text("folderId") }
            if (id.isBlank()) return@forEach
            val unread = row.optInt("unreadCount")
            NessieListRow(
                session.mailFolderTitle(row),
                leading = NessieRowLeading.Icon(mailFolderKinds[row.text("role")]?.icon ?: NessieIconName.Folder),
                accessory = when {
                    id == current -> NessieRowAccessory.Check
                    unread > 0 -> NessieRowAccessory.Badge(unread)
                    else -> null
                },
                isEmphasized = unread > 0,
                onClick = { pick(id) },
            )
        }
}
