// NBAEdgeSignals — grouped, reconciled edge read
// ============================================================================
// The old version dumped every signal into one flat list, so spread advice
// ("lay POR -3.5") sat next to moneyline advice ("take WAS +121") and read as a
// contradiction — even though those are DIFFERENT BETS. And when two signals
// fought over the SAME bet (archetype says POR ML is value, chalk-trap says fade
// POR), it showed both chips yelling instead of resolving.
//
// This version reconciles the signals into ONE verdict per market
// (SPREAD / MONEYLINE / TOTAL). The core rule: when the signals for a market
// DISAGREE, that's not two things to show — it's LOW CONFIDENCE, so the verdict
// is PASS. A contradiction is the absence of an edge, not an edge.
//
// Exports:
//   reconcileVerdicts(game) -> { spread, ml, total }   (pure, testable)
//   VerdictBar({ game })     -> compact 1-row summary for the collapsed card
//   NBAEdgeSignals({ game }) -> full grouped detail for the expanded card

const SIGNAL_COLORS = {
  STRONG: "#22c55e",
  MODERATE: "#f59e0b",
  WEAK: "#6b7280",
  CAUTION: "#ef4444",
};

const LABEL_COLORS = {
  "PAPER TIGER": "#ef4444",
  "BACKDOOR RISK": "#f59e0b",
  "DEFENSE-BACKED": "#22c55e",
  "CHALK TRAP": "#ef4444",
  "HOME DOG VALUE": "#22c55e",
  "SPREAD BACKED": "#22c55e",
  "LIVE DOG VALUE": "#22c55e",
};

// Verdict pill styling. LEAN = play it, PASS = no edge / models split, FADE = the
// read is against the favorite (take the dog's points).
const VERDICT_STYLE = {
  LEAN: { color: "#22c55e", bg: "rgba(34,197,94,0.12)", bd: "rgba(34,197,94,0.4)" },
  FADE: { color: "#f59e0b", bg: "rgba(245,158,11,0.12)", bd: "rgba(245,158,11,0.4)" },
  PASS: { color: "#6b7280", bg: "rgba(107,114,128,0.12)", bd: "rgba(107,114,128,0.35)" },
};

// ── helpers ─────────────────────────────────────────────────────────────────
function num(x) {
  if (x == null) return null;
  const n = parseFloat(String(x).replace(/[^0-9.\-+]/g, ""));
  return isNaN(n) ? null : n;
}

function otherTeam(game, team) {
  const home = game?.home?.team, away = game?.away?.team;
  if (team === home) return away;
  if (team === away) return home;
  return null;
}

function spreadPickText(game, team) {
  const home = game?.home?.team;
  const sh = num(game?.spread_home != null ? game.spread_home : game?.spread);
  if (sh == null || !team) return team || null;
  const line = team === home ? sh : -sh;
  return `${team} ${line > 0 ? "+" : ""}${line}`;
}

function mlPickText(game, team) {
  const home = game?.home?.team;
  // Opening price first: ml_home / ml_away get overwritten with in-game odds, which
  // turned a pregame read into nonsense like "LAC +1620" once the game tipped.
  const ml = team === home
    ? (game?.opening_ml_home ?? game?.ml_home)
    : (game?.opening_ml_away ?? game?.ml_away);
  const n = ml != null ? parseInt(ml) : null;
  return n != null ? `${team} ${n > 0 ? "+" : ""}${n}` : team || null;
}

// Which betting market does a raw signal speak to?
function betOf(sig) {
  const t = sig?.type || "";
  if (t === "CHALK_TRAP" || t === "HOME_DOG_VALUE") return "ml";
  if (t === "SPREAD_VALUE" || t === "SPREAD_TRAP" || t === "SPREAD_TRUSTED") return "spread";
  const d = (sig?.detail || "").toLowerCase();
  if (d.includes("moneyline") || d.includes("road favorite") || d.includes("home dog")) return "ml";
  if (d.includes("total") || d.includes("over/under") || d.includes(" pace")) return "total";
  return "context"; // net rating, injuries, tank-tier, etc. — supporting context
}

