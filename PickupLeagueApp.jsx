import { useState, useEffect, useCallback, useMemo } from "react";
import { Calendar, Shuffle, ClipboardList, BarChart3, Lock, Plus, X, Check, Minus, ChevronDown, ChevronUp } from "lucide-react";

const START_RATING = 1000;
const K_FACTOR = 24;
const DEFAULT_PASSCODE = "0000";
const POLL_MS = 6000;

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const ROLES = ["Guard", "Wing", "Big", "Unassigned"];
const ROLE_ABBR = { Guard: "G", Wing: "W", Big: "B", Unassigned: "—" };

function newPlayer(name, role) {
  return {
    id: uid(),
    name,
    role: role && ROLES.includes(role) ? role : "Unassigned",
    rating: START_RATING,
    wins: 0,
    losses: 0,
    gamesPlayed: 0,
    totalPts: 0,
    totalReb: 0,
    totalAst: 0,
    totalFga: 0,
    statGames: 0,
  };
}

function generateTeams(players) {
  // Expects players already annotated with effectiveRating (recent-form-adjusted)
  // and inferredRole (manual tag, or a guess from recent stat mix) by computeEffectiveRoster.
  const jittered = players.map((p) => ({
    ...p,
    jRating: p.effectiveRating + (Math.random() - 0.5) * Math.max(p.effectiveRating * 0.1, 30),
  }));
  jittered.sort((a, b) => b.jRating - a.jRating);

  const a = [];
  const b = [];
  const roleCountA = {};
  const roleCountB = {};
  let ratingA = 0;
  let ratingB = 0;

  jittered.forEach((p) => {
    const role = p.inferredRole || "Unassigned";
    const countA = roleCountA[role] || 0;
    const countB = roleCountB[role] || 0;
    let toA;
    if (countA < countB) toA = true;
    else if (countB < countA) toA = false;
    else toA = ratingA <= ratingB;

    if (toA) {
      a.push(p.id);
      roleCountA[role] = countA + 1;
      ratingA += p.effectiveRating;
    } else {
      b.push(p.id);
      roleCountB[role] = countB + 1;
      ratingB += p.effectiveRating;
    }
  });

  return { a, b };
}

const RECENT_DAYS = 90;

function getRecentMatches(runs) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - RECENT_DAYS);
  return runs
    .flatMap((r) => r.matches.map((m) => ({ ...m, runDate: r.date })))
    .filter((m) => new Date(m.completedAt) >= cutoff);
}

function computeEffectiveRoster(players, recentMatches) {
  return players.map((p) => {
    let wins = 0,
      losses = 0,
      played = 0,
      pts = 0,
      reb = 0,
      ast = 0,
      statGames = 0;
    recentMatches.forEach((m) => {
      const onA = m.teams.a.includes(p.id);
      const onB = m.teams.b.includes(p.id);
      if (!onA && !onB) return;
      played++;
      if (m.score.a !== m.score.b) {
        const aWon = m.score.a > m.score.b;
        if ((onA && aWon) || (onB && !aWon)) wins++;
        else losses++;
      }
      const s = m.playerStats?.[p.id];
      if (m.mode === "stats" && s) {
        pts += s.pts || 0;
        reb += s.reb || 0;
        ast += s.ast || 0;
        statGames++;
      }
    });

    let effectiveRating = p.rating;
    if (played >= 3) {
      const recentWinPct = wins / played;
      const adj = Math.max(-80, Math.min(80, (recentWinPct - 0.5) * 160));
      effectiveRating = p.rating + adj;
    }

    let inferredRole = p.role && p.role !== "Unassigned" ? p.role : null;
    if (!inferredRole && statGames >= 2) {
      const rpg = reb / statGames;
      const apg = ast / statGames;
      const ppg = pts / statGames;
      const top = Math.max(rpg, apg, ppg);
      if (top > 0 && top === rpg) inferredRole = "Big";
      else if (top > 0 && top === apg) inferredRole = "Guard";
      else if (top > 0) inferredRole = "Wing";
    }
    if (!inferredRole) inferredRole = "Unassigned";

    return {
      ...p,
      effectiveRating: Math.round(effectiveRating),
      inferredRole,
      recentGames: played,
      recentPpg: statGames ? pts / statGames : null,
    };
  });
}

function computeMoneyline(avgA, avgB) {
  const rawProbA = 1 / (1 + Math.pow(10, (avgB - avgA) / 400));
  const probA = Math.min(0.95, Math.max(0.05, rawProbA));
  const format = (p) => {
    if (p >= 0.5) return `-${Math.round((p / (1 - p)) * 100)}`;
    return `+${Math.round(((1 - p) / p) * 100)}`;
  };
  const diff = Math.abs(probA - 0.5);
  let label = "Even matchup";
  if (diff > 0.15) label = "Lopsided — best available split";
  else if (diff > 0.03) label = "Slight favorite";
  return { a: format(probA), b: format(1 - probA), label, close: diff <= 0.03 };
}

