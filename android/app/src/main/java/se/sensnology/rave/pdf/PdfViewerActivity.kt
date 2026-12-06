package se.sensnology.rave.pdf

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.PopupMenu
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import se.sensnology.rave.Downloads
import se.sensnology.rave.R
import se.sensnology.rave.core.PdfPreview
import java.io.File
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Full-screen viewer for a PDF the app fetched into its cache (see [PdfFiles]): pages rendered
 * with [PdfRenderer], download, "open in another app" and share. When [PdfRenderer] cannot open
 * the file (password protected, damaged), only those actions are offered.
 */
class PdfViewerActivity : ComponentActivity() {
    private val renderExec: ExecutorService = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    // Touched only on renderExec.
    private var pfd: ParcelFileDescriptor? = null
    private var renderer: PdfRenderer? = null

    private lateinit var file: File
    private lateinit var name: String
    private lateinit var pagesView: PdfPagesView
    private lateinit var pageLabel: TextView
    private var pageCount = 0
    private var handedOut = false
    private var downloads: Downloads? = null

    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) download() else toast(getString(R.string.download_storage_denied))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val f = intent.getStringExtra(EXTRA_FILE)?.let { File(it) }
        if (f == null || !PdfFiles.isOurs(this, f) || !f.isFile) {
            finish()
            return
        }
        file = f
        name = intent.getStringExtra(EXTRA_NAME)?.takeIf { it.isNotBlank() } ?: f.name
        setContentView(R.layout.activity_pdf_viewer)

        val root = findViewById<View>(R.id.pdf_root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        findViewById<TextView>(R.id.pdf_title).text = name
        pageLabel = findViewById(R.id.pdf_page)
        findViewById<ImageButton>(R.id.pdf_close).setOnClickListener { finish() }
        findViewById<ImageButton>(R.id.pdf_download).setOnClickListener { download() }
        findViewById<ImageButton>(R.id.pdf_menu).setOnClickListener { showMenu(it) }
        findViewById<Button>(R.id.pdf_fallback_open).setOnClickListener { openWith() }
        findViewById<Button>(R.id.pdf_fallback_download).setOnClickListener { download() }

        pagesView = PdfPagesView(this)
        pagesView.contentDescription = name
        pagesView.layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        pagesView.visibility = View.GONE
        pagesView.onPageChanged = { p -> showPage(p) }
        pagesView.renderer = PdfPagesView.Renderer { index, w, h, stillWanted, deliver -> render(index, w, h, stillWanted, deliver) }
        findViewById<FrameLayout>(R.id.pdf_content).addView(pagesView, 0)

        open()
    }

    private fun open() {
        renderExec.execute {
            var widths: FloatArray? = null
            var heights: FloatArray? = null
            try {
                val d = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
                pfd = d
                val r = PdfRenderer(d)
                renderer = r
                val n = r.pageCount
                if (n <= 0) throw IllegalStateException("no pages")
                val ws = FloatArray(n)
                val hs = FloatArray(n)
                for (i in 0 until n) {
                    r.openPage(i).use { page ->
                        ws[i] = page.width.toFloat()
                        hs[i] = page.height.toFloat()
                    }
                }
                widths = ws
                heights = hs
            } catch (e: Exception) {
                // SecurityException for a password-protected PDF, IOException for a damaged one.
                Log.w(TAG, "PdfRenderer cannot open the file: ${e.javaClass.simpleName}")
                closeRenderer()
            }
            main.post {
                if (isDestroyed) return@post
                findViewById<View>(R.id.pdf_progress).visibility = View.GONE
                if (widths != null && heights != null) {
                    pageCount = widths.size
                    pagesView.visibility = View.VISIBLE
                    pagesView.setPages(widths, heights)
                    showPage(0)
                } else {
                    findViewById<View>(R.id.pdf_fallback).visibility = View.VISIBLE
                }
            }
        }
    }

    private fun render(index: Int, w: Int, h: Int, stillWanted: () -> Boolean, deliver: (Bitmap?) -> Unit) {
        if (renderExec.isShutdown) return
        renderExec.execute {
            val r = renderer
            var bitmap: Bitmap? = null
            if (r != null && stillWanted()) {
                try {
                    bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                    bitmap.eraseColor(Color.WHITE)
                    r.openPage(index).use { it.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY) }
                } catch (e: Throwable) {
                    // OutOfMemoryError on a huge page, or a page the renderer chokes on: left blank.
                    Log.w(TAG, "Page $index not rendered: ${e.javaClass.simpleName}")
                    bitmap?.recycle()
                    bitmap = null
                }
            }
            val result = bitmap
            main.post {
                if (isDestroyed) result?.recycle() else deliver(result)
            }
        }
    }

    private fun showPage(p: Int) {
        if (pageCount > 0) pageLabel.text = getString(R.string.pdf_page, p + 1, pageCount)
    }

    private fun showMenu(anchor: View) {
        val menu = PopupMenu(this, anchor)
        menu.menu.add(0, MENU_OPEN_WITH, 0, R.string.pdf_open_with)
        menu.menu.add(0, MENU_SHARE, 1, R.string.pdf_share)
        menu.setOnMenuItemClickListener {
            when (it.itemId) {
                MENU_OPEN_WITH -> openWith()
                MENU_SHARE -> share()
            }
            true
        }
        menu.show()
    }

    private fun contentUri(): Uri? = try {
        FileProvider.getUriForFile(this, PdfFiles.authority(this), file)
    } catch (e: IllegalArgumentException) {
        Log.w(TAG, "No content URI for the PDF: ${e.message}")
        null
    }

    private fun openWith() {
        val uri = contentUri() ?: return
        val view = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, PdfPreview.PDF_TYPE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        view.clipData = ClipData.newRawUri(name, uri)
        launch(Intent.createChooser(view, getString(R.string.pdf_open_with)))
    }

    private fun share() {
        val uri = contentUri() ?: return
        val send = Intent(Intent.ACTION_SEND)
            .setType(PdfPreview.PDF_TYPE)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newRawUri(name, uri)
        launch(Intent.createChooser(send, getString(R.string.pdf_share)))
    }

    private fun launch(intent: Intent) {
        try {
            startActivity(intent)
            handedOut = true
        } catch (_: ActivityNotFoundException) {
            toast(getString(R.string.no_app))
        }
    }

    private fun download() {
        if (Build.VERSION.SDK_INT < 29 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
        ) {
            permissionLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            return
        }
        val d = downloads ?: Downloads(this).also { downloads = it }
        d.file(file, name, PdfPreview.PDF_TYPE)
    }

    private fun closeRenderer() {
        runCatching { renderer?.close() }
        runCatching { pfd?.close() }
        renderer = null
        pfd = null
    }

    override fun onDestroy() {
        if (::pagesView.isInitialized) pagesView.release()
        renderExec.execute {
            closeRenderer()
            // Another app may still read it through the content URI; the cache sweep removes it later.
            if (isFinishing && !handedOut && downloads == null && ::file.isInitialized) file.delete()
        }
        renderExec.shutdown()
        super.onDestroy()
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    companion object {
        private const val TAG = "RavePdf"
        private const val EXTRA_FILE = "se.sensnology.rave.extra.PDF_FILE"
        private const val EXTRA_NAME = "se.sensnology.rave.extra.PDF_NAME"
        private const val MENU_OPEN_WITH = 1
        private const val MENU_SHARE = 2

        fun intent(context: Context, file: File, name: String): Intent =
            Intent(context, PdfViewerActivity::class.java)
                .putExtra(EXTRA_FILE, file.absolutePath)
                .putExtra(EXTRA_NAME, name)
    }
}

/** The app's private cache folder for PDFs being viewed (shared through the FileProvider). */
object PdfFiles {
    /** Bigger attachments are left to the WebView (and its download link). */
    const val MAX_BYTES = 100L * 1024 * 1024
    private const val MAX_AGE_MS = 6L * 60 * 60 * 1000

    fun authority(context: Context) = "${context.packageName}.files"

    private fun dir(context: Context) = File(context.cacheDir, "pdf")

    /** A new empty file name in the folder; files older than a few hours are swept first. */
    fun newFile(context: Context): File {
        val d = dir(context)
        d.mkdirs()
        val cutoff = System.currentTimeMillis() - MAX_AGE_MS
        d.listFiles()?.forEach { if (it.lastModified() < cutoff) it.delete() }
        return File(d, "${UUID.randomUUID()}.pdf")
    }

    fun isOurs(context: Context, file: File): Boolean = try {
        file.canonicalFile.parentFile == dir(context).canonicalFile
    } catch (_: Exception) {
        false
    }
}
