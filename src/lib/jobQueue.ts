/**
 * Tiny in-process job queue. Transcribing several large videos at once can exhaust
 * memory, CPU (ffmpeg) and Groq rate limits, so uploads are processed a few at a time.
 * Stored on globalThis so Next.js dev hot-reloads don't create a second queue.
 */

type Job = { id: string; run: () => Promise<void>; onPosition?: (ahead: number) => void };

interface QueueState {
  waiting: Job[];
  active: number;
}

const g = globalThis as unknown as { __mentorJobQueue?: QueueState };
const state: QueueState = g.__mentorJobQueue || (g.__mentorJobQueue = { waiting: [], active: 0 });

function concurrency() {
  const n = Number(process.env.PROCESSING_CONCURRENCY || 1);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

function announcePositions() {
  state.waiting.forEach((job, i) => job.onPosition?.(i + state.active));
}

function pump() {
  while (state.active < concurrency() && state.waiting.length) {
    const job = state.waiting.shift()!;
    state.active++;
    announcePositions();
    job
      .run()
      .catch((err) => console.error(`[queue] job ${job.id} failed:`, err))
      .finally(() => {
        state.active--;
        pump();
      });
  }
}

export function enqueueJob(job: Job) {
  state.waiting.push(job);
  job.onPosition?.(state.waiting.length - 1 + state.active);
  pump();
}

export function queueStats() {
  return { active: state.active, waiting: state.waiting.length, concurrency: concurrency() };
}
