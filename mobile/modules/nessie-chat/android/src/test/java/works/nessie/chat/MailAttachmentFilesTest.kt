package works.nessie.chat

import java.io.InputStream
import java.io.OutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class MailAttachmentFilesTest {
    @Test
    fun sanitizesTraversalSeparatorsAndControlCharacters() {
        val filename = sanitizeAttachmentFilename("../folder\\report\r\n.pdf")
        assertEquals("__folder_report__.pdf", filename)
        assertEquals("attachment", sanitizeAttachmentFilename(" . "))
        assertFalse(sanitizeAttachmentFilename("a..b.pdf").contains(".."))
    }

    @Test
    fun limitsUtf8FilenameLengthAndPreservesExtension() {
        val filename = sanitizeAttachmentFilename("📄".repeat(200) + ".pdf")
        assertTrue(filename.endsWith(".pdf"))
        assertTrue(filename.toByteArray().size <= 240)
        assertFalse(filename.contains('\uFFFD'))
    }

    @Test
    fun acceptsAnExactLimitAndRejectsOversizedMetadata() {
        assertEquals(MAX_MAIL_ATTACHMENT_BYTES, transferAttachment(stream(MAX_MAIL_ATTACHMENT_BYTES)))
        val error = assertThrows(MailAttachmentException::class.java) {
            checkAttachmentSize(MAX_MAIL_ATTACHMENT_BYTES + 1)
        }
        assertEquals("ERR_MAIL_ATTACHMENT_TOO_LARGE", error.code)
    }

    @Test
    fun rejectsExtraBytesBeforeWritingThemWhenSizeIsUnknown() {
        var written = 0L
        val sink = object : OutputStream() {
            override fun write(value: Int) { written++ }
            override fun write(buffer: ByteArray, offset: Int, length: Int) { written += length }
        }
        val error = assertThrows(MailAttachmentException::class.java) {
            transferAttachment(stream(MAX_MAIL_ATTACHMENT_BYTES + 50), sink)
        }
        assertEquals("ERR_MAIL_ATTACHMENT_TOO_LARGE", error.code)
        assertEquals(MAX_MAIL_ATTACHMENT_BYTES, written)
    }

    @Test
    fun normalizesConcreteMimeTypesAndFallsBackForInvalidValues() {
        assertEquals("text/plain", selectAttachmentMimeType("message.txt", " Text/Plain; charset=UTF-8 "))
        assertEquals("application/pdf", selectAttachmentMimeType("report.pdf", "image/*", "APPLICATION/PDF"))
        assertEquals("image/png", selectAttachmentMimeType("photo.png", "image /png"))
        assertEquals("application/octet-stream", selectAttachmentMimeType("attachment", "*/plain"))
    }

    @Test
    fun normalizesPickerMimeFilters() {
        assertEquals(
            listOf("image/*", "text/plain"),
            normalizeAttachmentMimeFilters(listOf(" IMAGE/* ", "image/*", "Text/Plain; charset=UTF-8", "*/plain")),
        )
        assertEquals(listOf("*/*"), normalizeAttachmentMimeFilters(listOf("image/*", "*/*")))
    }

    private fun stream(size: Long) = object : InputStream() {
        private var remaining = size

        override fun read(): Int {
            if (remaining == 0L) return -1
            remaining--
            return 0
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            if (remaining == 0L) return -1
            val count = minOf(remaining, length.toLong())
            remaining -= count
            return count.toInt()
        }
    }
}
