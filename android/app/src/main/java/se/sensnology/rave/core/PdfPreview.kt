package se.sensnology.rave.core

import java.net.URI
import java.util.Locale

/**
 * Rave's attachment preview shows a PDF in an `<iframe>` whose `src` is the attachment URL
 * (`{base}/api/messages/{folder}/{uid}/attachments/{index}[?account_id=…]`, served with an inline
 * content disposition). Android's WebView cannot render PDFs, so the app takes that frame load,
 * shows the PDF natively and gives the frame a small placeholder page instead.
 */
object PdfPreview {
    /** The attachment route, after an optional base path; the folder id is one encoded segment. */
    private val ATTACHMENT_PATH = Regex("""^(?:/.*)?/api/messages/[^/]+/[0-9]+/attachments/[0-9]+/?$""")

    /** `Sec-Fetch-Dest` values of a frame or document load (anything else is a subresource). */
    private val DOCUMENT_DESTS = setOf("iframe", "frame", "document", "embed", "object")

    const val PDF_TYPE = "application/pdf"

    /** Whether [rawPath] (still percent-encoded) is a message attachment. */
    fun isAttachmentPath(rawPath: String?): Boolean = rawPath != null && ATTACHMENT_PATH.matches(rawPath)

    /**
     * Whether a WebView request may be a preview frame loading an attachment: a GET for a
     * subframe (never the main frame: that is a download) on the Rave [origin], for an attachment
     * path, whose headers do not mark it as an image or `fetch()` (text and calendar previews).
     */
    fun isCandidate(
        method: String?,
        url: String,
        origin: Origin,
        isForMainFrame: Boolean,
        headers: Map<String, String>?,
    ): Boolean {
        if (isForMainFrame || !method.equals("GET", ignoreCase = true)) return false
        if (Origin.of(url) != origin) return false
        val uri = try {
            URI(url)
        } catch (_: Exception) {
            return false
        }
        if (uri.rawUserInfo != null) return false
        return isAttachmentPath(uri.rawPath) && looksLikeDocument(headers)
    }

    /**
     * Whether request headers allow a frame/document load. `Sec-Fetch-Dest` decides when present;
     * else `Accept` must ask for HTML (navigations do; `<img>` and `fetch()` do not); with neither,
     * the response type decides later.
     */
    fun looksLikeDocument(headers: Map<String, String>?): Boolean {
        if (headers.isNullOrEmpty()) return true
        val lower = headers.entries.associate { (k, v) -> k.lowercase(Locale.ROOT) to v }
        lower["sec-fetch-dest"]?.trim()?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() }?.let {
            return it in DOCUMENT_DESTS
        }
        lower["accept"]?.lowercase(Locale.ROOT)?.takeIf { it.isNotBlank() }?.let {
            return it.contains("text/html")
        }
        return true
    }

    /**
     * Whether a response is a PDF: by `Content-Type`, or for an untyped/generic one by the
     * file name in `Content-Disposition`.
     */
    fun isPdf(contentType: String?, contentDisposition: String?): Boolean {
        val type = contentType?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT).orEmpty()
        if (type == PDF_TYPE || type == "application/x-pdf") return true
        if (type.isNotEmpty() && type != "application/octet-stream" && type != "binary/octet-stream") return false
        val name = ContentDisposition.fileName(contentDisposition) ?: return false
        return name.trim().lowercase(Locale.ROOT).endsWith(".pdf")
    }

    /** A safe display/file name ending in `.pdf`. */
    fun fileName(contentDisposition: String?): String {
        val name = AttachmentGuard.safeName(ContentDisposition.fileName(contentDisposition), "attachment.pdf")
        return if (name.lowercase(Locale.ROOT).endsWith(".pdf")) name else "$name.pdf"
    }

    /**
     * The page the preview frame gets instead of the PDF: [message] and a link that loads [url]
     * in the frame again (which opens the viewer again).
     */
    fun placeholderHtml(message: String, linkText: String, url: String): String = """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <meta name="color-scheme" content="light dark">
        <style>
          html,body{height:100%;margin:0}
          body{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;
            font-family:system-ui,sans-serif;font-size:15px;text-align:center;padding:16px;box-sizing:border-box}
          p{margin:0;opacity:.75}
          a{color:#D9662B;font-weight:600}
        </style></head><body>
        <p>${escape(message)}</p>
        <a href="${escape(url)}">${escape(linkText)}</a>
        </body></html>
    """.trimIndent()

    fun escape(text: String): String = buildString(text.length) {
        for (c in text) {
            when (c) {
                '&' -> append("&amp;")
                '<' -> append("&lt;")
                '>' -> append("&gt;")
                '"' -> append("&quot;")
                '\'' -> append("&#39;")
                else -> append(c)
            }
        }
    }
}

/**
 * Debounces opening the viewer for the same URL: a frame that loads twice in quick succession
 * (a re-render) opens one viewer, not two. Thread-safe; [now] is a monotonic clock in ms.
 */
class RecentOpens(private val windowMs: Long = 2_000) {
    private var lastUrl: String? = null
    private var lastAt = Long.MIN_VALUE

    @Synchronized
    fun shouldOpen(url: String, now: Long): Boolean {
        if (url == lastUrl && lastAt != Long.MIN_VALUE && now - lastAt in 0 until windowMs) return false
        lastUrl = url
        lastAt = now
        return true
    }

    /** After a failed open: the next load of [url] tries again. */
    @Synchronized
    fun forget(url: String) {
        if (url == lastUrl) {
            lastUrl = null
            lastAt = Long.MIN_VALUE
        }
    }
}
