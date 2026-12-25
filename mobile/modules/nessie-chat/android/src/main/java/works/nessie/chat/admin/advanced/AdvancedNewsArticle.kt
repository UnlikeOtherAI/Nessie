package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

private const val NEWS = "$ADVANCED_ANNOUNCEMENTS/news"
private const val IMAGE_BYTES = 5L * 1024 * 1024
private val IMAGE_TYPES = arrayOf("image/png", "image/jpeg", "image/webp", "image/gif")

private data class AdvancedNewsDraft(
    val title: String = "", val text: String = "", val image: String = "", val video: String = "",
    val published: Boolean = false,
) {
    fun body(published: Boolean = this.published): JSONObject = JSONObject().put("title", title).put("body", text)
        .put("imageUrl", image.ifEmpty { JSONObject.NULL }).put("youtubeUrl", video.ifEmpty { JSONObject.NULL })
        .put("published", published)
}

/** A picture News cannot take: the wrong kind, too large, or unreadable. */
private class AdvancedPictureRefused : Exception()

/** Puts the picture on an article that exists and answers with its address. */
private suspend fun uploadPicture(session: AdminSession, context: Context, file: AdminDocument, id: String): String {
    val type = advancedType(context, file.uri)
    val small = try {
        withContext(Dispatchers.IO) {
            context.contentResolver.openAssetFileDescriptor(file.uri, "r")?.use { it.length <= IMAGE_BYTES }
        } ?: false
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        false
    }
    if (type !in IMAGE_TYPES || !small) throw AdvancedPictureRefused()
    val path = NEWS + "/" + segment(id) + "/image"
    val answer = session.page.upload(file.uri.toString(), file.name, type, path, IMAGE_BYTES)
    return answer.text("imageUrl").also { check(it.isNotEmpty()) }
}

/**
 * One article of News. An existing one saves as it changes; a new one is made when the person asks.
 * [finish] says whether what closed was published.
 */
