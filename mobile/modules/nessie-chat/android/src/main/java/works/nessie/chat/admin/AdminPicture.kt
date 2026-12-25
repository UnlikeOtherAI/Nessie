package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.media.ExifInterface
import android.os.Build
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.painter.BitmapPainter
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

private const val pixelsPerUnit = 3
private const val drawingImageEdge = 512
private const val cropSide = 512
private const val cropCorner = 143f
private val opaqueColour = Regex("#[0-9a-fA-F]{6}")

/**
 * A small square picture a controller describes and this app paints: flat colours, and images fitted whole
 * into the middle of their box. `AdminDrawing` in admin/src/lib/native-admin-presentation.ts.
 * Null when one of its images can't be read. The screen does without the picture then.
 */
internal suspend fun paintAdminDrawing(drawing: JSONObject): Bitmap? {
    val size = drawing.optInt("size")
    val layers = drawing.rows("layers")
    if (size !in 1..512 || layers.size > 16) return null
    val images = mutableMapOf<String, Bitmap>()
    for (layer in layers) {
        val source = layer.text("image")
        if (source.isEmpty() || source in images) continue
        images[source] = readingImage(source, true, drawingImageEdge)?.asAndroidBitmap() ?: return null
    }
    return withContext(Dispatchers.Default) {
        val picture = Bitmap.createBitmap(size * pixelsPerUnit, size * pixelsPerUnit, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(picture)
        canvas.scale(pixelsPerUnit.toFloat(), pixelsPerUnit.toFloat())
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        for (layer in layers) {
            val left = layer.optDouble("x", 0.0).toFloat()
            val top = layer.optDouble("y", 0.0).toFloat()
            val box = RectF(left, top, left + layer.optDouble("width", 0.0).toFloat(),
                top + layer.optDouble("height", 0.0).toFloat())
            val image = images[layer.text("image")]
            val fill = layer.text("fill")
            if (image != null) {
                val scale = minOf(box.width() / image.width, box.height() / image.height)
                val across = image.width * scale / 2
                val down = image.height * scale / 2
                canvas.drawBitmap(image, null, RectF(box.centerX() - across, box.centerY() - down,
                    box.centerX() + across, box.centerY() + down), paint)
            } else if (opaqueColour.matches(fill)) {
                paint.color = Color.parseColor(fill)
                canvas.drawRect(box, paint)
            }
        }
        picture
    }
}

@Composable
internal fun rememberAdminDrawing(drawing: JSONObject): BitmapPainter? {
    // A new snapshot is a new object with the same text. Paint again only when the text changes.
    val source = drawing.toString()
    val picture by produceState<BitmapPainter?>(null, source) {
        value = null
        value = paintAdminDrawing(drawing)?.let { BitmapPainter(it.asImageBitmap()) }
    }
    return picture
}

/** The part of the chosen photo that is kept: 1 to 3 times larger, and 0 to 1 across what is cut off. */
internal data class AdminCrop(val zoom: Double, val x: Double, val y: Double) {
    /** The finished square, the same as the web editor saves: 512 pixels, round corners on clear. */
    fun applied(photo: Bitmap): Bitmap {
        val drawn = cropSide * zoom.coerceIn(1.0, 3.0)
        // Halving first keeps every pixel in the result. One long step down would skip most of them.
        var source = photo
        while (minOf(source.width, source.height) / 2 >= drawn) {
            source = Bitmap.createScaledBitmap(source, source.width / 2, source.height / 2, true)
        }
        val scale = (drawn / minOf(source.width, source.height)).toFloat()
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        paint.shader = BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply {
            setLocalMatrix(Matrix().apply {
                setScale(scale, scale)
                postTranslate((cropSide - source.width * scale) * x.coerceIn(0.0, 1.0).toFloat(),
                    (cropSide - source.height * scale) * y.coerceIn(0.0, 1.0).toFloat())
            })
        }
        val square = Bitmap.createBitmap(cropSide, cropSide, Bitmap.Config.ARGB_8888)
        Canvas(square).drawRoundRect(RectF(0f, 0f, cropSide.toFloat(), cropSide.toFloat()),
            cropCorner, cropCorner, paint)
        return square
    }

    companion object {
        fun of(item: JSONObject): AdminCrop? = item.optJSONObject("crop")?.let {
            AdminCrop(it.optDouble("zoom", 1.0), it.optDouble("x", 0.5), it.optDouble("y", 0.5))
        }
    }
}

@Composable
internal fun rememberAdminCrop(photo: Bitmap, crop: AdminCrop): BitmapPainter? {
    val picture by produceState<BitmapPainter?>(null, photo, crop) {
        value = withContext(Dispatchers.Default) { BitmapPainter(crop.applied(photo).asImageBitmap()) }
    }
    return picture
}

internal fun Bitmap.png(): ByteArray = ByteArrayOutputStream().also {
    check(compress(Bitmap.CompressFormat.PNG, 100, it))
}.toByteArray()

/** A chosen photo, the way up it was taken. Throws when the bytes are not a picture this phone can read. */
internal fun decodeAdminPhoto(bytes: ByteArray): Bitmap {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        return ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSampleSize(attachmentSampling(info.size.width, info.size.height))
        }
    }
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    val sampling = attachmentSampling(options.outWidth, options.outHeight)
    val stored = checkNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply {
        inSampleSize = sampling
    }))
    val turned = Matrix()
    when (ExifInterface(bytes.inputStream()).getAttributeInt(
        ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> turned.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> turned.setRotate(180f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> turned.setScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> { turned.setRotate(90f); turned.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_90 -> turned.setRotate(90f)
        ExifInterface.ORIENTATION_TRANSVERSE -> { turned.setRotate(270f); turned.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_270 -> turned.setRotate(270f)
        else -> return stored
    }
    return Bitmap.createBitmap(stored, 0, 0, stored.width, stored.height, turned, true)
}
