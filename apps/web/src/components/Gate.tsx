import { useEffect, useMemo, useRef, useState } from "react";
import { Lock, ShieldCheck } from "lucide-react";
import { cx } from "@pointking/ui";
import { ApiError, type ShareMeta, fetchMeta, unlockShare } from "../api";
import { PREF_CLIENT_NAME, clientTarget, enterShare } from "../share";
import { preferences, useApp, useT } from "../store";

/** Access-code page shown to clients before they can see the design. */
export function Gate({ shareId }: { shareId: string }) {
  const t = useT();
  const language = useApp((state) => state.language);
  const loading = useApp((state) => state.loading);
  const [meta, setMeta] = useState<ShareMeta | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const notice = useApp((state) => state.gateNotice);
  const [error, setError] = useState<string | null>(() => (notice === "revoked" ? t("gateRevoked") : null));
  const [pin, setPin] = useState("");
  const [name, setName] = useState(() => preferences.get(PREF_CLIENT_NAME) ?? "");
  const [busy, setBusy] = useState(false);
  const pinRef = useRef<HTMLInputElement>(null);

  const describe = (cause: unknown): string => {
    if (!(cause instanceof ApiError)) return t("gateNetwork");
    switch (cause.code) {
      case "wrong_pin":
        return t("gateWrong", { n: Number(cause.extra.remaining ?? 0) });
      case "locked":
        return t("gateLocked", { minutes: Math.max(1, Math.ceil((Number(cause.extra.lockedUntil) - Date.now()) / 60000)) });
      case "frozen":
        return t("gateFrozen");
      case "too_many_attempts":
        return t("gateTooFast", { seconds: Number(cause.extra.retryAfter ?? 60) });
      case "share_expired":
        return t("gateExpired");
      case "share_not_found":
        return t("gateNotFound");
      case "file_not_ready":
        return t("fileNotReady");
      case "network":
        return t("gateNetwork");
      default:
        return t("gateNetwork");
    }
  };

  useEffect(() => {
    let alive = true;
    fetchMeta(clientTarget(shareId))
      .then(async (result) => {
        if (!alive) return;
        setMeta(result);
        if (result.access !== "pin") {
          // Already let in on this browser: go straight to the design.
          await enterShare(shareId, result, result.name ?? name).catch((cause) => setError(describe(cause)));
          return;
        }
        if (result.frozen) setError(t("gateFrozen"));
        else if (result.lockedUntil > Date.now()) {
          setError(t("gateLocked", { minutes: Math.max(1, Math.ceil((result.lockedUntil - Date.now()) / 60000)) }));
        }
        pinRef.current?.focus();
      })
      .catch((cause) => {
        if (!alive) return;
        if (cause instanceof ApiError && (cause.code === "share_expired" || cause.code === "share_not_found")) setFatal(describe(cause));
        else setError(describe(cause));
      });
    return () => {
      alive = false;
    };
    // Load once per share.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareId]);

  const validUntil = useMemo(() => {
    if (!meta?.expiresAt) return null;
    return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(
      meta.expiresAt,
    );
  }, [meta, language]);

  const submit = async () => {
    if (pin.length !== 6 || busy || !meta) return;
    setBusy(true);
    setError(null);
    try {
      const result = await unlockShare(clientTarget(shareId), pin, name.trim());
      preferences.set(PREF_CLIENT_NAME, name.trim());
      await enterShare(shareId, meta, result.name);
    } catch (cause) {
      setError(describe(cause));
      setPin("");
      pinRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate-page">
      <form
        className="gate-card"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <img className="gate-mark" src="./favicon.svg" alt="" />
        {fatal ? (
          <>
            <h1>PointKing</h1>
            <p className="gate-error">{fatal}</p>
          </>
        ) : (
          <>
            <h1>{meta?.title ?? " "}</h1>
            <p className="gate-sub">
              {meta?.inviter ? t("gateInvite", { inviter: meta.inviter }) : t("gateInviteAnon")}
              {validUntil && ` · ${t("gateValidUntil", { date: validUntil })}`}
            </p>
            <label className="gate-label" htmlFor="gate-pin">
              <Lock size={13} />
              {t("gatePin")}
            </label>
            <div className={cx("pin-boxes", error && "has-error")} onClick={() => pinRef.current?.focus()}>
              {Array.from({ length: 6 }, (_, index) => (
                <span key={index} className={cx("pin-box", index === pin.length && "is-current", index === 3 && "gap")}>
                  {pin[index] ?? ""}
                </span>
              ))}
              <input
                ref={pinRef}
                id="gate-pin"
                className="pin-input"
                value={pin}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                aria-label={t("gatePin")}
                onChange={(event) => {
                  setPin(event.target.value.replace(/\D/g, "").slice(0, 6));
                  setError(null);
                }}
              />
            </div>
            <p className={cx("gate-note", error && "gate-error")} role={error ? "alert" : undefined}>
              {error ?? (
                <>
                  <ShieldCheck size={13} /> {t("gateWarn")}
                </>
              )}
            </p>
            <input
              id="gate-name"
              className="gate-name"
              value={name}
              maxLength={30}
              placeholder={t("gateName")}
              aria-label={t("gateName")}
              onChange={(event) => setName(event.target.value)}
            />
            <button type="submit" className="btn primary lg gate-submit" disabled={pin.length !== 6 || busy || loading || !meta}>
              {busy || loading ? t("opening") : t("gateEnter")}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