function updateRatingsAfterMatch(roster, teamAIds, teamBIds, aScore, bScore) {
  const teamA = roster.filter((p) => teamAIds.includes(p.id));
  const teamB = roster.filter((p) => teamBIds.includes(p.id));
  const avgA = teamA.reduce((s, p) => s + p.rating, 0) / (teamA.length || 1);
  const avgB = teamB.reduce((s, p) => s + p.rating, 0) / (teamB.length || 1);
  const expA = 1 / (1 + Math.pow(10, (avgB - avgA) / 400));
  const expB = 1 - expA;
  const tie = aScore === bScore;
  const aWon = aScore > bScore;
  const actualA = tie ? 0.5 : aWon ? 1 : 0;
  const actualB = tie ? 0.5 : aWon ? 0 : 1;
  const deltaA = Math.round(K_FACTOR * (actualA - expA));
  const deltaB = Math.round(K_FACTOR * (actualB - expB));
  return roster.map((p) => {
    if (teamAIds.includes(p.id)) {
      return {
        ...p,
        rating: p.rating + deltaA,
        wins: p.wins + (tie ? 0 : aWon ? 1 : 0),
        losses: p.losses + (tie ? 0 : aWon ? 0 : 1),
        gamesPlayed: p.gamesPlayed + 1,
      };
    }
    if (teamBIds.includes(p.id)) {
      return {
        ...p,
        rating: p.rating + deltaB,
        wins: p.wins + (tie ? 0 : aWon ? 0 : 1),
        losses: p.losses + (tie ? 0 : aWon ? 1 : 0),
        gamesPlayed: p.gamesPlayed + 1,
      };
    }
    return p;
  });
}

function applyStats(roster, playerStats) {
  return roster.map((p) => {
    const s = playerStats[p.id];
    if (!s) return p;
    return {
      ...p,
      totalPts: p.totalPts + (Number(s.pts) || 0),
      totalReb: p.totalReb + (Number(s.reb) || 0),
      totalAst: p.totalAst + (Number(s.ast) || 0),
      totalFga: p.totalFga + (Number(s.fga) || 0),
      statGames: p.statGames + 1,
    };
  });
}

// --- Data layer: Vercel KV via API routes (server holds the credentials) ---

async function apiGet(key, fallback) {
  try {
    const res = await fetch(`/api/kv?key=${encodeURIComponent(key)}`);
    if (!res.ok) return fallback;
    const data = await res.json();
    return data.value ?? fallback;
  } catch (e) {
    console.error("apiGet failed", key, e);
    return fallback;
  }
}

