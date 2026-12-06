package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import java.net.URLEncoder
import org.junit.Test

class OAuthBounceTest {
    private val origin = Origin("https", "mail.example.com", 443)

    @Test
    fun rebuildsTheCallbackOnTheOrigin() {
        val url = OAuthBounce.rebuild(
            "se.sensnology.rave:/oauth-callback?code=4%2F0Ab%2Bc&state=s1&path=%2Fapi%2Fcalendar%2Fgoogle%2Fcallback",
            origin,
        )
        assertEquals("https://mail.example.com/api/calendar/google/callback?code=4%2F0Ab%2Bc&state=s1&from_app=1", url)
    }

    @Test
    fun forwardsOnlyWhitelistedParametersInOrder() {
        val url = OAuthBounce.rebuild(
            "se.sensnology.rave:/oauth-callback?path=/api/fetch-accounts/oauth/microsoft/callback" +
                "&next=https://evil.example&scope=mail&state=abc&code=xyz&session_state=1",
            origin,
        )
        assertEquals(
            "https://mail.example.com/api/fetch-accounts/oauth/microsoft/callback?code=xyz&state=abc&scope=mail&from_app=1",
            url,
        )
    }

    @Test
    fun forwardsProviderErrors() {
        val url = OAuthBounce.rebuild(
            "se.sensnology.rave:/oauth-callback?error=access_denied&state=abc&path=/api/calendar/google/callback",
            origin,
        )
        assertEquals("https://mail.example.com/api/calendar/google/callback?state=abc&error=access_denied&from_app=1", url)
    }

    @Test
    fun keepsANonDefaultPort() {
        val o = Origin("https", "rave.lan", 8443)
        assertEquals(
            "https://rave.lan:8443/api/calendar/google/callback?code=c&state=s&from_app=1",
            OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&state=s&path=/api/calendar/google/callback", o),
        )
    }

