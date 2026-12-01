// Edge-compatible (Web Crypto) signed session cookie for the admin dashboard.

export const SESSION_COOKIE = "mentor_session";
const SESSION_DAYS = 14;

function secret(): string {
  return (process.env.SESSION_SECRET || "") + "|" + (process.env.ADMIN_PASSWORD || "");
}

async function hmac(data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSessionToken(): Promise<{ token: string; maxAge: number }> {
  const maxAge = SESSION_DAYS * 24 * 3600;
  const expires = Date.now() + maxAge * 1000;
  return { token: `${expires}.${await hmac(String(expires))}`, maxAge };
}

export async function verifySessionToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const [expires, sig] = token.split(".");
  if (!expires || !sig || Number(expires) < Date.now()) return false;
  return safeEqual(sig, await hmac(expires));
}

export async function checkPassword(input: string): Promise<boolean> {
  const expected = process.env.ADMIN_PASSWORD || "";
  if (!expected) return false;
  // Compare HMACs so timing doesn't leak the password length/content.
  return safeEqual(await hmac("pw:" + input), await hmac("pw:" + expected));
}
