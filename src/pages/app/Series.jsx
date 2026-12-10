import { Link } from "react-router-dom";
import { EPISODES, mmss, watched } from "../../lib/episodes";
import { Ico } from "../../ui/shell";

/* The ALKÉ Network series: the next episode to watch as a big card, then the
   others as rows. Tapping one opens the player on that episode. */
export function Series() {
  const seen = watched();
  const done = EPISODES.filter((e) => seen.has(e.id)).length;
  const next = EPISODES.find((e) => !seen.has(e.id)) || EPISODES[0];
  const rest = EPISODES.filter((e) => e !== next);
  return (
    <section className="ob-sec" aria-labelledby="seriesTitle">
      <div className="ob-sec-h">
        <div>
          <h2 id="seriesTitle">The ALKÉ Network series</h2>
          <div className="ob-sermeta">
            <span className="bars" aria-hidden="true">
              {EPISODES.map((e) => (
                <i key={e.id} className={seen.has(e.id) ? "on" : undefined} />
              ))}
            </span>
            <span>
              {done} OF {EPISODES.length} WATCHED
            </span>
          </div>
        </div>
        <Link to="/episodes">See all</Link>
      </div>
      {next ? (
        <Link to={`/episodes?ep=${next.n}`} className="ob-next" aria-label={`${done < EPISODES.length ? "Up next" : "Watch again"}: episode ${next.n}, ${next.title}, ${mmss(next.secs)}`}>
          <span className="pic">
            <img src={next.poster} alt="" loading="lazy" width="640" height="360" />
            <span className="tag">{done < EPISODES.length ? "UP NEXT" : "WATCH AGAIN"}</span>
            <span className="play" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24">
                <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
              </svg>
            </span>
            <span className="len">{mmss(next.secs)}</span>
          </span>
          <span className="meta">
            <small>EPISODE {next.n}</small>
            <b>{next.title}</b>
          </span>
        </Link>
      ) : null}
      {rest.length ? (
        <ul className="ob-eps">
          {rest.map((e) => (
            <li key={e.id}>
              <Link to={`/episodes?ep=${e.n}`} aria-label={`Episode ${e.n}: ${e.title}, ${mmss(e.secs)}${seen.has(e.id) ? ", watched" : ""}`}>
                <span className="n" aria-hidden="true">
                  <img src={e.poster} alt="" loading="lazy" />
                  <b>{String(e.n).padStart(2, "0")}</b>
                </span>
                <span className="tx">
                  <small>
                    EPISODE {e.n} · {mmss(e.secs)}
                  </small>
                  <b>{e.title}</b>
                </span>
                {seen.has(e.id) ? (
                  <span className="ok" aria-hidden="true">
                    <Ico.Check />
                  </span>
                ) : (
                  <span className="go" aria-hidden="true">
                    <Ico.Play size={12} />
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
