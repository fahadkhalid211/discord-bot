/** Runs once when the Next.js server starts. The Node-only code lives in instrumentation-node.ts. */
export async function register() {
  // Must be this exact check: Next.js replaces it at build time, keeping fs/ffmpeg code out of the edge bundle.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./instrumentation-node");
  }
}
