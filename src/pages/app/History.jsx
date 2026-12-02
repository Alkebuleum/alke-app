import { useMemo, useState } from "react";
import { useAuth } from "../../auth/AuthProvider";
import { SESSION_MS, sessionRemaining } from "../../lib/member";
import { useMemberData } from "../../lib/useMemberData";
import { AppPage, Ico, SubBar, hhmm, useNow } from "../../ui/shell";
import { fmtAlke } from "../../lib/genesis";

const TABS = [
  ["all", "All"],
  ["session", "Drills"],
  ["contrib", "Invite matches"],
];

const STATUS = {
  pending: ["Pending", "ob-pill dashed"],
  verified: ["Verified", "ob-pill green"],
  locked: ["Credited", "ob-pill accent"],
  recorded: ["Recorded", "ob-pill"],
};

function dayLabel(d, now = new Date()) {
  const k = (x) => x.toDateString();
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (k(d) === k(now)) return "Today";
  if (k(d) === k(y)) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/* Every session the member started (sessions/{n}) plus the server's ledger
   lines (entries/{id}) — amounts appear only once the server sets them. */
export default function History({ demo }) {
  const { member } = useAuth();
  const live = useMemberData({ sessions: !demo, entries: !demo });
  const { sessions, entries } = demo || live;
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState(null);
  const now = useNow(30000);

  const items = useMemo(() => {
    const out = [];
    // A server entry for a session (entry.session = n) replaces the bare record.
    const bySession = new Map((entries || []).filter((e) => e.session != null).map((e) => [Number(e.session), e]));
    for (const s of sessions || []) {
      const at = s.startedAt?.toDate?.();
      if (!at) continue;
      const e = bySession.get(s.n);
      const ends = at.getTime() + SESSION_MS;
      out.push({
        key: "s" + s.n,
        kind: "session",
        at,
        title: `Drill ${s.n}`,
        sub: `Started ${hhmm(at)}${e?.breakdown ? " · details" : ""}`,
        amount: e?.amount,
        status: e?.status || (ends > now && sessionRemaining(member, now) > 0 && s.n === member?.sessionCount ? "recorded" : "pending"),
        breakdown: e?.breakdown,
        batch: e?.batch,
      });
    }
    for (const e of entries || []) {
      if (e.session != null) continue;
      const at = e.at?.toDate?.();
      if (!at) continue;
      out.push({ key: "e" + e.id, kind: e.kind === "session" ? "session" : "contrib", at, title: e.label || "Invite match", sub: e.note || hhmm(at), amount: e.amount, status: e.status || "pending", breakdown: e.breakdown, batch: e.batch });
    }
    out.sort((a, b) => b.at - a.at);
    return out;
  }, [sessions, entries, member, now]);

  const shown = items.filter((i) => filter === "all" || i.kind === filter);
  const groups = [];
  for (const i of shown) {
    const label = dayLabel(i.at);
    if (!groups.length || groups[groups.length - 1].label !== label) groups.push({ label, items: [] });
    groups[groups.length - 1].items.push(i);
  }
  const loading = sessions === undefined;

  // Totals for the summary card: settled amounts and drills still waiting.
  const settled = items.reduce((t, i) => t + (i.amount != null && i.status !== "pending" ? Number(i.amount) || 0 : 0), 0);
  const waiting = items.filter((i) => i.kind === "session" && i.status === "pending").length;

  return (
    <AppPage tab="drill" bar={<SubBar title="History" back="/drill" />}>
      <section className="ob-hist-hero" aria-label="Your drilling so far">
        <span className="lbl">Your drills</span>
        <b className="num">{(member?.sessionCount || 0).toLocaleString("en-US")}</b>
        <span className="sub num">
          <b>{fmtAlke(settled, 6)} ALKE</b> settled{waiting ? ` · ${waiting} pending` : ""}
        </span>
      </section>

      <div className="ob-seg pill" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>

      {loading ? <p className="ob-small center">Loading…</p> : null}
      {!loading && !groups.length ? (
        <div className="ob-empty ob-lb-empty">
          <span className="ob-tile">
            <Ico.History size={24} />
          </span>
          <b>Nothing here yet</b>
          <p>{filter === "contrib" ? "Invite matches show here once an active friend drills." : "Start a drill from the Drill tab."}</p>
        </div>
      ) : null}

      {groups.map((g) => (
        <section key={g.label} className="ob-sec">
          <div className="ob-group">{g.label}</div>
          <ul className="ob-list">
            {g.items.map((i) => {
              const expandable = !!i.breakdown;
              const isOpen = open === i.key;
              const [statusLabel, statusCls] = STATUS[i.status] || [i.status, "ob-pill"];
              return (
                <li key={i.key}>
                  <button
                    type="button"
                    className={expandable ? "ob-row" : "ob-row static"}
                    onClick={() => expandable && setOpen(isOpen ? null : i.key)}
                    aria-expanded={expandable ? isOpen : undefined}
                  >
                    <span className={i.kind === "session" ? "ic" : "ic gold"}>{i.kind === "session" ? <Ico.Alke /> : <Ico.Star />}</span>
                    <span className="tx">
                      <b>{i.title}</b>
                      <span>{i.sub}</span>
                    </span>
                    <span className="end ob-hist-end">
                      {i.amount != null ? <b className="num">{(i.status === "pending" ? "~" : "+") + fmtAlke(i.amount)}</b> : null}
                      <span className={statusCls}>{statusLabel}</span>
                    </span>
                  </button>
                  {isOpen ? (
                    <div className="ob-hist-break">
                      {(i.breakdown || []).map((b) => (
                        <div key={b.label}>
                          <span>
                            <b>{b.label}</b>
                            {b.note ? <small>{b.note}</small> : null}
                          </span>
                          <span className="num">{b.value}</span>
                        </div>
                      ))}
                      {i.batch ? <small className="batch">Batch #{i.batch}</small> : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </AppPage>
  );
}
