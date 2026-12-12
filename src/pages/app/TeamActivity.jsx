import { useCallback, useEffect, useState } from "react";
import { AREAS, STATUSES, label, myTeamRole, teamLog } from "../../lib/team";
import { Button, Field, Notice } from "../../ui/ob";
import { AppPage, Ico, Section, SubBar } from "../../ui/shell";

/* The ALKÉ team's activity log (Settings → ALKÉ team → Team activity).
   Core team and leads log what they did; the repos' AIs log code milestones
   into the same log, and Kedo reads it for his community emails. Entries
   stay team-only until a lead or admin makes them public. The server
   (functions/team.js) checks every rule. */

const EMPTY = { area: "team", project: "alke-team", status: "done", title: "", summary: "", public: false };
const PROJECTS = [
  ["alke-team", "ALKÉ team"],
  ["foundation", "Foundation"],
  ["council", "Council"],
  ["alke-app", "ALKÉ app"],
  ["kedo", "Kedo"],
  ["nuru", "Nuru"],
  ["jollofswap", "JollofSwap"],
  ["alkeshop", "AlkeShop"],
  ["alkebuleum-org", "alkebuleum.org"],
  ["alke-network-site", "alke.network"],
];
const day = (iso) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

function EntryForm({ start, canPublish, busy, onSave, onCancel, saveLabel }) {
  const [f, setF] = useState(start);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const projects = PROJECTS.some(([k]) => k === f.project) ? PROJECTS : [...PROJECTS, [f.project, f.project]];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <Field id="ta-area" label="Area">
          <div className="ob-input">
            <select id="ta-area" className="ob-select" value={f.area} onChange={set("area")}>
              {AREAS.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </Field>
        <Field id="ta-status" label="Status">
          <div className="ob-input">
            <select id="ta-status" className="ob-select" value={f.status} onChange={set("status")}>
              {STATUSES.map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </Field>
      </div>
      <Field id="ta-project" label="Project">
        <div className="ob-input">
          <select id="ta-project" className="ob-select" value={f.project} onChange={set("project")}>
            {projects.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </Field>
      <Field id="ta-title" label="What happened" help={`${f.title.length}/120 · one plain line`}>
        <div className="ob-input">
          <input id="ta-title" maxLength={120} placeholder="e.g. First community call in Lagos" value={f.title} onChange={set("title")} />
        </div>
      </Field>
      <Field id="ta-summary" label="A few words more" help={`${f.summary.length}/600 · what changed, for a member of the community. No names, emails, amounts or prices.`}>
        <div className="ob-input area">
          <textarea id="ta-summary" rows={3} maxLength={600} value={f.summary} onChange={set("summary")} />
        </div>
      </Field>
      {canPublish ? (
        <label className="ob-check">
          <input type="checkbox" checked={!!f.public} onChange={set("public")} />
          <span className="box" aria-hidden="true">
            <Ico.Check size={14} />
          </span>
          <span>Public: Kedo may share this with the community</span>
        </label>
      ) : (
        <p className="ob-small" style={{ margin: 0 }}>
          It stays team-only until a lead makes it public.
        </p>
      )}
      <div style={{ display: "flex", gap: 8 }}>
        <Button busy={busy} disabled={!f.title.trim() || !f.summary.trim()} onClick={() => onSave({ ...f, title: f.title.trim(), summary: f.summary.trim() })}>
          {saveLabel}
        </Button>
        {onCancel ? (
          <Button kind="secondary" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function TeamMembers() {
  const [list, setList] = useState(undefined);
  const [id, setId] = useState("");
  const [role, setRole] = useState("core");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    teamLog
      .members()
      .then((r) => setList(r.members || []))
      .catch((e) => setError(e?.message || "Couldn't load the team."));
  }, []);
  useEffect(load, [load]);
  const save = async (memberId, r) => {
    setBusy(true);
    setError(null);
    try {
      await teamLog.setMember(memberId, r);
      setId("");
      load();
    } catch (e) {
      setError(e?.message || "Couldn't save.");
    }
    setBusy(false);
  };
  return (
    <Section title="The team">
      {error ? <Notice kind="error">{error}</Notice> : null}
      {(list || []).map((m) => (
        <div key={m.id} className="ob-card" style={{ padding: 12, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <div>
            <b>{m.name || m.id}</b>
            <div className="ob-small mono">
              {m.id} · {m.role === "lead" ? "Lead" : "Core team"}
              {m.lastLoggedAt ? ` · last logged ${day(m.lastLoggedAt)}` : " · nothing logged yet"}
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <Button size="sm" kind="secondary" disabled={busy} onClick={() => save(m.id, m.role === "lead" ? "core" : "lead")}>
              {m.role === "lead" ? "Make core" : "Make lead"}
            </Button>
            <Button size="sm" kind="secondary" disabled={busy} onClick={() => save(m.id, null)}>
              Remove
            </Button>
          </div>
        </div>
      ))}
      {list && !list.length ? <p className="ob-small">No one on the team yet.</p> : null}
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: 8, alignItems: "end" }}>
        <Field id="tm-id" label="Add by Nuru ID">
          <div className="ob-input">
            <input id="tm-id" className="mono" placeholder="N… or AA…" value={id} onChange={(e) => setId(e.target.value.trim())} />
          </div>
        </Field>
        <div className="ob-input">
          <select aria-label="Role" className="ob-select" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="core">Core team</option>
            <option value="lead">Lead</option>
          </select>
        </div>
        <Button size="sm" busy={busy} disabled={!id} onClick={() => save(id, role)}>
          Add
        </Button>
      </div>
    </Section>
  );
}

export default function TeamActivity() {
  const [me, setMe] = useState(undefined);
  const [entries, setEntries] = useState(undefined);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(null);
  const [editing, setEditing] = useState(null);
  const [formKey, setFormKey] = useState(0);

  const load = useCallback(() => {
    teamLog
      .list(14)
      .then((r) => setEntries(r.entries || []))
      .catch((e) => {
        setError(e?.message || "Couldn't load the log.");
        setEntries([]);
      });
  }, []);
  useEffect(() => {
    myTeamRole().then((r) => {
      setMe(r);
      if (r) load();
    });
  }, [load]);

  const run = async (key, fn, ok) => {
    setBusy(key);
    setError(null);
    setDone(null);
    try {
      await fn();
      if (ok) setDone(ok);
      load();
      return true;
    } catch (e) {
      setError(e?.message || "Something went wrong.");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const bar = <SubBar title="Team activity" back="/settings" />;
  if (me === undefined) {
    return (
      <AppPage tab="profile" bar={bar}>
        <p className="ob-small center">Loading…</p>
      </AppPage>
    );
  }
  if (!me) {
    return (
      <AppPage tab="profile" bar={bar}>
        <Notice>This page is for the ALKÉ team.</Notice>
      </AppPage>
    );
  }

  return (
    <AppPage tab="profile" bar={bar}>
      <p className="ob-small" style={{ margin: 0 }}>
        What the team did, in one place with the code milestones. Kedo reads it, and shares only what a lead makes public.
      </p>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {done ? <Notice kind="success">{done}</Notice> : null}

      <Section title="Log an activity">
        <div className="ob-card" style={{ padding: 16 }}>
          <EntryForm
            key={formKey}
            start={EMPTY}
            canPublish={me.canPublish}
            busy={busy === "add"}
            saveLabel="Add to the log"
            onSave={async (f) => {
              if (await run("add", () => teamLog.add(f), "Added to the log.")) setFormKey((k) => k + 1);
            }}
          />
        </div>
      </Section>

      <Section title="Last two weeks">
        {entries === undefined ? <p className="ob-small center">Loading…</p> : null}
        {entries && !entries.length ? <p className="ob-small">Nothing logged yet.</p> : null}
        {(entries || []).map((e) => (
          <div key={e.id} className="ob-card" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
            {editing === e.id ? (
              <EntryForm
                start={{ area: e.area, project: e.project, status: e.status, title: e.title, summary: e.summary, public: e.public }}
                canPublish={me.canPublish}
                busy={busy === `edit:${e.id}`}
                saveLabel="Save"
                onCancel={() => setEditing(null)}
                onSave={async (f) => {
                  if (await run(`edit:${e.id}`, () => teamLog.edit(e.id, f), "Saved.")) setEditing(null);
                }}
              />
            ) : (
              <>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                  <span className="ob-pill">{label(AREAS, e.area)}</span>
                  <span className="ob-pill">{label(STATUSES, e.status)}</span>
                  <span className={`ob-pill ${e.public ? "gold" : "dashed"}`}>{e.public ? "Public" : "Team only"}</span>
                  <span className="ob-small" style={{ marginLeft: "auto" }}>
                    {day(e.at)}
                  </span>
                </div>
                <b>{e.title}</b>
                <p className="ob-small" style={{ margin: 0 }}>
                  {e.summary}
                </p>
                <div className="ob-small mono">
                  {e.project} · {e.mine ? "you" : e.byName || (e.by?.startsWith("team:") ? "team" : e.by)}
                </div>
                {e.editable || me.canPublish ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {me.canPublish ? (
                      <Button size="sm" kind={e.public ? "secondary" : "primary"} busy={busy === `pub:${e.id}`} onClick={() => run(`pub:${e.id}`, () => teamLog.publish(e.id, !e.public), e.public ? "Now team only." : "Now public.")}>
                        {e.public ? "Make team only" : "Make public"}
                      </Button>
                    ) : null}
                    {e.editable ? (
                      <>
                        <Button size="sm" kind="secondary" onClick={() => setEditing(e.id)}>
                          Edit
                        </Button>
                        <Button size="sm" kind="secondary" busy={busy === `rm:${e.id}`} onClick={() => window.confirm("Remove this entry from the log?") && run(`rm:${e.id}`, () => teamLog.remove(e.id), "Removed.")}>
                          Remove
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        ))}
      </Section>

      {me.role === "admin" ? <TeamMembers /> : null}
    </AppPage>
  );
}
