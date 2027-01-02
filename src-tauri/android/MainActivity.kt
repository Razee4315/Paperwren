package app.paperwren.docs

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.util.Base64
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.system.Os
import android.system.OsConstants
import android.view.KeyEvent
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AlertDialog
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.ArrayDeque
import java.util.Locale
import java.util.PriorityQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Paperwren's only native code. It does a few small jobs and keeps
 * everything else in the web layer:
 *
 * 1. "Open with" / "Share": open incoming content:// documents
 *    directly in place where they live (zero-copy via content:// and
 *    readRange), taking persistable read access when the provider
 *    allows it and keeping ephemeral grants session-scoped otherwise.
 * 2. System Back: ask the web layer first; finish only when it did
 *    not consume the press. Back on a file another app opened with
 *    Paperwren goes back to that app (leaveToCaller).
 * 3. A tiny JS bridge for the in-app picker: the provider's real
 *    display name and size, while reading picked files directly from
 *    their content:// URI rather than copying them into imports/.
 * 4. Hand-offs the web layer cannot do: share a file, open it in
 *    another app, print (the page, or a PDF itself), keep the screen
 *    on while reading, browse a folder the user picked, pick documents
 *    with the system's own picker, and rename a document from such a
 *    folder (or a copy they saved, or one they picked) when they ask.
 *    None of these needs a manifest permission: sharing goes through a
 *    FileProvider grant, folders and renames through the Storage
 *    Access Framework.
 * 5. The system bars. The app draws under them, and many WebViews
 *    report no safe area for them, so their real sizes are handed to
 *    the page here. A slide show hides them and turns the screen
 *    sideways (the WebView turns down a page's own request for full
 *    screen, so the page asks here instead), and the status-bar icons
 *    follow the app's theme rather than the phone's.
 * 6. Read aloud, with the system's text-to-speech (a WebView has no
 *    speech of its own), in voices that speak on the phone only, and
 *    the volume keys turning pages while the reader asks for that.
 * 7. Pictures the WebView cannot draw (HEIC, from an iPhone): the
 *    system decodes them and hands back a JPEG.
 * 8. The scanner hands each shot to the system camera. The app owns
 *    the temporary file until the page has read it.
 * 9. A page whose renderer died (crashed, or taken back for memory):
 *    the page is built again instead of the app vanishing. When the
 *    app does close without warning (a crash, a panic in the Rust
 *    side, not responding, or the system ending it), the next start
 *    says so and offers the details (showLastCrash).
 * 10. A large PDF read a piece at a time (readRange), so pdf.js never
 *    holds the whole file. A file too large to copy in is handed to
 *    the page by its content:// address instead, for this run only.
 *    Started by another app to show a file, the app's task stays out
 *    of the system's recent apps; started from its icon, or with a tool
 *    open or work not saved yet, it is shown there again.
 *
 * This file is copied verbatim over the generated activity by
 * scripts/install-android.mjs. Keep it self-contained.
 */
class MainActivity : TauriActivity() {
  private val main = Handler(Looper.getMainLooper())
  /** One ingest at a time: serial copies make hash dedupe race-free. */
  private val ingestExecutor = Executors.newSingleThreadExecutor()
  /** Files ingested but not yet accepted by the web layer. */
  private val pending = ArrayDeque<Delivery>()
  private var delivering = false
  /** Files another app handed over that the page has not taken yet
   * (still being inspected, or waiting for the page). The page asks
   * (incoming) before it reopens the last document at start, so that
   * document does not open over the one the reader came for. */
  private val arriving = AtomicInteger(0)

  /** A file to hand to the web layer. `caller` says another app opened
   * it with Paperwren: "started" when that start began Paperwren, "woken"
   * when Paperwren was already running; null for anything else. */
  private data class Delivery(
    val path: String,
    val name: String,
    val size: Long,
    val caller: String?,
    val persisted: Boolean = false
  )

  /** Folder scans and startup cleanup; kept off the interactive I/O pool
   * so a slow directory walk cannot block saves, printing or HEIC decode. */
  private val scanExecutor = Executors.newSingleThreadExecutor()
  /** Interactive I/O pool: saves, HEIC decoding, printing, renames, folder pick metadata. */
  private val ioExecutor = Executors.newFixedThreadPool(2)
  /** Set in onDestroy so async callbacks (TTS init, delayed posts) bail cleanly. */
  @Volatile private var destroyed = false
  // Result launchers survive recreation but JavaScript promises do not.
  // A new activity never delivers an old token to a new promise or
  // automatically repeats a save. Only a camera original can be resumed.
  private val pickerState by lazy { getSharedPreferences("pending-picker", MODE_PRIVATE) }
  private val pickerOwner = java.util.UUID.randomUUID().toString()
  @Volatile private var interrupted: String? = null
  private var reconcilingPicker = false

  private fun beginPicker(kind: String, token: String, file: File? = null): Boolean {
    if (destroyed || token.length !in 1..64 || pickerState.contains("owner")) return false
    return pickerState.edit()
      .putString("owner", pickerOwner)
      .putString("kind", kind)
      .putString("token", token)
      .putString("file", file?.name)
      .putLong("time", System.currentTimeMillis())
      .commit()
  }

  private fun clearPendingPicker() = pickerState.edit()
    .remove("owner").remove("kind").remove("token").remove("file").remove("time")

  private fun finishPicker(token: String) {
    if (pickerState.getString("token", null) == token) clearPendingPicker().apply()
    if (pickerState.getString("recovered-token", null) == token) {
      pickerState.edit().remove("recovered-token").remove("recovered-file")
        .remove("recovered-time").apply()
    }
  }

  private fun restorePicker() {
    val kind = pickerState.getString("kind", null)
    val name = pickerState.getString("file", null)
    if (kind == "save" && name != null && File(name).name == name &&
      name.startsWith("copy") && name.endsWith(".bin")) {
      File(File(cacheDir, "saving"), name).delete()
    }
    // Move an interrupted camera job into its own slot atomically. A
    // recoverable photo must never block an unrelated Save or Open.
    val edit = clearPendingPicker()
    if (kind == "photo") {
      edit.putString("recovered-token", pickerState.getString("token", null))
        .putString("recovered-file", name)
        .putLong("recovered-time", pickerState.getLong("time", 0L))
    }
    edit.apply()
    val token = pickerState.getString("recovered-token", null)
    interrupted = when (kind) {
      "save" -> "save-interrupted"
      "photo" -> "scan-interrupted"
      null -> if (token != null) "scan-interrupted" else null
      else -> "pick-interrupted"
    }
    if (token == null) return
    val photo = pickerState.getString("recovered-file", null)
    val age = System.currentTimeMillis() - pickerState.getLong("recovered-time", 0L)
    val dir = getExternalFilesDir(android.os.Environment.DIRECTORY_PICTURES)
    if (dir != null && photo != null && File(photo).name == photo &&
      photo.startsWith("JPEG_") && photo.endsWith(".jpg") && age in 0L..3_600_000L) {
      val file = File(dir, photo)
      if (file.isFile) {
        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
        shot = Shot(token, file, uri, restored = true)
        return
      }
    }
    finishPicker(token)
  }

