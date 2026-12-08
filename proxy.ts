import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE_NAME } from "@/lib/auth/constants";
import { MAX_SESSION_IDLE_TIMEOUT_SECONDS } from "@/lib/auth/policy";

export function proxy(request: NextRequest) {
  const hasSessionCookie = request.cookies.has(SESSION_COOKIE_NAME);
  const path = request.nextUrl.pathname;
  const protectedPath =
    path === "/dashboard" ||
    path.startsWith("/dashboard/") ||
    path === "/admin" ||
    path.startsWith("/admin/") ||
    path === "/claims" ||
    path.startsWith("/claims/") ||
    path === "/matters" ||
    path.startsWith("/matters/") ||
    path === "/correspondence" ||
    path.startsWith("/correspondence/") ||
    path === "/register" ||
    path.startsWith("/register/") ||
    path === "/change-password";

  if (protectedPath && !hasSessionCookie) {
    const loginUrl = new URL("/login", request.url);
    return NextResponse.redirect(loginUrl);
  }

  const response = NextResponse.next();
  const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (
    protectedPath &&
    request.method === "GET" &&
    sessionCookie !== undefined
  ) {
    response.cookies.set(SESSION_COOKIE_NAME, sessionCookie, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: MAX_SESSION_IDLE_TIMEOUT_SECONDS,
    });
  }
  return response;
}

export const config = {
  // Proxy clones and buffers request bodies (10 MB by default). Uploads are
  // excluded so the streaming route reads the original body without that copy;
  // every other path keeps the session and hardening behavior.
  matcher: [
    "/((?!api/auth|api/uploads|_next/static|_next/image|favicon.ico).*)",
  ],
};
