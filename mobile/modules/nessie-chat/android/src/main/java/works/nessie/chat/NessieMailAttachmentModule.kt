package works.nessie.chat

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request

class NessieMailFileProvider : FileProvider()

class MailAttachmentSource : Record {
    @Field var url: String? = null
    @Field var localUri: String? = null
    @Field var filename: String? = null
    @Field var mimeType: String? = null
    @Field var headers: Map<String, String> = emptyMap()
}

class MailAttachmentViewerOptions : Record {
    @Field var localUri: String = ""
    @Field var mimeType: String? = null
    @Field var title: String? = null
}

class MailAttachmentPickerOptions : Record {
    @Field var allowMultiple: Boolean = false
    @Field var mimeTypes: List<String> = emptyList()
}

private const val CACHE_DIRECTORY = "mail-attachments"
private const val STAGING_FILENAME = ".download"
private const val PICK_REQUEST = 38423
private const val SAVE_REQUEST = 38424
private val cacheLifetimeMs = TimeUnit.HOURS.toMillis(24)

class NessieMailAttachmentModule : Module() {
    private data class CachedAttachment(val file: File, val mimeType: String, val sizeBytes: Long) {
        fun describe() = mapOf(
            "localUri" to Uri.fromFile(file).toString(),
            "filename" to file.name,
            "mimeType" to mimeType,
            "sizeBytes" to sizeBytes,
        )
    }

    private sealed class DocumentRequest(val code: Int, val promise: Promise) {
        class Pick(promise: Promise) : DocumentRequest(PICK_REQUEST, promise)
        class Save(promise: Promise, val source: File, val temporary: Boolean, val generation: UUID) :
            DocumentRequest(SAVE_REQUEST, promise)

        fun discardStaging() {
            if (this is Save && temporary) source.parentFile?.deleteRecursively()
        }

        fun cancel() {
            discardStaging()
            promise.resolve(if (this is Save) false else emptyList<Any>())
        }
    }

    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .callTimeout(2, TimeUnit.MINUTES)
        .build()
    private val context get() = appContext.reactContext
        ?: throw MailAttachmentException("ERR_MAIL_ATTACHMENT_NO_CONTEXT", "The attachment service is unavailable")
    private val activity get() = appContext.currentActivity
        ?: throw MailAttachmentException("ERR_MAIL_ATTACHMENT_NO_ACTIVITY", "The attachment action requires an open app")
    private val cacheLock = Any()
    @Volatile private var cacheGeneration = UUID.randomUUID()
    // The pending request is owned by the main thread, including activity results.
    private var pendingRequest: DocumentRequest? = null

