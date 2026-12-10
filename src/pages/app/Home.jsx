import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/AuthProvider";
import { SESSION_MS, liveStreak, startSession, tintHex } from "../../lib/member";
import { lastDays, useMemberData } from "../../lib/useMemberData";
import { useNotifications } from "../../lib/notifications";
import { gameStatus } from "../../lib/games";
import { fmtAlke } from "../../lib/genesis";
import { Notice } from "../../ui/ob";
import { AppPage, Avatar, Ico, IconLink, Section, Stat, clock } from "../../ui/shell";
import { RollingNumber, useDrilling } from "./drilling";
import { FounderCard } from "./FounderCard";
import { Series } from "./Series";

function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

/** The dial on the drill card: dotted rings, the session arc, the gold Start key. */
function Dial({ running, fraction, busy, onStart }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div className="ob-dial">
      <svg className="slow" width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
        <circle cx="66" cy="66" r="62" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="6" strokeDasharray="1.2 5.3" />
      </svg>
      <svg width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
        <circle cx="66" cy="66" r={r} fill="none" stroke="var(--accent-line)" strokeWidth="1" />
        <circle cx="66" cy="66" r="46" fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="1" strokeDasharray="2 4" />
        {running ? (
          <circle cx="66" cy="66" r={r} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(fraction * c).toFixed(2)} ${c.toFixed(2)}`} transform="rotate(-90 66 66)" style={{ transition: "stroke-dasharray .6s ease" }} />
        ) : null}
      </svg>
      {running ? (
        <Link to="/drill" className="go" aria-label="Drilling now. View your drill">
          <Ico.Drill />
          <span style={{ fontSize: 12 }}>View</span>
        </Link>
      ) : (
        <button type="button" className="go" onClick={onStart} disabled={busy} aria-label="Start today's drill">
          {busy ? <span className="ob-spin" /> : <Ico.Drill />}
          <span>Start</span>
        </button>
      )}
    </div>
  );
}

/* Later, not soon (README "Later"): a spot on Home where members suggest
   how the ALKÉ Network can succeed, so the team can gather ideas from the
   public. Not planned yet; don't add it until it is. */
export default function Home() {
  const { nuruId, member, person, displayName, initials } = useAuth();
  const { sessions } = useMemberData({ sessions: true });
  const { unread } = useNotifications(20);
  const navigate = useNavigate();
  const m = useDrilling();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const { running, remaining } = m;
  const streak = liveStreak(member);
  const days = lastDays(sessions, 7);
  const games = gameStatus();
  const phase = `Phase ${m.phase.n} · ${m.phase.name}`;
  const runsLeft = Number((games.rushStatus.match(/^(\d+) of 5/) || [])[1] ?? -1);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      await startSession(nuruId, member);
      navigate("/drill");
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <AppPage
      tab="home"
      bar={
        <header className="ob-appbar ob-hhead">
          <Link to="/profile" className="who" aria-label="Your profile">
            <Avatar size={44} color={tintHex(person?.emojiColor)} initials={initials} />
            <span style={{ minWidth: 0 }}>
              <small>{greeting()}</small>
              <b>{displayName}</b>
            </span>
          </Link>
          <div className="acts">
            <IconLink to="/notifications" label={unread ? `Notifications, ${unread} new` : "Notifications"} badge={unread > 0}>
              <Ico.Bell size={20} />
            </IconLink>
          </div>
        </header>
      }
    >
      {/* Your ALKE to date */}
      <Link to="/drill/allocation" className="ob-bal" aria-label={`Your ALKE to date: ${fmtAlke(m.rewardsAlke)} ALKE. ${phase}`}>
        <span className="top">
          <span className="lbl">Your ALKE · provisional</span>
          <span className="phase">{phase}</span>
        </span>
        <RollingNumber value={m.rewardsAlke} size={64} fineFrom={0} />
        {running ? (
          <span className="sub num">
            <b>+{fmtAlke(m.todayAlke)}</b> today (est.)
          </span>
        ) : null}
      </Link>

      {/* Today's drill */}
      <section className="ob-dcard" aria-label="Today's drill">
        <div className="main">
          <div className="txt">
            <span className="k">
              <i aria-hidden="true" />
              {running ? "Drilling now" : "Today's drill"}
            </span>
            {running ? <h2 className="on num">{clock(remaining)} left</h2> : <h2>Ready to start</h2>}
            <span className={streak ? "streak on" : "streak"}>
              <Ico.Flame />
              {streak ? `${streak}-day streak` : "No streak yet"}
            </span>
          </div>
          <Dial running={running} fraction={running ? remaining / SESSION_MS : 0} busy={busy} onStart={start} />
        </div>
        <hr />
        <div className="ob-days" aria-label={`Last 7 days: ${days.filter((d) => d.done).length} with a drill`}>
          <span>LAST 7 DAYS</span>
          <ol>
            {days.map((d) => (
              <li key={d.date.toDateString()} className={[d.done && "on", d.today && "today"].filter(Boolean).join(" ") || undefined}>
                <i>{d.done ? <Ico.Check size={13} /> : null}</i>
                {d.date.toLocaleDateString(undefined, { weekday: "narrow" })}
              </li>
            ))}
          </ol>
        </div>
      </section>
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="ob-stats">
        <Stat to="/drill/history" label="Drills" value={member?.sessionCount || 0} />
        <Stat to="/drill" label="Invites" value={m.activeInvites} unit="active" />
        <Stat to="/games" label="Game XP" value={games.total} />
      </div>

      <FounderCard nuruId={nuruId} phase={phase} active={m.activeInvites} bracket={m.bracket} members={m.live?.members ?? null} />

      <Series />

      <Section title="Play today" action={<Link to="/games">All games</Link>}>
        <div className="ob-plays">
          <Link to="/games/hex" className="ob-play">
            <span className="ic" aria-hidden="true">
              <Ico.Hex size={22} />
            </span>
            <span className="tx">
              <b>ALKE Hex</b>
              <span>{games.hexStatus}</span>
            </span>
            <span className="end">
              <span className="xp">+100 XP</span>
              <i aria-hidden="true">
                <Ico.Arrow />
              </i>
            </span>
          </Link>
          <Link to="/games/rush" className="ob-play v">
            <span className="ic" aria-hidden="true">
              <Ico.Bolt size={22} />
            </span>
            <span className="tx">
              <b>ALKE Rush</b>
              <span>{games.rushStatus}</span>
            </span>
            {runsLeft >= 0 ? (
              <span className="runs" aria-hidden="true">
                {Array.from({ length: 5 }, (_, i) => (
                  <i key={i} className={i < runsLeft ? "on" : undefined} />
                ))}
              </span>
            ) : null}
            <span className="end">
              <span className="xp">+50 XP</span>
              <i aria-hidden="true">
                <Ico.Arrow />
              </i>
            </span>
          </Link>
        </div>
        <Link to="/chat" className="ob-row ob-cardrow">
          <span className="ic plain">
            <Ico.Chat />
          </span>
          <span className="tx">
            <b>Alkers chat</b>
            <span>Say hi to the community</span>
          </span>
          <span className="chev">
            <Ico.Chevron />
          </span>
        </Link>
      </Section>
    </AppPage>
  );
}
