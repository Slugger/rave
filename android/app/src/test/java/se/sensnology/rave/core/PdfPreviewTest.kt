package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PdfPreviewTest {
    private val origin = Origin("https", "mail.example.com", 443)
    private val att = "https://mail.example.com/api/messages/Zm9sZGVy%2Bx%3D%3D/42/attachments/1?account_id=acc%3A1"
    private val iframeHeaders = mapOf("Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")

    @Test
    fun attachmentPaths() {
        assertTrue(PdfPreview.isAttachmentPath("/api/messages/abc/42/attachments/0"))
        assertTrue(PdfPreview.isAttachmentPath("/api/messages/Zm9s%2Fx%3D/7/attachments/12"))
        assertTrue(PdfPreview.isAttachmentPath("/rave/api/messages/abc/42/attachments/0"))
        assertFalse(PdfPreview.isAttachmentPath("/api/messages/abc/42/attachments"))
        assertFalse(PdfPreview.isAttachmentPath("/api/messages/abc/42/attachments/x"))
        assertFalse(PdfPreview.isAttachmentPath("/api/messages/abc/def/attachments/0"))
        assertFalse(PdfPreview.isAttachmentPath("/api/messages/a/b/42/attachments/0"))
        assertFalse(PdfPreview.isAttachmentPath("/api/drafts/abc/attachments/0"))
        assertFalse(PdfPreview.isAttachmentPath("/api/drafts/abc/attachments/0/content"))
        assertFalse(PdfPreview.isAttachmentPath("/api/messages/abc/42/attachments/0/extra"))
        assertFalse(PdfPreview.isAttachmentPath("api/messages/abc/42/attachments/0"))
        assertFalse(PdfPreview.isAttachmentPath(null))
    }

    @Test
    fun previewFrameIsACandidate() {
        assertTrue(PdfPreview.isCandidate("GET", att, origin, false, iframeHeaders))
        assertTrue(PdfPreview.isCandidate("GET", att, origin, false, emptyMap()))
        assertTrue(PdfPreview.isCandidate("GET", att, origin, false, null))
        assertTrue(PdfPreview.isCandidate("get", "https://mail.example.com/api/messages/abc/1/attachments/0", origin, false, null))
    }

    @Test
    fun otherRequestsAreNot() {
        // The main frame (a download link), other methods, other origins, other paths.
        assertFalse(PdfPreview.isCandidate("GET", att, origin, true, iframeHeaders))
        assertFalse(PdfPreview.isCandidate("POST", att, origin, false, iframeHeaders))
        assertFalse(PdfPreview.isCandidate("GET", att.replace("mail.example.com", "other.example.com"), origin, false, iframeHeaders))
        assertFalse(PdfPreview.isCandidate("GET", att.replace("https:", "http:"), origin, false, iframeHeaders))
        assertFalse(PdfPreview.isCandidate("GET", att.replace("mail.example.com", "mail.example.com:8443"), origin, false, iframeHeaders))
        assertFalse(PdfPreview.isCandidate("GET", "https://user@mail.example.com/api/messages/abc/1/attachments/0", origin, false, null))
        assertFalse(PdfPreview.isCandidate("GET", "https://mail.example.com/api/messages/abc/1", origin, false, iframeHeaders))
        assertFalse(PdfPreview.isCandidate("GET", "not a url", origin, false, null))
        // Image thumbnails and fetch() (text and calendar previews).
        assertFalse(PdfPreview.isCandidate("GET", att, origin, false, mapOf("Accept" to "image/avif,image/webp,*/*")))
        assertFalse(PdfPreview.isCandidate("GET", att, origin, false, mapOf("accept" to "*/*")))
    }

    @Test
    fun documentHeaders() {
        assertTrue(PdfPreview.looksLikeDocument(mapOf("Sec-Fetch-Dest" to "iframe", "Accept" to "*/*")))
        assertTrue(PdfPreview.looksLikeDocument(mapOf("sec-fetch-dest" to "frame")))
        assertFalse(PdfPreview.looksLikeDocument(mapOf("Sec-Fetch-Dest" to "empty", "Accept" to "text/html")))
        assertFalse(PdfPreview.looksLikeDocument(mapOf("Sec-Fetch-Dest" to "image")))
        assertTrue(PdfPreview.looksLikeDocument(mapOf("Accept" to "TEXT/HTML,*/*")))
        assertTrue(PdfPreview.looksLikeDocument(mapOf("Referer" to "https://mail.example.com/mail")))
    }

    @Test
    fun pdfDetection() {
        assertTrue(PdfPreview.isPdf("application/pdf", null))
        assertTrue(PdfPreview.isPdf("Application/PDF; charset=binary", "inline; filename=\"a.txt\""))
        assertTrue(PdfPreview.isPdf("application/octet-stream", "inline; filename=\"Invoice 12.PDF\""))
        assertTrue(PdfPreview.isPdf(null, "attachment; filename*=UTF-8''r%C3%A4kning.pdf"))
        assertFalse(PdfPreview.isPdf("application/octet-stream", "attachment; filename=\"data.bin\""))
        assertFalse(PdfPreview.isPdf("text/html", "inline; filename=\"a.pdf\""))
        assertFalse(PdfPreview.isPdf("image/png", null))
        assertFalse(PdfPreview.isPdf(null, null))
    }

    @Test
    fun fileNames() {
        assertEquals("Invoice 12.pdf", PdfPreview.fileName("inline; filename=\"Invoice 12.pdf\""))
        assertEquals("report.PDF", PdfPreview.fileName("inline; filename=\"../../report.PDF\""))
        assertEquals("notes.pdf", PdfPreview.fileName("inline; filename=notes"))
        assertEquals("attachment.pdf", PdfPreview.fileName(null))
    }

    @Test
    fun placeholderIsEscaped() {
        val html = PdfPreview.placeholderHtml("Opened <here>", "Open \"again\"", "https://mail.example.com/a?x=1&y=<2>")
        assertTrue(html.contains("<p>Opened &lt;here&gt;</p>"))
        assertTrue(html.contains("href=\"https://mail.example.com/a?x=1&amp;y=&lt;2&gt;\""))
        assertTrue(html.contains(">Open &quot;again&quot;</a>"))
        assertFalse(html.contains("<here>"))
    }

    @Test
    fun recentOpensDebounce() {
        val r = RecentOpens(windowMs = 2_000)
        assertTrue(r.shouldOpen("a", 10_000))
        assertFalse(r.shouldOpen("a", 11_000))
        assertTrue(r.shouldOpen("b", 11_500))
        assertTrue(r.shouldOpen("a", 11_600))
        assertTrue(r.shouldOpen("a", 13_600))
        r.forget("a")
        assertTrue(r.shouldOpen("a", 13_700))
    }
}