    override fun definition() = ModuleDefinition {
        Name("NessieMailAttachment")

        OnCreate {
            appContext.reactContext?.let { context ->
                appContext.backgroundCoroutineScope.launch(Dispatchers.IO) { cleanExpiredCache(context) }
            }
        }
        AsyncFunction("downloadAttachment") { options: MailAttachmentSource, promise: Promise ->
            val generation = cacheGeneration
            appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
                settle(promise, "ERR_MAIL_ATTACHMENT_DOWNLOAD", "Could not download the attachment") {
                    promise.resolve(download(context, options, generation).describe())
                }
            }
            Unit
        }
        AsyncFunction("openAttachmentWithSystemViewer") { options: MailAttachmentViewerOptions, promise: Promise ->
            settle(promise, "ERR_MAIL_ATTACHMENT_VIEW", "Could not open the attachment") {
                openInViewer(options)
                promise.resolve(true)
            }
        }.runOnQueue(Queues.MAIN)
        AsyncFunction("saveAttachmentToDevice") { options: MailAttachmentSource, promise: Promise ->
            val generation = cacheGeneration
            appContext.backgroundCoroutineScope.launch(Dispatchers.IO) { prepareSave(options, promise, generation) }
            Unit
        }
        AsyncFunction("pickAttachments") { options: MailAttachmentPickerOptions, promise: Promise ->
            settle(promise, "ERR_MAIL_ATTACHMENT_PICKER", "Could not open the file picker") {
                val filters = normalizeAttachmentMimeFilters(options.mimeTypes)
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    type = filters.singleOrNull() ?: "*/*"
                    addCategory(Intent.CATEGORY_OPENABLE)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, options.allowMultiple)
                    if (filters.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, filters.toTypedArray())
                }
                launchDocumentRequest(DocumentRequest.Pick(promise), intent)
            }
        }.runOnQueue(Queues.MAIN)

        OnActivityResult { _, result ->
            val request = pendingRequest
            if (request != null && result.requestCode == request.code) {
                pendingRequest = null
                if (result.resultCode == Activity.RESULT_OK) finishDocumentRequest(request, result.data)
                else request.cancel()
            }
        }
        OnDestroy {
            pendingRequest?.cancel()
            pendingRequest = null
            client.dispatcher.cancelAll()
        }
    }

    internal fun retireCache() {
        val context = appContext.reactContext ?: return
        val retired = synchronized(cacheLock) {
            cacheGeneration = UUID.randomUUID()
            cacheDirectory(context).listFiles().orEmpty()
        }
        appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
            retired.forEach { it.deleteRecursively() }
        }
    }

    private fun download(context: Context, options: MailAttachmentSource, generation: UUID): CachedAttachment {
        val url = options.url?.toHttpUrlOrNull()
        if (url == null || url.username.isNotEmpty() || url.password.isNotEmpty() ||
            (!url.isHttps && url.host !in setOf("localhost", "127.0.0.1", "::1"))
        ) throw MailAttachmentException("ERR_MAIL_ATTACHMENT_URL", "Invalid attachment download URL")

        val filename = sanitizeAttachmentFilename(options.filename ?: "attachment")
        val request = Request.Builder().url(url).apply {
            options.headers.forEach { (name, value) -> header(name, value) }
        }.build()
        cleanExpiredCache(context)
        val directory = synchronized(cacheLock) {
            requireCurrentCache(generation)
            File(cacheDirectory(context), "$generation-${UUID.randomUUID()}").also {
                if (!it.mkdirs()) throw IOException("Could not create the attachment cache")
            }
        }
        val staging = File(directory, STAGING_FILENAME)
        val file = File(directory, filename)
        try {
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) {
                    throw MailAttachmentException("HTTP_${response.code}", "Attachment download failed (HTTP ${response.code})")
                }
                val body = response.body ?: throw IOException("Attachment response has no body")
                checkAttachmentSize(body.contentLength())
                val size = staging.outputStream().use { output -> transferAttachment(body.byteStream(), output) }
                requireCurrentCache(generation)
                if (!staging.renameTo(file)) throw IOException("Could not finish the attachment download")
                val mimeType = selectAttachmentMimeType(filename, options.mimeType, response.header("Content-Type"))
                return CachedAttachment(file, mimeType, size)
            }
        } catch (error: Exception) {
            directory.deleteRecursively()
            throw error
        }
    }

    private fun openInViewer(options: MailAttachmentViewerOptions) {
        val activity = activity
        val file = cachedFile(activity, options.localUri)
            ?: throw MailAttachmentException("ERR_MAIL_ATTACHMENT_NOT_FOUND", "The cached attachment is unavailable")
        checkAttachmentSize(file.length())
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.nessiechat.fileprovider", file)
        val view = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, selectAttachmentMimeType(file.name, options.mimeType))
            clipData = ClipData.newRawUri(null, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        try {
            if (view.resolveActivity(activity.packageManager) == null) throw ActivityNotFoundException()
            activity.startActivity(Intent.createChooser(view, options.title).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        } catch (_: ActivityNotFoundException) {
            throw MailAttachmentException("ERR_MAIL_ATTACHMENT_NO_VIEWER", "No installed app can open this attachment")
        }
    }

    private suspend fun prepareSave(options: MailAttachmentSource, promise: Promise, generation: UUID) {
        var temporary: CachedAttachment? = null
        try {
            val context = context
            val cached = options.localUri?.let { cachedFile(context, it) }
            if (cached == null) {
                if (options.url == null) {
                    throw MailAttachmentException("ERR_MAIL_ATTACHMENT_NOT_FOUND", "The cached attachment is unavailable")
                }
                temporary = download(context, options, generation)
            }
            val source = cached ?: requireNotNull(temporary).file
            checkAttachmentSize(source.length())
            val filename = options.filename?.let(::sanitizeAttachmentFilename) ?: source.name
            val mimeType = selectAttachmentMimeType(filename, options.mimeType, temporary?.mimeType)
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                type = mimeType
                addCategory(Intent.CATEGORY_OPENABLE)
                putExtra(Intent.EXTRA_TITLE, filename)
                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
            }
            withContext(Dispatchers.Main) {
                requireCurrentCache(generation)
                launchDocumentRequest(DocumentRequest.Save(promise, source, temporary != null, generation), intent)
                temporary = null
            }
        } catch (error: Exception) {
            reject(promise, "ERR_MAIL_ATTACHMENT_SAVE", "Could not prepare the attachment for saving", error)
        } finally {
            temporary?.file?.parentFile?.deleteRecursively()
        }
    }

    private fun launchDocumentRequest(request: DocumentRequest, intent: Intent) {
        if (pendingRequest != null) {
            throw MailAttachmentException("ERR_MAIL_ATTACHMENT_BUSY", "Finish the open file dialog first")
        }
        try {
            @Suppress("DEPRECATION")
            activity.startActivityForResult(intent, request.code)
            pendingRequest = request
        } catch (_: ActivityNotFoundException) {
            throw MailAttachmentException("ERR_MAIL_ATTACHMENT_NO_DOCUMENT_PICKER", "The system file dialog is unavailable")
        }
    }

    private fun finishDocumentRequest(request: DocumentRequest, data: Intent?) {
        appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
            try {
                val result: Any = when (request) {
                    is DocumentRequest.Pick -> readPickedAttachments(context, data)
                    is DocumentRequest.Save -> {
                        saveToDocument(context, request.source, requireContentUri(data?.data), request.generation)
                        true
                    }
                }
                request.promise.resolve(result)
            } catch (error: Exception) {
                reject(request.promise, "ERR_MAIL_ATTACHMENT_DOCUMENT", "Could not process the selected document", error)
            }
        }.invokeOnCompletion { request.discardStaging() }
    }

    private fun readPickedAttachments(context: Context, data: Intent?): List<Map<String, Any>> {
        val uris = buildSet {
            data?.data?.let { add(it) }
            data?.clipData?.let { clip ->
                for (index in 0 until clip.itemCount) add(requireContentUri(clip.getItemAt(index).uri))
            }
        }
        if (uris.isEmpty()) throw IOException("The file picker returned no documents")
        val resolver = context.contentResolver
        return uris.map { selected ->
            val uri = requireContentUri(selected)
            val filename = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                ?.use { cursor ->
                    if (!cursor.moveToFirst()) return@use null
                    val sizeColumn = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) checkAttachmentSize(cursor.getLong(sizeColumn))
                    val nameColumn = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameColumn >= 0) cursor.getString(nameColumn) else null
                }?.let(::sanitizeAttachmentFilename) ?: "attachment"
            // Providers may omit the size or report stale metadata for a remote document.
            val size = resolver.openInputStream(uri)?.use { transferAttachment(it) }
                ?: throw IOException("Could not read the selected attachment")
            mapOf(
                "uri" to uri.toString(),
                "name" to filename,
                "mimeType" to selectAttachmentMimeType(filename, resolver.getType(uri)),
                "sizeBytes" to size,
            )
        }
    }

    private fun saveToDocument(context: Context, source: File, destination: Uri, generation: UUID) {
        val resolver = context.contentResolver
        try {
            requireCurrentCache(generation)
            source.inputStream().use { input ->
                val output = resolver.openOutputStream(destination, "wt")
                    ?: throw IOException("Could not open the destination document")
                output.use { transferAttachment(input, it) }
            }
        } catch (error: Exception) {
            // ACTION_CREATE_DOCUMENT creates a fresh document, so a failed copy can discard it.
            runCatching { DocumentsContract.deleteDocument(resolver, destination) }
            throw error
        }
    }

    private fun requireContentUri(uri: Uri?): Uri {
        if (uri?.scheme != "content" || uri.authority.isNullOrEmpty()) throw IOException("Invalid document URI")
        return uri
    }

    private fun cachedFile(context: Context, localUri: String): File? {
        val uri = Uri.parse(localUri)
        val path = uri.path
        if (uri.scheme != "file" || !uri.authority.isNullOrEmpty() || uri.query != null || uri.fragment != null || path == null) {
            throw MailAttachmentException("ERR_MAIL_ATTACHMENT_LOCAL_URI", "Invalid cached attachment URI")
        }
        val root = cacheDirectory(context).canonicalFile
        val file = File(path).canonicalFile
        val folder = file.parentFile
        if (folder?.parentFile != root || file.name == STAGING_FILENAME) {
            throw MailAttachmentException("ERR_MAIL_ATTACHMENT_LOCAL_URI", "Invalid cached attachment URI")
        }
        return file.takeIf { folder.name.startsWith("$cacheGeneration-") && it.isFile && !expired(folder) }
    }

    private fun requireCurrentCache(generation: UUID) {
        if (generation != cacheGeneration) {
            throw MailAttachmentException("ERR_MAIL_ATTACHMENT_RETIRED", "The mail session has ended")
        }
    }

    private fun cacheDirectory(context: Context) = File(context.cacheDir, CACHE_DIRECTORY)

    private fun cleanExpiredCache(context: Context) {
        cacheDirectory(context).listFiles()?.filter(::expired)?.forEach { it.deleteRecursively() }
    }

    private fun expired(file: File) = file.lastModified() < System.currentTimeMillis() - cacheLifetimeMs

    private inline fun settle(promise: Promise, code: String, message: String, action: () -> Unit) {
        try {
            action()
        } catch (error: Exception) {
            reject(promise, code, message, error)
        }
    }

    private fun reject(promise: Promise, code: String, message: String, error: Exception) {
        when (error) {
            is CancellationException -> throw error
            is MailAttachmentException -> promise.reject(error.code, error.message, null)
            // Keep URLs, request headers and provider details out of bridge errors.
            else -> promise.reject(code, message, null)
        }
    }
}