@Composable
internal fun AdvancedNewsArticle(
    session: AdminSession, article: JSONObject?, changed: () -> Unit, finish: (Boolean) -> Unit,
) {
    val context = LocalContext.current
    val actions = rememberAdvancedActions(session)
    val autosave = rememberAdvancedAutosave()
    var draft by remember {
        mutableStateOf(
            if (article == null) AdvancedNewsDraft() else AdvancedNewsDraft(
                article.text("title"), article.text("body"), article.text("imageUrl"), article.text("youtubeUrl"),
                article.text("publishedAt").isNotEmpty(),
            ),
        )
    }
    var tried by remember { mutableStateOf(false) }
    var file by remember { mutableStateOf<AdminDocument?>(null) }
    var fileError by remember { mutableStateOf<String?>(null) }
    // The draft a refused picture belongs to, so trying again never makes a second article.
    var made by remember { mutableStateOf<String?>(null) }
    val busy = actions.busy != null
    fun refused(error: Exception): String {
        if (error !is AdvancedPictureRefused) return session.adminText("announcements.articleSaveFailed")
        // Said beside the picture, not twice.
        fileError = session.adminText("announcements.imageTooLarge")
        file = null
        return ""
    }
    fun change(next: AdvancedNewsDraft, now: Boolean = false) {
        if (next == draft) return
        draft = next
        tried = true
        if (article == null) return
        if (next.title.isBlank()) return autosave.forget()
        autosave.save(now, { autosave.refusal = session.adminText("announcements.articleSaveFailed") }) {
            session.put(NEWS + "/" + segment(article.id), next.body())
            changed()
        }
    }
    fun attach(chosen: AdminDocument) {
        if (article == null) return
        // What was typed last goes first, so the picture is never written over by an older address.
        autosave.flush()
        actions.run("image", recover = { refused(it) }) {
            while (autosave.state == NessieSaveState.Saving) delay(100)
            draft = draft.copy(image = uploadPicture(session, context, chosen, article.id))
            file = null
            changed()
        }
    }
    fun create() {
        tried = true
        if (draft.title.isBlank()) return
        actions.run("create", recover = { refused(it) }) {
            val picture = file
            val first = draft.body(published = picture == null && draft.published)
            val known = made
            val saved = if (known == null) session.post(NEWS, first)
                else session.put(NEWS + "/" + segment(known), first)
            if (picture != null) {
                made = saved.id
                changed()
                draft = draft.copy(image = uploadPicture(session, context, picture, saved.id))
                file = null
                if (draft.published) session.put(NEWS + "/" + segment(saved.id), draft.body())
            }
            finish(draft.published)
        }
    }
    ArticleFields(session, draft, tried, !busy, { next -> change(next) }) {
        AdvancedFilePick(
            session, session.adminText("announcements.imageFile"), IMAGE_TYPES, file,
            help = session.adminText("announcements.imageHelp"), error = fileError, enabled = !busy,
        ) { chosen ->
            fileError = if (chosen == null) session.adminText("announcements.imageTooLarge") else null
            if (chosen != null) {
                file = chosen
                attach(chosen)
            }
        }
    }
    NessieSection {
        NessieSwitchRow(
            session.adminText("announcements.published"), draft.published,
            { if (!busy) change(draft.copy(published = it), now = true) },
        )
    }
    AdvancedOutcome(actions)
    if (article == null) AdvancedButton(
        if (busy) session.adminText("announcements.creating") else session.adminText("announcements.createArticle"),
        variant = NessieButtonVariant.Primary, loading = busy, enabled = fileError == null, onClick = ::create,
    ) else {
        AdvancedSaveLine(autosave)
        val waiting = file
        if (actions.error != null && waiting != null) AdvancedButton(
            session.adminText("common.retry"), loading = busy,
        ) { attach(waiting) }
        DeleteArticle(session, actions) {
            autosave.forget()
            actions.run("delete", session.adminText("announcements.articleDeleteFailed"), exactly = true) {
                session.delete(NEWS + "/" + segment(article.id))
                finish(false)
            }
        }
    }
}

@Composable
private fun ArticleFields(
    session: AdminSession, draft: AdvancedNewsDraft, tried: Boolean, enabled: Boolean,
    change: (AdvancedNewsDraft) -> Unit, picture: @Composable () -> Unit,
) {
    AdvancedInput(
        session.adminText("announcements.header"), draft.title, { change(draft.copy(title = it.take(180))) },
        required = true, enabled = enabled,
        error = if (tried && draft.title.isBlank()) session.adminText("common.required") else null,
    )
    AdvancedLongInput(
        session.adminText("announcements.text"), draft.text, { change(draft.copy(text = it)) },
        help = session.adminText("announcements.textHelp"), lines = 6, most = 20, enabled = enabled,
    )
    AdvancedInput(
        session.adminText("announcements.imageUrl"), draft.image, { change(draft.copy(image = it)) },
        help = session.adminText("announcements.imageUrlHelp"), code = true, enabled = enabled,
    )
    picture()
    AdvancedInput(
        session.adminText("announcements.youtube"), draft.video, { change(draft.copy(video = it)) },
        help = session.adminText("announcements.youtubeHelp"), code = true, enabled = enabled,
    )
}

@Composable
private fun DeleteArticle(session: AdminSession, actions: AdvancedActions, delete: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    AdvancedButton(
        session.adminText("announcements.delete"), destructive = true, loading = actions.busy == "delete",
        enabled = actions.busy == null,
    ) { asking = true }
    NessieConfirm(
        isPresented = asking, title = session.adminText("announcements.deleteTitle"),
        confirmTitle = session.adminText("announcements.deleteConfirm"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            asking = false
            delete()
        },
        onDismiss = { asking = false }, message = session.adminText("announcements.deleteBody"), destructive = true,
    )
}
