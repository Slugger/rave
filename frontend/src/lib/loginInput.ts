/**
 * Props for a sign-in login field. A login is often an email address but need
 * not be (`anna`, `anna.example` with LOGIN_REQUIRE_ADDRESS=false): a
 * `type="email"` field made the browser refuse those ("Please include an
 * '@'"). A text field with the email keyboard still shows @ on phones, and
 * the server says when a full address is required.
 */
export const LOGIN_INPUT_PROPS = {
  type: "text",
  inputMode: "email",
  autoCapitalize: "none",
  autoCorrect: "off",
  spellCheck: false,
} as const;
