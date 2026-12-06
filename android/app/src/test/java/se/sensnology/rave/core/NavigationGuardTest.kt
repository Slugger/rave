package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class NavigationGuardTest {
    private val origin = Origin("https", "mail.example.com", 443)

    private fun main(url: String, foreign: Boolean = false) = NavigationGuard.decide(url, origin, true, foreign)

    @Test
    fun sameOriginLoadsInside() {
        assertEquals(NavAction.INSIDE, main("https://mail.example.com/mail#/inbox"))
        assertEquals(NavAction.INSIDE, main("https://MAIL.example.com:443/settings"))
        assertEquals(NavAction.INSIDE, main("HTTPS://mail.example.com"))
    }

    @Test
    fun originsAreComparedParsedNotAsStrings() {
        assertEquals(NavAction.BROWSER, main("https://mail.example.com.evil.example/"))
        assertEquals(NavAction.BROWSER, main("https://mail.example.com@evil.example/"))
        assertEquals(NavAction.BROWSER, main("https://mail.example.com:8443/"))
        assertEquals(NavAction.BROWSER, main("https://evil.example/https://mail.example.com/"))
        assertEquals(NavAction.BROWSER, main("http://mail.example.com/"))
    }

    @Test
    fun otherHttpsOriginsGoToTheBrowserUnlessAnSsoFlowIsAllowed() {
        assertEquals(NavAction.BROWSER, main("https://example.org/"))
        assertEquals(NavAction.INSIDE, main("https://auth.example.com/login", foreign = true))
        // Never a cleartext page or a WebView-refusing OAuth provider inside.
        assertEquals(NavAction.BROWSER, main("http://auth.example.com/login", foreign = true))
        assertEquals(NavAction.BROWSER, main("https://accounts.google.com/o/oauth2/auth", foreign = true))
        assertEquals(NavAction.BROWSER, main("https://login.microsoftonline.com/common", foreign = true))
        // Subframes never get the SSO exception.
        assertEquals(NavAction.BROWSER, NavigationGuard.decide("https://auth.example.com/", origin, false, true))
    }

    @Test
    fun intentAndOtherDangerousSchemesAreRefused() {
        listOf(
            "intent://scan/#Intent;scheme=zxing;package=com.example;end",
            "INTENT:#Intent;action=android.intent.action.VIEW;end",
            "android-app://com.example/https/example.com",
            "javascript:alert(1)",
            "file:///data/data/se.sensnology.rave/shared_prefs/rave.xml",
            "content://se.sensnology.rave.provider/x",
            "market://details?id=x",
            "no-scheme",
        ).forEach { assertEquals(it, NavAction.BLOCK, main(it)) }
    }

    @Test
    fun mailtoAndPhoneLinks() {
        assertEquals(NavAction.MAILTO, main("mailto:a@example.com"))
        assertEquals(NavAction.MAILTO, main("MAILTO:a@example.com"))
        assertEquals(NavAction.OTHER_APP, main("tel:+4612345"))
        assertEquals(NavAction.BLOCK, NavigationGuard.decide("tel:+4612345", origin, false, false))
    }

    @Test
    fun foreignPagesAreAllowedOnlyAroundSignIn() {
        assertTrue(NavigationGuard.foreignAllowed(hasRaveSession = false, showingForeignPage = false, isRedirect = false, lastInsidePath = "/mail"))
        assertTrue(NavigationGuard.foreignAllowed(hasRaveSession = true, showingForeignPage = true, isRedirect = false, lastInsidePath = "/mail"))
        assertTrue(NavigationGuard.foreignAllowed(hasRaveSession = true, showingForeignPage = false, isRedirect = true, lastInsidePath = "/mail"))
        assertFalse(NavigationGuard.foreignAllowed(hasRaveSession = true, showingForeignPage = false, isRedirect = true, lastInsidePath = "/api/link/u1"))
        assertFalse(NavigationGuard.foreignAllowed(hasRaveSession = true, showingForeignPage = false, isRedirect = false, lastInsidePath = "/mail"))
    }

    @Test
    fun serverAddresses() {
        assertEquals(ServerAddress.Result.Ok(origin), ServerAddress.parse(" mail.example.com "))
        assertEquals(ServerAddress.Result.Ok(origin), ServerAddress.parse("https://Mail.Example.com/mail/#/x"))
        assertEquals(ServerAddress.Result.Ok(Origin("https", "rave.lan", 8443)), ServerAddress.parse("rave.lan:8443"))
        assertEquals(ServerAddress.Result.NotHttps, ServerAddress.parse("http://mail.example.com"))
        assertEquals(ServerAddress.Result.Invalid, ServerAddress.parse("ftp://mail.example.com"))
        assertEquals(ServerAddress.Result.Invalid, ServerAddress.parse("https://user:pw@mail.example.com"))
        assertEquals(ServerAddress.Result.Invalid, ServerAddress.parse("https://"))
        assertEquals(ServerAddress.Result.Empty, ServerAddress.parse("  "))
        assertEquals("https://rave.lan:8443", Origin("https", "rave.lan", 8443).toString())
        assertEquals("https://mail.example.com", origin.toString())
        assertNull(Origin.of("intent://x"))
    }
}