// ── the reconciler ───────────────────────────────────────────────────────────
export function reconcileVerdicts(game) {
  const edge = game?.edge || {};
  const signals = Array.isArray(edge.signals) ? edge.signals : [];
  const lean = edge.lean || null;

  const byBet = { spread: [], ml: [], total: [], context: [] };
  signals.forEach((s) => { if (s) byBet[betOf(s)].push(s); });

  // ---- SPREAD ----
  let spread;
  const spreadValue = byBet.spread.find((s) => s.type === "SPREAD_VALUE");   // green, "lay it / take points"
  const spreadFade = byBet.spread.find((s) => s.type === "SPREAD_TRAP");     // red, fade the fav
  if (spreadValue) {
    spread = { verdict: "LEAN", pick: spreadPickText(game, spreadValue.favors), favors: spreadValue.favors };
  } else if (spreadFade) {
    spread = { verdict: "FADE", pick: spreadPickText(game, spreadFade.favors), favors: spreadFade.favors };
  } else {
    spread = { verdict: "PASS", pick: null, soft: !!lean }; // model may lean but no priced spread edge
  }
  // INFO means the model is NOT making a play (suppressed lean, gutted roster,
  // or it slid to INFO since open). Never show a green pick on those games: the
  // verdict is PASS and the value stays visible as a note.
  const isInfo = edge.confidence === "INFO" || game?.open_confidence === "INFO";
  if (isInfo && spread.verdict !== "PASS") {
    spread = { verdict: "PASS", pick: null, infoOnly: true, note: spread.pick };
  }
  // The model leans one side and the spread signal says the other: that's a split,
  // not a pick. Same rule in python/otj_verdicts.py (Discord), keep them in step.
  else if (spread.verdict !== "PASS" && lean && spread.favors && spread.favors !== lean) {
    spread = { verdict: "PASS", pick: null, conflict: true, note: spread.pick };
  }
  spread.reasons = byBet.spread;
  spread.context = byBet.context;

  // ---- MONEYLINE (the contradiction killer) ----
  const mlFavors = [];
  const su = edge.su_ml;
  if (su && su.su_pick) {
    const tag = su.ml_value || su.tag;
    if (tag === "VALUE") mlFavors.push({ team: su.su_pick, why: su.note || "archetype value" });
    // TRAP means "skip this favorite's ML", NOT "bet the dog". It can veto a pick
    // on that favorite (split -> PASS) but never creates one on the other side.
    else if (tag === "TRAP") {
      const other = otherTeam(game, su.su_pick);
      if (other) mlFavors.push({ team: other, vetoOnly: true, why: su.note || "archetype says the favorite is overpriced" });
    }
    // BALLAST / SOLID / COINFLIP -> no ML lean
  }
  byBet.ml.forEach((s) => { if (s.favors) mlFavors.push({ team: s.favors, why: s.detail }); });

  const mlSides = [...new Set(mlFavors.map((m) => m.team).filter(Boolean))];
  let ml;
  if (mlSides.length === 0 || mlFavors.every((m) => m.vetoOnly)) {
    ml = { verdict: "PASS", pick: null };
  } else if (mlSides.length === 1) {
    ml = { verdict: "LEAN", pick: mlPickText(game, mlSides[0]), favors: mlSides[0] };
  } else {
    ml = { verdict: "PASS", pick: null, conflict: true, sides: mlSides }; // models split -> no edge
  }
  // Same INFO rule as the spread: no play means no green pick.
  if (isInfo && ml.verdict !== "PASS") {
    ml = { verdict: "PASS", pick: null, infoOnly: true, note: ml.pick };
  }
  ml.reasons = byBet.ml;

  // ---- TOTAL ----
  const ou = edge.ou_lean || game?.narrative?.ou_lean || game?.narrative_ou_lean || null;
  const total = ou
    ? { verdict: "LEAN", pick: ou, reasons: byBet.total }
    : { verdict: "PASS", pick: null, reasons: byBet.total };

  return { spread, ml, total };
}

// ── compact bar for the collapsed card header ────────────────────────────────
export function VerdictBar({ game }) {
  const v = reconcileVerdicts(game);
  const markets = [
    { key: "SPREAD", r: v.spread },
    { key: "ML", r: v.ml },
    { key: "TOTAL", r: v.total },
  ];
  return (
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
      {markets.map(({ key, r }) => {
        const st = VERDICT_STYLE[r.verdict] || VERDICT_STYLE.PASS;
        return (
          <span key={key} style={{
            display: "inline-flex", alignItems: "center", gap: 5,
            fontSize: 11, fontWeight: 700, padding: "3px 9px", borderRadius: 7,
            background: st.bg, border: `1px solid ${st.bd}`, color: st.color,
            fontFamily: "ui-monospace,'JetBrains Mono',monospace", letterSpacing: ".02em",
            whiteSpace: "nowrap",
          }}>
            <span style={{ opacity: 0.7, fontSize: 9 }}>{key}</span>
            {r.verdict === "PASS" ? "PASS" : (r.pick || r.verdict)}
          </span>
        );
      })}
    </div>
  );
}