  /** Wait for the app's own translated notice handler on the new page. */
  private fun reconcilePicker(attempt: Int = 0) {
    val code = interrupted ?: return
    if (destroyed || reconcilingPicker || !hasWindowFocus() || attempt > 100) return
    val web = findWebView()
    val retry = { reconcilePicker(attempt + 1) }
    if (web == null || !isAppOrigin(recordWebUrl(web))) {
      main.postDelayed({ retry() }, 200)
      return
    }
    val current = shot?.takeIf { it.restored && code == "scan-interrupted" }
    val ready = current != null && current.file.length() in 1L..(64L * 1024 * 1024)
    val notice = if (ready) "scan-recovered" else code
    reconcilingPicker = true
    web.evaluateJavascript(
      "!!(window.__paperwrenNativeError && window.__paperwrenNativeError(" +
        JSONObject.quote(notice) + "))"
    ) { accepted ->
      reconcilingPicker = false
      if (destroyed || interrupted == null) return@evaluateJavascript
      if (accepted == "true") {
        interrupted = if (code != "scan-interrupted" && shot?.restored == true)
          "scan-interrupted" else null
        if (current != null && !ready) {
          current.file.delete()
          shot = null
          finishPicker(current.token)
        }
        if (interrupted != null) reconcilePicker()
      } else main.postDelayed({ retry() }, 200)
    }
  }
  /** The web layer's token for the folder pick in flight, if any. */
  private var folderToken: String? = null
  /** Must be registered before the activity starts, hence a field. */
  private val folderPicker =
    registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
      val token = folderToken
      folderToken = null
      if (token == null) return@registerForActivityResult
      if (uri == null || !incomingAllowed(uri)) {
        callWeb("__paperwrenFolder", JSONObject.quote(token) + ",null")
        return@registerForActivityResult
      }
      try {
        ioExecutor.execute {
          val result = try {
            // Keep reading this folder after the app restarts, and
            // renaming a file in it when the reader asks.
            // The page takes persistent access only after accepting the result.
            val root = DocumentsContract.buildDocumentUriUsingTree(
              uri, DocumentsContract.getTreeDocumentId(uri)
            )
            JSONObject()
              .put("uri", uri.toString())
              .put("name", queryDisplayName(root))
              .toString()
          } catch (e: Exception) {
            "null"
          }
          callWeb("__paperwrenFolder", JSONObject.quote(token) + "," + result)
        }
      } catch (e: Exception) {
        callWeb("__paperwrenFolder", JSONObject.quote(token) + ",null")
      }
    }

  /** Copies the web layer saves (a filled-in form, pages put
   * together): their bytes arrive a piece at a time into a file in the
   * cache, then the system's "save as" screen says where they go. No
   * permission is needed: the reader picks the place. */
  private val saving = HashMap<String, File>()
  /** Bytes written so far to each copy in `saving`. Under its lock. */
  private val savedBytes = HashMap<String, Long>()
  private var saveToken: String? = null
  private var saveFile: File? = null
  /** Open content:// URIs that savePicker must refuse to overwrite. */
  private var saveOpenUris: Set<Uri> = emptySet()
  /** When the save screen was asked for: what it makes is newer. */
  private var saveAskedAt = 0L
  private val savePicker =
    registerForActivityResult(object : androidx.activity.result.contract.ActivityResultContract<Pair<String, String>, Uri?>() {
      override fun createIntent(context: Context, input: Pair<String, String>): Intent =
        Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          type = input.second
          putExtra(Intent.EXTRA_TITLE, input.first)
        }

      override fun parseResult(resultCode: Int, intent: Intent?): Uri? =
        if (resultCode == RESULT_OK) intent?.data else null
    }) { uri ->
      val token = saveToken
      val file = saveFile
      val openUris = saveOpenUris
      val askedAt = saveAskedAt
      saveToken = null
      saveFile = null
      saveOpenUris = emptySet()
      if (token == null || file == null) return@registerForActivityResult
      if (uri == null) {
        file.delete()
        callWeb("__paperwrenSaved", JSONObject.quote(token) + ",\"cancel\"")
        return@registerForActivityResult
      }
      if (!incomingAllowed(uri)) {
        file.delete()
        callWeb("__paperwrenSaved", JSONObject.quote(token) + ",null")
        return@registerForActivityResult
      }
      if (uri in openUris) {
        file.delete()
        callWeb("__paperwrenSaved", JSONObject.quote(token) + ",\"is_open\"")
        return@registerForActivityResult
      }
      try {
        ioExecutor.execute {
          var made = false
          var opened = false
          val result = try {
            // A tree and a standalone picker can name the same document
            // differently. Compare identities before opening for truncation.
            if (openUris.any { sameContentDocument(it, uri) }) {
              callWeb("__paperwrenSaved", JSONObject.quote(token) + ",\"is_open\"")
              return@execute
            }
            made = justMade(uri, askedAt)
            file.inputStream().use { source ->
              contentResolver.openOutputStream(uri, "wt")?.use { out ->
                opened = true
                source.copyTo(out)
              } ?: throw IllegalStateException("no stream")
            }
            JSONObject()
              .put("name", queryDisplayName(uri))
              .put("uri", uri.toString())
              .put("claimAccess", true)
              .toString()
          } catch (e: Exception) {
            // The save screen had made an empty file with the copy's name:
            // take it away again. A file that was there before is never
            // deleted; once opened for writing it is no longer whole.
            val left = if (made) !deleteDocument(uri) else opened
            if (left) "\"incomplete\"" else "null"
          } finally {
            file.delete()
          }
          callWeb("__paperwrenSaved", JSONObject.quote(token) + "," + result)
        }
      } catch (e: Exception) {
        file.delete()
        callWeb("__paperwrenSaved", JSONObject.quote(token) + ",null")
      }
    }

  /** Whether the save screen has just made this document: it is empty,
   * and dated after the screen was asked for. One that cannot be told
   * apart from a file the reader had before counts as theirs. */
  private fun justMade(uri: Uri, askedAt: Long): Boolean {
    return try {
      contentResolver.query(
        uri,
        arrayOf(
          DocumentsContract.Document.COLUMN_SIZE,
          DocumentsContract.Document.COLUMN_LAST_MODIFIED
        ),
        null, null, null
      )?.use { c ->
        c.moveToFirst() && !c.isNull(0) && c.getLong(0) == 0L &&
          !c.isNull(1) && c.getLong(1) >= askedAt
      } == true
    } catch (_: Exception) {
      false
    }
  }

  private fun deleteDocument(uri: Uri): Boolean =
    try { DocumentsContract.deleteDocument(contentResolver, uri) } catch (_: Exception) { false }

  /** The web layer's token for the document pick in flight, if any. */
  private var pickToken: String? = null
  /** "Open file": the system's own document picker, so the app may keep
   * the address of what the reader picked (and rename the original when
   * they ask), not only the copy it reads. Input: pictures only, and
   * whether several may be picked. Cancelling gives an empty list. No
   * permission is needed: the reader picks the documents. */
  private val documentPicker =
    registerForActivityResult(object : androidx.activity.result.contract.ActivityResultContract<Pair<Boolean, Boolean>, List<Uri>>() {
      override fun createIntent(context: Context, input: Pair<Boolean, Boolean>): Intent =
        Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
          addCategory(Intent.CATEGORY_OPENABLE)
          // Everything a document could be: the app reads what it is.
          type = if (input.first) "image/*" else "*/*"
          putExtra(Intent.EXTRA_ALLOW_MULTIPLE, input.second)
          addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or
              Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
              Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
          )
        }

      override fun parseResult(resultCode: Int, intent: Intent?): List<Uri> {
        if (resultCode != RESULT_OK || intent == null) return emptyList()
        val picked = ArrayList<Uri>()
        val clip = intent.clipData
        if (clip != null) {
          for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { picked.add(it) }
        }
        if (picked.isEmpty()) intent.data?.let { picked.add(it) }
        return picked
      }
    }) { uris ->
      val token = pickToken
      pickToken = null
      if (token == null) return@registerForActivityResult
      val list = JSONArray()
      for (uri in uris) {
        if (incomingAllowed(uri)) list.put(uri.toString())
      }
      callWeb("__paperwrenPicked", JSONObject.quote(token) + "," + list.toString())
    }

  private data class Shot(val token: String, val file: File, val uri: Uri, val restored: Boolean = false)
  @Volatile private var shot: Shot? = null
  private val camera = registerForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
    val current = shot ?: return@registerForActivityResult
    if (current.restored) {
      if (!saved) {
        current.file.delete()
        shot = null
        if (interrupted == "scan-interrupted") interrupted = null
        finishPicker(current.token)
      }
      return@registerForActivityResult
    }
    val answer = when {
      !saved -> JSONObject.quote("")
      current.file.length() !in 1L..(64L * 1024 * 1024) -> "null"
      else -> JSONObject.quote(current.uri.toString())
    }
    callWeb("__paperwrenPhoto", JSONObject.quote(current.token) + "," + answer)
  }

  /** The reader or a slide show has requested full screen. */
  private var barsHidden = false
  private val rehideBars = Runnable {
    if (!destroyed && barsHidden && hasWindowFocus()) {
      val insets = ViewCompat.getRootWindowInsets(window.decorView)
      if (insets != null && barsNeedHiding(insets)) applySystemBars()
    }
  }
  private val rehideAfterTransition = Runnable {
    if (!destroyed && barsHidden && hasWindowFocus()) {
      val insets = ViewCompat.getRootWindowInsets(window.decorView)
      if (insets == null || !insets.isVisible(WindowInsetsCompat.Type.ime())) {
        applySystemBars()
      }
    }
  }

  /** Our Back bridge owns system Back; Wry's default would only walk
   * WebView history (and, registered later, would win over ours). */
  override val handleBackNavigation: Boolean = false
  private var bridgeInstalled = false

  private var webViewDensity = 0

  /** Called by Wry when the WebView exists but before the page loads.
   * addJavascriptInterface only becomes visible to JavaScript on the
   * NEXT page load, so installing it here (not after load) is what
   * makes window.__paperwrenAndroid available to the app at all. */
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    webViewDensity = resources.configuration.densityDpi
    webView.isVerticalScrollBarEnabled = false
    webView.isHorizontalScrollBarEnabled = false
    addJsBridge(webView)
    watchInsets(webView)
    main.post { if (!destroyed) recordWebUrl(webView) }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // First of all, so a crash anywhere after this is written down.
    noteUncaughtExceptions(filesDir)
    try {
      restorePicker()
    } catch (_: Exception) {
      // Removable storage may be gone. The interrupted action must
      // neither block startup nor claim the next picker's result.
      shot = null
      pickerState.edit().clear().apply()
    }
    // Before the page can load and ask for it.
    takeReopenSkip()
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // A slide show may have turned the screen sideways; the system keeps
    // that lock for the re-created activity, but the slide show is gone.
    if (savedInstanceState != null) {
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      window.attributes = window.attributes.apply {
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
      }
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      window.attributes = window.attributes.apply {
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
      }
    }
    installBackBridge()
    // After the process was stopped, Android re-creates the activity
    // with the intent that first started it, and a start from recent
    // apps carries it too. Opening that file again would put the old
    // document back over Home, and Back on it would end the app. Only a
    // new start opens what it brings.
    val fromHistory =
      ((intent?.flags ?: 0) and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
    val newStart = savedInstanceState == null && !fromHistory
    // Read before handleIntent, which consumes the action. Opened by
    // another app to show one file (WhatsApp, Gmail, a file manager), the
    // app is a viewer for that moment and stays out of recent apps. A
    // start from the icon or from recent apps shows it there again; a
    // re-creation (saved state) keeps what it was.
    if (newStart) {
      setTaskExcludedFromRecents(bringsDocument(intent))
      handleIntent(intent, "started")
    } else {
      if (savedInstanceState == null) setTaskExcludedFromRecents(false)
      intent?.action = null
    }
    clearCameraPhotos()
    clearAbandonedCopies()
    sayIfRestarted()
    showLastCrash()
  }

  override fun onResume() {
    super.onResume()
    resumedForSpeech = true
    speechAllowed = hasWindowFocus()
    if (barsHidden) {
      applySystemBars()
      main.postDelayed(rehideAfterTransition, 300L)
    }
    findWebView()?.let { recordWebUrl(it) }
  }

  override fun onPause() {
    resumedForSpeech = false
    suspendSpeech()
    super.onPause()
  }

  /** The activity is kept through every change (configChanges, written by
   * scripts/install-android.mjs): made anew, it would lose the open
   * document and a form half filled in. The WebView follows the language
   * and dark mode by itself. The phone's text size it
   * takes only when it is made, so a new one is handed on here, worked
   * out as the WebView does. */
  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    findWebView()?.let { webView ->
      val zoom = (newConfig.fontScale * 100).toInt()
      if (zoom > 0 && webView.settings.textZoom != zoom) webView.settings.textZoom = zoom
      if (webViewDensity != newConfig.densityDpi) {
        webViewDensity = newConfig.densityDpi
        // Display size can change without changing a single physical pixel.
        // Older WebViews then keep the old CSS viewport, clipping the bottom
        // and right controls. Deliver a size change after configuration has
        // reached the view, restoring its bounds before the next draw.
        webView.post {
          if (webView.isAttachedToWindow && webView.width > 1 && webView.height > 1) {
            val right = webView.right
            val bottom = webView.bottom
            webView.layout(webView.left, webView.top, right - 1, bottom - 1)
            webView.layout(webView.left, webView.top, right, bottom)
          }
        }
      }
      // The bars' room is told in CSS pixels, which a new display size
      // changes even where the bars keep theirs.
      ViewCompat.requestApplyInsets(webView)
    }
    if (barsHidden) {
      applySystemBars()
      main.postDelayed(rehideAfterTransition, 300L)
    }
  }

  /** Keep this task out of the system's recent apps, or show it there
   * again. Best effort: a system that refuses leaves it as it was. */
  private fun setTaskExcludedFromRecents(excluded: Boolean) {
    try {
      getSystemService(ActivityManager::class.java)?.appTasks?.firstOrNull()
        ?.setExcludeFromRecents(excluded)
    } catch (e: Exception) {
      // Not ours to change here: nothing else depends on it.
    }
  }

  // ---------- A WebView renderer that died ----------

  /** Called by the WebView client (its onRenderProcessGone is added at
   * build time, see .cargo/config.toml) when the page's
   * renderer process crashed or the system took it back for memory.
   * Left unanswered, Android closes the whole app without a word. The
   * dead WebView can never draw again, so the activity is made anew in
   * this process, as for a configuration change: wry and Tauri keep the
   * Rust side and give the new activity a new WebView with the page.
   *
   * The app used to start a new activity and end its own process at
   * once. The system can hand that new activity to the process that is
   * ending, and then it ends too: the app vanishes to the home screen
   * with no restart and no message.
   *
   * A second time within a minute it closes with a message instead, so
   * a page that dies on every start cannot go round and round, and the
   * next start offers to send what happened (showLastCrash). */
  fun onRendererGone(view: WebView, crashed: Boolean): Boolean {
    val how = if (crashed) "crashed" else "was stopped by the system"
    (view.parent as? android.view.ViewGroup)?.removeView(view)
    view.destroy()
    // One renderer serves every WebView of the app, and each of them
    // reports its death. One left from a screen that has already been
    // made anew reports it too: taken for a second death, it closed the
    // app the page could come back in.
    if (destroyed) {
      android.util.Log.i("Paperwren", "WebView of an earlier screen gone too ($how)")
      return true
    }
    lastAppUrl = null
    android.util.Log.w("Paperwren", "WebView renderer gone ($how)")
    val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
    val now = System.currentTimeMillis()
    val again = now - prefs.getLong(RESTARTED_AT, 0L) < RESTART_WINDOW_MS
    prefs.edit()
      .putLong(RESTARTED_AT, now)
      .putBoolean(RESTART_PENDING, !again)
      .putBoolean(REOPEN_SKIP, true)
      .commit()
    if (again) {
      writeCrashNote(
        filesDir,
        "The page's renderer $how at ${stamp(now)}, the second time within a minute, " +
          "so the app closed."
      )
      Toast.makeText(this, "Paperwren stopped. Please open it again.", Toast.LENGTH_LONG).show()
      main.postDelayed({
        finishAndRemoveTask()
        android.os.Process.killProcess(android.os.Process.myPid())
      }, 2500)
      return true
    }
    // Posted: not from inside the WebView client's own callback.
    main.post { if (!destroyed && !isFinishing) recreate() }
    return true
  }

  /** The page died the last time the app ran. The document it showed
   * may be what killed it, so the page does not reopen the last
   * document this once (extras.restartedAfterCrash). */
  private val reopenSkip = AtomicBoolean(false)

  /** Main thread, at the start of onCreate. */
  private fun takeReopenSkip() {
    val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
    if (!prefs.getBoolean(REOPEN_SKIP, false)) return
    prefs.edit().putBoolean(REOPEN_SKIP, false).apply()
    reopenSkip.set(true)
  }

  /** After a restart for a dead renderer, say so once the page can
   * (it holds the translations); a page that never gets there leaves
   * it to a plain toast. Main thread. */
  private fun sayIfRestarted() {
    val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
    if (!prefs.getBoolean(RESTART_PENDING, false)) return
    prefs.edit().putBoolean(RESTART_PENDING, false).apply()
    tellPage("restarted") {
      Toast.makeText(this, "Paperwren had to restart.", Toast.LENGTH_LONG).show()
    }
  }

  /** Have the starting page say `code`, asking again until it can (about
   * 15 seconds): `told` once it has, `otherwise` if it never does. Main
   * thread. */
  private fun tellPage(
    code: String, attempt: Int = 0, told: () -> Unit = {}, otherwise: () -> Unit
  ) {
    if (destroyed) return
    if (attempt > 60) {
      otherwise()
      return
    }
    val again = Runnable { tellPage(code, attempt + 1, told, otherwise) }
    val webView = findWebView()
    if (webView == null || !isAppOrigin(recordWebUrl(webView))) {
      main.postDelayed(again, 250)
      return
    }
    webView.evaluateJavascript(
      "(window.__paperwrenNativeError && window.__paperwrenNativeError(" +
        JSONObject.quote(code) + ")) ? 'ok' : 'wait'"
    ) { result ->
      if (destroyed) return@evaluateJavascript
      if (result == "\"ok\"") told() else main.postDelayed(again, 250)
    }
  }

  // ---------- What ended the last run ----------

  /** Looks, at each start, for what ended the last run: a note the app
   * wrote as it failed (a Java exception, a panic in the Rust side, a
   * renderer that died twice in a minute) and, on Android 11 and later,
   * the system's own record of how the process ended (a native crash,
   * not responding, or ended for memory or by a signal while on
   * screen). If either is there, the reader is told and offered the
   * details: without them a close on a device we do not have cannot be
   * found. The note stays until they have been told (offerCrash). */
  private fun showLastCrash() {
    val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
    try {
      scanExecutor.execute {
        val parts = ArrayList<String>()
        val note = File(filesDir, CRASH_FILE)
        try {
          if (note.isFile) {
            val text = note.inputStream().use { String(readUpTo(it, MAX_CRASH_NOTE), Charsets.UTF_8) }
            text.trim().takeIf { it.isNotEmpty() }?.let { parts.add(it) }
          }
        } catch (_: Exception) {
          // Unreadable: nothing to say about it.
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          try {
            exitRecords(prefs)?.let { parts.add(it) }
          } catch (_: Exception) {
            // The system's record is a help, not a need.
          }
        }
        if (parts.isEmpty()) {
          note.delete()
          prefs.edit().remove(CRASH_UNTOLD).apply()
          return@execute
        }
        val context = crashContext(parts.joinToString("\n"))
        val report = (deviceSummary() + "\n\n" + context).take(MAX_CRASH_REPORT)
        main.post { if (!destroyed && !isFinishing) offerCrash(report) }
      }
    } catch (_: Exception) {
      // The executor is shut down: the activity is ending anyway.
    }
  }

  /** How earlier runs ended, as the system recorded it: the ones not
   * reported yet, from the last two days, that look like a failure. */
  @RequiresApi(Build.VERSION_CODES.R)
  private fun exitRecords(prefs: android.content.SharedPreferences): String? {
    val manager = getSystemService(ActivityManager::class.java) ?: return null
    val exits = manager.getHistoricalProcessExitReasons(packageName, 0, 5)
    val seen = prefs.getLong(EXIT_SEEN, 0L)
    val newest = exits.maxOfOrNull { it.timestamp } ?: return null
    if (newest > seen) prefs.edit().putLong(EXIT_SEEN, newest).apply()
    val since = maxOf(seen, System.currentTimeMillis() - EXIT_LOOKBACK_MS)
    val failed = exits.filter { it.timestamp > since && endedBadly(it) }
    if (failed.isEmpty()) return null
    return failed.joinToString("\n\n") { describeExit(it) }
  }

  /** The app's own process only: the WebView's renderers are listed
   * too, and end in ordinary ways when the app does (a dead renderer
   * is answered by onRendererGone). A crash or a hang always counts.
   * The system ending the app counts only while it was on screen: in
   * the background that is normal. */
  @RequiresApi(Build.VERSION_CODES.R)
  private fun endedBadly(exit: ApplicationExitInfo): Boolean {
    if (exit.processName != packageName) return false
    val onScreen = exit.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE
    return when (exit.reason) {
      ApplicationExitInfo.REASON_CRASH,
      ApplicationExitInfo.REASON_CRASH_NATIVE,
      ApplicationExitInfo.REASON_ANR,
      ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> true
      ApplicationExitInfo.REASON_LOW_MEMORY,
      ApplicationExitInfo.REASON_SIGNALED,
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
      ApplicationExitInfo.REASON_DEPENDENCY_DIED -> onScreen
      else -> false
    }
  }

  @RequiresApi(Build.VERSION_CODES.R)
  private fun describeExit(exit: ApplicationExitInfo): String {
    val what = when (exit.reason) {
      ApplicationExitInfo.REASON_CRASH -> "crashed (Java)"
      ApplicationExitInfo.REASON_CRASH_NATIVE -> "crashed (native code)"
      ApplicationExitInfo.REASON_ANR -> "stopped responding"
      ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "failed to start"
      ApplicationExitInfo.REASON_LOW_MEMORY -> "was ended by the system for memory"
      ApplicationExitInfo.REASON_SIGNALED -> "was ended by signal ${exit.status}"
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "was ended for using too much"
      ApplicationExitInfo.REASON_DEPENDENCY_DIED -> "was ended because a part it needs stopped"
      else -> "was ended (reason ${exit.reason})"
    }
    val out = StringBuilder()
      .append("The process ").append(what).append(" at ").append(stamp(exit.timestamp)).append('\n')
      .append("Description: ").append(exit.description ?: "none").append('\n')
      .append("Importance ").append(exit.importance)
      .append(", PSS ").append(exit.pss / 1024).append(" MB")
      .append(", RSS ").append(exit.rss / 1024).append(" MB")
    val trace = when (exit.reason) {
      ApplicationExitInfo.REASON_ANR -> exitTrace(exit, text = true)
      ApplicationExitInfo.REASON_CRASH_NATIVE -> exitTrace(exit, text = false)
      else -> null
    }
    if (!trace.isNullOrBlank()) out.append("\n\n").append(trace)
    return out.toString()
  }

  /** An ANR's thread dump is text. A native crash's tombstone is a
   * protocol buffer: its readable strings (the abort message, the
   * functions and libraries on the stack) are what tell the cause. */
  @RequiresApi(Build.VERSION_CODES.R)
  private fun exitTrace(exit: ApplicationExitInfo, text: Boolean): String? {
    val bytes = try {
      exit.traceInputStream?.use { readUpTo(it, MAX_TRACE_BYTES) }
    } catch (_: Exception) {
      null
    } ?: return null
    if (text) return String(bytes, Charsets.UTF_8).take(MAX_TRACE_CHARS)
    val found = LinkedHashSet<String>()
    val run = StringBuilder()
    for (b in bytes) {
      val c = b.toInt() and 0xff
      if (c in 0x20..0x7e) {
        run.append(c.toChar())
      } else {
        if (run.length >= 6) found.add(run.toString())
        run.setLength(0)
      }
    }
    if (run.length >= 6) found.add(run.toString())
    return found.joinToString("\n").take(MAX_TRACE_CHARS)
  }

  private fun readUpTo(input: InputStream, limit: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (out.size() < limit) {
      val read = input.read(buffer, 0, minOf(buffer.size, limit - out.size()))
      if (read <= 0) break
      out.write(buffer, 0, read)
    }
    return out.toByteArray()
  }

  /** The app, the device and its WebView: a close on one panel or phone
   * often comes from what that device is. */
  private fun deviceSummary(): String {
    val metrics = resources.displayMetrics
    val version = try {
      @Suppress("DEPRECATION")
      packageManager.getPackageInfo(packageName, 0).versionName
    } catch (_: Exception) {
      null
    } ?: "unknown"
    val webView = try {
      WebView.getCurrentWebViewPackage()?.let { "${it.packageName} ${it.versionName}" }
    } catch (_: Throwable) {
      null
    } ?: "unknown"
    val memory = try {
      getSystemService(ActivityManager::class.java)?.let {
        "${it.memoryClass} MB heap (large ${it.largeMemoryClass} MB)"
      }
    } catch (_: Exception) {
      null
    } ?: "unknown"
    return "Paperwren $version\n" +
      "Device: ${Build.MANUFACTURER} ${Build.MODEL} (${Build.HARDWARE}), " +
      "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}), " +
      Build.SUPPORTED_ABIS.joinToString(" ") + "\n" +
      "Screen: ${metrics.widthPixels} x ${metrics.heightPixels} at ${metrics.densityDpi} dpi\n" +
      "WebView: $webView\n" +
      "Memory: $memory"
  }

  /** Exception messages, thread names and raw traces may contain paths,
   * document text or URIs. Keep only recognized diagnostic fields. */
  private fun crashContext(raw: String): String {
    val frame = Regex("""^at ((?:app\.paperwren\.|android\.|androidx\.|java\.|kotlin\.|org\.chromium\.)[A-Za-z0-9_$.]+)\(""")
    val exception = Regex("""^(?:Caused by: )?((?:app\.paperwren\.|android\.|androidx\.|java\.|kotlin\.|org\.chromium\.)[A-Za-z0-9_$.]+(?:Error|Exception))(?::|$)""")
    val lines = LinkedHashSet<String>()
    for (line in raw.lineSequence()) {
      val row = line.trim()
      val method = frame.find(row)?.groupValues?.get(1)
      val type = exception.find(row)?.groupValues?.get(1)
      when {
        method != null -> lines.add("at " + method.take(180))
        type != null -> lines.add(type.take(120))
        row.startsWith("The process ") -> lines.add("Process exit")
        row.startsWith("Importance ") && row.matches(Regex("Importance [0-9]+, PSS [0-9]+ MB, RSS [0-9]+ MB")) -> lines.add(row)
        row.contains("renderer", ignoreCase = true) -> lines.add("WebView renderer stopped")
        row.contains("panic", ignoreCase = true) -> lines.add("Rust panic")
        row.contains("SIGSEGV") -> lines.add("SIGSEGV")
        row.contains("SIGABRT") -> lines.add("SIGABRT")
      }
      if (lines.size >= 40) break
    }
    return lines.joinToString("\n").ifEmpty { "Unexpected process exit" }
  }

  /** The details of the last run's end, for the page to show. */
  @Volatile private var lastCrash: String? = null

  /** The page says it, in the reader's language, with the details behind
   * a button (src/screens/CrashDetails.tsx). The box below is for a page
   * that never starts: it did not answer now, or the last start ended
   * before it could. Main thread. */
  private fun offerCrash(report: String) {
    val prefs = getSharedPreferences(PREFS, MODE_PRIVATE)
    val told = {
      File(filesDir, CRASH_FILE).delete()
      prefs.edit().remove(CRASH_UNTOLD).apply()
    }
    val box = {
      told()
      askToSendCrash(report)
    }
    if (prefs.getBoolean(CRASH_UNTOLD, false)) {
      box()
      return
    }
    prefs.edit().putBoolean(CRASH_UNTOLD, true).apply()
    lastCrash = report
    tellPage("closed", told = told, otherwise = box)
  }

  /** Main thread. */
  private fun askToSendCrash(report: String) {
    try {
      val preview = AlertDialog.Builder(this)
        .setTitle("Paperwren closed unexpectedly")
        .setMessage(report)
        .setPositiveButton("Share", null)
        .setNeutralButton("Copy", null)
        .setNegativeButton("Not now", null)
        .show()
      preview.getButton(android.content.DialogInterface.BUTTON_POSITIVE).setOnClickListener {
        if (shareCrash(report)) preview.dismiss()
      }
      preview.getButton(android.content.DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
        if (copyCrash(report)) {
          // Android 13 and later confirm a copy themselves.
          if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            Toast.makeText(this, "Details copied.", Toast.LENGTH_SHORT).show()
          }
          preview.dismiss()
        } else {
          Toast.makeText(this, "Could not copy the report.", Toast.LENGTH_SHORT).show()
        }
      }
    } catch (_: Exception) {
      // No window to show it in: the details are lost, as before.
    }
  }

  private fun shareCrash(report: String): Boolean {
    return try {
      val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, "Paperwren crash report")
        putExtra(Intent.EXTRA_TEXT, report)
      }
      startActivity(Intent.createChooser(send, "Send details"))
      true
    } catch (_: Exception) {
      Toast.makeText(this, "Could not share the report.", Toast.LENGTH_SHORT).show()
      false
    }
  }

  /** Any thread: whoever asked says what came of it. */
  private fun copyCrash(report: String): Boolean {
    return try {
      val clip = ClipData.newPlainText("Paperwren crash report", report)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        clip.description.extras = android.os.PersistableBundle().apply {
          putBoolean("android.content.extra.IS_SENSITIVE", true)
        }
      }
      val clipboard = getSystemService(ClipboardManager::class.java) ?: throw IllegalStateException()
      clipboard.setPrimaryClip(clip)
      true
    } catch (_: Exception) {
      false
    }
  }

  /** Clear leftovers from an interrupted scan and the WebView file chooser. */
  private fun clearCameraPhotos() {
    val started = System.currentTimeMillis()
    scanExecutor.execute {
      try {
        val dir = getExternalFilesDir(android.os.Environment.DIRECTORY_PICTURES)
        dir?.listFiles()
          ?.filter { it != shot?.file && it.isFile && it.lastModified() < started &&
            it.name.startsWith("JPEG_") && it.name.endsWith(".jpg") }
          ?.forEach { it.delete() }
      } catch (e: Exception) {
        // No such folder, or no storage there: nothing to clear.
      }
    }
  }

  /** Copies the app was making when it last ended (".incoming.*.tmp" in
   * imports) and copies it was saving (cache/saving) that it never
   * finished: a stop mid-copy leaves them behind. Only ones older than
   * ten minutes go, so nothing in use now is touched. */
  private fun clearAbandonedCopies() {
    val activeSave = try { saveFile?.canonicalPath } catch (_: Exception) { null }
    scanExecutor.execute {
      val before = System.currentTimeMillis() - ABANDONED_AFTER_MS
      try {
        File(filesDir, "imports").listFiles()
          ?.filter {
            it.isFile && it.name.startsWith(".incoming.") && it.name.endsWith(".tmp") &&
              it.lastModified() < before
          }
          ?.forEach { it.delete() }
      } catch (e: Exception) {
        // No imports yet: nothing to clear.
      }
      try {
        File(cacheDir, "saving").listFiles()
          ?.filter {
            it.isFile && it.lastModified() < before &&
              (activeSave == null || try { it.canonicalPath != activeSave } catch (_: Exception) { true })
          }
          ?.forEach { it.delete() }
      } catch (e: Exception) {
        // No copies saved yet: nothing to clear.
      }
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    // Started from its icon again: the app is back in recent apps.
    if (intent.action == Intent.ACTION_MAIN) setTaskExcludedFromRecents(false)
    handleIntent(intent, "woken")
  }

  override fun onDestroy() {
    destroyed = true
    synchronized(reads) { reads.keys.toList() }.forEach { endReadJob(it) }
    suspendSpeech()
    lastAppUrl = null
    main.removeCallbacksAndMessages(null)
    ingestExecutor.shutdown()
    scanExecutor.shutdown()
    ioExecutor.shutdown()
    speechReady = false
    speech?.shutdown()
    speech = null
    synchronized(rangeLock) { closeRangeFile() }
    super.onDestroy()
  }

  // ---------- Volume keys ----------

  /** The reader asked for the volume keys to turn pages. */
  @Volatile private var volumeKeysTurn = false
  private val turningKeys = HashMap<Int, Long>()

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    val code = event.keyCode
    if (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN) {
      // Only the owner of the initial press handles repeats and release.
      if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
        turningKeys.remove(code)
        if (volumeKeysTurn && hasWindowFocus() && speechWaiting == null && activeSpeech == null &&
          getSystemService(android.view.accessibility.AccessibilityManager::class.java)
            ?.isTouchExplorationEnabled != true
        ) {
          turningKeys[code] = event.downTime
          callWeb("__paperwrenVolumeKey", if (code == KeyEvent.KEYCODE_VOLUME_DOWN) "1" else "-1")
          return true
        }
      } else if (turningKeys[code] == event.downTime) {
        if (event.action == KeyEvent.ACTION_UP) turningKeys.remove(code)
        return true
      }
    }
    return super.dispatchKeyEvent(event)
  }

  // ---------- Read aloud ----------

  /** The system's text-to-speech, started the first time it is asked
   * for; what is asked before it is ready waits for it. */
  private var speech: TextToSpeech? = null
  private var speechReady = false
  // The bridge runs off the main thread. Invalidate pending callbacks
  // before posting Stop so an earlier engine-ready post cannot speak.
  private val speechRequest = AtomicInteger()
  private var resumedForSpeech = false
  @Volatile private var speechAllowed = false
  private class PendingSpeech(val token: String, val speak: () -> Unit)
  private var speechWaiting: PendingSpeech? = null
  private var activeSpeech: String? = null

  private fun suspendSpeech() {
    speechAllowed = false
    speechRequest.incrementAndGet()
    silenceSpeech()
  }

  private fun silenceSpeech() {
    val pending = speechWaiting
    val playing = activeSpeech
    speechWaiting = null
    activeSpeech = null
    if (!destroyed && pending != null) spoken(pending.token, "stopped")
    // An engine need not report onStop when interrupted during startup.
    if (!destroyed && playing != null) spoken(playing, "stopped")
    if (speechReady) try { speech?.stop() } catch (_: Exception) {}
  }

  private fun speechFinished(token: String, outcome: String) {
    main.post {
      if (!destroyed && activeSpeech == token) {
        activeSpeech = null
        spoken(token, outcome)
      }
    }
  }

  private fun canSpeak(request: Int) =
    !destroyed && speechAllowed && speechRequest.get() == request

  private fun spoken(token: String, outcome: String) =
    callWeb("__paperwrenSpoken", "${JSONObject.quote(token)}, ${JSONObject.quote(outcome)}")

  /** Main thread. */
  private fun withSpeech(token: String, then: () -> Unit) {
    if (destroyed) return
    if (speechReady) {
      then()
      return
    }
    speechWaiting = PendingSpeech(token, then)
    if (speech != null) return
    var created: TextToSpeech? = null
    created = TextToSpeech(applicationContext) { status ->
      if (destroyed) {
        try { (created ?: speech)?.shutdown() } catch (_: Exception) {}
        return@TextToSpeech
      }
      main.post {
        if (destroyed) {
          try { (created ?: speech)?.shutdown() } catch (_: Exception) {}
          speech = null
          speechReady = false
          speechWaiting = null
          return@post
        }
        val engine = speech
        speechReady = status == TextToSpeech.SUCCESS && engine != null
        if (speechReady && engine != null) {
          engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) {
              utteranceId?.let { speechFinished(it, "done") }
            }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
              utteranceId?.let { speechFinished(it, "error") }
            }
            override fun onError(utteranceId: String?, errorCode: Int) {
              utteranceId?.let { speechFinished(it, "error") }
            }
            override fun onStop(utteranceId: String?, interrupted: Boolean) {
              utteranceId?.let { speechFinished(it, "stopped") }
            }
          })
        }
        val waiting = speechWaiting
        speechWaiting = null
        if (!speechReady) {
          speech?.shutdown()
          speech = null
        }
        waiting?.speak?.invoke()
      }
    }
    if (destroyed) {
      try { created.shutdown() } catch (_: Exception) {}
    } else {
      speech = created
    }
  }

  /** The voice for a language that speaks on the phone itself: one that
   * needs the network would send the text away. */
  private fun localVoice(voice: Voice) =
    !voice.isNetworkConnectionRequired &&
      voice.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) != true

  private fun selectLocalVoice(engine: TextToSpeech, lang: String, request: Int): Boolean {
    val wanted = if (lang.isBlank()) Locale.getDefault() else Locale.forLanguageTag(lang)
    val voices = try {
      engine.voices.orEmpty()
    } catch (e: Exception) {
      emptySet()
    }.filter(::localVoice)
    val device = Locale.getDefault().language
    val candidates = voices.filter {
      it.locale.language == wanted.language || it.locale.language == device
    }.sortedWith(compareByDescending<Voice> { it.locale.language == wanted.language }
      .thenByDescending { it.locale.country == wanted.country }
      .thenByDescending { it.quality })
    for (voice in candidates) {
      if (!canSpeak(request)) return false
      try {
        if (engine.setVoice(voice) != TextToSpeech.SUCCESS) continue
        val selected = engine.voice ?: continue
        if (selected.name == voice.name && localVoice(selected)) return true
      } catch (_: Exception) {
        // Some engines advertise voices they cannot load. Try the next local one.
      }
    }
    return false
  }

  /** Main thread. */
  private fun speakNow(text: String, lang: String, rate: Float, token: String, request: Int) {
    if (!canSpeak(request)) return
    val engine = speech
    if (!speechReady || engine == null) {
      spoken(token, "no-voice")
      return
    }
    if (!selectLocalVoice(engine, lang, request)) {
      if (!canSpeak(request)) return
      spoken(token, "no-voice")
      return
    }
    try {
      engine.setSpeechRate(rate)
      if (!canSpeak(request)) return
      activeSpeech = token
      if (engine.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), token) != TextToSpeech.SUCCESS) {
        activeSpeech = null
        spoken(token, "error")
      }
    } catch (_: Exception) {
      activeSpeech = null
      spoken(token, "error")
    }
  }

  /** Coming back to a slide show (from the share sheet, another app,
   * the notification shade): the system may have brought its bars
   * back with it. */
  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus && interrupted != null) reconcilePicker()
    if (hasFocus) {
      speechAllowed = resumedForSpeech && !destroyed
      findWebView()?.let { recordWebUrl(it) }
      if (barsHidden) applySystemBars()
    } else {
      suspendSpeech()
      main.removeCallbacks(rehideBars)
      main.removeCallbacks(rehideAfterTransition)
    }
  }

  // ---------- System bars ----------

  private fun applySystemBars() {
    main.removeCallbacks(rehideBars)
    main.removeCallbacks(rehideAfterTransition)
    val bars = WindowCompat.getInsetsController(window, window.decorView)
    if (barsHidden) {
      bars.systemBarsBehavior =
        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      bars.hide(WindowInsetsCompat.Type.systemBars())
    } else {
      bars.show(WindowInsetsCompat.Type.systemBars())
    }
  }

  private fun barsNeedHiding(insets: WindowInsetsCompat): Boolean =
    !insets.isVisible(WindowInsetsCompat.Type.ime()) &&
      (insets.isVisible(WindowInsetsCompat.Type.statusBars()) ||
        insets.isVisible(WindowInsetsCompat.Type.navigationBars()))

  private fun scheduleBarRecovery(insets: WindowInsetsCompat) {
    // Let the edge swipe finish, then check whether either bar stuck.
    main.removeCallbacks(rehideBars)
    if (!destroyed && barsHidden && hasWindowFocus() && barsNeedHiding(insets)) {
      main.postDelayed(rehideBars, 4000L)
    }
  }

  private fun setImmersive(on: Boolean, landscape: Boolean) {
    barsHidden = on
    applySystemBars()
    if (on && landscape) {
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
    } else if (!on) {
      requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    }
  }

  /** The room the system bars and a camera cutout take at each edge, in
   * CSS pixels, as JSON. The page reads it through the bridge when it
   * starts and hears every change through window.__paperwrenInsets. */
  @Volatile private var insetsJson = "null"

  private fun insetsOf(insets: WindowInsetsCompat): String {
    val edges = insets.getInsets(
      WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
    )
    val density = resources.displayMetrics.density
    return JSONObject()
      .put("top", edges.top / density)
      .put("right", edges.right / density)
      .put("bottom", edges.bottom / density)
      .put("left", edges.left / density)
      .toString()
  }

  /** Follow the bars as they come and go: rotation, a slide show
   * hiding them, gesture or button navigation. The WebView still gets
   * the insets after us, for its own safe area. */
  private fun watchInsets(webView: WebView) {
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      scheduleBarRecovery(insets)
      recordWebUrl(webView)
      val json = insetsOf(insets)
      if (json != insetsJson) {
        insetsJson = json
        callWeb("__paperwrenInsets", json)
      }
      ViewCompat.onApplyWindowInsets(view, insets)
    }
    ViewCompat.requestApplyInsets(webView)
  }

  /** Say that something failed. The page holds the translations, so it
   * says it when it is up to (window.__paperwrenNativeError answers
   * true); before that, or in a build whose page does not know how,
   * a plain toast does. */
  private fun report(code: String, fallback: String) {
    if (destroyed) return
    main.post {
      if (destroyed) return@post
      val webView = findWebView()
      if (webView == null || !isAppOrigin(recordWebUrl(webView))) {
        Toast.makeText(this, fallback, Toast.LENGTH_LONG).show()
        return@post
      }
      webView.evaluateJavascript(
        jsSafe(
          "(window.__paperwrenNativeError && window.__paperwrenNativeError(" +
            JSONObject.quote(code) + ")) ? 'ok' : 'no'"
        )
      ) { result ->
        if (!destroyed && result != "\"ok\"") {
          Toast.makeText(this, fallback, Toast.LENGTH_LONG).show()
        }
      }
    }
  }

  // ---------- Hand-offs: share, open elsewhere, print ----------

  /** A URI another app may read: a foreign content:// URI itself, or a
   * FileProvider URI for one of our own imported copies. Files outside
   * the imports store and our own providers are never exposed. */
  private fun outgoingUri(target: String): Uri? {
    if (target.startsWith("content://")) {
      val uri = try { Uri.parse(target) } catch (e: Exception) { return null }
      return if (incomingAllowed(uri)) uri else null
    }
    return try {
      val file = managedCopy(target) ?: return null
      FileProvider.getUriForFile(this, "$packageName.files", file)
    } catch (e: Exception) {
      null
    }
  }

  private fun openStream(target: String): InputStream? {
    if (target.startsWith("content://")) {
      val uri = try { Uri.parse(target) } catch (e: Exception) { return null }
      if (!incomingAllowed(uri)) return null
      return contentResolver.openInputStream(uri)
    }
    val file = managedCopy(target) ?: return null
    return file.inputStream()
  }

  private fun shareOut(uri: Uri, name: String, mime: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
      type = mime
      putExtra(Intent.EXTRA_STREAM, uri)
      putExtra(Intent.EXTRA_TITLE, name)
      // The chooser's own preview needs the grant too.
      clipData = ClipData.newRawUri(name, uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    startActivity(Intent.createChooser(send, null))
  }

  private fun openElsewhere(uri: Uri, mime: String) {
    val view = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, mime)
      clipData = ClipData.newRawUri("", uri)
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    // Offer every app that opens this type except Paperwren itself.
    val chooser = Intent.createChooser(view, null).apply {
      putExtra(
        Intent.EXTRA_EXCLUDE_COMPONENTS,
        arrayOf(ComponentName(this@MainActivity, MainActivity::class.java))
      )
    }
    startActivity(chooser)
  }

  /** The phone's dialler with a number in it, or its mail app with a new
   * mail to an address: both wait for the person there. Neither needs a
   * permission (calling by itself would). The card the words come from is
   * a stranger's file, and some diallers act on a code such as *#06# as
   * soon as they are given it: a number is digits here and nothing else.
   * Null for anything else, and on a device with no such app. */
  private fun reaching(kind: String, to: String): Intent? {
    val ask = when {
      kind == "tel" && Regex("\\+?[0-9]{3,20}").matches(to) -> Intent(Intent.ACTION_DIAL)
      kind == "mailto" && to.length <= 254 &&
        Regex("[A-Za-z0-9_.%+'-]{1,64}@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+").matches(to) ->
        Intent(Intent.ACTION_SENDTO)
      else -> return null
    }
    ask.data = Uri.fromParts(kind, to, null)
    return if (ask.resolveActivity(packageManager) != null) ask else null
  }

  /** Prints a file's own bytes: for a PDF this is exact, with no
   * re-rendering through the web page. */
  private fun filePrintAdapter(target: String, name: String) = object : PrintDocumentAdapter() {
    override fun onLayout(
      oldAttributes: PrintAttributes?,
      newAttributes: PrintAttributes?,
      cancellationSignal: CancellationSignal?,
      callback: PrintDocumentAdapter.LayoutResultCallback,
      extras: Bundle?
    ) {
      if (cancellationSignal?.isCanceled == true) {
        callback.onLayoutCancelled()
        return
      }
      val info = PrintDocumentInfo.Builder(name)
        .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
        .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
        .build()
      callback.onLayoutFinished(info, oldAttributes != newAttributes)
    }

    override fun onWrite(
      pages: Array<out PageRange>?,
      destination: ParcelFileDescriptor,
      cancellationSignal: CancellationSignal?,
      callback: PrintDocumentAdapter.WriteResultCallback
    ) {
      if (cancellationSignal?.isCanceled == true) {
        try { destination.close() } catch (_: Exception) {}
        callback.onWriteCancelled()
        return
      }
      val done = AtomicBoolean(false)
      try {
        ioExecutor.execute {
          var source: InputStream? = null
          var out: FileOutputStream? = null
          var outcome = "failed"
          var errorMsg: String? = null
          try {
            if (cancellationSignal?.isCanceled == true) {
              outcome = "cancelled"
            } else {
              source = openStream(target) ?: throw IllegalStateException("no stream")
              out = FileOutputStream(destination.fileDescriptor)
              val buf = ByteArray(64 * 1024)
              var cancelled = false
              while (true) {
                if (cancellationSignal?.isCanceled == true) {
                  cancelled = true
                  break
                }
                val n = source.read(buf)
                if (n < 0) break
                if (n > 0) out.write(buf, 0, n)
              }
              if (!cancelled) {
                out.flush()
                cancelled = cancellationSignal?.isCanceled == true
              }
              outcome = if (cancelled) "cancelled" else "finished"
            }
          } catch (e: Exception) {
            if (cancellationSignal?.isCanceled == true) {
              outcome = "cancelled"
            } else {
              outcome = "failed"
              errorMsg = e.message
            }
          } finally {
            try { source?.close() } catch (_: Exception) {}
            try { out?.close() } catch (_: Exception) {}
            try { destination.close() } catch (_: Exception) {}
          }
          if (done.compareAndSet(false, true)) {
            when (outcome) {
              "finished" -> callback.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
              "cancelled" -> callback.onWriteCancelled()
              else -> callback.onWriteFailed(errorMsg)
            }
          }
        }
      } catch (e: Exception) {
        try { destination.close() } catch (_: Exception) {}
        if (done.compareAndSet(false, true)) callback.onWriteFailed(e.message)
      }
    }
  }

  // ---------- Folders (Storage Access Framework) ----------

  /** A document found in a folder; `order` is its place in the walk. */
  private class FolderRow(
    val order: Int, val id: String, val name: String, val size: Long,
    val modified: Long, val folder: String
  )

  /** Documents under a picked folder and the status of the traversal.
   * A provider failure must not be reported as an empty folder, nor the
   * bounds of a scan as a failure: "limited" says those left some out.
   * Of more documents than fit, the newest are kept. */
  private fun scanFolder(tree: Uri, extensions: Set<String>): JSONObject {
    // The first in line is the first to go: the oldest.
    val found = PriorityQueue<FolderRow>(compareBy<FolderRow>({ it.modified }, { -it.order }))
    var order = 0
    var partial = false
    var limited = false
    fun result(status: String): JSONObject {
      val files = JSONArray()
      for (row in found.sortedBy { it.order }) {
        files.put(
          JSONObject()
            .put("uri", DocumentsContract.buildDocumentUriUsingTree(tree, row.id).toString())
            .put("name", row.name)
            .put("size", row.size)
            .put("modified", row.modified)
            .put("folder", row.folder)
        )
      }
      return JSONObject().put("status", status).put("limited", limited).put("files", files)
    }
    val columns = arrayOf(
      DocumentsContract.Document.COLUMN_DOCUMENT_ID,
      DocumentsContract.Document.COLUMN_DISPLAY_NAME,
      DocumentsContract.Document.COLUMN_MIME_TYPE,
      DocumentsContract.Document.COLUMN_SIZE,
      DocumentsContract.Document.COLUMN_LAST_MODIFIED
    )
    // (document id, folder label, depth) still to visit.
    val queue = ArrayDeque<Triple<String, String, Int>>()
    queue.addLast(Triple(DocumentsContract.getTreeDocumentId(tree), "", 0))
    var visited = 0
    while (queue.isNotEmpty() && visited < MAX_FOLDERS) {
      val (parent, label, depth) = queue.pollFirst() ?: break
      visited++
      val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent)
      try {
        val cursor = contentResolver.query(children, columns, null, null, null)
          ?: throw java.io.IOException("folder unavailable")
        cursor.use { c ->
          if (c.extras.containsKey(DocumentsContract.EXTRA_ERROR)) {
            if (depth == 0) return result("unavailable")
            partial = true
          }
          if (c.extras.getBoolean(DocumentsContract.EXTRA_LOADING)) partial = true
          while (c.moveToNext()) {
            val id = c.getString(0)
            val name = c.getString(1)
            if (id.isNullOrEmpty() || name.isNullOrEmpty()) {
              partial = true
              continue
            }
            val mime = c.getString(2)
            if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
              if (name.startsWith(".")) continue
              if (depth < MAX_FOLDER_DEPTH && queue.size < MAX_FOLDERS - visited) {
                queue.addLast(Triple(id, if (label.isEmpty()) name else "$label/$name", depth + 1))
              } else limited = true
              continue
            }
            val extension = name.substringAfterLast('.', "").lowercase()
            if (extension !in extensions) continue
            val rowSize = if (c.isNull(3)) -1L else c.getLong(3).let { if (it >= 0L) it else -1L }
            val modified = if (c.isNull(4)) 0L else c.getLong(4)
            val oldest = found.peek()
            if (oldest != null && found.size >= MAX_FOLDER_FILES) {
              limited = true
              if (modified <= oldest.modified) continue
              found.poll()
            }
            found.add(FolderRow(order++, id, name, rowSize, modified, label))
          }
        }
      } catch (e: Exception) {
        if (depth == 0) return result(if (e is SecurityException) "revoked" else "unavailable")
        partial = true
      }
    }
    if (queue.isNotEmpty()) limited = true
    return result(when {
      partial -> "partial"
      found.isEmpty() -> "empty"
      else -> "ready"
    })
  }

  /** Call a web-layer callback, on the UI thread, if the app page is loaded. */
  private fun callWeb(function: String, arguments: String) {
    if (destroyed) return
    main.post {
      if (destroyed) return@post
      val webView = findWebView() ?: return@post
      if (!isAppOrigin(recordWebUrl(webView))) return@post
      webView.evaluateJavascript(jsSafe("window.$function && window.$function($arguments)"), null)
    }
  }

  /** JSON made safe to run as script. org.json leaves U+2028 and U+2029
   * as they are; JavaScript before ES2019 (older WebViews) reads either
   * as a line end, which inside a string literal is a syntax error and
   * drops the whole call. Only ever inside JSON strings here, so each is
   * written as its escape. */
  private fun jsSafe(json: String): String =
    json.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")

  // ---------- Open with / Share ----------

  /** `how` is "started" (onCreate) or "woken" (onNewIntent): with one
   * file opened from another app, Back on it goes back to that app. */
  private fun handleIntent(intent: Intent?, how: String) {
    if (intent == null) return
    val fromApp = intent.action == Intent.ACTION_VIEW || intent.action == Intent.ACTION_SEND
    val uris: List<Uri> = when (intent.action) {
      Intent.ACTION_VIEW -> listOfNotNull(intent.data)
      Intent.ACTION_SEND -> listOfNotNull(
        IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
      )
      Intent.ACTION_SEND_MULTIPLE ->
        IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
          ?.toList() ?: emptyList()
      else -> emptyList()
    }
    // A link or words shared from another app (a browser, a note): the
    // share filter takes text/plain, and such a share has no file.
    val textOnly = intent.action == Intent.ACTION_SEND && uris.isEmpty()
    val sharedText =
      if (textOnly) intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() else null
    val subject =
      if (textOnly) intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString() else null
    // Consume the intent so a configuration change does not re-import it.
    intent.action = null
    if (textOnly) {
      if (sharedText.isNullOrBlank()) {
        report("text", "Paperwren couldn't open the shared text.")
        return
      }
      arriving.incrementAndGet()
      ingestExecutor.execute { ingestText(sharedText, subject, how) }
      return
    }
    // Another app's document only: a file:// address, or one of the app's
    // own providers, could make the app copy out its own private files.
    // A share of many is bounded, so it cannot queue copies without end.
    val (foreign, refused) = uris.take(MAX_INCOMING).partition { incomingAllowed(it) }
    if (refused.isNotEmpty()) report("open", "Paperwren couldn't open that file.")
    val caller = if (fromApp && foreign.size == 1) how else null
    for (uri in foreign) {
      val mime = intent.type
      arriving.incrementAndGet()
      ingestExecutor.execute { ingest(uri, mime, caller) }
    }
  }

  /** Whether a start brings something to open: a document, or text
   * shared from another app. Read before handleIntent consumes it. */
  private fun bringsDocument(intent: Intent?): Boolean {
    if (intent == null) return false
    return when (intent.action) {
      Intent.ACTION_VIEW -> intent.data != null
      Intent.ACTION_SEND ->
        IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java) != null ||
          !intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString().isNullOrBlank()
      else -> false
    }
  }

  /** Shared text becomes a plain-text document in the imports store
   * (imports/<hash>/<name>.txt), the place "Open with" copies went
   * before #103 and that the page still opens, keeps in Recent files
   * and prunes. Named after the share's subject, or "Shared text".
   * Runs on the ingest executor only. */
  private fun ingestText(text: String, subject: String?, how: String) {
    try {
      val bytes = text.toByteArray(Charsets.UTF_8)
      if (bytes.size.toLong() > MAX_INGEST_BYTES) throw IllegalStateException("too large")
      val imports = File(filesDir, "imports").apply { mkdirs() }
      val hash = MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { "%02x".format(it) }.take(16)
      val folder = File(imports, hash).apply { mkdirs() }
      val name = sharedTextName(subject)
      val target = File(folder, name)
      if (target.isFile && target.length() == bytes.size.toLong()) {
        target.setLastModified(System.currentTimeMillis())
      } else {
        val tmp = File.createTempFile(".incoming.", ".tmp", imports)
        try {
          tmp.writeBytes(bytes)
          if (!tmp.renameTo(target)) throw IllegalStateException("rename failed")
        } finally {
          tmp.delete()
        }
      }
      val delivery = Delivery(target.absolutePath, name, target.length(), how)
      main.post {
        pending.addLast(delivery)
        deliverNext(0)
      }
    } catch (e: Exception) {
      arriving.decrementAndGet()
      // Nothing opens: the app is not a viewer for this start after all.
      if (how == "started") main.post { if (!destroyed) setTaskExcludedFromRecents(false) }
      report("text", "Paperwren couldn't open the shared text.")
    }
  }

  /** A file name from a share's subject: one line, no characters a
   * file system or the imports store refuses, not too long. */
  private fun sharedTextName(subject: String?): String {
    val cleaned = (subject ?: "")
      .filterNot {
        it.isISOControl() || it in FORBIDDEN_NAME_CHARS || isBidiOrFormatChar(it)
      }
      .trimStart('.', ' ')
      .take(80)
      .trimEnd(' ', '.')
    val base = if (cleaned.isEmpty() || cleaned.lowercase(Locale.ROOT) == "txt") "Shared text" else cleaned
    return if (base.lowercase(Locale.ROOT).endsWith(".txt")) base else "$base.txt"
  }

  /** A content:// document of another app's. The app's own providers
   * ("<package>.files", "<package>.fileprovider") hand out its own
   * files, so an address of theirs coming back in is refused, including
   * user-info prefixed authorities like "0@<package>.files". */
  private fun incomingAllowed(uri: Uri): Boolean {
    if (uri.scheme?.lowercase(Locale.ROOT) != "content") return false
    val authority = uri.authority?.lowercase(Locale.ROOT) ?: return false
    if ('@' in authority) return false
    val host = authority.substringAfterLast('@')
    val own = packageName.lowercase(Locale.ROOT)
    return host.isNotEmpty() && host != own && !host.startsWith("$own.")
  }

  private val localDocuments = setOf("com.android.externalstorage.documents",
    "com.android.providers.media.documents", "com.android.providers.downloads.documents")

  private fun sameContentDocument(a: Uri, b: Uri): Boolean {
    if (a == b) return true
    if (a.authority == b.authority) {
      try {
        val id = DocumentsContract.getDocumentId(a)
        if (!id.isNullOrEmpty() && id == DocumentsContract.getDocumentId(b)) return true
      } catch (_: IllegalArgumentException) {
        // An ACTION_SEND URI need not be a DocumentsProvider URI.
      }
    }
    if (a.authority !in localDocuments || b.authority !in localDocuments) return false
    return try {
      contentResolver.openFileDescriptor(a, "r")?.use { left ->
        contentResolver.openFileDescriptor(b, "r")?.use { right ->
          val x = Os.fstat(left.fileDescriptor)
          val y = Os.fstat(right.fileDescriptor)
          OsConstants.S_ISREG(x.st_mode) && OsConstants.S_ISREG(y.st_mode) &&
            x.st_ino != 0L && x.st_dev == y.st_dev && x.st_ino == y.st_ino
        }
      } == true
    } catch (_: Exception) {
      false
    }
  }

  private fun ingest(uri: Uri, mime: String?, caller: String?) {
    if (!incomingAllowed(uri)) {
      arriving.decrementAndGet()
      report("open", "Paperwren couldn't open that file.")
      return
    }
    try {
      // Open external files directly from their content:// URI in place
      // without copying whole documents into app storage (#103).
      val delivery = inPlace(uri, mime, caller)
      main.post {
        pending.addLast(delivery)
        deliverNext(0)
      }
    } catch (e: Exception) {
      arriving.decrementAndGet()
      report("open", "Paperwren couldn't open that file.")
    }
  }

  /** A file handed over by its content:// address rather than a copy.
   * The grant that came with it usually lasts only while the app runs;
   * where the sender allows keeping it, it is kept. */
  private fun inPlace(uri: Uri, mime: String?, caller: String?): Delivery {
    // "Some file" is what many apps share a document as. The app that
    // keeps it may know more.
    val type = mime?.takeUnless { it == "application/octet-stream" || it.endsWith("/*") }
      ?: try { contentResolver.getType(uri) } catch (e: Exception) { null }
    var persisted = false
    try {
      contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
      persisted = true
    } catch (e: Exception) {
      // Readable for this run only.
    }
    return Delivery(
      uri.toString(), withExtension(queryDisplayName(uri), type), querySize(uri), caller, persisted
    )
  }

  /** Size ceiling for streamed saves written through saveChunk. */
  private val MAX_INGEST_BYTES = 250L * 1024 * 1024

  /** Hand queued files to the web layer one at a time. The page's
   * inline bridge answers true once it has queued the payload; until
   * the page is ready the delivery is retried (up to ~30 s). */
  private fun deliverNext(attempt: Int) {
    if (destroyed) return
    if (delivering && attempt == 0) return
    val next = pending.peekFirst() ?: run { delivering = false; return }
    delivering = true
    if (attempt > 200) {
      pending.pollFirst()
      arriving.decrementAndGet()
      delivering = false
      deliverNext(0)
      return
    }
    val webView = findWebView()
    if (webView == null || !isAppOrigin(recordWebUrl(webView))) {
      main.postDelayed({ deliverNext(attempt + 1) }, 150)
      return
    }
    val script = jsSafe(
      "(window.__paperwrenOpenFile && window.__paperwrenOpenFile(" +
        JSONObject.quote(next.path) + "," + JSONObject.quote(next.name) + "," + next.size +
        "," + (next.caller?.let { JSONObject.quote(it) } ?: "null") +
        "," + (if (next.persisted) "true" else "false") +
        ")) ? 'ok' : 'wait'"
    )
    webView.evaluateJavascript(script) { result ->
      if (destroyed) return@evaluateJavascript
      if (result == "\"ok\"") {
        pending.pollFirst()
        arriving.decrementAndGet()
        delivering = false
        deliverNext(0)
      } else {
        main.postDelayed({ deliverNext(attempt + 1) }, 150)
      }
    }
  }

  // ---------- Keeping access, and renaming ----------

  /** Hold on to a document or folder the reader chose (a folder to
   * browse, a copy they saved) after the app restarts: to read it, and
   * to write where the grant allows it, which only a rename the reader
   * asks for ever uses. A grant without writing is kept for reading.
   * Returns true only when takePersistableUriPermission succeeded. */
  private fun keepAccess(uri: Uri): Boolean {
    return try {
      contentResolver.takePersistableUriPermission(
        uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
      )
      true
    } catch (e: Exception) {
      try {
        contentResolver.takePersistableUriPermission(
          uri, Intent.FLAG_GRANT_READ_URI_PERMISSION
        )
        true
      } catch (e2: Exception) {
        false
      }
    }
  }

  /** Whether a filename is safe across Android SAF and desktop file systems
   * (matching desktop save.rs rules plus Unicode Bidi format char rejection). */
  private fun isValidRename(name: String): Boolean {
    if (name.isEmpty() || name.isBlank()) return false
    if (name.toByteArray(Charsets.UTF_8).size > 255) return false
    if (name.endsWith('.') || name.endsWith(' ')) return false
    val trimmed = name.trim()
    if (trimmed.isEmpty() || trimmed == "." || trimmed == "..") return false
    if (trimmed.contains("..")) return false
    for (ch in name) {
      if (ch.isISOControl() || ch in FORBIDDEN_NAME_CHARS || isBidiOrFormatChar(ch)) {
        return false
      }
    }
    val stem = trimmed.substringBefore('.').trimEnd(' ', '.').lowercase(Locale.ROOT)
    if (stem in WINDOWS_RESERVED_NAMES) return false
    return true
  }

  private fun isBidiOrFormatChar(ch: Char): Boolean =
    ch in '\u202A'..'\u202E' ||
      ch in '\u2066'..'\u2069' ||
      ch == '\u200E' ||
      ch == '\u200F' ||
      ch == '\u061C' ||
      ch == '\uFEFF' ||
      ch == '\u2028' ||
      ch == '\u2029'

  private fun extensionOfName(name: String): String {
    val dot = name.lastIndexOf('.')
    return if (dot > 0 && dot < name.length - 1) name.substring(dot + 1).lowercase(Locale.ROOT) else ""
  }

  /** A document may not be renamed into a script, HTML/SVG or macro-enabled
   * Office format unless it already carries that exact extension. */
  private fun isSafeExtensionChange(currentName: String, newName: String): Boolean {
    val nextExt = extensionOfName(newName)
    if (nextExt !in UNSAFE_RENAME_EXTENSIONS) return true
    return extensionOfName(currentName) == nextExt
  }

  /** Rename one document where its provider keeps it. Only a document
   * that says it can be renamed, and one the app may write to, is
   * asked; the provider never puts it over another file (some give it
   * a free name instead), so the name is read back from it. Answers
   * {uri, name}, or "unsupported", "permission" or "not_found" (quoted
   * JSON), or null when the provider failed. */
  private fun renamedDocument(uri: Uri, name: String): String {
    if (!incomingAllowed(uri) || !isValidRename(name)) return "null"
    renameRefusal(uri)?.let { return it }
    if (!isSafeExtensionChange(queryDisplayName(uri), name)) return "null"
    val renamed = DocumentsContract.renameDocument(contentResolver, uri, name) ?: return "null"
    // A document of its own (a saved copy, a picked original) has a new
    // address: keep it. One inside a folder the reader chose is covered
    // by the folder.
    keepAccess(renamed)
    return JSONObject()
      .put("uri", renamed.toString())
      .put("name", queryDisplayName(renamed))
      .toString()
  }

  /** Why the app may not ask for a document to be renamed ("unsupported",
   * "permission" or "not_found", quoted JSON), or null when it may: the
   * document must say it can be renamed, and the app must be allowed to
   * write to it. */
  private fun renameRefusal(uri: Uri): String? {
    if (!DocumentsContract.isDocumentUri(this, uri)) return "\"unsupported\""
    var found = false
    var flags = 0
    contentResolver.query(
      uri, arrayOf(DocumentsContract.Document.COLUMN_FLAGS), null, null, null
    )?.use { c ->
      if (c.moveToFirst()) {
        found = true
        if (!c.isNull(0)) flags = c.getInt(0)
      }
    }
    if (!found) return "\"not_found\""
    if ((flags and DocumentsContract.Document.FLAG_SUPPORTS_RENAME) == 0) return "\"unsupported\""
    if (checkCallingOrSelfUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION) !=
      PackageManager.PERMISSION_GRANTED
    ) return "\"permission\""
    return null
  }

  // ---------- Provider metadata ----------

  /** The name a provider gives a document, as the page shows it. The
   * sending app chooses it, so control characters and the two line
   * separators JavaScript reads as line ends are taken out. */
  private fun queryDisplayName(uri: Uri): String {
    try {
      contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          val i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (i >= 0) {
            val name = c.getString(i)?.let { plainName(it) }
            if (!name.isNullOrBlank()) return name
          }
        }
      }
    } catch (e: Exception) {
      // Fall back to the last URI segment.
    }
    return uri.lastPathSegment?.substringAfterLast('/')?.let { plainName(it) }
      ?.ifBlank { null } ?: "document"
  }

  private fun plainName(name: String): String =
    name.filterNot { it <= '\u001F' || it == '\u007F' || it == ' ' || it == ' ' }

  /** The document's size in bytes as reported by its provider, or -1L when unknown. */
  private fun querySize(uri: Uri): Long {
    try {
      contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          val i = c.getColumnIndex(OpenableColumns.SIZE)
          if (i >= 0 && !c.isNull(i)) {
            val value = c.getLong(i)
            if (value >= 0L) return value
          }
        }
      }
    } catch (e: Exception) {
      // Unknown size: reported as -1L so the web layer treats it conservatively.
    }
    return -1L
  }

  private fun withExtension(name: String, mime: String?): String {
    if (name.substringAfterLast('.', "").length in 1..5) return name
    val ext = when (mime) {
      "application/pdf", "application/x-pdf" -> "pdf"
      "application/msword" -> "doc"
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> "docx"
      "application/vnd.ms-word.document.macroEnabled.12" -> "docm"
      "application/vnd.openxmlformats-officedocument.wordprocessingml.template" -> "dotx"
      "application/vnd.ms-excel" -> "xls"
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" -> "xlsx"
      "application/vnd.ms-excel.sheet.macroEnabled.12" -> "xlsm"
      "application/vnd.ms-excel.sheet.binary.macroEnabled.12" -> "xlsb"
      "application/vnd.openxmlformats-officedocument.spreadsheetml.template" -> "xltx"
      "application/vnd.ms-powerpoint" -> "ppt"
      "application/vnd.openxmlformats-officedocument.presentationml.presentation" -> "pptx"
      "application/vnd.ms-powerpoint.presentation.macroEnabled.12" -> "pptm"
      "application/vnd.openxmlformats-officedocument.presentationml.slideshow" -> "ppsx"
      "application/json" -> "json"
      "application/xml", "text/xml" -> "xml"
      "application/vnd.oasis.opendocument.text" -> "odt"
      "application/vnd.oasis.opendocument.spreadsheet" -> "ods"
      "application/vnd.oasis.opendocument.presentation" -> "odp"
      "application/rtf", "text/rtf" -> "rtf"
      "application/epub+zip" -> "epub"
      "text/csv", "text/comma-separated-values" -> "csv"
      "text/tab-separated-values" -> "tsv"
      "image/png" -> "png"
      "image/jpeg" -> "jpg"
      "image/gif" -> "gif"
      "image/webp" -> "webp"
      "image/bmp" -> "bmp"
      "image/svg+xml" -> "svg"
      "image/avif" -> "avif"
      "image/heic" -> "heic"
      "image/heif" -> "heif"
      "image/tiff" -> "tiff"
      "application/vnd.comicbook+zip", "application/x-cbz" -> "cbz"
      "text/markdown" -> "md"
      "text/vcard", "text/x-vcard", "text/directory" -> "vcf"
      "model/gltf-binary" -> "glb"
      "text/plain" -> "txt"
      "text/html" -> "html"
      "message/rfc822" -> "eml"
      "application/vnd.ms-outlook" -> "msg"
      "text/calendar" -> "ics"
      "application/zip", "application/x-zip-compressed" -> "zip"
      "application/vnd.apple.pages" -> "pages"
      "application/vnd.apple.numbers" -> "numbers"
      "application/vnd.apple.keynote" -> "key"
      else -> null
    }
    return if (ext != null) "$name.$ext" else name
  }

  // ---------- System Back ----------

  private fun installBackBridge() {
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        val webView = findWebView()
        if (webView == null || !isAppOrigin(recordWebUrl(webView))) {
          finishFromBack()
          return
        }
        webView.evaluateJavascript(
          "window.__paperwrenHandleBack ? window.__paperwrenHandleBack() : false"
        ) { result ->
          if (result != "true") finishFromBack()
        }
      }

      private fun finishFromBack() {
        isEnabled = false
        onBackPressedDispatcher.onBackPressed()
        isEnabled = true
      }
    })
  }

  // ---------- Picker bridge ----------

  private fun addJsBridge(webView: WebView) {
    if (bridgeInstalled) return
    bridgeInstalled = true
    // addJavascriptInterface is visible to every frame for the
    // WebView's lifetime, so each call re-checks the page origin.
    val bridge = object : Any() {
      private fun allowed(uri: String): Boolean {
        if (!uri.startsWith("content://") || !isAppOrigin(currentUrl(webView))) return false
        return try { incomingAllowed(Uri.parse(uri)) } catch (e: Exception) { false }
      }

      @JavascriptInterface
      fun displayName(uri: String): String =
        if (!allowed(uri)) "" else try { queryDisplayName(Uri.parse(uri)) } catch (e: Exception) { "" }

      @JavascriptInterface
      fun contentSize(uri: String): Long =
        if (!allowed(uri)) -1L else try { querySize(Uri.parse(uri)) } catch (e: Exception) { -1L }

      /** Legacy bridge entry retained as a no-op stub: Paperwren opens
       * picked and external content:// documents directly in place and
       * never copies them into app storage (#103). */
      @JavascriptInterface
      fun importPicked(uri: String, token: String): Boolean = false
    }
    webView.addJavascriptInterface(bridge, "__paperwrenAndroid")
    webView.addJavascriptInterface(handOffBridge(webView), "__paperwrenAndroidExtras")
  }

  /** Share, open elsewhere, print, keep awake, folders. A second
   * object so the picker bridge above stays exactly as shipped. */
  private fun handOffBridge(webView: WebView) = object : Any() {
    private fun fromApp(): Boolean = isAppOrigin(currentUrl(webView))

    private fun onMain(code: String, failure: String, action: () -> Unit) {
      if (destroyed) return
      main.post {
        if (destroyed) return@post
        try {
          action()
        } catch (e: Exception) {
          report(code, failure)
        }
      }
    }

    /** Only builds which declare camera access may request a live preview.
     * The WebView asks Android for permission when the scanner opens. */
    @JavascriptInterface
    fun liveCamera(): Boolean {
      if (!fromApp() || destroyed) return false
      return try {
        @Suppress("DEPRECATION")
        val info = packageManager.getPackageInfo(packageName, android.content.pm.PackageManager.GET_PERMISSIONS)
        info.requestedPermissions?.contains(android.Manifest.permission.CAMERA) == true
      } catch (_: Exception) {
        false
      }
    }

    @JavascriptInterface
    fun takePhoto(token: String): Boolean {
      if (!fromApp() || destroyed) return false
      return main.post {
        if (destroyed) return@post
        if (shot != null || !hasWindowFocus()) {
          callWeb("__paperwrenPhoto", JSONObject.quote(token) + ",null")
          return@post
        }
        var temp: File? = null
        try {
          val dir = getExternalFilesDir(android.os.Environment.DIRECTORY_PICTURES)
            ?: throw java.io.IOException("No pictures directory")
          val file = File.createTempFile("JPEG_", ".jpg", dir)
          temp = file
          val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
          if (!beginPicker("photo", token, file)) throw java.io.IOException()
          shot = Shot(token, file, uri)
          camera.launch(uri)
        } catch (_: Exception) {
          shot = null
          temp?.delete()
          finishPicker(token)
          callWeb("__paperwrenPhoto", JSONObject.quote(token) + ",null")
        }
      }
    }

    @JavascriptInterface
    fun recoveredPhoto(): String? {
      if (!fromApp()) return null
      val current = shot?.takeIf { it.restored } ?: return null
      if (current.file.length() !in 1L..(64L * 1024 * 1024)) return null
      return JSONObject().put("token", current.token).put("uri", current.uri.toString()).toString()
    }

    @JavascriptInterface
    fun acceptPicker(token: String) {
      if (fromApp() && pickerState.getString("owner", null) == pickerOwner) finishPicker(token)
    }

    @JavascriptInterface
    fun releasePhoto(token: String) {
      if (!fromApp()) return
      main.post {
        val current = shot ?: return@post
        if (current.token != token) return@post
        shot = null
        current.file.delete()
        finishPicker(token)
      }
    }

    @JavascriptInterface
    fun shareFile(target: String, name: String, mime: String): Boolean {
      if (!fromApp()) return false
      val uri = outgoingUri(target) ?: return false
      onMain("share", "Paperwren couldn't share that file.") { shareOut(uri, name, mime) }
      return true
    }

    @JavascriptInterface
    fun openFile(target: String, name: String, mime: String): Boolean {
      if (!fromApp()) return false
      val uri = outgoingUri(target) ?: return false
      onMain("open-with", "No other app can open this file.") { openElsewhere(uri, mime) }
      return true
    }

    @JavascriptInterface
    fun reach(kind: String, to: String): Boolean {
      if (!fromApp()) return false
      val ask = reaching(kind, to) ?: return false
      onMain("reach", "No other app can do that.") { startActivity(ask) }
      return true
    }

    /** Print the page as the web layer laid it out for paper. */
    @JavascriptInterface
    fun printPage(jobName: String): Boolean {
      if (!fromApp()) return false
      onMain("print", "Paperwren couldn't start printing.") {
        val manager = getSystemService(Context.PRINT_SERVICE) as PrintManager
        manager.print(
          jobName,
          webView.createPrintDocumentAdapter(jobName),
          PrintAttributes.Builder().build()
        )
      }
      return true
    }

    /** Print a PDF's own bytes. */
    @JavascriptInterface
    fun printFile(target: String, jobName: String): Boolean {
      if (!fromApp()) return false
      if (outgoingUri(target) == null) return false
      onMain("print", "Paperwren couldn't start printing.") {
        val manager = getSystemService(Context.PRINT_SERVICE) as PrintManager
        manager.print(jobName, filePrintAdapter(target, jobName), PrintAttributes.Builder().build())
      }
      return true
    }

    /** Read `text` aloud; the outcome comes back through
     * window.__paperwrenSpoken(token, "done" | "stopped" | "error" | "no-voice"). */
    @JavascriptInterface
    fun speak(text: String, lang: String, rate: Double, token: String): Boolean {
      if (!fromApp() || !speechAllowed || destroyed) return false
      val request = speechRequest.incrementAndGet()
      if (!speechAllowed || destroyed) return false
      return main.post {
        if (!canSpeak(request)) {
          if (!destroyed) spoken(token, "stopped")
          return@post
        }
        silenceSpeech()
        try {
          withSpeech(token) { speakNow(text, lang, rate.toFloat(), token, request) }
        } catch (_: Exception) {
          speechWaiting = null
          silenceSpeech()
          spoken(token, "no-voice")
        }
      }
    }

    @JavascriptInterface
    fun stopSpeaking() {
      if (!fromApp()) return
      val request = speechRequest.incrementAndGet()
      main.post { if (request == speechRequest.get()) silenceSpeech() }
    }

    /** Draw a picture the WebView cannot (HEIC) and hand it back as a
     * JPEG through window.__paperwrenDecoded(token, base64 | null). The
     * picture is bounded twice: its bytes (MAX_PICTURE_BASE64), and its
     * size in pixels, read from its header before any pixel is decoded,
     * with oversized images downsampled via inSampleSize so peak memory
     * stays bounded. */
    @JavascriptInterface
    fun decodePicture(base64: String, token: String): Boolean {
      if (!fromApp()) return false
      if (base64.length > MAX_PICTURE_BASE64) return false
      return try {
        ioExecutor.execute {
          val jpeg = try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            val w = bounds.outWidth
            val h = bounds.outHeight
            val fits = w > 0 && h > 0 && w.toLong() * h.toLong() <= MAX_PICTURE_PIXELS
            val bitmap = if (fits) {
              var sample = 1
              while (
                (w / sample) > MAX_DECODED_EDGE ||
                (h / sample) > MAX_DECODED_EDGE ||
                (w.toLong() / sample) * (h.toLong() / sample) > MAX_DECODED_PIXELS
              ) {
                sample *= 2
              }
              val opts = BitmapFactory.Options().apply { inSampleSize = sample }
              BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
            } else null
            if (bitmap == null) null else {
              try {
                val out = java.io.ByteArrayOutputStream()
                bitmap.compress(Bitmap.CompressFormat.JPEG, 92, out)
                Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
              } finally {
                bitmap.recycle()
              }
            }
          } catch (e: Throwable) {
            null
          }
          callWeb(
            "__paperwrenDecoded",
            "${JSONObject.quote(token)}, ${if (jpeg == null) "null" else JSONObject.quote(jpeg)}"
          )
        }
        true
      } catch (e: Exception) {
        false
      }
    }

    /** The volume keys turn the pages (true), or change the volume. */
    @JavascriptInterface
    fun volumeKeys(on: Boolean) {
      if (!fromApp()) return
      volumeKeysTurn = on
    }

    @JavascriptInterface
    fun keepAwake(on: Boolean) {
      if (!fromApp()) return
      main.post {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      }
    }

    /** Locked notes are open: keep the window out of screenshots, screen
     * recordings and the recent-apps picture, or let it be seen again. */
    @JavascriptInterface
    fun secureScreen(on: Boolean) {
      if (!fromApp()) return
      main.post {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      }
    }

    /** Back on a file another app opened with Paperwren: back to that
     * app. Paperwren started for it ends and leaves Recents, as a
     * viewer should; one that was already running steps behind it and
     * keeps what the reader had open before. */
    @JavascriptInterface
    fun leaveToCaller(started: Boolean): Boolean {
      if (!fromApp()) return false
      main.post {
        if (started) finishAndRemoveTask() else moveTaskToBack(true)
      }
      return true
    }

    /** Whether the page died the last time the app ran; true once,
     * then false. The page then leaves the last document closed. */
    @JavascriptInterface
    fun restartedAfterCrash(): Boolean = fromApp() && reopenSkip.getAndSet(false)

    /** What ended the last run, for "Show details", or null. Nothing
     * leaves the phone unless the reader shares or copies it. */
    @JavascriptInterface
    fun crashReport(): String? = if (fromApp()) lastCrash else null

    @JavascriptInterface
    fun shareCrashReport(): Boolean {
      val report = crashReport() ?: return false
      return main.post { if (!destroyed) shareCrash(report) }
    }

    @JavascriptInterface
    fun copyCrashReport(): Boolean {
      val report = crashReport() ?: return false
      return copyCrash(report)
    }

    /** A tool is open, or work is not saved yet. Opened from another app,
     * Paperwren stays out of recent apps (#83); now it is shown there, so
     * that someone who leaves to look something up finds it again. */
    @JavascriptInterface
    fun showInRecents() {
      if (!fromApp()) return
      main.post { if (!destroyed) setTaskExcludedFromRecents(false) }
    }

    /** A slide show takes the whole screen, or gives it back: the
     * status and navigation bars, and (for slides wider than tall) the
     * way the screen is turned. */
    @JavascriptInterface
    fun immersive(on: Boolean, landscape: Boolean) {
      if (!fromApp()) return
      main.post { setImmersive(on, landscape) }
    }

    /** Reapply the reader's request after a tap or resize. A late refresh
     * must never start a new full-screen session or change orientation. */
    @JavascriptInterface
    fun refreshImmersive() {
      if (!fromApp()) return
      main.post {
        if (destroyed || !barsHidden || !hasWindowFocus()) return@post
        val insets = ViewCompat.getRootWindowInsets(window.decorView)
        if (insets != null && insets.isVisible(WindowInsetsCompat.Type.ime())) return@post
        applySystemBars()
      }
    }

    /** Which way the app's own bars are coloured (its theme, which
     * need not be the phone's), so the clock and battery are drawn to
     * be read on them. */
    @JavascriptInterface
    fun systemBars(dark: Boolean) {
      if (!fromApp()) return
      main.post {
        val bars = WindowCompat.getInsetsController(window, window.decorView)
        bars.isAppearanceLightStatusBars = !dark
        bars.isAppearanceLightNavigationBars = !dark
      }
    }

    /** The bars' room now, as window.__paperwrenInsets is told it:
     * {top, right, bottom, left} in CSS pixels, or null. */
    @JavascriptInterface
    fun insets(): String {
      if (!fromApp()) return "null"
      if (insetsJson != "null") return insetsJson
      // Asked before the first insets reached the WebView: read the
      // window's own, on the UI thread.
      val latch = CountDownLatch(1)
      var json = "null"
      main.post {
        try {
          ViewCompat.getRootWindowInsets(webView)?.let { json = insetsOf(it) }
        } finally {
          latch.countDown()
        }
      }
      latch.await(500, TimeUnit.MILLISECONDS)
      return json
    }

    /** Start a copy to save; its bytes follow through saveChunk. A few
     * at a time (MAX_SAVING), so a page cannot fill the cache with copies
     * it never finishes. */
    @JavascriptInterface
    fun saveBegin(token: String): Boolean {
      if (!fromApp() || token.isEmpty() || token.length > 64) return false
      return try {
        val dir = File(cacheDir, "saving").apply { mkdirs() }
        synchronized(saving) {
          if (!saving.containsKey(token) && saving.size >= MAX_SAVING) return false
          saving.remove(token)?.delete()
          savedBytes.remove(token)
          saving[token] = File.createTempFile("copy", ".bin", dir)
          savedBytes[token] = 0L
        }
        true
      } catch (e: Exception) {
        false
      }
    }

    /** A piece of the copy, as base64. Oversized chunks (> 8 MiB base64)
     * and copies larger than MAX_INGEST_BYTES are dropped via abortSave. */
    @JavascriptInterface
    fun saveChunk(token: String, base64: String): Boolean {
      if (!fromApp()) return false
      if (base64.length > MAX_SAVE_CHUNK_BASE64) {
        abortSave(token)
        return false
      }
      val file = synchronized(saving) { saving[token] } ?: return false
      return try {
        val bytes = Base64.decode(base64, Base64.DEFAULT)
        val total = synchronized(saving) {
          if (saving[token] !== file) return false
          val sum = (savedBytes[token] ?: 0L) + bytes.size
          savedBytes[token] = sum
          sum
        }
        if (total > MAX_INGEST_BYTES) {
          abortSave(token)
          return false
        }
        FileOutputStream(file, true).use { it.write(bytes) }
        true
      } catch (e: Exception) {
        abortSave(token)
        false
      }
    }

    /** Drop an in-progress save copy and delete its partial temp file. */
    @JavascriptInterface
    fun saveAbort(token: String) {
      if (!fromApp() || token.isEmpty() || token.length > 64) return
      abortSave(token)
    }

    /** Ask where the copy goes, offering `name`. Answers through
     * window.__paperwrenSaved(token, {name, uri, persisted} | "cancel" |
     * "is_open" | "incomplete" | null): "incomplete" when a file was left
     * there without all of the copy in it, null when nothing was. */
    @JavascriptInterface
    fun saveFinish(token: String, name: String, mime: String, openUris: String): Boolean {
      if (!fromApp()) return false
      val openSet = try {
        val list = JSONArray(openUris)
        val sources = HashSet<Uri>()
        for (i in 0 until list.length()) {
          val uri = Uri.parse(list.get(i) as? String ?: return false)
          if (!incomingAllowed(uri)) return false
          sources.add(uri)
        }
        sources
      } catch (_: Exception) {
        return false
      }
      val file = synchronized(saving) {
        savedBytes.remove(token)
        saving.remove(token)
      } ?: return false
      main.post {
        if (!beginPicker("save", token, file)) {
          file.delete()
          callWeb("__paperwrenSaved", JSONObject.quote(token) + ",null")
          return@post
        }
        try {
          saveToken = token
          saveFile = file
          saveOpenUris = openSet
          saveAskedAt = System.currentTimeMillis()
          savePicker.launch(Pair(name, mime.ifEmpty { "application/octet-stream" }))
        } catch (e: Exception) {
          saveToken = null
          saveFile = null
          saveOpenUris = emptySet()
          file.delete()
          callWeb("__paperwrenSaved", JSONObject.quote(token) + ",null")
        }
      }
      return true
    }

    /** Ask the user for a folder. Answers through
     * window.__paperwrenFolder(token, {uri,name} | null). */
    @JavascriptInterface
    fun pickFolder(token: String): Boolean {
      if (!fromApp()) return false
      main.post {
        if (!beginPicker("folder", token)) {
          callWeb("__paperwrenFolder", JSONObject.quote(token) + ",null")
          return@post
        }
        try {
          folderToken = token
          folderPicker.launch(null)
        } catch (e: Exception) {
          folderToken = null
          callWeb("__paperwrenFolder", JSONObject.quote(token) + ",null")
        }
      }
      return true
    }

    /** List a picked folder's documents. Answers through
     * window.__paperwrenFolderList(token, {status, limited, files} | null). */
    @JavascriptInterface
    fun listFolder(treeUri: String, extensions: String, token: String): Boolean {
      if (!fromApp() || !treeUri.startsWith("content://")) return false
      val parsed = try { Uri.parse(treeUri) } catch (e: Exception) { return false }
      if (!incomingAllowed(parsed)) return false
      val wanted = extensions.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
      return try {
        scanExecutor.execute {
          val result = try {
            // Some providers return an empty cursor or null instead of
            // raising SecurityException after the grant has been revoked.
            if (contentResolver.persistedUriPermissions.none {
                it.uri == parsed && it.isReadPermission
              }) {
              JSONObject().put("status", "revoked").put("files", JSONArray()).toString()
            } else scanFolder(parsed, wanted).toString()
          } catch (e: Exception) {
            "null"
          }
          callWeb("__paperwrenFolderList", JSONObject.quote(token) + "," + result)
        }
        true
      } catch (e: Exception) {
        false
      }
    }

    /** Stop holding on to a folder the user removed from the app. */
    @JavascriptInterface
    fun releaseFolder(treeUri: String): Boolean {
      if (!fromApp() || !treeUri.startsWith("content://")) return false
      val parsed = Uri.parse(treeUri)
      if (!incomingAllowed(parsed)) return false
      try {
        contentResolver.releasePersistableUriPermission(
          parsed,
          Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        )
      } catch (e: Exception) {
        // Already released, or the provider refused. Check the actual grant.
      }
      return try {
        contentResolver.persistedUriPermissions.none { it.uri == parsed }
      } catch (_: Exception) {
        false
      }
    }

    /** Rename a document the reader opened from a folder or saved (not a
     * copy the app holds). Answers through window.__paperwrenRenamed
     * (token, {uri, name} | "unsupported" | "permission" | "not_found" |
     * null). */
    @JavascriptInterface
    fun renameDocument(target: String, name: String, token: String): Boolean {
      if (!fromApp() || !target.startsWith("content://")) return false
      val parsed = try { Uri.parse(target) } catch (e: Exception) { return false }
      if (!incomingAllowed(parsed) || !isValidRename(name)) return false
      return try {
        ioExecutor.execute {
          val result = try {
            renamedDocument(parsed, name)
          } catch (e: SecurityException) {
            "\"permission\""
          } catch (e: java.io.FileNotFoundException) {
            "\"not_found\""
          } catch (e: UnsupportedOperationException) {
            "\"unsupported\""
          } catch (e: Exception) {
            "null"
          }
          callWeb("__paperwrenRenamed", JSONObject.quote(token) + "," + result)
        }
        true
      } catch (e: Exception) {
        false
      }
    }

    /** The picker and a saved folder can refer to one local file through
     * different providers. Compare open descriptors without reading or
     * copying their contents. Do not open cloud documents or streams. */
    @JavascriptInterface
    fun sameDocument(first: String, second: String, token: String): Boolean {
      if (!fromApp() || destroyed) return false
      val a = Uri.parse(first)
      val b = Uri.parse(second)
      if (!incomingAllowed(a) || !incomingAllowed(b) ||
        a.authority !in localDocuments || b.authority !in localDocuments) return false
      return try {
        ioExecutor.execute {
          val same = sameContentDocument(a, b)
          callWeb("__paperwrenSameDocument", JSONObject.quote(token) + "," + same)
        }
        true
      } catch (_: Exception) {
        false
      }
    }

    /** "Open file" with the system's own picker. Answers through
     * window.__paperwrenPicked(token, [uri, ...] | null): empty when the
     * reader cancels, null when the picker could not start. */
    @JavascriptInterface
    fun pickDocuments(token: String, pictures: Boolean, multiple: Boolean): Boolean {
      if (!fromApp()) return false
      main.post {
        if (!beginPicker("pick", token)) {
          callWeb("__paperwrenPicked", JSONObject.quote(token) + ",null")
          return@post
        }
        try {
          pickToken = token
          documentPicker.launch(Pair(pictures, multiple))
        } catch (e: Exception) {
          pickToken = null
          callWeb("__paperwrenPicked", JSONObject.quote(token) + ",null")
        }
      }
      return true
    }

    /** Keep a picked document over restarts, as Recent files names it:
     * to read it, and to rename it when the reader asks. Released again
     * through releaseFolder once nothing names it. */
    @JavascriptInterface
    fun keepDocument(target: String): Boolean {
      if (!fromApp() || !target.startsWith("content://")) return false
      return try {
        val parsed = Uri.parse(target)
        incomingAllowed(parsed) && keepAccess(parsed)
      } catch (e: Exception) {
        false
      }
    }

    /** Whether renameDocument may be asked for this document (the same
     * checks it makes), so the reader is told beforehand when only the
     * name in Paperwren can change. */
    @JavascriptInterface
    fun canRenameDocument(target: String): Boolean {
      if (!fromApp() || !target.startsWith("content://")) return false
      return try {
        val parsed = Uri.parse(target)
        incomingAllowed(parsed) && renameRefusal(parsed) == null
      } catch (e: Exception) {
        false
      }
    }

    /** Read a provider sequentially, even if its reported size is wrong.
     * The page gets the exact byte count before allocating a buffer. */
    @JavascriptInterface
    fun beginRead(target: String, token: String, digitalId: Boolean): Boolean {
      if (destroyed || !fromApp() || token.isEmpty() || token.length > 64) return false
      val uri = Uri.parse(target)
      // The only app-owned URI ever read here is the current capture.
      val photo = shot?.takeIf { !digitalId && it.uri == uri }?.file
      val managed = !digitalId && File(target).isAbsolute
      if (photo == null && !managed && !incomingAllowed(uri)) return false
      val job = ReadJob()
      synchronized(reads) {
        if (reads.size >= 4 || reads.containsKey(token)) return false
        reads[token] = job
      }
      return try {
        ioExecutor.execute {
          val answer = try {
            when {
              photo != null -> openLocalRead(photo, job, 64L * 1024 * 1024)
              managed -> {
                val copy = managedCopy(target) ?: throw java.io.FileNotFoundException()
                openLocalRead(copy, job, MAX_INGEST_BYTES)
              }
              else -> readBounded(uri, job, digitalId)
            }.toString()
          } catch (_: SecurityException) {
            "\"permission\""
          } catch (_: java.io.FileNotFoundException) {
            "\"not_found\""
          } catch (_: TooLarge) {
            "\"too_large\""
          } catch (_: Exception) {
            "null"
          }
          if (!destroyed && synchronized(reads) { reads[token] === job }) {
            callWeb("__paperwrenRead", JSONObject.quote(token) + "," + answer)
          }
        }
        true
      } catch (_: Exception) {
        endReadJob(token)
        false
      }
    }

    @JavascriptInterface
    fun readPart(token: String, offset: Int, length: Int): String? {
      if (!fromApp() || offset < 0 || length !in 1..MAX_RANGE_BYTES) return null
      val job = synchronized(reads) { reads[token] } ?: return null
      if (offset > job.size - length) return null
      return try {
        job.identity?.let { return Base64.encodeToString(it, offset, length, Base64.NO_WRAP) }
        val file = job.file ?: return null
        Base64.encodeToString(readAt(file.fd, offset.toLong(), length), Base64.NO_WRAP)
      } catch (_: Exception) {
        null
      }
    }

    @JavascriptInterface
    fun endRead(token: String) {
      if (fromApp()) endReadJob(token)
    }

    /** Up to `length` bytes of a document from `offset`, as base64 ("" past
     * its end), or null when it cannot be read that way (a provider that
     * only streams, a file outside the imports store). pdf.js reads a large
     * PDF like this, a piece at a time. Runs on the JavaBridge thread. */
    @JavascriptInterface
    fun readRange(target: String, offset: Long, length: Int): String? {
      if (!fromApp() || offset < 0 || length <= 0) return null
      return try {
        val bytes = readPiece(target, offset, minOf(length, MAX_RANGE_BYTES)) ?: return null
        Base64.encodeToString(bytes, Base64.NO_WRAP)
      } catch (e: Exception) {
        null
      }
    }

    /** Release the descriptor held open for readRange. */
    @JavascriptInterface
    fun closeRange() {
      if (!fromApp()) return
      synchronized(rangeLock) { closeRangeFile() }
    }

    @JavascriptInterface
    fun closeRange(target: String) {
      if (!fromApp()) return
      synchronized(rangeLock) {
        if (target.isEmpty() || target == rangeTarget) closeRangeFile()
      }
    }

    /** The size of a document readRange can read, or -1 when unknown. */
    @JavascriptInterface
    fun fileSize(target: String): Long {
      if (!fromApp()) return -1L
      return try {
        if (target.startsWith("content://")) {
          val uri = Uri.parse(target)
          if (!incomingAllowed(uri)) return -1L
          val told = synchronized(rangeLock) { rangeFile(target)?.statSize ?: -1L }
          if (told >= 0L) told else querySize(uri)
        } else {
          managedCopy(target)?.length() ?: -1L
        }
      } catch (e: Exception) {
        -1L
      }
    }

    /** Whether a file another app handed over is still on its way to the
     * page (being copied in, or waiting for the page to take it). */
    @JavascriptInterface
    fun incoming(): Boolean = fromApp() && arriving.get() > 0
  }

  /** Drop an in-progress save copy and remove its temporary file. */
  private fun abortSave(token: String) {
    val file = synchronized(saving) {
      savedBytes.remove(token)
      saving.remove(token)
    }
    try {
      file?.delete()
    } catch (_: Exception) {
      // Already deleted.
    }
  }

  // ---------- Reading a piece of a document ----------

  private class TooLarge : java.io.IOException()
  private class ReadJob {
    val cancellation = CancellationSignal()
    @Volatile var input: InputStream? = null
    @Volatile var file: RandomAccessFile? = null
    @Volatile var identity: ByteArray? = null
    @Volatile var size = 0
    @Volatile var cancelled = false
  }
  private val reads = HashMap<String, ReadJob>()

  private fun endReadJob(token: String) {
    val job = synchronized(reads) { reads.remove(token) } ?: return
    job.cancelled = true
    runCatching { job.cancellation.cancel() }
    runCatching { job.input?.close() }
    runCatching { job.file?.close() }
    job.identity?.fill(0)
  }

  private fun openLocalRead(source: File, job: ReadJob, limit: Long): Int {
    if (job.cancelled) throw java.io.IOException()
    val file = RandomAccessFile(source, "r")
    job.file = file
    try {
      if (job.cancelled) throw java.io.IOException()
      val size = file.length()
      if (size > limit) throw TooLarge()
      job.size = size.toInt()
      return job.size
    } catch (e: Exception) {
      file.close()
      throw e
    }
  }

  /** Anonymous storage keeps a pipe seekable without a lingering file
   * on exit or process death. Signing keys stay entirely in memory. */
  private fun readBounded(uri: Uri, job: ReadJob, digitalId: Boolean): Int {
    val limit = if (digitalId) 4 * 1024 * 1024 else MAX_INGEST_BYTES.toInt()
    if (job.cancelled) throw java.io.IOException()
    if (digitalId) {
      job.identity = ByteArray(limit)
    } else {
      val temp = File.createTempFile("read-", ".tmp", cacheDir)
      try {
        job.file = RandomAccessFile(temp, "rw")
      } finally {
        if (!temp.delete()) {
          job.file?.close()
          throw java.io.IOException()
        }
      }
    }
    var count = 0
    try {
      if (job.cancelled) throw java.io.IOException()
      // A provider can stall before it even returns an input stream.
      val asset = contentResolver.openAssetFileDescriptor(uri, "r", job.cancellation)
        ?: throw java.io.FileNotFoundException()
      val stream = try {
        asset.createInputStream()
      } catch (e: Exception) {
        asset.close()
        throw e
      }
      job.input = stream
      return stream.use { input ->
        val buffer = ByteArray(64 * 1024)
        while (!job.cancelled) {
          val n = input.read(buffer, 0, minOf(buffer.size, limit - count + 1))
          if (n < 0) {
            job.size = count
            return@use count
          }
          if (n == 0) throw java.io.IOException()
          if (n > limit - count) throw TooLarge()
          if (digitalId) buffer.copyInto(job.identity!!, count, 0, n)
          else job.file!!.write(buffer, 0, n)
          count += n
        }
        throw java.io.IOException()
      }
    } finally {
      job.input = null
      if (job.cancelled) {
        job.file?.close()
        job.identity?.fill(0)
      }
    }
  }

  /** The document readRange read last, held open: pdf.js asks for many
   * pieces of one file, and opening it at each costs a call to its
   * provider. Only the JavaBridge thread uses it, under rangeLock. */
  private val rangeLock = Any()
  private var rangeTarget: String? = null
  private var rangeDescriptor: ParcelFileDescriptor? = null

  /** The open descriptor of a content:// document. Under rangeLock. */
  private fun rangeFile(target: String): ParcelFileDescriptor? {
    val uri = try { Uri.parse(target) } catch (e: Exception) { return null }
    if (!incomingAllowed(uri)) return null
    if (target == rangeTarget) rangeDescriptor?.let { return it }
    closeRangeFile()
    val opened = contentResolver.openFileDescriptor(uri, "r") ?: return null
    rangeTarget = target
    rangeDescriptor = opened
    return opened
  }

  /** Under rangeLock. */
  private fun closeRangeFile() {
    try {
      rangeDescriptor?.close()
    } catch (e: Exception) {
      // Closed already.
    }
    rangeDescriptor = null
    rangeTarget = null
  }

  /** One of the app's imported copies, or null for any other path. */
  private fun managedCopy(target: String): File? {
    val file = File(target).canonicalFile
    if (!file.isFile) return null
    // Both layouts already supported by the mobile fs scope. Check the
    // canonical file against the private directories before opening it.
    val roots = listOf(File(filesDir, "imports"), File(applicationInfo.dataDir, "imports"))
    return if (roots.any { file.path.startsWith(it.canonicalPath + File.separator) }) file else null
  }

  /** Bytes of a content:// document or an imported copy, read at `offset`
   * without reading what comes before it. A provider that hands over a
   * pipe cannot be read this way and throws; the page then reads the file
   * whole, as before. */
  private fun readPiece(target: String, offset: Long, length: Int): ByteArray? {
    if (target.startsWith("content://")) {
      val uri = try { Uri.parse(target) } catch (e: Exception) { return null }
      if (!incomingAllowed(uri)) return null
      return synchronized(rangeLock) {
        val pfd = rangeFile(target) ?: return@synchronized null
        try {
          readAt(pfd.fileDescriptor, offset, length)
        } catch (e: Exception) {
          closeRangeFile()
          throw e
        }
      }
    }
    val file = managedCopy(target) ?: return null
    return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use {
      readAt(it.fileDescriptor, offset, length)
    }
  }

  /** pread straight on the descriptor: no stream wraps it, so nothing
   * but closeRangeFile ever closes the one held open. */
  private fun readAt(fd: java.io.FileDescriptor, offset: Long, length: Int): ByteArray {
    val bytes = ByteArray(length)
    var done = 0
    while (done < length) {
      val read = android.system.Os.pread(fd, bytes, done, length - done, offset + done)
      if (read <= 0) break
      done += read
    }
    return if (done == length) bytes else bytes.copyOf(done)
  }

  // ---------- Helpers ----------

  /** Last URL observed on the main thread for the app's WebView. */
  @Volatile private var lastAppUrl: String? = null
  @Volatile private var lastUrlCheckedAt: Long = 0L
  private val urlRefreshPending = AtomicBoolean(false)

  /** Record webView.url from the main thread. */
  private fun recordWebUrl(webView: WebView): String? {
    val url = webView.url
    lastAppUrl = url
    lastUrlCheckedAt = SystemClock.elapsedRealtime()
    return url
  }

  /** Schedule at most one non-blocking main-thread refresh of lastAppUrl. */
  private fun scheduleUrlRefresh(webView: WebView) {
    if (destroyed) return
    val now = SystemClock.elapsedRealtime()
    if (now - lastUrlCheckedAt < URL_REFRESH_MS) return
    if (!urlRefreshPending.compareAndSet(false, true)) return
    main.post {
      try {
        if (!destroyed) recordWebUrl(webView)
      } finally {
        urlRefreshPending.set(false)
      }
    }
  }

  /** WebView.url from any thread (bridge calls arrive off the UI thread).
   * Once an app origin has been observed on the main thread, returns the
   * cached URL without blocking on a CountDownLatch (with coalesced async
   * refreshes) so busy UI-thread work during readRange/saveChunk never
   * trips a spurious 500ms timeout. */
  private fun currentUrl(webView: WebView): String? {
    if (Looper.myLooper() == Looper.getMainLooper()) return recordWebUrl(webView)
    val cached = lastAppUrl
    if (cached != null && isAppOrigin(cached)) {
      scheduleUrlRefresh(webView)
      return cached
    }
    val latch = CountDownLatch(1)
    var url: String? = null
    main.post {
      try {
        url = if (destroyed) null else recordWebUrl(webView)
      } finally {
        latch.countDown()
      }
    }
    latch.await(1500, TimeUnit.MILLISECONDS)
    return url
  }

  /** The page the app itself serves. The host is compared whole: a
   * prefix ("http://localhost") would also take a page at
   * "http://localhost.attacker.tld", and the JS bridges answer
   * whoever this says yes to. Only http(s): a file:// or data: page
   * with that host is not the app's. A release build serves its page
   * from tauri.localhost alone; localhost and 127.0.0.1 are a debug
   * build's dev server, where any app on the phone could listen. The
   * flag is read from applicationInfo, not BuildConfig, whose package
   * the generated project chooses. */
  private fun isAppOrigin(url: String?): Boolean {
    if (url == null) return false
    val parsed = try {
      Uri.parse(url)
    } catch (e: Exception) {
      return false
    }
    val scheme = parsed.scheme?.lowercase(Locale.ROOT)
    if (scheme != "https" && scheme != "http") return false
    val host = parsed.host?.lowercase(Locale.ROOT) ?: return false
    if (host == "tauri.localhost") return true
    return debuggable && (host == "localhost" || host == "127.0.0.1")
  }

  private val debuggable: Boolean by lazy {
    (applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0
  }

  private fun findWebView(): WebView? {
    val root = window?.decorView as? android.view.ViewGroup ?: return null
    return findWebViewIn(root)
  }

  private fun findWebViewIn(group: android.view.ViewGroup): WebView? {
    for (i in 0 until group.childCount) {
      val child = group.getChildAt(i)
      if (child is WebView) return child
      if (child is android.view.ViewGroup) findWebViewIn(child)?.let { return it }
    }
    return null
  }
}

