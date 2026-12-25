package works.nessie.chat

import android.os.SystemClock
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun NewsletterContent(
    session: PageSession,
    path: String,
    id: String,
    campaign: JSONObject,
    actions: PageActions,
    exit: NewsletterExit,
    ready: Boolean,
    reloaded: (JSONObject) -> Unit,
) {
    val initial = campaign.optJSONObject("content")
    if (initial == null) {
        NessieErrorState(newsletterCopy(session, "campaign.notFound"), onRetry = actions::refresh)
        return
    }
    val readOnly = campaign.text("status") != "draft" || session.uri.getQueryParameter("preview") == "1"
    val writable by rememberUpdatedState(ready && !readOnly)
    val grant by rememberUpdatedState(LocalGrantRevision.current)
    if (readOnly) {
        // Scheduling from another session can replace a draft while Preview is off.
        // Use the admitted campaign, never the previous local editor contents.
        NewsletterPreview(session, campaign, NewsletterEmail(initial, campaign.optJSONObject("sendContext")),
            campaign.text("subject"), campaign.text("previewText"))
        return
    }
    var document by remember(path) { mutableStateOf(initial) }
    var revision by remember(path) { mutableIntStateOf(campaign.optInt("contentRevision")) }
    var saved by remember(path) {
        mutableStateOf(NewsletterSnapshot(initial.toString(), campaign.text("subject"), campaign.text("previewText")))
    }
    var confirmReload by remember(path) { mutableStateOf(false) }
    var failed by remember(path) { mutableStateOf(false) }
    var conflict by remember(path) { mutableStateOf(false) }
    var subject by remember(path) { mutableStateOf(saved.subject) }
    var intro by remember(path) { mutableStateOf(saved.intro) }
    var history by remember(path) { mutableStateOf(NewsletterHistory<NewsletterDraft>()) }
    var selection by remember(path) { mutableStateOf<String?>(null) }
    var over by remember(path) { mutableStateOf<NewsletterOver?>(null) }
    var preview by remember(path) { mutableStateOf(false) }
    var template by remember(path) { mutableStateOf("") }
    fun label(key: String) = newsletterCopy(session, key)
    fun draft() = NewsletterDraft(document, subject, intro)
    fun restore(next: NewsletterDraft) {
        document = next.document
        subject = next.subject
        intro = next.intro
        // A failed write is tried again on the next change, as on the web; a conflict is not.
        failed = false
    }
    fun replace(next: NewsletterDraft, source: String? = null) {
        history = history.record(draft(), source, SystemClock.elapsedRealtime())
        restore(next)
    }
    fun edit(next: JSONObject, source: String? = null) {
        replace(draft().copy(document = next), source)
    }
    fun snapshot() = NewsletterSnapshot(document.toString(), subject, intro)
    val current = snapshot()
    val dirty = current != saved
    // A tap during an autosave joins its writer. The destination only applies to that
    // attempt, so a failed save cannot navigate after a later, unrelated retry.
    var afterSave by remember(path) { mutableStateOf<String?>(null) }
    val canFinish = ready && afterSave == null && (actions.busy == null || actions.busy == "save")
    fun save(destination: String? = null, asTemplate: Boolean = false) {
        if (!writable || afterSave != null) return
        // Somebody else's email stands: leaving writes nothing over it.
        if (conflict) {
            if (destination != null) session.open(destination)
            return
        }
        if (actions.busy != null) {
            if (actions.busy == "save" && destination != null) afterSave = destination
            return
        }
        afterSave = destination
        val startGrant = grant
        val templateName = template.trim()
        val templateContent = document
        failed = false
        actions.submitRecovering("save", { error ->
            afterSave = null
            failed = true
            if (error.refusalCode == "NEWSLETTER_CONTENT_CONFLICT") conflict = true
            newsletterRefusal(session, error, label("builder.saveFailed"))
        }) {
            writeNewsletterEdits({ afterSave != null }, ::snapshot, { saved }) { sent ->
                check(writable && startGrant == grant)
                if (saved.body != sent.body) {
                    val next = session.exchange("$path/content", "PUT", clientMarketingBody(
                        "baseRevision" to revision, "content" to JSONObject(sent.body),
                    )).getJSONObject("data")
                    revision = next.getInt("contentRevision")
                    saved = saved.copy(body = sent.body)
                }
                val changes = sent.changedFields(saved)
                if (changes.isNotEmpty()) {
                    check(writable && startGrant == grant)
                    val updated = session.exchange(path, "PATCH", JSONObject(changes)).getJSONObject("data")
                    saved = saved.copy(
                        subject = if ("subject" in changes) updated.text("subject") else saved.subject,
                        intro = if ("previewText" in changes) updated.text("previewText") else saved.intro,
                    )
                    val reconciled = snapshot().reconcile(sent, saved)
                    subject = reconciled.subject
                    intro = reconciled.intro
                }
            }
            if (asTemplate) {
                check(writable && startGrant == grant)
                session.post("$newsletterApi/templates", clientMarketingBody(
                    "name" to templateName, "content" to templateContent,
                ))
                if (template.trim() == templateName) template = ""
            }
            val target = afterSave
            afterSave = null
            if (target != null && snapshot() == saved && writable && startGrant == grant) session.open(target)
        }
    }
    fun reload() {
        val startGrant = grant
        val before = snapshot()
        actions.submitRecovering("reload", { error ->
            if (error.accessLost) actions.refresh()
            newsletterRefusal(session, error, label("native.failed"))
        }) {
            val latest = session.get(path)
            // A failed read, new authorization or a keystroke after confirmation
            // must leave the old editor and revision untouched.
            check(latest.id == id && latest.optJSONObject("content") != null && latest.getInt("contentRevision") >= 0)
            check(startGrant == grant && writable && snapshot() == before)
            reloaded(latest)
        }
    }
    val campaignAddress = "$newsletterHome/campaigns/$id"
    NewsletterSaving(session, exit, actions, current, dirty, ready && !confirmReload, failed || conflict,
        campaignAddress, canFinish && !conflict) { destination -> save(destination) }
    NessieConfirm(confirmReload, label("builder.reload"),
        label(if (dirty) "native.discard" else "builder.reload"), label("actions.cancel"),
        onConfirm = { confirmReload = false; reload() }, onDismiss = { confirmReload = false })
    val pictures = NewsletterContentAssets(session, actions, canFinish) {
        save("$newsletterHome?tab=settings")
    }
    val state = when {
        conflict -> "conflict"
        failed -> "failed"
        dirty || actions.busy == "save" -> "pending"
        else -> "saved"
    }
    PageNote(label("builder.save.$state"))
    if (conflict) {
        NessieErrorState(label("builder.conflict"), layout = NessieStateLayout.Inline)
        PageButton(label("builder.reload"), ready && actions.busy == null) { reload() }
        NewsletterPreview(session, campaign, NewsletterEmail(document), subject, intro, pictures)
        return
    }
    if (failed) {
        NessieErrorState(label("builder.saveFailed"), layout = NessieStateLayout.Inline)
        PageButton(label("builder.retry"), ready && actions.busy == null) { save() }
    }
    val blocks = document.rows("content")
    // Undone, or taken away by the designer: nothing is left to edit.
    val selected = selection?.takeIf { NewsletterTree.find(it, blocks) != null }
    LaunchedEffect(selected) { if (selected == null && over == NewsletterOver.Settings) over = null }
    val builder = NewsletterBuilder(session, selected, read = { document.rows("content") },
        select = { selection = it }, show = { over = it }) { next, source ->
        edit(document.changing("content", JSONArray(next)), source)
    }
    val designing = NewsletterDesigner(session, draft(), pictures.orEmpty(), actions.busy == null) { replace(it) }
    val shown: @Composable () -> Unit = {
        NewsletterBuilderBar(session, builder, enabled = !designing && !preview,
            undo = history.past.lastOrNull()?.let { before ->
                { history = history.undone(draft()); restore(before) }
            },
            redo = history.future.lastOrNull()?.let { after ->
                { history = history.redone(draft()); restore(after) }
            })
    }
    val bar by rememberUpdatedState(shown)
    DisposableEffect(exit) {
        exit.bar = { bar() }
        onDispose { exit.bar = null }
    }
    // The designer's changes are watched as they are made; nobody else edits meanwhile.
    if (designing) {
        NewsletterWidths(session, asksOnPhone = false) {
            NewsletterCanvas(session, NewsletterEmail(document), it, pictures)
        }
        return
    }
    NessieSwitchRow(label("actions.preview"), preview, { preview = it })
    if (preview) {
        NewsletterPreview(session, campaign, NewsletterEmail(document), subject, intro, pictures)
    } else {
        NewsletterReplaceContent(session, actions) { replace(draft().applying(it)) }
        ClientMarketingField(label("setup.subjectLine"), subject, { subject = it.take(200) })
        ClientMarketingField(label("setup.previewText"), intro, { intro = it.take(200) })
        val rendered = readPage("newsletter-catalogue", actions.version) {
            session.render("catalogue", session.newsletterWords()) as JSONObject
        }
        if (rendered.failed) NessieErrorState(label("errors.notSaved"), onRetry = actions::refresh)
        val catalogue = rendered.value ?: return
        val style = document.obj("root").obj("props")
        NewsletterContentStyle(session, catalogue, style) { next ->
            edit(document.changing("root", clientMarketingBody("props" to next)), "root")
        }
        NewsletterOutline(session, blocks, selected, builder::open)
        NewsletterWidths(session, asksOnPhone = false) {
            NewsletterCanvas(session, NewsletterEmail(document), it, pictures, builder.editor())
        }
        CompositionLocalProvider(LocalNewsletterPicturesChanged provides actions::refresh) {
            NewsletterBuilderSheet(session, builder, over, blocks, catalogue, pictures, style.text("accentColor"))
        }
    }
    PageButton(label("native.save"), dirty && ready && actions.busy == null) { save() }
    PageButton(label("builder.done"), canFinish) { save(campaignAddress) }
    PageButton(label("builder.reload"), ready && actions.busy == null) { confirmReload = true }
    ClientMarketingField(label("template.name"), template, { template = it.take(120) })
    PageButton(label("builder.saveTemplate"), template.isNotBlank() && ready && actions.busy == null) {
        save(asTemplate = true)
    }
}
