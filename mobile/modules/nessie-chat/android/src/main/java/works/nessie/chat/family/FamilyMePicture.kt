package works.nessie.chat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Paint
import android.graphics.RectF
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import works.nessie.ui.*

/** Every profile picture is a square PNG: a photo keeps its middle. */
private object FamilyPortrait {
    private const val SIDE = 512

    fun square(source: Bitmap): Bitmap {
        val scale = SIDE / minOf(source.width, source.height).coerceAtLeast(1).toFloat()
        val width = source.width * scale
        val height = source.height * scale
        val left = (SIDE - width) / 2
        val top = (SIDE - height) / 2
        return Bitmap.createBitmap(SIDE, SIDE, Bitmap.Config.ARGB_8888).also {
            Canvas(it).drawBitmap(
                source, null, RectF(left, top, left + width, top + height), Paint(Paint.FILTER_BITMAP_FLAG))
        }
    }

    /** A photo from the library, turned the way it was taken and no larger than it needs to be. */
    fun photo(context: Context, uri: Uri): Bitmap? = runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val least = minOf(info.size.width, info.size.height)
                if (least > SIDE * 2) decoder.setTargetSampleSize(least / SIDE)
            }
        } else {
            context.contentResolver.openInputStream(uri)?.use(BitmapFactory::decodeStream)
        }
    }.getOrNull()

    fun file(context: Context, picture: Bitmap): File =
        File.createTempFile("avatar", ".png", context.cacheDir).also { file ->
            file.outputStream().use { picture.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
}

/**
 * The person's picture: the one everyone in the family sees, and the family's portraits to pick
 * another from, or a photo. A portrait is saved as the person's ordinary profile picture; there is
 * no second kind of avatar (`admin/src/family/me/portraits.ts`).
 */
@Composable
internal fun FamilyMePicture(session: PageSession, userId: String, name: String) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    var chosen by remember(userId) { mutableStateOf<Painter?>(null) }
    var saving by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val stored = produceState("", userId) {
        if (userId.isNotEmpty()) {
            value = familyOptional { session.avatar("/api/v1/identity/users/${segment(userId)}/avatar") }.orEmpty()
        }
    }.value
    val picture = chosen ?: menuPicture(stored)

    fun save(read: () -> Bitmap?) {
        if (saving) return
        failed = false
        saving = true
        scope.launch {
            val square = withContext(Dispatchers.IO) { runCatching { read()?.let(FamilyPortrait::square) }.getOrNull() }
            val saved = square != null && familyTry {
                val file = withContext(Dispatchers.IO) { FamilyPortrait.file(context, square) }
                try {
                    session.upload(
                        Uri.fromFile(file).toString(), "avatar.png", "image/png", "/api/auth/me/avatar/uoa",
                        method = "PUT")
                } finally {
                    file.delete()
                }
            }
            if (saved) chosen = BitmapPainter(square.asImageBitmap())
            failed = !saved
            saving = false
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) save { FamilyPortrait.photo(context, uri) }
    }

    val status: (@Composable () -> Unit)? =
        if (saving) ({ NessieSpinner(label = session.fam("me.picture.saving")) }) else null
    NessieSection {
        NessieRowLayout(
            leading = { NessieAvatar(name, image = picture, size = NessieAvatarSize.Xl) }, trailing = status,
        ) {
            NessieText(name, role = NessieTextRole.Title)
            NessieText(
                session.fam("me.picture.seenByFamily"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
        }
    }
    NessieSection(Modifier.testTag("family.me.pictures"), title = session.fam("me.picture.title")) {
        FamilyCardBlock {
            NessieButtonRow {
                FamilyArt.avatars.forEachIndexed { index, portrait ->
                    val label = session.fam("me.picture.portrait", "number" to index + 1)
                    NessiePressable(
                        { save { FamilyArt.bytes(context, portrait)?.let { BitmapFactory.decodeByteArray(it, 0, it.size) } } },
                        feedback = NessieFeedback.Fade, enabled = !saving, label = label,
                    ) { NessieAvatar(label, image = familyArt(portrait), size = NessieAvatarSize.Xl) }
                }
                NessiePressable(
                    { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    feedback = NessieFeedback.Fade, enabled = !saving, label = session.fam("me.picture.photo"),
                ) {
                    NessieAvatar(session.fam("me.picture.photo"), icon = NessieIconName.Camera, size = NessieAvatarSize.Xl)
                }
            }
        }
        if (failed) FamilyRefusalLine(session.fam("me.picture.saveFailed"), inCard = true)
    }
}
