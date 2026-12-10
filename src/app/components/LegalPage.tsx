import Link from "next/link";

/** Public legal page (privacy policy, terms): readable on its own, no login needed. */

export type Block = string | { list: React.ReactNode[] };
export type LegalSection = { title: string; body: Array<Block | React.ReactElement> };

export default function LegalPage({ title, effective, sections }: { title: string; effective: string; sections: LegalSection[] }) {
  return (
    <div className="min-h-screen">
      <header className="border-b border-line">
        <div className="max-w-3xl mx-auto px-5 sm:px-8 h-14 flex items-center justify-between">
          <span className="text-[13px] font-semibold text-fg tracking-tight">Shane AI</span>
          <nav className="flex gap-5 text-xs text-muted">
            <Link href="/privacy" className="hover:text-fg">Privacy Policy</Link>
            <Link href="/terms" className="hover:text-fg">Terms of Service</Link>
          </nav>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-5 sm:px-8 py-10 sm:py-14">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-fg">{title}</h1>
        <p className="mt-2 text-sm text-subtle">Effective date: {effective}</p>

        <nav aria-label="Contents" className="mt-8 rounded-md border border-line bg-surface px-5 py-4">
          <div className="text-xs font-medium text-muted mb-2">Contents</div>
          <ol className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-[13px]">
            {sections.map((s, i) => (
              <li key={s.title}>
                <a href={`#s${i + 1}`} className="flex text-muted hover:text-fg">
                  <span className="text-subtle tabular-nums w-7 shrink-0">{i + 1}.</span>
                  {s.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-4">
          {sections.map((s, i) => (
            <section key={s.title} id={`s${i + 1}`} className="scroll-mt-6 pt-8">
              <h2 className="text-base font-semibold text-fg">
                <span className="text-subtle tabular-nums mr-2">{i + 1}.</span>
                {s.title}
              </h2>
              <div className="mt-3 space-y-3 text-[14px] leading-relaxed text-muted">
                {s.body.map((b, j) =>
                  typeof b === "string" ? (
                    <p key={j}>{b}</p>
                  ) : "list" in (b as any) ? (
                    <ul key={j} className="space-y-1.5 pl-4 border-l border-line">
                      {(b as { list: React.ReactNode[] }).list.map((item, k) => (
                        <li key={k}>{item}</li>
                      ))}
                    </ul>
                  ) : (
                    <div key={j}>{b as React.ReactElement}</div>
                  )
                )}
              </div>
            </section>
          ))}
        </div>
      </main>

      <footer className="border-t border-line">
        <div className="max-w-3xl mx-auto px-5 sm:px-8 py-6 text-xs text-subtle flex flex-wrap gap-x-5 gap-y-2">
          <span>© {new Date().getFullYear()} Serenity Method</span>
          <Link href="/privacy" className="hover:text-fg">Privacy Policy</Link>
          <Link href="/terms" className="hover:text-fg">Terms of Service</Link>
        </div>
      </footer>
    </div>
  );
}
