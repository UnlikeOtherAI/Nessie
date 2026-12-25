package works.nessie.chat

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import java.io.Closeable
import java.io.File

/**
 * The folder of the app's cache the camera writes into. It is the one the app's file provider hands the
 * camera (the same folder Finance's receipts use): any other folder would be refused there.
 */
private const val CAMERA_FOLDER = "finance-camera"

/** The address the camera app is allowed to write a file of ours to. */
private fun cameraAddress(context: Context, file: File): Uri =
    FileProvider.getUriForFile(context, context.packageName + ".FileSystemFileProvider", file)

/** A photo the camera took: its address for the upload doors, closed once the photo has been read. */
internal class CameraPhoto internal constructor(val uri: Uri, private val file: File) : Closeable {
    override fun close() {
        file.delete()
    }
}

/** How the camera ended for the place that asked for it. */
internal sealed interface CameraOutcome {
    class Taken(val photo: CameraPhoto) : CameraOutcome

    /** The person backed out. */
    data object Cancelled : CameraOutcome

    /** The camera is not allowed for this app in the device's settings. */
    data object Refused : CameraOutcome
}

/**
 * The system camera, on the path Finance's receipts take (`FinanceFiles.kt`): the permission is asked the
 * first time it is needed, a photo lands in a file of the app's own cache, and the place it came from gets
 * that file's address to read like any picked picture. Returns what opens it, or null where the device has
 * no camera. A photo is the caller's to close: `outcome.photo.use { … }` around the read.
 */
@Composable
internal fun rememberCameraShot(taken: (CameraOutcome) -> Unit): (() -> Unit)? {
    val context = LocalContext.current
    if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) return null
    /** The file the camera is writing to, kept until it answers, so a screen closed meanwhile removes it. */
    var pending by remember { mutableStateOf<File?>(null) }
    val report by rememberUpdatedState(taken)
    DisposableEffect(Unit) { onDispose { pending?.delete() } }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { captured ->
        val file = pending
        pending = null
        if (file != null && captured) report(CameraOutcome.Taken(CameraPhoto(cameraAddress(context, file), file)))
        else {
            file?.delete()
            report(CameraOutcome.Cancelled)
        }
    }
    fun shoot() {
        try {
            val folder = File(context.cacheDir, CAMERA_FOLDER)
            check(folder.isDirectory || folder.mkdirs())
            val file = File.createTempFile("photo-", ".jpg", folder)
            pending = file
            camera.launch(cameraAddress(context, file))
        } catch (_: Exception) {
            pending?.delete()
            pending = null
            report(CameraOutcome.Cancelled)
        }
    }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) shoot() else report(CameraOutcome.Refused)
    }
    return {
        if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) shoot()
        else permission.launch(Manifest.permission.CAMERA)
    }
}