/** Where a restart for a dead renderer is remembered, and how close a
 * second one must come to close the app instead. */
private const val PREFS = "paperwren"
private const val RESTARTED_AT = "rendererRestartedAt"
private const val RESTART_PENDING = "rendererRestartPending"
/** Set with every dead renderer, cleared by the next start. */
private const val REOPEN_SKIP = "rendererReopenSkip"
private const val RESTART_WINDOW_MS = 60_000L
/** Set while the page is being asked to tell of a crash: still set at the
 * next start, that page never got there. */
private const val CRASH_UNTOLD = "crashUntold"

/** Where the app writes down what made it fail, in filesDir, for the
 * next start to offer to send (MainActivity.showLastCrash). The Rust
 * side writes a panic to the same file (note_panics in lib.rs): keep
 * the two names the same. */
private const val CRASH_FILE = "last-crash.txt"
private const val MAX_CRASH_NOTE = 64 * 1024
/** The newest exit record already looked at (ApplicationExitInfo). */
private const val EXIT_SEEN = "exitSeenAt"
/** Older exits are not brought up: an update must not ask about a
 * crash from weeks ago. */
private const val EXIT_LOOKBACK_MS = 2 * 24 * 60 * 60 * 1000L
private const val MAX_TRACE_BYTES = 1024 * 1024
private const val MAX_TRACE_CHARS = 24_000
/** Well inside what one Intent can carry. */
private const val MAX_CRASH_REPORT = 200_000