// ── one reason line ──────────────────────────────────────────────────────────
function stripLabel(detail, label) {
  if (!label || !detail) return detail;
  const prefix = `${label} — `;
  return detail.startsWith(prefix) ? detail.slice(prefix.length) : detail;
}

function ReasonRow({ s }) {
  const labelColor = s.label ? (LABEL_COLORS[s.label] || "#6b7280") : null;
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: "4px 0" }}>
      <span style={{
        fontSize: 9, padding: "2px 6px", borderRadius: 3,
        background: `${SIGNAL_COLORS[s.strength] || "#6b7280"}15`,
        color: SIGNAL_COLORS[s.strength] || "#6b7280",
        fontWeight: 700, minWidth: 54, textAlign: "center", marginTop: 1, flexShrink: 0,
      }}>{s.strength}</span>
      <span style={{ fontSize: 11, color: "#94a3b8", flex: 1, lineHeight: 1.5 }}>
        {labelColor && (
          <span style={{
            display: "inline-block", fontSize: 9, fontWeight: 800, letterSpacing: 0.3,
            padding: "2px 6px", borderRadius: 3, marginRight: 6, verticalAlign: "baseline",
            background: `${labelColor}1f`, color: labelColor, border: `1px solid ${labelColor}55`,
          }}>{s.label}</span>
        )}
        {stripLabel(s.detail, s.label)}
      </span>
    </div>
  );
}

// ── one market block ─────────────────────────────────────────────────────────
function MarketBlock({ title, r, passLine, context }) {
  const st = VERDICT_STYLE[r.verdict] || VERDICT_STYLE.PASS;
  const reasons = (r.reasons || []).concat(context || []);
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 2 }}>
        <span style={{ fontSize: 10, fontWeight: 700, color: "#6b7280", letterSpacing: ".06em", minWidth: 74 }}>{title}</span>
        <span style={{
          fontSize: 10, fontWeight: 800, padding: "2px 8px", borderRadius: 5,
          background: st.bg, border: `1px solid ${st.bd}`, color: st.color,
          fontFamily: "ui-monospace,'JetBrains Mono',monospace",
        }}>{r.verdict}</span>
        {r.pick && r.verdict !== "PASS" && (
          <span style={{ fontSize: 12, fontWeight: 700, color: "#f1f5f9" }}>{r.pick}</span>
        )}
      </div>
      {r.verdict === "PASS" && passLine && (
        <div style={{ fontSize: 11, color: "#6b7280", fontStyle: "italic", margin: "0 0 2px 82px" }}>{passLine}</div>
      )}
      <div style={{ paddingLeft: 82 }}>
        {reasons.map((s, i) => <ReasonRow key={i} s={s} />)}
      </div>
    </div>
  );
}

// ── the grouped detail, for the expanded card ────────────────────────────────
export function NBAEdgeSignals({ game }) {
  const v = reconcileVerdicts(game);

  const mlPass = v.ml.infoOnly
    ? `Signals point to ${v.ml.note}, but the model rates this game INFO, so it's not a play.`
    : v.ml.conflict
    ? `Models split — ${v.ml.sides?.join(" vs ")} — so no confident ML edge.`
    : "No priced moneyline edge.";

  return (
    <div style={{ marginTop: 8 }}>
      <MarketBlock
        title="🏀 SPREAD"
        r={v.spread}
        context={v.spread.context}
        passLine={v.spread.conflict ? `Model leans ${game?.edge?.lean}, but the spread signal says ${v.spread.note}. They disagree, so it's not a play.` : v.spread.infoOnly ? `Signals point to ${v.spread.note}, but the model rates this game INFO, so it's not a play.` : v.spread.soft ? "Model leans a side but the number is fair — no spread value." : "No spread edge at this number."}
      />
      <MarketBlock title="💰 MONEYLINE" r={v.ml} passLine={mlPass} />
      <MarketBlock title="📊 TOTAL" r={v.total} passLine="No total lean." />
    </div>
  );
}

export default NBAEdgeSignals;
