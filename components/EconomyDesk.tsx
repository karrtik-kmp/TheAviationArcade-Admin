"use client";

import { Button, MessageBar, MessageBarBody } from "@fluentui/react-components";
import { ArrowClockwise } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { accountHeaders } from "@/lib/account";
import { ranks } from "@/lib/catalog";
import { sitePath } from "@/lib/paths";
import type { EconomySettings } from "@/lib/request/economy";
import { blockStatusOf, waitText } from "@/lib/store-form";
import { pageHeader, headerActions } from "@/components/layout";

/**
 * Economy desk (AD-PRG-01…05, AD-FCP-05, openapi 0.42.0), staff only and read only (OI-09): the numbers come from the game
 * backend's code, so there is nothing to edit here. The Round order is the contract's own description, filled with live values.
 */

const api = "/api/admin/economy";
const n = (value: number) => value.toLocaleString("en-US");

type Result = { status: number; code: string; error: string; retryAfter: string | null; body: Record<string, unknown> };

async function read(sessionKey: string): Promise<Result> {
  try {
    const response = await fetch(sitePath(api), { cache: "no-store", headers: accountHeaders(sessionKey) });
    const parsed: unknown = await response.json().catch(() => ({}));
    const body = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    return {
      status: response.status,
      code: typeof body.code === "string" ? body.code : "",
      error: typeof body.error === "string" ? body.error : "",
      retryAfter: response.headers.get("Retry-After"),
      body,
    };
  } catch {
    return { status: 0, code: "", error: "", retryAfter: null, body: {} };
  }
}

function failureText(reply: Result) {
  if (reply.status === 0) return "The request could not be sent. Check your connection and try again.";
  if (reply.code === "RATE_LIMITED" || reply.status === 429) return waitText(reply.retryAfter);
  if (reply.code === "ECONOMY_UNAVAILABLE") return "The Economy desk runs on the game backend, which this server does not use yet.";
  if (reply.code === "BACKEND_UNAVAILABLE" || reply.status === 503) return "The game backend is busy or couldn't be reached. Try again in a moment.";
  return reply.error || "The economy settings could not be loaded.";
}