/** Adds to the crash note. Best effort and small: it runs while the
 * app is failing, and must never throw. */
private fun writeCrashNote(dir: File, text: String) {
  try {
    val file = File(dir, CRASH_FILE)
    if (file.length() > MAX_CRASH_NOTE) return
    FileOutputStream(file, true).use {
      it.write((text.trimEnd() + "\n\n").toByteArray(Charsets.UTF_8))
    }
  } catch (_: Throwable) {
    // Nowhere to write: the system's own record may still say it.
  }
}

private fun stamp(millis: Long = System.currentTimeMillis()): String =
  java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss Z", Locale.ROOT).format(java.util.Date(millis))

private val uncaughtNoted = AtomicBoolean(false)

/** Writes an uncaught Java exception down, then hands it to Android's
 * own handler, which ends the app as before. Once per process. */
private fun noteUncaughtExceptions(dir: File) {
  if (!uncaughtNoted.compareAndSet(false, true)) return
  val previous = Thread.getDefaultUncaughtExceptionHandler()
  Thread.setDefaultUncaughtExceptionHandler { thread, error ->
    try {
      // Omit exception messages, thread names and file paths even from
      // the private note. The preview applies its own allowlist as well.
      val trace = buildString {
        appendLine(error.javaClass.name)
        for (frame in error.stackTrace.take(40)) {
          appendLine("at ${frame.className}.${frame.methodName}()")
        }
      }
      writeCrashNote(dir, trace.take(16_000))
    } catch (_: Throwable) {
      // Never stand between the crash and the system.
    }
    if (previous != null) {
      previous.uncaughtException(thread, error)
    } else {
      android.os.Process.killProcess(android.os.Process.myPid())
      kotlin.system.exitProcess(10)
    }
  }
}

