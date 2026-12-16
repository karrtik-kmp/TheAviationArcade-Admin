"use client";

import { MessageBar, MessageBarBody } from "@fluentui/react-components";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { RequirementList } from "@/components/WorkspaceMap";
import { accountHeaders } from "@/lib/account";
import { games, ranks } from "@/lib/catalog";
import { sitePath } from "@/lib/paths";
import { PhotoLinkPanel } from "@/components/PhotoLinkPanel";
import type { AirportList, RunwayItemList } from "@/lib/request/airports";
import { srsAreas } from "@/lib/srs-areas";
import { blockStatusOf, waitText } from "@/lib/store-form";
import type { Reply } from "@/lib/store-view";
import { deskStack, pageHeader, panelHeader } from "@/components/layout";

/**
 * Content databases desk (AD-CNT-02, AD-CNT-06; openapi 0.61.0 planned, API 0.62.0), staff only and read only. The airport
 * codes the games use with their OurAirports names (reference data, names only), and the Runway Identifier layouts as the
 * client's sheet gave them. Answers are not edited here; the one write is linking photos to Runway items. A backend older than 0.62.0 answers 404, shown as a note, not an error.
 */

type Load<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "needs"; text: string } | { state: "error"; text: string };
type Airport = AirportList["airports"][number];
const api = "/api/admin";

async function call(sessionKey: string, path: string): Promise<Reply> {
  try {
    const response = await fetch(sitePath(path), { cache: "no-store", headers: accountHeaders(sessionKey) });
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

function failureText(reply: Reply) {
  if (reply.status === 0) return "The request could not be sent. Check your connection and try again.";
  if (reply.code === "RATE_LIMITED" || reply.status === 429) return waitText(reply.retryAfter);
  if (reply.code === "AIRPORTS_UNAVAILABLE") return "The Content databases desk runs on the game backend, which this server does not use yet.";
  if (reply.code === "BACKEND_UNAVAILABLE" || reply.status === 503) return "The game backend is busy or couldn't be reached. Try again in a moment.";
  return reply.error || "This could not be loaded.";
}

/** One read: a 404 from a backend that predates API 0.62.0 is a note; the account-block replies go to the workspace. */
function useRead<T>(sessionKey: string, path: string, key: string, onBlocked: (status: number) => void, round = 0): Load<T> {
  const [load, setLoad] = useState<Load<T>>({ state: "loading" });
  const generation = useRef(0);
  const blocked = useCallback(
    (reply: Reply) => {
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
      const reply = await call(sessionKey, path);
      if (mine !== generation.current || blocked(reply)) return;
      if (reply.status === 200 && Array.isArray(reply.body[key]))
        setLoad({ state: "ready", data: reply.body as T });
      else if (reply.code === "AIRPORTS_NOT_BUILT") setLoad({ state: "needs", text: reply.error });
      else setLoad({ state: "error", text: failureText(reply) });
    })();
    return () => {
      generation.current += 1;
    };
  }, [sessionKey, path, key, blocked, round]);
  return load;
}

const gameName = (id: string) => games.find((g) => g.backendId === id)?.name ?? id;
const rankName = (id: string) => ranks.find((r) => r.id === id)?.name ?? id;

function Note({ load }: { load: Load<unknown> }) {
  if (load.state === "loading")
    return (
      <div className="admin-empty">
        <b>Loading…</b>
      </div>
    );
  if (load.state === "ready") return null;
  return load.state === "needs" ? (
    <p className="databases-note" role="note">
      {load.text}
    </p>
  ) : (
    <div className="admin-message error" role="alert">
      <MessageBar intent="error">
        <MessageBarBody>{load.text}</MessageBarBody>
      </MessageBar>
    </div>
  );
}