function Facts({ items }: { items: [label: string, value: string][] }) {
  return (
    <dl className="store-facts">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function EconomyDesk({ sessionKey, onBlocked }: { sessionKey: string; onBlocked: (status: number) => void }) {
  const uid = useId().replace(/:/g, "");
  const [settings, setSettings] = useState<EconomySettings | null>(null);
  const [load, setLoad] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const generation = useRef(0);

  const blocked = useCallback(
    (reply: Result) => {
      const status = blockStatusOf(reply.status, reply.code);
      if (status === null) return false;
      onBlocked(status);
      return true;
    },
    [onBlocked],
  );

  useEffect(() => {
    const mine = ++generation.current;
    (async () => {
      const reply = await read(sessionKey);
      if (mine !== generation.current || blocked(reply)) return;
      if (reply.status !== 200 || typeof reply.body.scoring !== "object") {
        setError(failureText(reply));
        setLoad("error");
        return;
      }
      setSettings(reply.body as unknown as EconomySettings);
      setLoad("ready");
    })();
    return () => {
      generation.current += 1;
    };
  }, [sessionKey, tick, blocked]);

  const s = settings?.scoring;
  const rankName = (id: string) => ranks.find((r) => r.id === id)?.name ?? id;

  return (
    <div>
      <div className={pageHeader}>
        <div>
          <p className="eyebrow">GAME ECONOMY</p>
          <h1>Progression</h1>
        </div>
      </div>
      <div className={`${pageHeader} store-view-heading`}>
        <p>The economy numbers the game awards by. They come from the game backend&apos;s code and are not editable here.</p>
        <div className={headerActions}>
          <Button
            icon={<ArrowClockwise />}
            disabled={load === "loading"}
            onClick={() => {
              setLoad("loading");
              setError("");
              setTick((t) => t + 1);
            }}
          >
            Reload
          </Button>
        </div>
      </div>

      {load === "error" && (
        <div className="admin-message error" role="alert">
          <MessageBar intent="error">
            <MessageBarBody>{error}</MessageBarBody>
          </MessageBar>
        </div>
      )}
      {load === "loading" && (
        <div className="admin-empty" role="status">
          <b>Loading the economy settings…</b>
        </div>
      )}

      {load === "ready" && settings && s && (
        <>
          <section className="admin-panel" aria-labelledby={`${uid}-scoring`}>
            <div className="admin-panel-header">
              <h2 id={`${uid}-scoring`}>Scoring</h2>
            </div>
            <Facts
              items={[
                ["Perfect Completion (no error, no hint), Status Points and Miles", n(s.perfectCompletionStatusPoints)],
                ["Any other finished Round, Status Points and Miles", n(s.standardCompletionStatusPoints)],
                ["Speed bonus, Status Points and Miles", n(s.speedBonusStatusPoints)],
                ["Streak Miles per Perfect Completion (Miles only)", n(s.streakMilesPerPerfectRound)],
                ["Streak Miles cap per Round", n(s.streakMilesCap)],
                ["First Class Pass multiplier", `×${s.firstClassMultiplier}`],
                ["Pleasure Cruise cap per Round, on Status Points and on Miles each (before First Class)", n(s.pleasureCruiseCapPerRound)],
                ["Perfect Trip bonus, Status Points (once per Trip, before First Class)", n(s.perfectTripBonusStatusPoints)],
                ["Perfect Trip bonus, Miles (once per Trip, before First Class)", n(s.perfectTripBonusMiles)],
              ]}
            />
          </section>

          <section className="admin-panel" aria-labelledby={`${uid}-order`}>
            <div className="admin-panel-header">
              <h2 id={`${uid}-order`}>Order for one Round</h2>
            </div>
            <ol>
              <li>
                Per-Round award: {n(s.perfectCompletionStatusPoints)} for a Perfect Completion or{" "}
                {n(s.standardCompletionStatusPoints)} for any other finished Round, plus {n(s.speedBonusStatusPoints)} when strictly more
                than half the clock is left. Miles are that sum plus the streak Miles, the lower of the streak carried into the Round
                × {n(s.streakMilesPerPerfectRound)} and {n(s.streakMilesCap)} (Miles only, never Status Points). An unfinished Round
                pays nothing.
              </li>
              <li>On a Pleasure Cruise Round, Status Points and Miles are each capped at {n(s.pleasureCruiseCapPerRound)}.</li>
              <li>
                For a First Class Pass holder, each is multiplied by {s.firstClassMultiplier} and rounded half up.
              </li>
            </ol>
          </section>

          <section className="admin-panel admin-table-wrap" aria-labelledby={`${uid}-ranks`}>
            <div className="admin-panel-header">
              <h2 id={`${uid}-ranks`}>Ranks</h2>
            </div>
            <div className="admin-table-scroll">
              <table className="admin-table">
                <caption className="sr-only">Ranks, lowest first, with the lifetime Status Points each needs</caption>
                <thead>
                  <tr>
                    <th scope="col">Rank</th>
                    <th scope="col">Status Points needed</th>
                  </tr>
                </thead>
                <tbody>
                  {settings.ranks.map((r) => (
                    <tr key={r.rank}>
                      <th scope="row">{rankName(r.rank)}</th>
                      <td data-label="Status Points needed">{n(r.minStatusPoints)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="admin-panel" aria-labelledby={`${uid}-hints`}>
            <div className="admin-panel-header">
              <h2 id={`${uid}-hints`}>Hints</h2>
            </div>
            <Facts
              items={[
                ["Starting hints for a new player", n(settings.hints.starterHints)],
                ["Hints one Round may use", n(settings.hints.hintsPerRound)],
                ["Hints in the Miles hint pack", n(settings.hints.milesHintPackHints)],
                ["Miles price of the hint pack", n(settings.hints.milesHintPackPriceMiles)],
              ]}
            />
          </section>

          <section className="admin-panel" aria-labelledby={`${uid}-trips`}>
            <div className="admin-panel-header">
              <h2 id={`${uid}-trips`}>Trips</h2>
            </div>
            <Facts
              items={[
                ["Flights (Rounds) in one Trip", n(settings.trips.flightsPerTrip)],
                ["Trips that earn one hint", n(settings.trips.tripsPerEarnedHint)],
                ["Trips that earn one hint, First Class Pass member", n(settings.trips.tripsPerEarnedHintWithPass)],
                ["Days of play that earn one hint", n(settings.trips.daysPerEarnedHint)],
                ["Hints a First Class Pass member gets each new day", n(settings.trips.memberHintsPerDay)],
              ]}
            />
          </section>

          <section className="admin-panel" aria-labelledby={`${uid}-ads`}>
            <div className="admin-panel-header">
              <h2 id={`${uid}-ads`}>Rewarded videos</h2>
            </div>
            <Facts
              items={[
                ["Hints one rewarded video pays", n(settings.adRewards.hintsPerEvent)],
                ["Most rewarded videos paid per day", n(settings.adRewards.hintsPerDay)],
                ["Most rewarded videos paid in any 24 hours", n(settings.adRewards.maxPer24Hours)],
                [
                  "Last 24 hours: granted / capped / orphan",
                  `${n(settings.adRewardEvents24h.granted)} / ${n(settings.adRewardEvents24h.capped)} / ${n(settings.adRewardEvents24h.orphan)}`,
                ],
              ]}
            />
          </section>

          <section className="admin-panel" aria-labelledby={`${uid}-dealing`}>
            <div className="admin-panel-header">
              <h2 id={`${uid}-dealing`}>Dealing</h2>
            </div>
            <Facts
              items={[
                ["Most Flights of a Trip dealt at the player's own rank", n(settings.dealing.maxFlightsAtOwnRank)],
                ["Airport Spotter: most Flights per airport in a Trip, where possible", n(settings.dealing.maxFlightsPerAirport)],
              ]}
            />
          </section>
        </>
      )}
    </div>
  );
}
