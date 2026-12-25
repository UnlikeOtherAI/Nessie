package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.NessieEmailCanvas
import works.nessie.ui.NessieEmailEditor
import works.nessie.ui.NessieEmailPage
import works.nessie.ui.NessieEmailThumbnail
import works.nessie.ui.NessieEmailWidth
import works.nessie.ui.NessieErrorState
import works.nessie.ui.NessieOption
import works.nessie.ui.NessiePageHeader
import works.nessie.ui.NessiePageMargin
import works.nessie.ui.NessieSegmentedControl
import works.nessie.ui.NessieSpace
import works.nessie.ui.NessieSpinner
import works.nessie.ui.NessieStateLayout
import works.nessie.ui.NessieValueRow
import works.nessie.ui.nessieEmailPage
import works.nessie.ui.nessieEmailThumbnailIsKept

/** An email to draw. `sent` is what it went out with, which it keeps showing; null while it can still change. */
internal data class NewsletterEmail(val document: JSONObject, val sent: JSONObject? = null)

/** The email as the design system's canvas draws it. */
private suspend fun newsletterEmailPage(
    session: PageSession, store: NewsletterPictures, email: NewsletterEmail, hasLogo: Boolean,
): NessieEmailPage {
    val sent = email.sent
    val team = session.route.teams.firstOrNull { it.id == session.route.team }?.conversationLabel().orEmpty()
    val input = clientMarketingBody(
        "hasLogo" to if (sent == null) hasLogo else sent.text("logoUrl").isNotEmpty(),
        "language" to (sent?.text("language") ?: newsletterCopy(session, "native.languageCode")),
        "postalAddress" to (sent?.text("postalAddress") ?: store.postalAddress(session)),
        "teamName" to (sent?.text("teamName") ?: team),
    )
    return nessieEmailPage(session.render("emailCanvas", email.document, input) as JSONObject)
}

/** A newsletter's email drawn by the canvas, its pictures coming in as they are read. */
@Composable
internal fun NewsletterCanvas(
    session: PageSession, email: NewsletterEmail, width: NessieEmailWidth,
    listed: List<JSONObject>? = null, editor: NessieEmailEditor? = null,
) {
    val store = LocalNewsletterPictures.current
    val grant = LocalGrantRevision.current
    var page by remember { mutableStateOf<NessieEmailPage?>(null) }
    var pictures by remember { mutableStateOf(emptyMap<String, ImageBitmap>()) }
    var isLogoGone by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val hasLogo = !isLogoGone && !store.hasNoLogo
    LaunchedEffect(email, hasLogo, grant, attempt) {
        try {
            page = newsletterEmailPage(session, store, email, hasLogo)
            failed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        }
    }
    val sources = page?.sources.orEmpty()
    LaunchedEffect(sources, listed, grant, attempt) {
        val missing = sources.filter { it !in pictures }
        store.read(session, missing, NewsletterPictureSize.Full, email.sent, listed) { source, image ->
            if (image != null) pictures = pictures + (source to image) else if (source == "logo") isLogoGone = true
        }
    }
    if (failed) NessieErrorState(newsletterCopy(session, "native.failed"), onRetry = { attempt++ },
        layout = NessieStateLayout.Inline)
    val drawn = page
    if (drawn != null) NessieEmailCanvas(drawn, width, pictures = pictures, editor = editor)
    else if (!failed) NessieSpinner(label = session.copy("Loading…"))
}

/** From here on there is room for an email as a desktop shows it. */
private val newsletterWideFrom = 520.dp

/**
 * An email at a phone's or a desktop's width, a phone's first where there is no room for the other. `asksOnPhone`
 * leaves the choice there too; without it a phone edits at a phone's width, which is what its readers see.
 */
@Composable
internal fun NewsletterWidths(
    session: PageSession, asksOnPhone: Boolean, content: @Composable (NessieEmailWidth) -> Unit,
) {
    var chosen by remember { mutableStateOf<NessieEmailWidth?>(null) }
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val hasRoom = maxWidth >= newsletterWideFrom
        val asks = hasRoom || asksOnPhone
        val width = chosen?.takeIf { asks } ?: if (hasRoom) NessieEmailWidth.Wide else NessieEmailWidth.Phone
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
            if (asks) NessiePageMargin {
                NessieSegmentedControl(newsletterCopy(session, "preview.widthLabel"), width, { chosen = it }, listOf(
                    NessieOption(NessieEmailWidth.Phone, newsletterCopy(session, "preview.width.phone")),
                    NessieOption(NessieEmailWidth.Wide, newsletterCopy(session, "preview.width.desktop")),
                ))
            }
            content(width)
        }
    }
}

/** The email as its reader gets it: who it is from, its subject, and itself at a phone's or a desktop's width. */
@Composable
internal fun NewsletterPreview(
    session: PageSession, campaign: JSONObject, email: NewsletterEmail, subject: String, intro: String,
    listed: List<JSONObject>? = null,
) {
    val sender = listOf(campaign.text("fromName"), campaign.obj("sender").text("address"))
        .filter(String::isNotBlank).joinToString(" ")
    if (sender.isNotEmpty()) NessieValueRow(newsletterCopy(session, "preview.from"), sender)
    NessiePageHeader(subject, subtitle = intro)
    NewsletterWidths(session, asksOnPhone = true) { NewsletterCanvas(session, email, it, listed) }
}

internal val newsletterThumbnailSize = DpSize(150.dp, 188.dp)

/**
 * An email drawn small. It is read and drawn when it first comes into view, and once. `name` names this email as it
 * is now: another version of it has another name.
 */
@Composable
internal fun NewsletterThumbnail(session: PageSession, name: String, email: suspend () -> NewsletterEmail) {
    val store = LocalNewsletterPictures.current
    val grant = LocalGrantRevision.current
    val density = LocalDensity.current
    val load by rememberUpdatedState(email)
    val key = listOf(session.route.team, session.copy.locale.toLanguageTag(), name).joinToString("|")
    var page by remember(key) { mutableStateOf<NessieEmailPage?>(null) }
    var pictures by remember(key) { mutableStateOf(emptyMap<String, ImageBitmap>()) }
    // Drawn without a picture that could not be read: kept apart, so it is drawn again the next time.
    var isIncomplete by remember(key) { mutableStateOf(false) }
    LaunchedEffect(key, grant) {
        if (page != null || nessieEmailThumbnailIsKept(key, newsletterThumbnailSize, density)) return@LaunchedEffect
        try {
            val read = load()
            val drawing = newsletterEmailPage(session, store, read, !store.hasNoLogo)
            val found = mutableMapOf<String, ImageBitmap>()
            store.read(session, drawing.sources, NewsletterPictureSize.Small, read.sent) { source, image ->
                if (image != null) found[source] = image
            }
            val missing = drawing.sources.toSet() - found.keys
            val next = if ("logo" in missing) newsletterEmailPage(session, store, read, false) else drawing
            pictures = found
            isIncomplete = (missing - "logo").isNotEmpty()
            page = next
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // An empty card says no more than the row beside it does; opening the email says what is wrong.
        }
    }
    NessieEmailThumbnail(
        page, if (isIncomplete) "$key|incomplete" else key, newsletterThumbnailSize, pictures = pictures,
    )
}