/** The most one readRange answers with (before base64): pdf.js asks for
 * 64 KiB pieces, and a bound keeps any one answer small. */
private const val MAX_RANGE_BYTES = 2 * 1024 * 1024

/** The most documents one share takes in. */
private const val MAX_INCOMING = 50

/** Copies being saved at once (saveBegin), and per-chunk base64 ceiling (8 MiB). */
private const val MAX_SAVING = 4
private const val MAX_SAVE_CHUNK_BASE64 = 8 * 1024 * 1024

/** A picture decodePicture takes: about 25 MB of bytes as base64,
 * header cap of 32 MP, and downsampled to at most 4096 px edge / 12 MP
 * (~48 MB ARGB_8888) so peak memory stays bounded. */
private const val MAX_PICTURE_BASE64 = 35_000_000
private const val MAX_PICTURE_PIXELS = 32_000_000L
private const val MAX_DECODED_EDGE = 4096
private const val MAX_DECODED_PIXELS = 12_000_000L

/** Minimum interval between coalesced async refreshes of lastAppUrl. */
private const val URL_REFRESH_MS = 500L

/** Desktop-parity filename validation sets for renameDocument. */
private val FORBIDDEN_NAME_CHARS = setOf('<', '>', ':', '"', '/', '\\', '|', '?', '*')
private val WINDOWS_RESERVED_NAMES = setOf(
  "con", "prn", "aux", "nul",
  "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
  "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"
)
/** Extensions a document may not be renamed into (scripts, HTML/SVG, macro Office). */
private val UNSAFE_RENAME_EXTENSIONS = setOf(
  "js", "mjs", "cjs", "py", "rb", "pl", "php", "sh", "bash", "zsh",
  "ps1", "bat", "cmd", "vbs", "wsf", "hta", "lua", "r", "kts",
  "apk", "exe", "msi", "scr", "com", "pif", "jar",
  "html", "htm", "xhtml", "mht", "mhtml", "svg", "svgz",
  "docm", "dotm", "xlsm", "xltm", "xlsb", "xlam", "pptm", "potm", "ppsm", "ppam"
)

/** Half-made copies older than this are left from an earlier run. */
private const val ABANDONED_AFTER_MS = 10 * 60 * 1000L

/** Bounds for a folder scan. */
private const val MAX_FOLDER_FILES = 2000
private const val MAX_FOLDERS = 400
private const val MAX_FOLDER_DEPTH = 4

/**
 * Grants other apps temporary read access to one imported copy at a
 * time (share / open in another app). A subclass of its own so its
 * manifest entry can never collide with a FileProvider the template
 * or a plugin declares. Declared by scripts/install-android.mjs with
 * the authority "<package>.files" and res/xml/paperwren_files.xml.
 */
class PaperwrenFiles : FileProvider()