async function apiSet(key, value) {
  try {
    await fetch(`/api/kv?key=${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value }),
    });
  } catch (e) {
    console.error("apiSet failed", key, e);
  }
}

function getOrCreateDeviceId() {
  if (typeof window === "undefined") return null;
  let id = window.localStorage.getItem("pl_device_id");
  if (!id) {
    id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : uid();
    window.localStorage.setItem("pl_device_id", id);
  }
  return id;
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

function initials(name) {
  return name.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();
}

const styles = `
@import url('https://fonts.googleapis.com/css2?family=Oswald:wght@400;500;600;700&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap');

.pl-root {
  --bg: #ede3cd;
  --surface: #faf6ec;
  --surface-2: #f0e8d5;
  --border: #d9cba8;
  --navy: #1d2c4e;
  --navy-2: #2c4270;
  --babyblue: #a9cdeb;
  --babyblue-deep: #3e77a6;
  --text: #1d2c4e;
  --text-dim: #857b66;
  --green: #2f7a4f;
  --red: #b23a2e;
  --gold: #c98a2c;
  background: var(--bg);
  color: var(--text);
  font-family: 'Inter', sans-serif;
  min-height: 640px;
  width: 100%;
  border-radius: 8px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  max-width: 480px;
  margin: 0 auto;
  border: 1px solid var(--border);
  position: relative;
  box-shadow: 0 8px 30px rgba(29,44,78,0.12);
}
.pl-root * { box-sizing: border-box; }
.pl-display { font-family: 'Oswald', sans-serif; text-transform: uppercase; letter-spacing: 0.02em; }
.pl-mono { font-family: 'JetBrains Mono', monospace; }

.pl-header {
  padding: 18px 20px 14px;
  border-bottom: 2px solid var(--navy);
  background: var(--surface);
}
.pl-header h1 { font-size: 20px; font-weight: 700; margin: 0; letter-spacing: 0.04em; }

.pl-body { flex: 1; overflow-y: auto; padding: 16px; padding-bottom: 84px; }

.pl-nav {
  position: absolute;
  bottom: 0; left: 0; right: 0;
  display: flex;
  border-top: 1px solid var(--border);
  background: var(--surface);
}
.pl-nav button {
  flex: 1;
  background: none;
  border: none;
  color: var(--text-dim);
  padding: 9px 2px 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  cursor: pointer;
  font-family: 'Inter', sans-serif;
}
.pl-nav button.active { color: var(--navy); }
.pl-nav button.active svg { color: var(--babyblue-deep); }

.pl-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 16px;
  margin-bottom: 14px;
}
.pl-eyebrow {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-dim);
  margin: 0 0 6px;
}
.pl-btn {
  background: var(--navy);
  color: #fff;
  border: none;
  border-radius: 4px;
  padding: 10px 16px;
  font-weight: 600;
  font-size: 13px;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-family: 'Inter', sans-serif;
}
.pl-btn:disabled { background: var(--surface-2); color: var(--text-dim); cursor: not-allowed; }
.pl-btn-blue { background: var(--babyblue); color: var(--navy); }
.pl-btn-ghost {
  background: transparent;
  color: var(--navy);
  border: 1px solid var(--navy);
  border-radius: 4px;
  padding: 10px 16px;
  font-weight: 600;
  font-size: 13px;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: 'Inter', sans-serif;
}
.pl-input {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 4px;
  color: var(--text);
  padding: 9px 10px;
  font-size: 14px;
  font-family: 'Inter', sans-serif;
  width: 100%;
}
.pl-input:focus { outline: none; border-color: var(--navy); }
.pl-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 20px;
  padding: 6px 12px 6px 6px;
  font-size: 13px;
  cursor: pointer;
  margin: 0 6px 6px 0;
}
.pl-chip.on { background: var(--babyblue); border-color: var(--babyblue-deep); color: var(--navy); }
.pl-avatar {
  width: 24px; height: 24px; border-radius: 50%;
  background: var(--surface); display: flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 700; flex-shrink: 0; color: var(--navy);
}
.pl-team-col h4 { font-size: 12px; letter-spacing: 0.06em; margin: 0 0 8px; color: var(--text-dim); text-transform: uppercase; }
.pl-team-player {
  display: flex; align-items: center; gap: 8px; padding: 6px 0;
  font-size: 13px; border-bottom: 1px solid var(--border);
}
.pl-team-player:last-child { border-bottom: none; }
.pl-rating-tag { margin-left: auto; font-size: 11px; color: var(--text-dim); }
.pl-role-tag {
  font-size: 10px; font-weight: 700; color: var(--babyblue-deep);
  background: var(--surface-2); border: 1px solid var(--border);
  border-radius: 3px; padding: 1px 5px; margin-left: auto;
}
.pl-team-player .pl-rating-tag { margin-left: 8px; }
.pl-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.pl-table-wrap { overflow-x: auto; }
.pl-table th {
  text-align: left; font-size: 9.5px; letter-spacing: 0.05em; text-transform: uppercase;
  color: var(--text-dim); padding: 0 6px 8px; font-weight: 600; white-space: nowrap;
}
.pl-table td { padding: 8px 6px; border-top: 1px solid var(--border); white-space: nowrap; }
.pl-table tr:first-child td { border-top: none; }
.pl-rank-badge {
  width: 20px; height: 20px; border-radius: 50%; display: inline-flex;
  align-items: center; justify-content: center; font-size: 11px; font-weight: 700; background: var(--surface-2);
}
.pl-rank-badge.gold { background: var(--gold); color: #fff; }
.pl-switch-row { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; color: var(--text-dim); margin: 10px 0; }
.pl-switch { width: 34px; height: 19px; border-radius: 20px; background: var(--surface-2); border: 1px solid var(--border); position: relative; flex-shrink: 0; }
.pl-switch.on { background: var(--babyblue-deep); border-color: var(--babyblue-deep); }
.pl-switch .dot { width: 13px; height: 13px; border-radius: 50%; background: var(--text-dim); position: absolute; top: 2px; left: 2px; transition: left 0.15s; }
.pl-switch.on .dot { left: 17px; background: #fff; }
.pl-empty { text-align: center; padding: 30px 10px; color: var(--text-dim); font-size: 13px; }
.pl-badge-win { color: var(--green); font-size: 11px; font-weight: 700; }
.pl-badge-loss { color: var(--red); font-size: 11px; font-weight: 700; }
.pl-stepper { display: inline-flex; align-items: center; gap: 4px; }
.pl-stepper button {
  width: 20px; height: 20px; border-radius: 3px; border: 1px solid var(--border);
  background: var(--surface-2); color: var(--navy); display: flex; align-items: center; justify-content: center;
  cursor: pointer; padding: 0;
}
.pl-stepper span { width: 18px; text-align: center; font-size: 12px; }
.pl-filter-row { display: flex; gap: 6px; margin-bottom: 12px; }
.pl-filter-btn {
  flex: 1; background: var(--surface-2); border: 1px solid var(--border); border-radius: 4px;
  padding: 8px 4px; font-size: 11.5px; font-weight: 600; color: var(--text-dim); cursor: pointer;
  text-transform: uppercase; letter-spacing: 0.02em; font-family: 'Inter', sans-serif;
}
.pl-filter-btn.active { background: var(--navy); color: #fff; border-color: var(--navy); }
.pl-vote-row { display: flex; gap: 8px; }
.pl-vote-btn {
  flex: 1; background: var(--surface-2); border: 1px solid var(--border); border-radius: 4px;
  padding: 12px 8px; cursor: pointer; text-align: center; font-family: 'Inter', sans-serif;
}
.pl-vote-btn .n { display: block; font-size: 20px; font-weight: 700; font-family: 'JetBrains Mono', monospace; color: var(--navy); }
.pl-vote-btn .l { display: block; font-size: 11px; color: var(--text-dim); margin-top: 2px; }
.pl-vote-btn.lead { background: var(--babyblue); border-color: var(--babyblue-deep); }
`;

const emptyRun = (date) => ({
  id: uid(),
  date,
  status: "upcoming",
  rsvps: [],
  teams: null,
  matches: [],
});

export default function PickupLeagueApp() {
  const [deviceId, setDeviceId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [roster, setRoster] = useState([]);
  const [runs, setRuns] = useState([]);
  const [leagueName, setLeagueName] = useState("PICKUP LEAGUE");
  const [passcode, setPasscode] = useState(DEFAULT_PASSCODE);
  const [tab, setTab] = useState("run");
  const [voteTally, setVoteTally] = useState({ shuffle: 0, series: 0 });
  const [myVote, setMyVote] = useState(null);

  useEffect(() => {
    setDeviceId(getOrCreateDeviceId());
  }, []);

  const currentRun = runs.find((r) => r.status === "upcoming");

  const refreshCore = useCallback(async () => {
    const [r, g, s] = await Promise.all([
      apiGet("roster", []),
      apiGet("runs", []),
      apiGet("settings", { leagueName: "PICKUP LEAGUE", passcode: DEFAULT_PASSCODE }),
    ]);
    setRoster(r || []);
    setRuns(g || []);
    setLeagueName((s && s.leagueName) || "PICKUP LEAGUE");
    setPasscode((s && s.passcode) || DEFAULT_PASSCODE);
  }, []);

  useEffect(() => {
    (async () => {
      await refreshCore();
      setLoading(false);
    })();
  }, [refreshCore]);

  // Poll so RSVPs / scores / votes made on other people's phones show up here too.
  useEffect(() => {
    const interval = setInterval(refreshCore, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshCore();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", refreshCore);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", refreshCore);
    };
  }, [refreshCore]);

  const refreshVotes = useCallback(async () => {
    if (!currentRun || !deviceId) return;
    try {
      const res = await fetch(`/api/vote?runId=${currentRun.id}&deviceId=${deviceId}`);
      const data = await res.json();
      setVoteTally({ shuffle: data.shuffle || 0, series: data.series || 0 });
      setMyVote(data.myVote || null);
    } catch (e) {
      console.error("vote fetch failed", e);
    }
  }, [currentRun?.id, deviceId]);

  useEffect(() => {
    refreshVotes();
    const interval = setInterval(refreshVotes, POLL_MS);
    return () => clearInterval(interval);
  }, [refreshVotes]);

  const castVote = async (choice) => {
    if (!currentRun || !deviceId || myVote) return;
    try {
      const res = await fetch("/api/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: currentRun.id, deviceId, choice }),
      });
      const data = await res.json();
      setVoteTally({ shuffle: data.shuffle || 0, series: data.series || 0 });
      setMyVote(data.myVote || null);
    } catch (e) {
      console.error("vote failed", e);
    }
  };

  const saveRoster = useCallback(async (next) => {
    setRoster(next);
    await apiSet("roster", next);
  }, []);

  const saveRuns = useCallback(async (next) => {
    setRuns(next);
    await apiSet("runs", next);
  }, []);

  const saveSettings = useCallback(async (nextName, nextCode) => {
    setLeagueName(nextName);
    setPasscode(nextCode);
    await apiSet("settings", { leagueName: nextName, passcode: nextCode });
  }, []);

  const addPlayerToRoster = async (name, alsoRsvpRunId, role) => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const p = newPlayer(trimmed, role);
    const nextRoster = [...roster, p];
    await saveRoster(nextRoster);
    if (alsoRsvpRunId) {
      const nextRuns = runs.map((r) => (r.id === alsoRsvpRunId ? { ...r, rsvps: [...r.rsvps, p.id] } : r));
      await saveRuns(nextRuns);
    }
    return p;
  };

  const setPlayerRole = async (playerId, role) => {
    await saveRoster(roster.map((p) => (p.id === playerId ? { ...p, role } : p)));
  };

  const removePlayer = async (playerId) => {
    const p = roster.find((pl) => pl.id === playerId);
    if (!p || p.gamesPlayed > 0) return;
    await saveRoster(roster.filter((pl) => pl.id !== playerId));
  };

  if (loading) {
    return (
      <div className="pl-root" style={{ alignItems: "center", justifyContent: "center", minHeight: 400 }}>
        <style>{styles}</style>
        <div style={{ color: "#857b66", fontFamily: "Inter, sans-serif", fontSize: 13 }}>Loading league…</div>
      </div>
    );
  }

  return (
    <div className="pl-root">
      <style>{styles}</style>
      <div className="pl-header">
        <h1 className="pl-display">{leagueName}</h1>
      </div>

      <div className="pl-body">
        {tab === "run" && (
          <NextRunTab
            currentRun={currentRun}
            roster={roster}
            runs={runs}
            saveRuns={saveRuns}
            addPlayerToRoster={addPlayerToRoster}
            voteTally={voteTally}
            myVote={myVote}
            castVote={castVote}
          />
        )}
        {tab === "teams" && (
          <TeamsTab currentRun={currentRun} roster={roster} runs={runs} saveRuns={saveRuns} voteTally={voteTally} />
        )}
        {tab === "score" && (
          <ScoretableTab
            currentRun={currentRun}
            roster={roster}
            runs={runs}
            saveRuns={saveRuns}
            saveRoster={saveRoster}
            voteTally={voteTally}
          />
        )}
        {tab === "stats" && <StatsTab roster={roster} runs={runs} />}
        {tab === "admin" && (
          <AdminTab
            passcode={passcode}
            leagueName={leagueName}
            saveSettings={saveSettings}
            runs={runs}
            saveRuns={saveRuns}
            roster={roster}
            saveRoster={saveRoster}
            setPlayerRole={setPlayerRole}
            removePlayer={removePlayer}
          />
        )}
      </div>

      <div className="pl-nav">
        <button className={tab === "run" ? "active" : ""} onClick={() => setTab("run")}>
          <Calendar size={17} /> Next run
        </button>
        <button className={tab === "teams" ? "active" : ""} onClick={() => setTab("teams")}>
          <Shuffle size={17} /> Teams
        </button>
        <button className={tab === "score" ? "active" : ""} onClick={() => setTab("score")}>
          <ClipboardList size={17} /> Scoretable
        </button>
        <button className={tab === "stats" ? "active" : ""} onClick={() => setTab("stats")}>
          <BarChart3 size={17} /> Stats
        </button>
        <button className={tab === "admin" ? "active" : ""} onClick={() => setTab("admin")}>
          <Lock size={17} /> Admin
        </button>
      </div>
    </div>
  );
}

function NextRunTab({ currentRun, roster, runs, saveRuns, addPlayerToRoster, voteTally, myVote, castVote }) {
  const [showAdd, setShowAdd] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [roleInput, setRoleInput] = useState("Unassigned");

  if (!currentRun) {
    return <div className="pl-empty">No run scheduled yet. Ask an admin to schedule the next run.</div>;
  }

  const rsvpPlayers = roster.filter((p) => currentRun.rsvps.includes(p.id));
  const totalVotes = voteTally.shuffle + voteTally.series;

  const toggleRsvp = async (playerId) => {
    const next = runs.map((r) => {
      if (r.id !== currentRun.id) return r;
      const has = r.rsvps.includes(playerId);
      return { ...r, rsvps: has ? r.rsvps.filter((id) => id !== playerId) : [...r.rsvps, playerId] };
    });
    await saveRuns(next);
  };

  return (
    <>
      <div className="pl-card">
        <p className="pl-eyebrow">{formatDate(currentRun.date)}</p>
        <p className="pl-eyebrow" style={{ marginTop: 12 }}>In ({rsvpPlayers.length})</p>
        <div style={{ display: "flex", flexWrap: "wrap" }}>
          {roster.map((p) => {
            const on = currentRun.rsvps.includes(p.id);
            return (
              <div key={p.id} className={`pl-chip ${on ? "on" : ""}`} onClick={() => toggleRsvp(p.id)}>
                <span className="pl-avatar">{initials(p.name)}</span>
                {p.name}
                {on && <Check size={13} />}
              </div>
            );
          })}
          <div className="pl-chip" onClick={() => setShowAdd((v) => !v)} style={{ borderStyle: "dashed" }}>
            <Plus size={13} /> Add player
          </div>
        </div>
        {showAdd && (
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input
              className="pl-input"
              placeholder="Player name"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === "Enter" && nameInput.trim()) {
                  await addPlayerToRoster(nameInput, currentRun.id, roleInput);
                  setNameInput("");
                }
              }}
              autoFocus
              style={{ flex: 2 }}
            />
            <select className="pl-input" style={{ flex: 1 }} value={roleInput} onChange={(e) => setRoleInput(e.target.value)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <button
              className="pl-btn"
              onClick={async () => {
                if (!nameInput.trim()) return;
                await addPlayerToRoster(nameInput, currentRun.id, roleInput);
                setNameInput("");
              }}
            >
              Add
            </button>
          </div>
        )}
      </div>

      <div className="pl-card">
        <p className="pl-eyebrow">How should we play?</p>
        <div className="pl-vote-row">
          <div
            className={`pl-vote-btn ${totalVotes > 0 && voteTally.shuffle >= voteTally.series ? "lead" : ""}`}
            style={{ opacity: myVote && myVote !== "shuffle" ? 0.55 : 1, cursor: myVote ? "default" : "pointer" }}
            onClick={() => castVote("shuffle")}
          >
            <span className="n pl-mono">{voteTally.shuffle}</span>
            <span className="l">Shuffle teams each game</span>
          </div>
          <div
            className={`pl-vote-btn ${totalVotes > 0 && voteTally.series > voteTally.shuffle ? "lead" : ""}`}
            style={{ opacity: myVote && myVote !== "series" ? 0.55 : 1, cursor: myVote ? "default" : "pointer" }}
            onClick={() => castVote("series")}
          >
            <span className="n pl-mono">{voteTally.series}</span>
            <span className="l">Series — same teams</span>
          </div>
        </div>
        <p style={{ fontSize: 11.5, color: "var(--text-dim)", marginTop: 8 }}>
          {myVote ? `You voted: ${myVote === "shuffle" ? "Shuffle" : "Series"}` : "Tap one to cast your vote — one per device."}
        </p>
      </div>
    </>
  );
}

function roleMix(players) {
  const counts = { Guard: 0, Wing: 0, Big: 0 };
  players.forEach((p) => {
    const r = p.role && p.role !== "Unassigned" ? p.role : p.inferredRole;
    if (counts[r] !== undefined) counts[r]++;
  });
  return `${counts.Guard}G · ${counts.Wing}W · ${counts.Big}B`;
}

function TeamsTab({ currentRun, roster, runs, saveRuns, voteTally }) {
  if (!currentRun) {
    return <div className="pl-empty">No run scheduled yet.</div>;
  }

  const recentMatches = getRecentMatches(runs);
  const effectiveRoster = computeEffectiveRoster(roster, recentMatches);
  const effById = Object.fromEntries(effectiveRoster.map((p) => [p.id, p]));

  const rsvpPlayers = effectiveRoster.filter((p) => currentRun.rsvps.includes(p.id));
  const teamA = currentRun.teams ? currentRun.teams.a.map((id) => effById[id]).filter(Boolean) : [];
  const teamB = currentRun.teams ? currentRun.teams.b.map((id) => effById[id]).filter(Boolean) : [];
  const avgA = teamA.length ? Math.round(teamA.reduce((s, p) => s + p.effectiveRating, 0) / teamA.length) : 0;
  const avgB = teamB.length ? Math.round(teamB.reduce((s, p) => s + p.effectiveRating, 0) / teamB.length) : 0;
  const moneyline = teamA.length && teamB.length ? computeMoneyline(avgA, avgB) : null;
  const formatLabel = voteTally.series > voteTally.shuffle ? "Series" : "Shuffle";

  const smartShuffle = async () => {
    const teams = generateTeams(rsvpPlayers);
    await saveRuns(runs.map((r) => (r.id === currentRun.id ? { ...r, teams } : r)));
  };

  const renderPlayer = (p) => {
    const manualRole = p.role && p.role !== "Unassigned";
    const roleLabel = manualRole ? ROLE_ABBR[p.role] : `~${ROLE_ABBR[p.inferredRole]}`;
    const formDelta = p.effectiveRating - p.rating;
    return (
      <div key={p.id} className="pl-team-player">
        <span className="pl-avatar">{initials(p.name)}</span>
        {p.name}
        <span className="pl-role-tag" title={manualRole ? "Set position" : "Inferred from recent stats"}>{roleLabel}</span>
        <span className="pl-rating-tag pl-mono">
          {p.rating}
          {formDelta >= 15 && <span style={{ color: "var(--green)" }}> ▲</span>}
          {formDelta <= -15 && <span style={{ color: "var(--red)" }}> ▼</span>}
        </span>
      </div>
    );
  };

  return (
    <div className="pl-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <p className="pl-eyebrow" style={{ margin: 0 }}>
          Matchup <span style={{ color: "var(--babyblue-deep)" }}>· {formatLabel}</span>
        </p>
        <button className="pl-btn-ghost" onClick={smartShuffle} disabled={rsvpPlayers.length < 2}>
          <Shuffle size={14} /> Smart shuffle
        </button>
      </div>

      {rsvpPlayers.length < 2 && (
        <p style={{ fontSize: 13, color: "var(--text-dim)", marginTop: 10 }}>
          Need at least 2 players RSVP'd on the Next Run tab first.
        </p>
      )}

      {currentRun.teams && (
        <>
          <div style={{ display: "flex", gap: 16, marginTop: 14 }}>
            <div className="pl-team-col" style={{ flex: 1 }}>
              <h4>Team A · avg {avgA} · {roleMix(teamA)}</h4>
              {teamA.map(renderPlayer)}
            </div>
            <div className="pl-team-col" style={{ flex: 1 }}>
              <h4>Team B · avg {avgB} · {roleMix(teamB)}</h4>
              {teamB.map(renderPlayer)}
            </div>
          </div>

          {moneyline && (
            <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
              <p className="pl-eyebrow" style={{ margin: 0 }}>Moneyline</p>
              {moneyline.close ? (
                <p style={{ fontSize: 13, color: "var(--text-dim)", marginTop: 6 }}>Evenly matched — pick 'em.</p>
              ) : (
                <div style={{ display: "flex", gap: 16, marginTop: 8 }}>
                  <div style={{ flex: 1, textAlign: "center" }}>
                    <div className="pl-mono" style={{ fontSize: 22, fontWeight: 700, color: moneyline.a.startsWith("-") ? "var(--babyblue-deep)" : "var(--text)" }}>
                      {moneyline.a}
                    </div>
                    <div style={{ fontSize: 10.5, color: "var(--text-dim)" }}>Team A{moneyline.a.startsWith("-") ? " · favored" : ""}</div>
                  </div>
                  <div style={{ flex: 1, textAlign: "center" }}>
                    <div className="pl-mono" style={{ fontSize: 22, fontWeight: 700, color: moneyline.b.startsWith("-") ? "var(--babyblue-deep)" : "var(--text)" }}>
                      {moneyline.b}
                    </div>
                    <div style={{ fontSize: 10.5, color: "var(--text-dim)" }}>Team B{moneyline.b.startsWith("-") ? " · favored" : ""}</div>
                  </div>
                </div>
              )}
              <p style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 8 }}>
                {moneyline.label} — based on rating plus recent form, this is the most balanced split available.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Stepper({ value, onChange }) {
  return (
    <div className="pl-stepper">
      <button onClick={() => onChange(Math.max(0, value - 1))} aria-label="decrease">
        <Minus size={11} />
      </button>
      <span className="pl-mono">{value}</span>
      <button onClick={() => onChange(value + 1)} aria-label="increase">
        <Plus size={11} />
      </button>
    </div>
  );
}

function ScoretableTab({ currentRun, roster, runs, saveRuns, saveRoster, voteTally }) {
  const [mode, setMode] = useState("stats");
  const [liveStats, setLiveStats] = useState({});
  const [expanded, setExpanded] = useState(false);

  if (!currentRun) return <div className="pl-empty">No run scheduled yet.</div>;
  if (!currentRun.teams) {
    return <div className="pl-empty">Generate teams on the Teams tab before recording a match.</div>;
  }

  const teamA = roster.filter((p) => currentRun.teams.a.includes(p.id));
  const teamB = roster.filter((p) => currentRun.teams.b.includes(p.id));
  const allPlayers = [...teamA, ...teamB];

  const statFor = (id, key) => liveStats[id]?.[key] ?? 0;
  const setStat = (id, key, val) => {
    setLiveStats((prev) => ({ ...prev, [id]: { ...prev[id], [key]: val } }));
  };

  const teamScoreFromStats = (players) => players.reduce((sum, p) => sum + statFor(p.id, "pts"), 0);
  const scoreA = teamScoreFromStats(teamA);
  const scoreB = teamScoreFromStats(teamB);

  const saveMatch = async (winnerSide) => {
    let a = scoreA;
    let b = scoreB;
    let playerStats = {};
    if (mode === "stats") {
      allPlayers.forEach((p) => {
        playerStats[p.id] = {
          pts: statFor(p.id, "pts"),
          reb: statFor(p.id, "reb"),
          ast: statFor(p.id, "ast"),
          fga: statFor(p.id, "fga"),
        };
      });
    } else {
      a = winnerSide === "a" ? 1 : 0;
      b = winnerSide === "b" ? 1 : 0;
    }

    let nextRoster = updateRatingsAfterMatch(roster, currentRun.teams.a, currentRun.teams.b, a, b);
    if (mode === "stats") nextRoster = applyStats(nextRoster, playerStats);

    const match = {
      id: uid(),
      teams: currentRun.teams,
      mode,
      score: { a, b },
      playerStats,
      completedAt: new Date().toISOString(),
    };

    const nextRuns = runs.map((r) => (r.id === currentRun.id ? { ...r, matches: [...r.matches, match] } : r));

    await saveRoster(nextRoster);
    await saveRuns(nextRuns);
    setLiveStats({});
  };

  const reshuffleForNextMatch = async () => {
    if (voteTally.shuffle > voteTally.series) {
      const recentMatches = getRecentMatches(runs);
      const rsvpPlayers = computeEffectiveRoster(
        roster.filter((p) => currentRun.rsvps.includes(p.id)),
        recentMatches
      );
      const teams = generateTeams(rsvpPlayers);
      await saveRuns(runs.map((r) => (r.id === currentRun.id ? { ...r, teams } : r)));
    }
  };

  return (
    <>
      <div className="pl-card">
        <div className="pl-switch-row" onClick={() => setMode(mode === "stats" ? "simple" : "stats")} style={{ marginTop: 0 }}>
          <div className={`pl-switch ${mode === "stats" ? "on" : ""}`}>
            <div className="dot" />
          </div>
          {mode === "stats" ? "Live stat tracking" : "Quick result only"}
        </div>

        {mode === "stats" ? (
          <>
            <div style={{ display: "flex", justifyContent: "center", gap: 18, margin: "10px 0", fontSize: 32, fontWeight: 700 }} className="pl-mono">
              <span>{scoreA}</span>
              <span style={{ fontSize: 12, color: "var(--text-dim)", alignSelf: "center" }}>VS</span>
              <span>{scoreB}</span>
            </div>
            <div className="pl-table-wrap">
              <table className="pl-table">
                <thead>
                  <tr>
                    <th>Player</th>
                    <th>Pts</th>
                    <th>Reb</th>
                    <th>Ast</th>
                    <th>FGA</th>
                  </tr>
                </thead>
                <tbody>
                  {allPlayers.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td><Stepper value={statFor(p.id, "pts")} onChange={(v) => setStat(p.id, "pts", v)} /></td>
                      <td><Stepper value={statFor(p.id, "reb")} onChange={(v) => setStat(p.id, "reb", v)} /></td>
                      <td><Stepper value={statFor(p.id, "ast")} onChange={(v) => setStat(p.id, "ast", v)} /></td>
                      <td><Stepper value={statFor(p.id, "fga")} onChange={(v) => setStat(p.id, "fga", v)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              className="pl-btn"
              style={{ marginTop: 14, width: "100%" }}
              disabled={scoreA === scoreB}
              onClick={() => saveMatch(scoreA > scoreB ? "a" : "b")}
            >
              Save match
            </button>
          </>
        ) : (
          <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
            <button className="pl-btn pl-btn-blue" style={{ flex: 1 }} onClick={() => saveMatch("a")}>Team A won</button>
            <button className="pl-btn pl-btn-blue" style={{ flex: 1 }} onClick={() => saveMatch("b")}>Team B won</button>
          </div>
        )}
      </div>

      {currentRun.matches.length > 0 && (
        <div className="pl-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }} onClick={() => setExpanded((v) => !v)}>
            <p className="pl-eyebrow" style={{ margin: 0 }}>This run · {currentRun.matches.length} match{currentRun.matches.length === 1 ? "" : "es"}</p>
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </div>
          {expanded && (
            <div style={{ marginTop: 10 }}>
              {currentRun.matches.map((m, i) => (
                <div key={m.id} style={{ fontSize: 13, padding: "6px 0", borderTop: i > 0 ? "1px solid var(--border)" : "none", display: "flex", justifyContent: "space-between" }}>
                  <span>Match {i + 1}</span>
                  <span className="pl-mono">{m.score.a} – {m.score.b}</span>
                </div>
              ))}
            </div>
          )}
          <button className="pl-btn-ghost" style={{ marginTop: 10, width: "100%", justifyContent: "center" }} onClick={reshuffleForNextMatch}>
            <Shuffle size={14} /> Start next match
          </button>
        </div>
      )}
    </>
  );
}

function StatsTab({ roster, runs }) {
  const [windowKey, setWindowKey] = useState("last");

  const allMatches = useMemo(
    () => runs.flatMap((r) => r.matches.map((m) => ({ ...m, runDate: r.date }))),
    [runs]
  );

  const filteredMatches = useMemo(() => {
    if (allMatches.length === 0) return [];
    if (windowKey === "last") {
      const latestDate = allMatches.reduce((max, m) => (m.runDate > max ? m.runDate : max), allMatches[0].runDate);
      return allMatches.filter((m) => m.runDate === latestDate);
    }
    const days = windowKey === "1m" ? 30 : 90;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    return allMatches.filter((m) => new Date(m.completedAt) >= cutoff);
  }, [allMatches, windowKey]);

  const rows = useMemo(() => {
    return roster
      .map((p) => {
        let wins = 0,
          losses = 0,
          pts = 0,
          reb = 0,
          ast = 0,
          statMatches = 0,
          played = 0;
        filteredMatches.forEach((m) => {
          const onA = m.teams.a.includes(p.id);
          const onB = m.teams.b.includes(p.id);
          if (!onA && !onB) return;
          played++;
          if (m.score.a !== m.score.b) {
            const aWon = m.score.a > m.score.b;
            if ((onA && aWon) || (onB && !aWon)) wins++;
            else losses++;
          }
          const s = m.playerStats?.[p.id];
          if (m.mode === "stats" && s) {
            pts += s.pts || 0;
            reb += s.reb || 0;
            ast += s.ast || 0;
            statMatches++;
          }
        });
        return { ...p, wWin: wins, wLoss: losses, wPlayed: played, ppg: statMatches ? pts / statMatches : null, rpg: statMatches ? reb / statMatches : null, apg: statMatches ? ast / statMatches : null };
      })
      .filter((p) => p.wPlayed > 0 || windowKey === "last")
      .sort((a, b) => b.rating - a.rating);
  }, [roster, filteredMatches, windowKey]);

  return (
    <div className="pl-card">
      <div className="pl-filter-row">
        <button className={`pl-filter-btn ${windowKey === "last" ? "active" : ""}`} onClick={() => setWindowKey("last")}>Last run</button>
        <button className={`pl-filter-btn ${windowKey === "1m" ? "active" : ""}`} onClick={() => setWindowKey("1m")}>1 month</button>
        <button className={`pl-filter-btn ${windowKey === "3m" ? "active" : ""}`} onClick={() => setWindowKey("3m")}>3 months</button>
      </div>

      {rows.length === 0 ? (
        <div className="pl-empty">No matches recorded in this window yet.</div>
      ) : (
        <div className="pl-table-wrap">
          <table className="pl-table">
            <thead>
              <tr>
                <th></th>
                <th>Player</th>
                <th>W-L</th>
                <th className="pl-mono">PPG</th>
                <th className="pl-mono">RPG</th>
                <th className="pl-mono">APG</th>
                <th className="pl-mono">Rating</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <tr key={p.id}>
                  <td><span className={`pl-rank-badge ${i === 0 ? "gold" : ""}`}>{i + 1}</span></td>
                  <td>{p.name}</td>
                  <td>{p.wWin}-{p.wLoss}</td>
                  <td className="pl-mono">{p.ppg !== null ? p.ppg.toFixed(1) : "—"}</td>
                  <td className="pl-mono">{p.rpg !== null ? p.rpg.toFixed(1) : "—"}</td>
                  <td className="pl-mono">{p.apg !== null ? p.apg.toFixed(1) : "—"}</td>
                  <td className="pl-mono">{p.rating}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AdminTab({ passcode, leagueName, saveSettings, runs, saveRuns, roster, saveRoster, setPlayerRole, removePlayer }) {
  const [unlocked, setUnlocked] = useState(false);
  const [entry, setEntry] = useState("");
  const [error, setError] = useState("");
  const [nameDraft, setNameDraft] = useState(leagueName);
  const [codeDraft, setCodeDraft] = useState(passcode);
  const [nextDate, setNextDate] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");

  const unlock = () => {
    if (entry === passcode) {
      setUnlocked(true);
      setError("");
    } else {
      setError("Incorrect passcode.");
    }
  };

  const scheduleNextRun = async () => {
    if (!nextDate) return;
    const closed = runs.map((r) => (r.status === "upcoming" ? { ...r, status: "completed" } : r));
    await saveRuns([...closed, emptyRun(nextDate)]);
    setNextDate("");
  };

  const resetData = async () => {
    if (resetConfirm !== "RESET") return;
    await saveRoster([]);
    await saveRuns([]);
    setResetConfirm("");
  };

  if (!unlocked) {
    return (
      <div className="pl-card">
        <p className="pl-eyebrow">Enter admin passcode</p>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="password"
            className="pl-input"
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && unlock()}
          />
          <button className="pl-btn" onClick={unlock}>Unlock</button>
        </div>
        {error && <p style={{ color: "var(--red)", fontSize: 12, marginTop: 8 }}>{error}</p>}
      </div>
    );
  }

  return (
    <>
      <div className="pl-card">
        <p className="pl-eyebrow">Schedule next run</p>
        <div style={{ display: "flex", gap: 8 }}>
          <input type="date" className="pl-input" value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
          <button className="pl-btn" onClick={scheduleNextRun} disabled={!nextDate}>Schedule</button>
        </div>
        <p style={{ fontSize: 12, color: "var(--text-dim)", marginTop: 8 }}>
          This closes the current run and opens a new one for RSVPs.
        </p>
      </div>

      <div className="pl-card">
        <p className="pl-eyebrow">Roster · positions ({roster.length})</p>
        <p style={{ fontSize: 12, color: "var(--text-dim)", marginBottom: 10 }}>
          Set each player's position so Smart shuffle can keep teams balanced by skill and role.
        </p>
        {roster.length === 0 && <div className="pl-empty">No players yet.</div>}
        {roster.map((p) => (
          <div key={p.id} className="pl-team-player" style={{ padding: "8px 0" }}>
            <span className="pl-avatar">{initials(p.name)}</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13 }}>{p.name}</div>
              <div style={{ fontSize: 10.5, color: "var(--text-dim)" }}>{p.rating} rating · {p.wins}-{p.losses}</div>
            </div>
            <select
              className="pl-input"
              style={{ width: 110 }}
              value={p.role || "Unassigned"}
              onChange={(e) => setPlayerRole(p.id, e.target.value)}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            {p.gamesPlayed === 0 && (
              <button className="pl-btn-ghost" style={{ padding: "6px 8px" }} onClick={() => removePlayer(p.id)} aria-label={`Remove ${p.name}`}>
                <X size={13} />
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="pl-card">
        <p className="pl-eyebrow">League settings</p>
        <label style={{ fontSize: 12, color: "var(--text-dim)" }}>League name</label>
        <input className="pl-input" style={{ margin: "4px 0 10px" }} value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} />
        <label style={{ fontSize: 12, color: "var(--text-dim)" }}>Admin passcode</label>
        <input className="pl-input" style={{ margin: "4px 0 10px" }} value={codeDraft} onChange={(e) => setCodeDraft(e.target.value)} />
        <button className="pl-btn" onClick={() => saveSettings(nameDraft.trim() || "PICKUP LEAGUE", codeDraft.trim() || DEFAULT_PASSCODE)}>
          Save settings
        </button>
      </div>

      <div className="pl-card">
        <p className="pl-eyebrow" style={{ color: "var(--red)" }}>Danger zone</p>
        <p style={{ fontSize: 12, color: "var(--text-dim)" }}>Type RESET to permanently clear all players, runs and stats.</p>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <input className="pl-input" value={resetConfirm} onChange={(e) => setResetConfirm(e.target.value)} placeholder="RESET" />
          <button className="pl-btn" style={{ background: "var(--red)" }} disabled={resetConfirm !== "RESET"} onClick={resetData}>
            <X size={14} /> Reset
          </button>
        </div>
      </div>
    </>
  );
}
