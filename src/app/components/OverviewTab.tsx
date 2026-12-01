"use client";

import { PageHeader, Stat, DailyChart, ConfidenceBadge, Empty, timeAgo, cx } from "./ui";

export default function OverviewTab({ stats, days, setDays }: { stats: any; days: number; setDays: (d: number) => void }) {
  const range = (
    <div className="inline-flex p-0.5 rounded-md bg-surface border border-line" role="group" aria-label="Date range">
      {[7, 30, 90].map((d) => (
        <button
          key={d}
          onClick={() => setDays(d)}
          aria-pressed={days === d}
          className={cx("h-7 px-3 rounded text-xs font-medium transition-colors", days === d ? "bg-hover text-fg" : "text-subtle hover:text-fg")}
        >
          {d} days
        </button>
      ))}
    </div>
  );

  if (!stats) {
    return (
      <>
        <PageHeader title="Overview" actions={range} />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => <div key={i} className="card h-24 animate-pulse" />)}
        </div>
      </>
    );
  }

  const feedback = stats.thumbsUp + stats.thumbsDown;
  const maxTopic = stats.topics[0]?.count || 1;

  return (
    <div className="space-y-6">
      <PageHeader title="Overview" description="How students are using the assistant and what they ask about most." actions={range} />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Questions" value={stats.totalQuestions} hint={`Last ${stats.days} days`} />
        <Stat label="Members helped" value={stats.activeMentees} hint="Unique students" />
        <Stat
          label="Answered without review"
          value={stats.confidenceRate === null ? "—" : `${stats.confidenceRate}%`}
          hint={feedback ? `${stats.thumbsUp} helpful · ${stats.thumbsDown} not helpful` : "No student ratings yet"}
        />
        <Stat label="Awaiting your review" value={stats.pendingReviews} hint="Flagged questions" tone={stats.pendingReviews ? "warn" : undefined} />
      </div>

      <section className="card p-5">
        <h2 className="section-title">Questions per day</h2>
        <p className="section-desc mb-3">Hover or tap a bar for details.</p>
        <DailyChart data={stats.daily} />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="card lg:col-span-2">
          <div className="px-5 pt-5 pb-3">
            <h2 className="section-title">Most common questions</h2>
            <p className="section-desc">Grouped by topic. Topics with many flags are gaps worth covering in the course or an FAQ.</p>
          </div>
          {stats.topics.length ? (
            <ul className="divide-y divide-line">
              {stats.topics.map((t: any) => (
                <li key={t.topic} className="px-5 py-3.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium text-fg">{t.topic}</span>
                    <span className="text-xs text-subtle whitespace-nowrap">
                      <span className="font-mono text-muted">{t.count}</span> asked
                      {t.flagged > 0 && <> · <span className="font-mono text-warn">{t.flagged}</span> flagged</>}
                    </span>
                  </div>
                  <div className="mt-2 h-1 rounded-full bg-raised overflow-hidden">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${(t.count / maxTopic) * 100}%` }} />
                  </div>
                  {t.examples.length > 0 && (
                    <ul className="mt-2 space-y-0.5">
                      {t.examples.map((e: string, i: number) => (
                        <li key={i} className="text-xs text-muted truncate">{e}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No questions yet">Common topics appear here once students start asking in Discord.</Empty>
          )}
        </section>

        <div className="space-y-6">
          <RankList title="Modules referenced" rows={stats.topModules.map((m: any) => [m.title, m.count])} empty="No module references yet." />
          <RankList title="Most active members" rows={stats.topAskers.map((a: any) => [a.name, a.count])} empty="No activity yet." />
        </div>
      </div>

      <section className="card">
        <div className="px-5 pt-5 pb-3">
          <h2 className="section-title">Recent questions</h2>
        </div>
        {stats.recentQuestions.length ? (
          <ul className="divide-y divide-line">
            {stats.recentQuestions.map((q: any) => (
              <li key={q.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-fg truncate">{q.question}</p>
                  <p className="text-xs text-subtle mt-0.5">
                    {q.user_name} · {q.topic || "General"} · {timeAgo(q.created_at)}
                    {q.feedback === 1 && " · rated helpful"}
                    {q.feedback === -1 && " · rated not helpful"}
                  </p>
                </div>
                <ConfidenceBadge score={Number(q.confidence_score)} flagged={Number(q.is_flagged) === 1} />
              </li>
            ))}
          </ul>
        ) : (
          <Empty title="Nothing yet">Try the Test bot page, or ask a question in your Discord Q&amp;A channel.</Empty>
        )}
      </section>
    </div>
  );
}

function RankList({ title, rows, empty }: { title: string; rows: Array<[string, number]>; empty: string }) {
  return (
    <section className="card">
      <div className="px-5 pt-5 pb-2">
        <h2 className="section-title">{title}</h2>
      </div>
      {rows.length ? (
        <ul className="px-5 pb-4">
          {rows.map(([label, n], i) => (
            <li key={i} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <span className="text-muted truncate">{label}</span>
              <span className="font-mono text-xs text-fg tabular-nums">{n}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 pb-5 text-xs text-subtle">{empty}</p>
      )}
    </section>
  );
}
