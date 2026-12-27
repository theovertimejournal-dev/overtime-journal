import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

/**
 * useTierRecord — live against-the-spread record per confidence tier.
 *
 * Reads the otj_pick_grades view (each pick graded against its OPENING spread),
 * so the hit rates on the site are always the real ones. Never hardcode a
 * win % in the UI again: the old "~61% ATS" text kept showing while the tier
 * was losing.
 */

export const BREAK_EVEN = 52.4; // win % needed to break even at -110
const PAGE = 1000;              // Supabase returns at most 1000 rows per request

// NBA seasons start in October. Jan-Sep belongs to the season that began last year.
export function seasonStart(now = new Date()) {
  const y = now.getMonth() >= 9 ? now.getFullYear() : now.getFullYear() - 1;
  return `${y}-10-01`;
}

export function tally(rows) {
  const out = {};
  for (const tag of ["SHARP", "LEAN"]) {
    const w = rows.filter((r) => r.confidence === tag && r.ats_open === "W").length;
    const l = rows.filter((r) => r.confidence === tag && r.ats_open === "L").length;
    out[tag] = { w, l, pct: w + l ? (100 * w) / (w + l) : null };
  }
  return out;
}

let cached = null; // one fetch per page load, shared by the legend and the guide

async function load() {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("otj_pick_grades")
      .select("date, matchup, confidence, ats_open")
      .gte("date", seasonStart())
      .in("confidence", ["SHARP", "LEAN"])
      .order("date")
      .order("matchup")
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) return tally(rows);
  }
}

export function useTierRecord() {
  const [record, setRecord] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!cached) cached = load().catch((e) => { cached = null; throw e; });
    cached
      .then((r) => { if (alive) setRecord(r); })
      .catch((e) => console.warn("[useTierRecord]", e.message));
    return () => { alive = false; };
  }, []);
  return record;
}

// "29-36 ATS this season (45%)", or a neutral line when there is nothing to show.
export function tierText(record, tag) {
  const t = record?.[tag];
  if (!t || t.pct == null) return "ATS record unavailable";
  return `${t.w}-${t.l} ATS this season (${Math.round(t.pct)}%)`;
}