    @Test
    fun rejectsOtherPaths() {
        listOf(
            "/api/auth/logout",
            "/api/calendar/google/callback/../../auth/logout",
            "/api/calendar/google/callback?x=1",
            "https://evil.example/api/calendar/google/callback",
            "//evil.example/api/calendar/google/callback",
            "/mail",
            "",
        ).forEach { path ->
            val enc = java.net.URLEncoder.encode(path, "UTF-8")
            assertNull(path, OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&state=s&path=$enc", origin))
        }
    }

    @Test
    fun rejectsMissingOrRepeatedParameters() {
        val p = "path=/api/calendar/google/callback"
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&$p", origin)) // no state
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?state=s&$p", origin)) // no code/error
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&state=s", origin)) // no path
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&code=d&state=s&$p", origin))
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/oauth-callback?code=c&state=s&$p&$p", origin))
    }

    @Test
    fun rejectsOtherSchemesAndHosts() {
        val q = "?code=c&state=s&path=/api/calendar/google/callback"
        assertNull(OAuthBounce.rebuild("se.sensnology.rave:/other$q", origin))
        assertNull(OAuthBounce.rebuild("se.sensnology.rave://evil.example/oauth-callback$q", origin))
        assertNull(OAuthBounce.rebuild("https://mail.example.com/oauth-callback$q", origin))
        assertNull(OAuthBounce.rebuild("se.sensnology.ravex:/oauth-callback$q", origin))
    }

    // ---- the pending sign-in (only the app's own sign-in, once)

    private val googleAuth = "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&response_type=code" +
        "&redirect_uri=" + URLEncoder.encode("https://mail.example.com/api/calendar/google/callback", "UTF-8") +
        "&state=m.abc123&code_challenge=c"
    private val bounce = "se.sensnology.rave:/oauth-callback?code=c1&state=m.abc123&path=/api/calendar/google/callback"
    private val now = 1_800_000_000_000L

    @Test
    fun takesTheStateOfASignInThatReturnsToRave() {
        assertEquals("m.abc123", OAuthBounce.signInState(googleAuth))
        val microsoft = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?state=m.x%2By" +
            "&redirect_uri=https%3A%2F%2Fmail.example.com%2Fapi%2Ffetch-accounts%2Foauth%2Fmicrosoft%2Fcallback"
        assertEquals("m.x+y", OAuthBounce.signInState(microsoft))
    }

    @Test
    fun otherUrlsAreNoSignIn() {
        listOf(
            "https://example.com/page?state=abc", // no redirect_uri
            "https://accounts.google.com/auth?redirect_uri=https%3A%2F%2Fmail.example.com%2Fapi%2Fcalendar%2Fgoogle%2Fcallback", // no state
            "https://accounts.google.com/auth?state=s&redirect_uri=https%3A%2F%2Fmail.example.com%2Fmail",
            "https://accounts.google.com/auth?state=s&redirect_uri=http%3A%2F%2Fmail.example.com%2Fapi%2Fcalendar%2Fgoogle%2Fcallback",
            "https://accounts.google.com/auth?state=s&state=t&redirect_uri=https%3A%2F%2Fmail.example.com%2Fapi%2Fcalendar%2Fgoogle%2Fcallback",
            "https://accounts.google.com/auth?state=&redirect_uri=https%3A%2F%2Fmail.example.com%2Fapi%2Fcalendar%2Fgoogle%2Fcallback",
            "mailto:someone@example.com?state=s",
            "not a url",
        ).forEach { assertNull(it, OAuthBounce.signInState(it)) }
    }

    @Test
    fun acceptsTheBounceOfThePendingSignIn() {
        val pending = PendingSignIn("m.abc123", now - 60_000)
        assertEquals(
            "https://mail.example.com/api/calendar/google/callback?code=c1&state=m.abc123&from_app=1",
            OAuthBounce.accept(bounce, origin, pending, now),
        )
    }

    @Test
    fun ignoresABounceWithoutAPendingSignIn() {
        assertNull(OAuthBounce.accept(bounce, origin, null, now))
    }

    @Test
    fun ignoresABounceForAnotherState() {
        assertNull(OAuthBounce.accept(bounce, origin, PendingSignIn("m.other", now), now))
        assertNull(OAuthBounce.accept(bounce, origin, PendingSignIn("m.abc12", now), now))
        assertNull(OAuthBounce.accept(bounce, origin, PendingSignIn("m.abc1234", now), now))
    }

    @Test
    fun ignoresABounceAfterThePendingSignInExpired() {
        val old = PendingSignIn("m.abc123", now - OAuthBounce.PENDING_TTL_MS - 1)
        assertNull(OAuthBounce.accept(bounce, origin, old, now))
        assertNull(OAuthBounce.accept(bounce, origin, PendingSignIn("m.abc123", now + 60_000), now)) // clock went back
    }

    @Test
    fun ignoresAnInvalidBounceEvenWithTheRightState() {
        val pending = PendingSignIn("m.abc123", now)
        val evil = "se.sensnology.rave:/oauth-callback?code=c1&state=m.abc123&path=/api/auth/logout"
        assertNull(OAuthBounce.accept(evil, origin, pending, now))
        val foreign = "se.sensnology.rave:/oauth-callback?code=c1&state=m.abc123&path=" +
            URLEncoder.encode("https://evil.example/api/calendar/google/callback", "UTF-8")
        assertNull(OAuthBounce.accept(foreign, origin, pending, now))
    }

    @Test
    fun theReloadedCallbackCarriesFromAppOnce() {
        // A from_app sent along in the bounce is dropped, the app adds its own.
        val url = OAuthBounce.rebuild("$bounce&from_app=0", origin)
        assertEquals("https://mail.example.com/api/calendar/google/callback?code=c1&state=m.abc123&from_app=1", url)
    }

    @Test
    fun theLoadedCallbackIsAlwaysOnTheConfiguredOrigin() {
        val other = Origin("https", "rave.example.org", 443)
        val url = OAuthBounce.accept(bounce, other, PendingSignIn("m.abc123", now), now)!!
        assertEquals(other, Origin.of(url))
    }
}
