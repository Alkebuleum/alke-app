import { useEffect, useRef, useState } from "react";
import { Field, Gold, Onb, Problem, TextBtn } from "../../ui/onb";
import { useAuth } from "../../auth/AuthProvider";
import { addEmailToAccount, sendEmailCode } from "../../lib/signup";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/* Signed in without an email: a wallet person who came in through Nuru's
   hand-off. ALKÉ needs a confirmed email before anyone joins or drills, so
   they add one here: a 6-digit code proves it, then it goes on their own
   sign-in (functions/signup.js addEmail). */
export default function AddEmail() {
  const { user, refresh, signOut } = useAuth();
  const [email, setEmail] = useState(() => user?.email || "");
  const [phase, setPhase] = useState("email"); // "email" | "code"
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null); // { field?, message }
  const [wait, setWait] = useState(0);
  const codeRef = useRef(null);

  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  useEffect(() => {
    if (phase === "code") codeRef.current?.focus();
  }, [phase]);

  const run = async (what, fn) => {
    setBusy(what);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError({ field: e.field, message: e.message });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const send = async (e) => {
    e?.preventDefault?.();
    const v = email.trim();
    if (!EMAIL_RE.test(v)) return setError({ field: "email", message: "Enter your email address, like name@example.com." });
    if (await run("send", () => sendEmailCode(v))) {
      setPhase("code");
      setCode("");
      setWait(45);
    }
  };

  const confirm = async (e) => {
    e?.preventDefault?.();
    const c = code.replace(/\D/g, "");
    if (c.length !== 6) return setError({ field: "code", message: "Enter the 6-digit code from the email." });
    await run("verify", async () => {
      await addEmailToAccount(email, c);
      await refresh();
    });
  };

  const err = (f) => (error && error.field === f ? error.message : null);
  const general = error && !["email", "code"].includes(error.field) ? error.message : null;

  if (phase === "code") {
    return (
      <Onb
        onBack={() => setPhase("email")}
        label="Your email"
        title="Check your email."
        sub={
          <>
            We sent a 6-digit code to <b>{email.trim()}</b>.{" "}
            <button type="button" className="onb-link" onClick={() => setPhase("email")}>
              Change
            </button>
          </>
        }
        onSubmit={confirm}
        footer={
          <>
            <Gold type="submit" busy={busy === "verify"} disabled={!!busy || code.replace(/\D/g, "").length !== 6}>
              Continue
            </Gold>
            <TextBtn onClick={() => send()} disabled={!!busy || wait > 0}>
              {busy === "send" ? "Sending…" : wait ? `Send a new code in ${wait}s` : "Send a new code"}
            </TextBtn>
          </>
        }
      >
        <Field id="ae-code" label="Code" error={err("code")} help="It can take a minute. Check your spam folder too.">
          <span className={err("code") ? "onb-input code bad" : "onb-input code"}>
            <input
              id="ae-code" ref={codeRef} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000"
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} aria-invalid={!!err("code")}
            />
          </span>
        </Field>
        <Problem>{general}</Problem>
      </Onb>
    );
  }

  return (
    <Onb
      onBack={signOut}
      label="Your email"
      title="Add your email."
      sub="ALKÉ needs a confirmed email for every member. We'll send a code to it."
      onSubmit={send}
      footer={
        <>
          <Gold type="submit" busy={busy === "send"} disabled={!!busy}>
            Send my code
          </Gold>
          <TextBtn onClick={signOut}>Use a different account</TextBtn>
        </>
      }
    >
      <Field id="ae-email" label="Email" error={err("email")} help="Use an email you check.">
        <span className={err("email") ? "onb-input bad" : "onb-input"}>
          <input
            id="ae-email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} autoFocus
            placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!err("email")}
          />
        </span>
      </Field>
      <Problem>{general}</Problem>
    </Onb>
  );
}
