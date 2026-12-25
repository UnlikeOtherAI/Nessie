package works.nessie.chat

import android.graphics.BitmapFactory

/** Restrict decoded size across the entire document, independently of ZIP size. */
internal class OfficePictures {
    private val room = OfficePictureRoom()

    /** The picture a document may show, or null when it is the wrong kind or the document has spent its pixels. */
    fun admit(bytes: ByteArray): OfficeImage? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        val mime = bounds.outMimeType ?: return null
        if (!room.admit(bounds.outWidth, bounds.outHeight, mime)) return null
        return OfficeImage(bytes, mime, bounds.outWidth, bounds.outHeight)
    }
}
