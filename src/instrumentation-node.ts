/** Server-start hooks for the Node.js runtime (dashboard process only, not the gateway bot). */
import { resumeInterruptedProcessing } from "./lib/recovery";
import { kickSummaries } from "./lib/summaries";

// Uploads, Drive imports and transcription run in the background inside this process. By default
// Node.js exits on an unhandled promise rejection, which restarts the container and drops every
// open request (ERR_CONNECTION_RESET in the dashboard). Log those errors instead.
process.on("unhandledRejection", (reason) => {
  console.error("[server] Unhandled rejection (kept running):", reason);
});

// The processing queue is in memory: pick up uploads that a restart or redeploy interrupted.
setTimeout(() => {
  resumeInterruptedProcessing().catch((e) => console.error("[recovery] failed:", e));
  // Summarise documents uploaded before summaries existed (used for course-overview answers).
  kickSummaries();
}, 2000);
