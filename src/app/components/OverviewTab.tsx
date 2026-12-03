"use client";

import { PageHeader, StatStrip, DailyChart, ConfidenceBadge, Empty, timeAgo, cx } from "./ui";

export default function OverviewTab({ stats, days, setDays }: { stats: any; days: number; setDays: (d: number) => void }) {
  const range = (
    <div className="inline-flex rounded-md border border-line overflow-hidden divide-x divide-line" role="group" aria-label="Date range">
      {[7, 30, 90].map((d) => (
        <button
          key={d}
          onClick={() => setDays(d)}
          aria-pressed={days === d}
          className={cx("h-8 px-3 text-xs font-medium font-mono transition-colors", days === d ? "bg-hover text-fg" : "text-subtle hover:text-fg")}
        >
          {d}d
        </button>
      ))}
    </div>
  );

  if (!stats) {
    return (
      <>
        <PageHeader title="Overview" actions={range} />
        <div className="h-[84px] rounded-md border border-line bg-surface animate-pulse" />
      </>
    );
  }

  const feedback = stats.thumbsUp + stats.thumbsDown;
  const maxTopic = stats.topics[0]?.count || 1;

  return (
    <div className="space-y-6">
      <PageHeader title="Overview" description={`Last ${stats.days} days in your Discord`} actions={range} />

      <StatStrip
        items={[
          { label: "Questions", value: stats.totalQuestions },
          { label: "Students", value: stats.activeMentees },
          {
            label: "Answered without review",
            value: stats.confidenceRate === null ? "—" : `${stats.confidenceRate}%`,
            hint: feedback ? `${stats.thumbsUp} helpful · ${stats.thumbsDown} not` : undefined,
          },
          { label: "Waiting for you", value: stats.pendingReviews, tone: stats.pendingReviews ? "warn" : undefined },
        ]}
      />

      <section className="card p-5">
        <h2 className="section-title mb-3">Questions per day</h2>
        <DailyChart data={stats.daily} />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="card lg:col-span-2">
          <div className="px-5 pt-5 pb-3">
            <h2 className="section-title">Common topics</h2>
            <p className="section-desc">Topics with many flags are gaps worth an FAQ.</p>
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
                    <div className="h-full rounded-full bg-muted/60" style={{ width: `${(t.count / maxTopic) * 100}%` }} />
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

        <div className="space-y-8 lg:pt-1">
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
    <section>
      <h2 className="section-title pb-2 border-b border-line">{title}</h2>
      {rows.length ? (
        <ul className="divide-y divide-line/60">
          {rows.map(([label, n], i) => (
            <li key={i} className="flex items-center justify-between gap-3 py-2 text-[13px]">
              <span className="text-muted truncate">{label}</span>
              <span className="font-mono text-xs text-fg tabular-nums">{n}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="pt-2 text-xs text-subtle">{empty}</p>
      )}
    </section>
  );
}
