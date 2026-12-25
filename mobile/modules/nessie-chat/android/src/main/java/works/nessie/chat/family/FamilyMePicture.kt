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
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.family.ui.*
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
 * no second kind of avatar (`admin/src/family/me/portraits.ts`). A child finds the choices open; a
 * grown-up opens them when they want another picture.
 */
@Composable
internal fun FamilyMePicture(session: PageSession, userId: String, name: String, colour: FamPersonColour) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    var chosen by remember(userId) { mutableStateOf<Painter?>(null) }
    var saving by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var choosing by remember { mutableStateOf(false) }
    val isGrownUp = LocalFamView.current == FamView.GrownUp
    val picture = chosen ?: familyPicture(session, userId)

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
            if (saved) {
                chosen = BitmapPainter(square.asImageBitmap())
                choosing = false
            }
            failed = !saved
            saving = false
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) save { FamilyPortrait.photo(context, uri) }
    }

    val muted = LocalFamPalette.current.inkMuted
    NessiePageMargin {
        Row(
            horizontalArrangement = Arrangement.spacedBy(FamSpace.page), verticalAlignment = Alignment.CenterVertically,
        ) {
            FamDisc(FamPerson(userId, name, colour, picture), size = FamDiscSize.Hero)
            Column(verticalArrangement = Arrangement.spacedBy(FamSpace.hair)) {
                FamText(name, FamType.Lead)
                FamText(
                    session.fam(if (saving) "me.picture.saving" else "me.picture.seenByFamily"), FamType.Note,
                    colour = muted,
                )
                if (isGrownUp) FamLink(session.fam("me.picture.title"), { choosing = !choosing })
            }
        }
    }
    if (choosing || !isGrownUp) FamilyStack(Modifier.testTag("family.me.pictures")) {
        FamSection(session.fam("me.picture.title").takeUnless { isGrownUp }) {
            // Null is the last tile: a photo of the person's own.
            FamGrid(FamilyArt.avatars.withIndex() + null, 72.dp) { choice ->
                if (choice == null) {
                    FamilyPictureTile(session.fam("me.picture.photo"), enabled = !saving, onClick = {
                        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                    }) { NessieIcon(NessieIconName.Camera, size = NessieIconSize.Lg) }
                } else {
                    val art = familyArt(choice.value)
                    FamilyPictureTile(
                        session.fam("me.picture.portrait", "number" to choice.index + 1), enabled = !saving,
                        onClick = {
                            save {
                                FamilyArt.bytes(context, choice.value)
                                    ?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
                            }
                        },
                    ) { if (art != null) Image(art, contentDescription = null, Modifier.fillMaxSize()) }
                }
            }
            if (failed) FamilyRefusal(session.fam("me.picture.saveFailed"))
        }
    }
}

/** One picture to choose, square, on the same quiet tile as a helper's portrait. */
@Composable
private fun FamilyPictureTile(label: String, enabled: Boolean, onClick: () -> Unit, content: @Composable () -> Unit) {
    val palette = LocalFamPalette.current
    val shape = RoundedCornerShape(FamRadius.field)
    NessiePressable(onClick, feedback = NessieFeedback.Fade, enabled = enabled, label = label) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(1f)
                .clip(shape)
                .background(palette.surface)
                .border(1.dp, palette.line, shape),
            contentAlignment = Alignment.Center,
        ) { content() }
    }
}
