package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

private sealed interface MailThreadSheet {
    data object Ticket : MailThreadSheet
    data object Share : MailThreadSheet
    data object Question : MailThreadSheet
    data object Move : MailThreadSheet
    data class Finance(val file: MailFile) : MailThreadSheet
    data class Document(val file: MailFile) : MailThreadSheet
}

/** One conversation of a mailbox, newest message first, with everything a person can do with it. */
@Composable
internal fun MailThread(
    session: PageSession, account: AndroidMailAccount, grant: JSONObject, accounts: List<JSONObject>,
    thread: String, folder: String?, actions: PageActions, onFailed: () -> Unit,
    onRemoved: () -> Unit = { session.emit("back") },
) {
    val source = remember(session, account, thread, folder) { MailBridgeSource(session, account, thread, folder) }
    val path = source.path(source.base)
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) { session.readMail(path) }
    var sheet by remember(path) { mutableStateOf<MailThreadSheet?>(null) }
    val latestFailure by rememberUpdatedState(onFailed)
    LaunchedEffect(path, read.failed) { if (read.failed) latestFailure() }
    val data = read.value
    val messages = data?.rows("messages").orEmpty()
    val readError = markMailRead(session, source, account, thread, messages, sheet == null && !read.failed, actions)
    if (data == null) {
        if (read.failed) NessieErrorState(session.mail("mail.loadConversationError"), onRetry = actions::refresh)
        else NessieSpinner(label = session.copy("Loading…"))
        return
    }
    val latest = messages.lastOrNull()
    val subject = listOfNotNull(latest, messages.firstOrNull()).map { it.text("subject") }
        .firstOrNull(String::isNotBlank).orEmpty()
    val answer: (JSONObject, String) -> Unit = { message, mode ->
        session.open(clientsQuery(account.path + "/compose",
            mapOf("threadId" to thread, "reply" to message.id, "mode" to mode, "folder" to folder)))
    }
    fun organise(action: String, target: String? = null) = actions.submitRecovering(action, {
        session.mailFailure(it, "mail.actions.organiseFailed")
    }) {
        val body = mailThreadBody(thread, action, folder, target)
        val confirmed = session.post(account.endpoint + "/threads/organise", body).confirmedMailThreads()
        // An answer that does not name the conversation changed nothing.
        check(thread in confirmed)
        MailListedRows.apply(session, account, thread, action)
        if (action in setOf("archive", "trash", "move")) onRemoved() else actions.refresh()
    }
    val mailbox = grant.text("address")
    NessiePageMargin {
        NessieText(subject.ifEmpty { session.mail("mail.noSubject") }, role = NessieTextRole.Heading, isHeading = true,
            selectable = true)
        MailLine(listOf(mailAccountTitle(grant), mailbox).filter(String::isNotEmpty).distinct().joinToString(" · "))
    }
    MailThreadBar(session, account, thread, latest, latest != null && latest.answersMore(mailbox), messages,
        actions.busy == null, answer, ::organise) { sheet = it }
    readError?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    if (read.failed) {
        NessieErrorState(session.mail("mail.loadConversationError"), layout = NessieStateLayout.Inline,
            onRetry = actions::refresh)
    }
    if (data.optBoolean("earlierMessagesMayExist")) NessiePageMargin { MailLine(session.mail("compose.earlier")) }
    val write = rememberMailWriter(session, account, thread, folder, actions)
    val messageActions = MailMessageActions(
        answer = answer,
        write = { message, link ->
            write("mailto", listOf(thread, message.id, link.to, link.subject, link.body), null, link)
        },
        resend = { message, report ->
            write("resend", listOf("resend", "original", folder, thread, message.id), folder,
                mailResend(report, messages))
        },
        save = { sheet = MailThreadSheet.Document(it) },
        sendToFinance = { sheet = MailThreadSheet.Finance(it) },
        download = rememberMailFileSaver(session, actions),
    )
    val own = ownMailAddresses(session, account, accounts)
    for (message in messages.asReversed()) key(message.id) {
        val sender = mailAddress(message.text("from")).lowercase()
        val sentHere = message.optBoolean("providerSent")
        MailMessageCard(session, source, message, isOwn = sentHere || sender in own,
            isExternal = externalSender(sender, mailbox, sentHere), answersMore = message.answersMore(mailbox),
            work = actions, actions = messageActions)
    }
    val toast = LocalClientsToast.current
    val made: (MailMade) -> Unit = { toast(it.toast(session)) }
    val close = { sheet = null }
    when (val open = sheet) {
        null -> Unit
        MailThreadSheet.Ticket -> MailTicketSheet(session, source, messages.firstOrNull()?.text("subject").orEmpty(),
            MailListedRows.of(session, account, thread)?.snippet.orEmpty(),
            messages.any { it.rows("attachments").isNotEmpty() }, close, made)
        MailThreadSheet.Share -> MailShareSheet(session, source, subject, close, made)
        MailThreadSheet.Question -> MailAskAgent(session,
            MailQuestion(mailAccountTitle(grant), account.source, folder, thread, subject), close)
        MailThreadSheet.Move -> NessieSheet(session.copy("Move to…"), true, close, mailAccountTitle(grant)) {
            MailFolders(session, account, actions, folder) {
                close()
                organise("move", it)
            }
        }
        is MailThreadSheet.Finance -> MailFinanceSheet(session, source,
            messages.firstOrNull { it.id == open.file.message }?.mailFiles().orEmpty().filter { it.finance },
            open.file, close, made)
        is MailThreadSheet.Document -> MailSaveDocument(session, source, open.file, close, made)
    }
}

