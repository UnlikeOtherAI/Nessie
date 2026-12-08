package works.nessie.chat

import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.URLConnection
import java.util.Locale

internal const val MAX_MAIL_ATTACHMENT_BYTES = 25L * 1024 * 1024
private const val MAX_FILENAME_BYTES = 240
private const val FALLBACK_MIME_TYPE = "application/octet-stream"
private val unsafeFilenameCharacters = Regex("""[/\\:*?"<>|\p{Cc}\p{Cf}]""")
private val mimeToken = "[a-z0-9!#\$%&'+.^_`|~\\-]+"
private val concreteMimeType = Regex("$mimeToken/$mimeToken")
private val wildcardMimeType = Regex("$mimeToken/\\*")

internal class MailAttachmentException(val code: String, message: String) : IOException(message)

internal fun sanitizeAttachmentFilename(filename: String): String {
    val cleaned = filename.replace(unsafeFilenameCharacters, "_")
        .replace(Regex("\\.{2,}"), "_").trim { it.isWhitespace() || it == '.' }
        .ifEmpty { "attachment" }
    if (cleaned.toByteArray().size <= MAX_FILENAME_BYTES) return cleaned

    val suffix = cleaned.substringAfterLast('.', "").takeIf { it.matches(Regex("[A-Za-z0-9]{1,16}")) }
        ?.let { ".$it" }.orEmpty()
    val stem = cleaned.removeSuffix(suffix)
    var end = minOf(stem.length, MAX_FILENAME_BYTES)
    if (end < stem.length && Character.isLowSurrogate(stem[end])) end--
    while (stem.substring(0, end).toByteArray().size + suffix.length > MAX_FILENAME_BYTES) {
        end = stem.offsetByCodePoints(end, -1)
    }
    return stem.substring(0, end).trimEnd { it.isWhitespace() || it == '.' } + suffix
}

private fun mimeEssence(value: String?) = value?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT)

internal fun selectAttachmentMimeType(filename: String, vararg candidates: String?): String =
    candidates.firstNotNullOfOrNull { candidate -> mimeEssence(candidate)?.takeIf(concreteMimeType::matches) }
        ?: mimeEssence(URLConnection.guessContentTypeFromName(filename))?.takeIf(concreteMimeType::matches)
        ?: FALLBACK_MIME_TYPE

internal fun normalizeAttachmentMimeFilters(values: List<String>): List<String> =
    values.mapNotNull(::mimeEssence).filter {
        it == "*/*" || concreteMimeType.matches(it) || wildcardMimeType.matches(it)
    }.distinct().let { filters -> if ("*/*" in filters) listOf("*/*") else filters }

internal fun checkAttachmentSize(bytes: Long) {
    if (bytes > MAX_MAIL_ATTACHMENT_BYTES) {
        throw MailAttachmentException("ERR_MAIL_ATTACHMENT_TOO_LARGE", "Attachments may be at most 25 MiB")
    }
}

internal fun transferAttachment(input: InputStream, output: OutputStream? = null): Long {
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    var total = 0L
    while (true) {
        val count = input.read(buffer, 0, minOf(buffer.size.toLong(), MAX_MAIL_ATTACHMENT_BYTES - total + 1).toInt())
        if (count == -1) return total
        total += count
        checkAttachmentSize(total)
        output?.write(buffer, 0, count)
    }
}
