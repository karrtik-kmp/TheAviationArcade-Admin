"use client";

import { useEffect, useState } from "react";
import type { AdminPlayerAwards } from "@/lib/request/players";
import { blockStatusOf } from "@/lib/store-form";
import { readFailureText, whenLabel, type Reply } from "@/lib/store-view";
import { panelHeader } from "@/components/layout";

/** One player's Clipper Cards and Field Awards (Backend API 0.47.0): read only. Only the newest read writes. */

type Call = (path: string, method?: string, json?: unknown) => Promise<Reply>;
type State = { kind: "loading" } | { kind: "error"; text: string } | { kind: "ready"; awards: AdminPlayerAwards };

export function PlayerAwards({
  call,
  onBlocked,
  principal,
}: {
  call: Call;
  onBlocked: (status: number) => void;
  principal: string;
}) {
  const [state, setState] = useState<State>({ kind: "loading" });
  useEffect(() => {
    let current = true;
    void call(`/api/admin/players/${encodeURIComponent(principal)}/awards`).then((reply) => {
      if (!current) return;
      const blocked = blockStatusOf(reply.status, reply.code);
      if (blocked !== null) {
        onBlocked(blocked);
        return;
      }
      const body = reply.body as unknown as AdminPlayerAwards;
      if (reply.status === 200 && Array.isArray(body.clipperCards) && Array.isArray(body.fieldAwards?.awards)) {
        setState({ kind: "ready", awards: body });
        return;
      }
      setState({
        kind: "error",
        text:
          reply.code === "PLAYER_NOT_FOUND"
            ? "No player with that id (or the account was deleted)."
            : reply.status === 503
              ? "The awards could not be loaded: the game backend is unavailable, or its award content is not published yet."
              : readFailureText(reply, "The player's awards could not be loaded."),
      });
    });
    return () => {
      current = false;
    };
  }, [call, onBlocked, principal]);

  return (
    <section className="admin-panel" aria-label="Awards" aria-busy={state.kind === "loading"}>
      <div className={panelHeader}>
        <h2>Awards</h2>
      </div>
      {state.kind === "loading" && <p className="store-view-intro">Loading awards…</p>}
      {state.kind === "error" && (
        <p className="store-error" role="alert">
          {state.text}
        </p>
      )}
      {state.kind === "ready" && (
        <>
          <h3 className="store-subs-title">Clipper Cards ({state.awards.clipperCards.length})</h3>
          {state.awards.clipperCards.length ? (
            <ul>
              {state.awards.clipperCards.map((card) => (
                <li key={`${card.module}|${card.key}`}>
                  <b className="store-id">{card.key}</b> ({card.module}): identified {card.timesIdentified}{" "}
                  {card.timesIdentified === 1 ? "time" : "times"}, first {whenLabel(card.firstCollectedAt)}
                  {card.everPerfect ? ", perfect" : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p className="store-view-intro">No Cards collected.</p>
          )}
          <h3 className="store-subs-title">
            Field Awards ({state.awards.fieldAwards.earned} of {state.awards.fieldAwards.total} earned)
          </h3>
          <ul>
            {state.awards.fieldAwards.awards.map((award) => (
              <li key={award.id}>
                <b className="store-id">{award.id}</b>: {award.current} of {award.target}
                {award.earned ? `, earned${award.earnedAt ? ` ${whenLabel(award.earnedAt)}` : ""}` : ""}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
