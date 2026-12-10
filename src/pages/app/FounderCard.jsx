import { useState } from "react";
import { Link } from "react-router-dom";
import { BRACKETS, FOUNDER_INVITES, pctMatch } from "../../lib/genesis";
import { GENESIS_VIDEO, markWatched, mmss, watched } from "../../lib/episodes";
import { InviteShare } from "./InviteShare";
import { RIG, rigBoost } from "./drillScene";

/* The invite card (Home and Network). While Phase 1's invite match runs it
   is about the match only: the share of each active friend's daily drill
   reward you also earn, which shrinks bracket by bracket as the network
   grows (lib/genesis.js BRACKETS). After that it's "Invite 10 friends.
   Become a Founder.": progress counts active invites (3 drills), the same
   count that grows the rig. Founder is a status and a badge for now; its
   reward is still to be decided (don't promise one in the UI until it is). */
export function FounderCard({ nuruId, phase, active = 0, bracket = null, members = null, more = true }) {
  const link = more ? (
    <>
      {" "}
      <Link to="/how-to-redeem">How it works</Link>
    </>
  ) : null;
  return (
    <section className="ob-founder" aria-labelledby="founderTitle">
      {bracket?.match ? <InviteMatch bracket={bracket} members={members} link={link} /> : <Founder active={active} link={link} />}
      <InviteShare nuruId={nuruId} phase={phase}>
        {bracket?.match ? <MatchVideo sub={bracket.drill?.[0] ? `Bracket ${bracket.n} · ${bracket.drill[0].toLocaleString("en-US")}–${(bracket.drill[1] ?? bracket.drill[0]).toLocaleString("en-US")} ALKE per qualifying daily drilling session` : "How the invite match works"} /> : null}
      </InviteShare>
    </section>
  );
}

/** Genesis invite match: the rate, one example, and how long this rate lasts. */
function InviteMatch({ bracket, members, link }) {
  const next = BRACKETS.find((b) => b.n === bracket.n + 1);
  const lo = bracket.drill?.[0];
  const rate = pctMatch(bracket.match);
  const known = Number.isFinite(bracket.upTo) && members != null;
  const left = known ? Math.max(0, bracket.upTo - members) : null;
  const fill = known ? Math.min(1, members / bracket.upTo) : 0;
  const you = lo ? Math.floor(lo * bracket.match) : null;
  return (
    <>
      <h2 id="founderTitle">
        Invite friends.{" "}
        <span className="q">
          Earn <em>{rate}</em> of every drill they make.
        </span>
      </h2>
      {known ? (
        <div className="ob-founder-prog" aria-label={`${left.toLocaleString("en-US")} spots left at ${rate}`}>
          <span className="line num">
            <span>
              <b>
                {left.toLocaleString("en-US")} {left === 1 ? "spot" : "spots"}
              </b>{" "}
              left at {rate}
            </span>
            {next ? <small>then {pctMatch(next.match)}</small> : null}
          </span>
          <span className="track" aria-hidden="true">
            <i style={{ width: `${Math.max(2, fill * 100)}%` }} />
          </span>
        </div>
      ) : null}
      {lo ? (
        <div className="ob-calc num" aria-label={`When a friend drills ${lo} ALKE, you get ${you} ALKE`}>
          <div>
            <span>FRIEND DRILLS</span>
            <b>
              {lo.toLocaleString("en-US")} <small>ALKE</small>
            </b>
          </div>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
          <div className="you">
            <span>YOU GET</span>
            <b>
              +{you.toLocaleString("en-US")} <small>ALKE</small>
            </b>
          </div>
        </div>
      ) : null}
      <p className="ob-founder-sub">
        {lo ? "On top of your own drill, and they lose nothing." : "You get it on top of your own drill, and your friends lose nothing."} It starts from their 3rd drill, on days you drill too.{link}
      </p>
    </>
  );
}

/** After Phase 1: invite 10 friends, become a Founder. */
function Founder({ active, link }) {
  const done = active >= FOUNDER_INVITES;
  const n = Math.min(active, FOUNDER_INVITES);
  return (
    <>
      <h2 id="founderTitle">{done ? "You're an ALKÉ Founder." : `Invite ${FOUNDER_INVITES} friends. Become a Founder.`}</h2>
      <div className="ob-founder-prog" aria-label={`${n} of ${FOUNDER_INVITES} active invites`}>
        <span className="num">
          <b>
            {n}/{FOUNDER_INVITES}
          </b>{" "}
          active
        </span>
        <span className="segs" aria-hidden="true">
          {Array.from({ length: FOUNDER_INVITES }, (_, i) => (
            <i key={i} className={i < n ? "on" : undefined} />
          ))}
        </span>
      </div>
      <p className="ob-founder-sub">
        A friend counts once they've completed 3 drills. Every {RIG.perLevel} also grow your rig: <b>+{Math.round(RIG.step * 100)}% to your daily ALKE share</b>, up to ×{rigBoost(RIG.max)}.
        {link}
      </p>
    </>
  );
}

/** The explainer video: a "How it works" row; nothing downloads until tapped. */
function MatchVideo({ sub }) {
  const v = GENESIS_VIDEO;
  const [playing, setPlaying] = useState(false);
  const [seen, setSeen] = useState(() => watched().has(v.id));
  if (!v.src) return null;
  if (playing) {
    return (
      <video
        className="ob-match-video"
        src={v.src}
        poster={v.poster || undefined}
        controls
        autoPlay
        playsInline
        preload="auto"
        onEnded={() => setSeen(markWatched(v.id).has(v.id))}
        aria-label={v.title}
      />
    );
  }
  return (
    <button type="button" className="ob-howrow" onClick={() => setPlaying(true)} aria-label={`Play: ${v.title}, ${mmss(v.secs)}${seen ? ", watched" : ""}`}>
      <span className="th" aria-hidden="true">
        {v.poster ? <img src={v.poster} alt="" loading="lazy" /> : null}
        <i>
          <svg width="12" height="12" viewBox="0 0 24 24">
            <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
          </svg>
        </i>
      </span>
      <span className="tx">
        <b>How it works{seen ? " · watched" : ""}</b>
        <span>{sub}</span>
      </span>
      <span className="len">{mmss(v.secs)}</span>
    </button>
  );
}