private fun JSONObject.answersMore(own: String) = replyPeople(own, true).count > replyPeople(own, false).count

/** What can be done with the whole conversation. */
@Composable
private fun MailThreadBar(
    session: PageSession, account: AndroidMailAccount, thread: String, latest: JSONObject?, answersMore: Boolean,
    messages: List<JSONObject>, ready: Boolean, answer: (JSONObject, String) -> Unit,
    organise: (String, String?) -> Unit, open: (MailThreadSheet) -> Unit,
) {
    val listed = MailListedRows.of(session, account, thread)
    val flagged = listed?.flagged == true
    val unread = listed?.unread == true
    val receipt = messages.firstNotNullOfOrNull { message -> message.mailFiles().firstOrNull { it.finance } }
    NessiePageMargin {
        NessieButtonRow {
            if (latest != null) {
                NessieIconButton(NessieIconName.Reply, session.mail("compose.reply"), { answer(latest, "reply") })
                NessieIconButton(NessieIconName.ForwardMail, session.mail("compose.forward"), {
                    answer(latest, "forward")
                })
            }
            NessieIconButton(NessieIconName.Archive, session.mail("mail.actions.archive"), {
                organise("archive", null)
            }, enabled = ready)
            NessieIconButton(NessieIconName.Trash, session.mail("mail.actions.trash"), {
                organise("trash", null)
            }, enabled = ready)
            NessieMoreButton(listOf(
                listOfNotNull(
                    if (latest == null || !answersMore) null
                    else NessieMenuItem(session.mail("compose.replyAll"), NessieIconName.Reply) {
                        answer(latest, "replyAll")
                    },
                    NessieMenuItem(session.mail("help.askAgent"), NessieIconName.Sparkles) {
                        open(MailThreadSheet.Question)
                    },
                ),
                listOf(
                    NessieMenuItem(session.mail(if (flagged) "mail.actions.unflag" else "mail.actions.flag"),
                        NessieIconName.Flag, enabled = ready) { organise(if (flagged) "unflag" else "flag", null) },
                    NessieMenuItem(session.mail(if (unread) "mail.actions.markRead" else "mail.actions.markUnread"),
                        NessieIconName.Mail, enabled = ready) {
                        organise(if (unread) "mark_read" else "mark_unread", null)
                    },
                    NessieMenuItem(session.copy("Move to…"), NessieIconName.Folder, enabled = ready) {
                        open(MailThreadSheet.Move)
                    },
                ),
                listOfNotNull(
                    NessieMenuItem(session.mail("bridges.createTicket"), NessieIconName.Checklist) {
                        open(MailThreadSheet.Ticket)
                    },
                    receipt?.let { file ->
                        NessieMenuItem(session.mail("bridges.sendToFinance"), NessieIconName.Credits) {
                            open(MailThreadSheet.Finance(file))
                        }
                    },
                    NessieMenuItem(session.mail("bridges.shareInChannel"), NessieIconName.Share) {
                        open(MailThreadSheet.Share)
                    },
                ),
            ))
        }
    }
}

