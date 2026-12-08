export const SESSION_COOKIE_BASE_NAME = "letters_session";
export const SESSION_COOKIE_NAME =
  process.env.NODE_ENV === "production"
    ? "__Secure-letters_session"
    : "letters_session";