function AirportPanel({ sessionKey, onBlocked }: { sessionKey: string; onBlocked: (status: number) => void }) {
  const uid = useId().replace(/:/g, "");
  const load = useRead<AirportList>(sessionKey, `${api}/airports`, "airports", onBlocked);
  const [search, setSearch] = useState("");
  const [module, setModule] = useState("");
  const airports = useMemo(() => (load.state === "ready" ? load.data.airports : []), [load]);
  const moduleIds = useMemo(() => [...new Set(airports.flatMap((a) => a.modules))].sort(), [airports]);
  const prefix = search.trim().toUpperCase();
  const shown = airports.filter((a) => a.code.toUpperCase().startsWith(prefix) && (!module || a.modules.includes(module)));
  const source = load.state === "ready" ? load.data.source : null;
  return (
    <section className="admin-panel admin-table-wrap" aria-labelledby={`${uid}-heading`} aria-busy={load.state === "loading"}>
      <div className={panelHeader}>
        <div>
          <h2 id={`${uid}-heading`}>Airport database</h2>
          <p>The airport codes the games use, with names from OurAirports (public domain). These are reference names, not client content.</p>
        </div>
      </div>
      <Note load={load} />
      {source && (
        <>
          <p className="databases-note">
            Source: OurAirports <a href={source.url}>airports.csv</a>, <a href={source.license}>licence</a>, snapshot <code>{source.snapshot.slice(0, 7)}</code>.
          </p>
          <div className="databases-filters">
            <label htmlFor={`${uid}-search`}>Code</label>
            <input id={`${uid}-search`} type="search" value={search} placeholder="Starts with…" onChange={(event) => setSearch(event.target.value)} />
            <label htmlFor={`${uid}-module`}>Game</label>
            <select id={`${uid}-module`} value={module} onChange={(event) => setModule(event.target.value)}>
              <option value="">All games</option>
              {moduleIds.map((id) => (
                <option key={id} value={id}>
                  {gameName(id)}
                </option>
              ))}
            </select>
            <span role="status">
              {shown.length} of {airports.length} airports
            </span>
          </div>
          <div className="admin-table-scroll">
            <table className="admin-table" aria-label="Airports in use">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Municipality</th>
                  <th>Country</th>
                  <th>Modules</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((a: Airport) => (
                  <tr key={a.code}>
                    <td data-label="Code">
                      <b>{a.code}</b>
                    </td>
                    <td data-label="Name">{a.name ?? <span className="databases-muted">No name in OurAirports</span>}</td>
                    <td data-label="Municipality">{a.municipality ?? "—"}</td>
                    <td data-label="Country">{a.country ?? "—"}</td>
                    <td data-label="Modules">{a.modules.map(gameName).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function RunwayPanel({ sessionKey, onBlocked }: { sessionKey: string; onBlocked: (status: number) => void }) {
  const uid = useId().replace(/:/g, "");
  const [round, setRound] = useState(0);
  const load = useRead<RunwayItemList>(sessionKey, `${api}/runway/items`, "items", onBlocked, round);
  const items = useMemo(() => (load.state === "ready" ? load.data.items : []), [load]);
  return (
    <section className="admin-panel admin-table-wrap" aria-labelledby={`${uid}-heading`} aria-busy={load.state === "loading"}>
      <div className={panelHeader}>
        <div>
          <h2 id={`${uid}-heading`}>Runway layouts</h2>
          <p>Import and export the client&apos;s Runway sheet in Content sheets. Not dealt to players yet (no deal policy).</p>
        </div>
      </div>
      <p className="databases-note">Rows without a photo file name are skipped on import by ruling, so only layouts with a photo are listed.</p>
      <Note load={load} />
      {load.state === "ready" && (
        <>
          <p className="databases-note" role="status">
            {items.length} {items.length === 1 ? "layout" : "layouts"}
          </p>
          <div className="admin-table-scroll">
            <table className="admin-table" aria-label="Runway layouts">
              <thead>
                <tr>
                  <th>Id</th>
                  <th>Airport</th>
                  <th>State</th>
                  <th>Size</th>
                  <th>Wrong codes</th>
                  <th>Rank</th>
                  <th>Status</th>
                  <th>Photo</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td data-label="Id">{item.id}</td>
                    <td data-label="Airport">
                      <b>{item.data.answer}</b> <small>{item.data.names[item.data.answer] ?? ""}</small>
                    </td>
                    <td data-label="State">{item.data.state || "—"}</td>
                    <td data-label="Size">{item.data.size || "—"}</td>
                    <td data-label="Wrong codes">{item.data.wrong.join(", ")}</td>
                    <td data-label="Rank">{rankName(item.rank)}</td>
                    <td data-label="Status">{item.status === "approved" ? "Approved" : "Retired"}</td>
                    <td data-label="Photo">{item.mediaId ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PhotoLinkPanel module="runway-identifier" items={items} sessionKey={sessionKey} onBlocked={onBlocked} onDone={() => setRound((n) => n + 1)} />
        </>
      )}
    </section>
  );
}

export function ContentDatabasesDesk({ sessionKey, onBlocked }: { sessionKey: string; onBlocked: (status: number) => void }) {
  const area = srsAreas.find((a) => a.id === "content");
  const waiting = area ? { ...area, requirements: area.requirements.filter((r) => r.status !== "built") } : null;
  return (
    <div className={deskStack}>
      <div className={pageHeader}>
        <div>
          <p className="eyebrow">GAME CONTENT</p>
          <h1>Content databases</h1>
          <p>Reference lists behind the games. Answers change only through the client&apos;s sheets; Runway items can take their photos here.</p>
        </div>
      </div>
      <div className="databases-stack">
        <AirportPanel sessionKey={sessionKey} onBlocked={onBlocked} />
        <RunwayPanel sessionKey={sessionKey} onBlocked={onBlocked} />
        {waiting && (
          <section className="admin-panel">
            <div className={panelHeader}>
              <div>
                <h2>Still waiting</h2>
                <p>Parts of this area that wait on the client.</p>
              </div>
            </div>
            <RequirementList area={waiting} />
          </section>
        )}
      </div>
    </div>
  );
}