/** Tells the mailbox what was read, once for each set of messages, and says why when it could not. */
@Composable
private fun markMailRead(
    session: PageSession, source: MailBridgeSource, account: AndroidMailAccount, thread: String,
    messages: List<JSONObject>, shown: Boolean, actions: PageActions,
): String? {
    var reported by remember(source.base, source.folder) { mutableStateOf<List<String>>(emptyList()) }
    var problem by remember(source.base, source.folder) { mutableStateOf<String?>(null) }
    val visible = pageCanAcknowledge() && shown
    val ids = messages.map { it.id }.filter(String::isNotEmpty).distinct()
    LaunchedEffect(source, visible, ids, LocalGrantRevision.current) {
        if (!visible || ids.isEmpty() || ids == reported) return@LaunchedEffect
        // Noted even when there is nothing to tell: what the person marks unread later stays unread. Mail that
        // arrives while the conversation is open is newer than the row it was opened from, so it is always told.
        val opening = reported.isEmpty()
        reported = ids
        if (opening && MailListedRows.of(session, account, thread)?.unread == false) return@LaunchedEffect
        try {
            source.post("read", JSONObject().put("messageIds", JSONArray(ids.take(200))))
            problem = null
            MailListedRows.apply(session, account, thread, "mark_read")
            actions.refresh()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = if (error.mailCode == "PROVIDER_FAILED" || (error as? PageFailure)?.code == "HTTP_403") {
                session.mail("mail.markReadError")
            } else session.mailFailure(error, "mail.markReadError")
        }
    }
    return problem
}

/** The person's own addresses, lower-cased: this mailbox, their personal ones and the one they sign in with. */
@Composable
private fun ownMailAddresses(
    session: PageSession, account: AndroidMailAccount, accounts: List<JSONObject>,
): Set<String> {
    val login = readPage("mail-login" to session.route.user, 0) {
        session.get("/api/auth/me").obj("user").text("email")
    }
    val mailboxes = accounts.filter { it.text("scope") == "personal" || it.androidMailAccount() == account }
        .map { it.text("address") }
    return (mailboxes + login.value.orEmpty()).map(String::lowercase).filter(String::isNotEmpty).toSet()
}

/** Opens the composer on words that came from an email. The same words open the draft already started from them. */
@Composable
private fun rememberMailWriter(
    session: PageSession, account: AndroidMailAccount, thread: String, folder: String?, actions: PageActions,
): (purpose: String, name: List<String?>, folder: String?, MailLink) -> Unit {
    val context = LocalContext.current.applicationContext
    return remember(session, account, thread, folder, actions, context) {
        { purpose, name, place, draft ->
            actions.submit(purpose, session.copy("mail.saveDraftFailed")) {
                val key = UUID.nameUUIDFromBytes(JSONArray(name).toString().toByteArray(Charsets.UTF_8))
                val address = clientsQuery(account.path + "/compose",
                    mapOf("compose" to key.toString(), "folder" to place))
                val store = ClientDraftStore(context, session.route, mailDraftName(account.endpoint, address))
                if (store.read().length() == 0) {
                    val form = JSONObject().put("toText", mailRecipientText(recipients(draft.to)))
                        .put("subject", draft.subject).put("body", draft.body)
                    store.save(JSONObject().put("form", form).put("createKey", UUID.randomUUID().toString()))
                }
                session.open(address)
            }
        }
    }
}
