package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import works.nessie.ui.*

private val pictureHeight = 160.dp
private val pictureMarkup = """!\[((?:\\.|[^\]\\\n])*)\]\(/api/attachments/([a-fA-F0-9-]{36})(#play)?\)"""
private val picturePattern =
    Regex("""\[$pictureMarkup\]\((<[^>\n]+>|(?:\\.|[^()\\\s]|\([^()\s]*\))+)\)|$pictureMarkup""")
private val pictureEscape = Regex("""\\([\\`*_\[\]<>])""")

/** A picture as an email's Markdown holds it, with the address it opens. */
internal data class OutreachPicture(
    val range: IntRange, val source: String, val attachment: String, val alt: String, val href: String, val play: Boolean,
) {
    /** The email with this picture written anew, or taken out. Unchanged if the text moved on meanwhile. */
    fun replaced(words: String, markup: String): String =
        if (range.last < words.length && words.substring(range) == source) words.replaceRange(range, markup) else words
}

internal fun outreachPictures(words: String): List<OutreachPicture> = picturePattern.findAll(words).mapNotNull { match ->
    val linked = match.groupValues[4].isNotEmpty()
    val first = if (linked) 1 else 5
    val (alt, attachment, play) = match.groupValues.subList(first, first + 3)
    if (!mailIdentifier(attachment)) null
    else OutreachPicture(match.range, match.value, attachment, alt.replace(pictureEscape, "$1"),
        match.groupValues[4].removeSurrounding("<", ">"), play.isNotEmpty())
}.toList()

/** A picture at its own proportions, as wide as the page or `maxHeight` tall, whichever comes first. */
@Composable
internal fun OutreachImage(image: ImageBitmap, description: String, maxHeight: Dp, modifier: Modifier = Modifier) {
    Image(image, description, modifier.heightIn(max = maxHeight)
        .aspectRatio(image.width.toFloat() / image.height.coerceAtLeast(1)))
}

/** The pictures of an email under its text. Tap one to describe it, link it or take it out. */
@Composable
internal fun OutreachPictures(session: PageSession, words: String, change: ((String) -> Unit)?) {
    val pictures = remember(words) { outreachPictures(words) }
    var editing by remember { mutableStateOf<OutreachPicture?>(null) }
    for ((index, picture) in pictures.withIndex()) key(index, picture.attachment) {
        val path = "/api/attachments/${picture.attachment}/thumbnail"
        val cache = LocalContext.current.cacheDir
        val read = readPageWithPolicy(path to LocalGrantRevision.current, 0, true) {
            session.attachmentImage(path, cache).asImageBitmap()
        }
        val open = if (change == null) null else ({ editing = picture })
        val image = read.value
        when {
            image == null -> NessieAttachmentPill(picture.alt, onClick = open,
                icon = if (picture.play) NessieIconName.FileVideo else NessieIconName.Image)
            open == null -> OutreachImage(image, picture.alt, pictureHeight)
            else -> NessiePressable(open, feedback = NessieFeedback.Fade, label = outreachCopy(session, "p.pictureActions")) {
                OutreachImage(image, picture.alt, pictureHeight)
            }
        }
    }
    val picture = editing ?: return
    OutreachPictureSheet(session, picture, { editing = null }) { change?.invoke(picture.replaced(words, it)) }
}

private fun pictureLink(target: String) = target.length <= 2000 && target.none { it.isWhitespace() || it in "<>\\" } &&
    (target.isEmpty() || target.startsWith("/documents/") ||
        Uri.parse(target).scheme?.lowercase() in setOf("https", "http", "mailto", "tel"))

@Composable
private fun OutreachPictureSheet(
    session: PageSession, picture: OutreachPicture, close: () -> Unit, write: (String) -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    var alt by remember(picture) { mutableStateOf(picture.alt) }
    var href by remember(picture) { mutableStateOf(picture.href) }
    var play by remember(picture) { mutableStateOf(picture.play) }
    fun finish(markup: String) { write(markup); close() }
    NessieSheet(label("p.pictureActions"), isPresented = true, onClose = close,
        confirm = NessieSheetAction(label("t.variant.save"), pictureLink(href)) {
            finish(OutreachMarkup.picture(picture.attachment, alt, href, play && href.isNotEmpty()))
        }) {
        NessiePageMargin {
            NessieFormField(label("p.describePicture")) {
                NessieTextField(alt, { alt = it }, label("p.describePicture"), maxLength = 300)
            }
        }
        NessiePageMargin {
            NessieFormField(label("p.pictureLinkField")) {
                NessieTextField(href, { href = it }, "https://",
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false))
            }
        }
        if (href.isNotEmpty()) NessieSwitchRow(label("p.playButton"), play, { play = it })
        NessiePageMargin {
            NessieButton(label("p.removePicture"), { finish("") }, icon = NessieIconName.Trash, destructive = true)
        }
    }
}
