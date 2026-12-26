const DEFAULT_ORIGIN = "https://timefor10s.com";

/**
 * Absolute URL for a path on the public site, for links in emails and messages.
 *
 * `AUTH_URL` is the documented variable (NextAuth v5); `NEXTAUTH_URL` is its v4
 * name, still set on older deployments. Only the origin is used, because NextAuth
 * also accepts a value that includes its own `/api/auth` path.
 */
export function appUrl(path = ""): string {
  const configured =
    process.env.AUTH_URL || process.env.NEXTAUTH_URL || process.env.NEXT_PUBLIC_APP_URL;
  let origin = DEFAULT_ORIGIN;
  if (configured) {
    try {
      origin = new URL(configured).origin;
    } catch {
      console.error(`Ignoring invalid app URL: ${configured}`);
    }
  }
  return origin + path;
}
