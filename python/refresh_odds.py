"""
refresh_odds.py
===============
Lightweight odds + injury refresh. Runs every 10 minutes during game hours.
NO Claude API calls — zero narrative generation cost.

What it does:
  1. Pulls fresh odds from BDL for today's games
  2. Pulls fresh injuries from Tank01
  3. Logs a snapshot to odds_history table
  4. Updates live odds on the games table (ml_home, ml_away, spread, total)

What it does NOT do:
  - Generate narratives (Claude API)
  - Rebuild edge scores
  - Touch the slates table

Usage:
  python refresh_odds.py
  python refresh_odds.py --date=2026-03-15
  python refresh_odds.py --closing    # only games about to tip; saves the true close
"""

import sys
import os
import requests
from datetime import datetime, timezone
from pathlib import Path

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

from supabase import create_client, Client

SUPABASE_URL = os.environ.get("SUPABASE_URL", "https://nuemrevwtawatrjsmxbj.supabase.co")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
BDL_KEY      = os.environ.get("BALLDONTLIE_API_KEY", "")
TANK01_KEY   = os.environ.get("TANK01_API_KEY", "")

if not SUPABASE_KEY:
    print("❌ SUPABASE_SERVICE_KEY not set")
    sys.exit(1)

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

BDL_HEADERS   = {"Authorization": BDL_KEY}
TANK01_HEADERS = {
    "x-rapidapi-key": TANK01_KEY,
    "x-rapidapi-host": "tank01-fantasy-stats.p.rapidapi.com"
}

# --closing mode: only touch games tipping within this many minutes.
CLOSING_WINDOW_MIN = int(os.environ.get("OTJ_CLOSING_WINDOW_MIN", "12"))
closing_only = "--closing" in sys.argv[1:]

# ── Args ──────────────────────────────────────────────────────────────────────
game_date = datetime.now().strftime("%Y-%m-%d")
for arg in sys.argv[1:]:
    if arg.startswith("--date="):
        game_date = arg.split("=")[1]

print(f"\n{'=' * 50}")
print(f"  OTJ Lightweight Refresh — {game_date}")
print(f"  {datetime.now().strftime('%I:%M %p ET')}")
print(f"{'=' * 50}\n")

# ── Status guard ──────────────────────────────────────────────────────────────
FINAL_STATUSES = {"final", "completed", "complete", "f", "ft", "game over", "official", "post"}

def game_is_over(status: str) -> bool:
    if not status:
        return False
    s = status.strip().lower()
    if s in FINAL_STATUSES:
        return True
    # Some feeds dump a JSON blob as the status; detect a finished game inside it.
    return ('"displaylong":"final"' in s) or ('"completed":true' in s) or ('"ended":true' in s)

# ── Closing-line freeze helpers ─────────────────────────────────────────────
# A snapshot counts as "pre-game" only until the scheduled tip. While pre-game we
# keep refreshing close_* on the games table; the LAST pre-game write is the true
# closing line, and once the game tips we never touch close_* again. This is what
# stops a live/blowout number (e.g. -21.5) from overwriting the real closing spread.
PREGAME_STATUSES = {
    "", "scheduled", "pre-game", "pregame", "tonight", "warmup",
    "upcoming", "not started", "delayed start", "delayed",
}

def _parse_status_dt(status):
    """BDL's pre-game status is often the ISO tip time; parse it, else None."""
    try:
        return datetime.fromisoformat(str(status).strip().replace("Z", "+00:00"))
    except (ValueError, TypeError):
        return None

def is_pregame(status, now_utc) -> bool:
    """True only while the game has NOT tipped yet — gates the closing-line freeze."""
    if game_is_over(status):
        return False
    s = (status or "").strip().lower()
    if s in PREGAME_STATUSES:
        return True
    tip = _parse_status_dt(status)
    if tip is not None:
        if tip.tzinfo is None:
            tip = tip.replace(tzinfo=timezone.utc)
        return now_utc < tip          # pre-game only until the scheduled tip time
    return False                      # quarter / half / OT / in-progress => started

# ── Step 1: Get today's games from Supabase (already pushed this morning) ─────
print("⏳ Fetching today's slate from Supabase...")
try:
    slate_resp = supabase.table("slates") \
        .select("id, games") \
        .eq("sport", "nba") \
        .eq("date", game_date) \
        .single() \
        .execute()
    slate_id = slate_resp.data["id"]
    games = slate_resp.data.get("games") or []
    print(f"  ✅ Found slate — {len(games)} games  (slate_id: {slate_id})")
except Exception:
    # No slate for today — try yesterday (handles post-midnight runs)
    from datetime import timedelta
    yesterday = (datetime.strptime(game_date, "%Y-%m-%d") - timedelta(days=1)).strftime("%Y-%m-%d")
    print(f"  ⚠ No slate for {game_date} — trying {yesterday} (post-midnight run)")
    try:
        slate_resp = supabase.table("slates") \
            .select("id, games") \
            .eq("sport", "nba") \
            .eq("date", yesterday) \
            .single() \
            .execute()
        slate_id = slate_resp.data["id"]
        games = slate_resp.data.get("games") or []
        game_date = yesterday  # use yesterday's date for odds_history logging too
        print(f"  ✅ Found yesterday's slate — {len(games)} games  (slate_id: {slate_id})")
    except Exception as e:
        print(f"  ❌ No slate found for {game_date} or {yesterday}: {e}")
        sys.exit(0)

if not games:
    print("  ℹ️  No games on slate — nothing to refresh")
    sys.exit(0)

# ── Closing mode: narrow to games about to tip, or stop before any API call ──
def minutes_to_tip(game, now_utc):
    tip = _parse_status_dt(game.get("game_time")) or _parse_status_dt(game.get("status"))
    if tip is None:
        return None
    if tip.tzinfo is None:
        tip = tip.replace(tzinfo=timezone.utc)
    return (tip - now_utc).total_seconds() / 60.0

if closing_only:
    _now = datetime.now(timezone.utc)
    games = [g for g in games
             if (m := minutes_to_tip(g, _now)) is not None and 0 < m <= CLOSING_WINDOW_MIN]
    if not games:
        print(f"  ℹ️  No tips in the next {CLOSING_WINDOW_MIN} min — nothing to close")
        sys.exit(0)
    print(f"  🔒 Saving closing lines for: {[g.get('matchup') for g in games]}")

# ── Step 2: Pull fresh odds from BDL ─────────────────────────────────────────
print("\n⏳ Pulling fresh odds from BDL...")
# BDL caps a page at 100 rows and odds return one row per game per sportsbook, so
# page 1 alone runs out after about 9 games. Follow the cursor to get every game.
odds_data, _cursor = [], None
try:
    for _ in range(20):
        _params = {"dates[]": game_date, "per_page": 100}
        if _cursor:
            _params["cursor"] = _cursor
        resp = requests.get(
            "https://api.balldontlie.io/v2/odds",
            params=_params,
            headers=BDL_HEADERS,
            timeout=20
        )
        resp.raise_for_status()
        _body = resp.json()
        odds_data.extend(_body.get("data") or [])
        _cursor = (_body.get("meta") or {}).get("next_cursor")
        if not _cursor:
            break
    print(f"  ✅ {len(odds_data)} odds rows returned")
except Exception as e:
    # Keep the pages that did arrive rather than dropping the whole refresh.
    print(f"  ⚠ BDL odds fetch failed after {len(odds_data)} rows: {e}")

# Build game_id → matchup map from BDL games endpoint
print("⏳ Building game ID map from BDL...")
game_id_to_matchup = {}
try:
    resp = requests.get(
        "https://api.balldontlie.io/v1/games",
        params={"dates[]": game_date, "per_page": 100},
        headers=BDL_HEADERS,
        timeout=20
    )
    resp.raise_for_status()
    for g in resp.json().get("data", []):
        gid = g["id"]
        away = g["visitor_team"]["abbreviation"]
        home = g["home_team"]["abbreviation"]
        game_id_to_matchup[gid] = f"{away} @ {home}"
    print(f"  ✅ Mapped {len(game_id_to_matchup)} games: {list(game_id_to_matchup.values())}")
except Exception as e:
    print(f"  ⚠ BDL games fetch failed: {e}")

# Build odds map by matchup string using the game_id map
VENDOR_PRIORITY = ["draftkings", "fanduel", "caesars", "betmgm", "bet365", "polymarket"]
odds_by_matchup = {}
for row in odds_data:
    gid    = row.get("game_id")
    vendor = row.get("vendor", "")
    matchup_key = game_id_to_matchup.get(gid)
    if not matchup_key:
        continue
    current_vendor   = odds_by_matchup.get(matchup_key, {}).get("vendor", "")
    current_priority = VENDOR_PRIORITY.index(current_vendor) if current_vendor in VENDOR_PRIORITY else 99
    new_priority     = VENDOR_PRIORITY.index(vendor)         if vendor         in VENDOR_PRIORITY else 99
    if new_priority < current_priority:
        odds_by_matchup[matchup_key] = {
            "vendor":           vendor,
            "spread_home":      row.get("spread_home_value"),
            "spread_away":      row.get("spread_away_value"),
            "spread_home_odds": row.get("spread_home_odds"),
            "spread_away_odds": row.get("spread_away_odds"),
            "total":            row.get("total_value"),
            "ml_home":          row.get("moneyline_home_odds"),
            "ml_away":          row.get("moneyline_away_odds"),
        }
print(f"  Matched odds for: {list(odds_by_matchup.keys())}")

# ── Step 3: Pull fresh injuries from Tank01 ───────────────────────────────────
print("\n⏳ Pulling fresh injuries from Tank01...")
tank01_injuries = {}
try:
    if closing_only:
        raise RuntimeError("skipped in closing mode")
    resp = requests.get(
        "https://tank01-fantasy-stats.p.rapidapi.com/getNBAInjuryList",
        headers=TANK01_HEADERS,
        timeout=20
    )
    resp.raise_for_status()
    injury_list = resp.json().get("body", [])
    for player in injury_list:
        team = (player.get("team") or player.get("teamAbv") or "").upper()
        status = (player.get("injStatus") or player.get("status") or "").lower()
        if status in ("out", "doubtful"):
            if team not in tank01_injuries:
                tank01_injuries[team] = []
            tank01_injuries[team].append(
                f"{player.get('firstName','')} {player.get('lastName','')}".strip()
            )
    injured_count = sum(len(v) for v in tank01_injuries.values())
    print(f"  ✅ {injured_count} players out/doubtful")
except Exception as e:
    print(f"  ⚠ Tank01 injury fetch failed (non-fatal): {e}")

# ── Step 4: Update games table + log odds_history ────────────────────────────
print("\n⏳ Updating games + logging odds history...")
logged = 0
skipped = 0
now_iso = datetime.now().isoformat()
now_utc = datetime.now(timezone.utc)   # for the pre-tip comparison in is_pregame()

# Pre-fetch all matchups already logged today in ONE query instead of N queries.
# is_open = True means this is the first snapshot for that matchup (opening line).
already_logged_today: set = set()
try:
    existing_resp = supabase.table("odds_history") \
        .select("game_id") \
        .eq("date", game_date) \
        .execute()
    already_logged_today = {row["game_id"] for row in existing_resp.data}
    print(f"  ℹ️  {len(already_logged_today)} matchups already in odds_history for {game_date}")
except Exception as e:
    print(f"  ⚠ Could not pre-fetch odds_history — is_open flags may be wrong: {e}")

for game in games:
    matchup = game.get("matchup", "")
    game_id  = game.get("game_id") or game.get("id")
    status   = game.get("status", "")

    # Skip completed games — no odds to log
    if game_is_over(status):
        skipped += 1
        print(f"  ⏭ {matchup} — game over")
        continue

    odds = odds_by_matchup.get(matchup, {})
    ml_home     = odds.get("ml_home")
    ml_away     = odds.get("ml_away")
    spread_home = odds.get("spread_home")
    spread_away = odds.get("spread_away")
    total       = odds.get("total")
    vendor      = odds.get("vendor")

    if ml_home is None and spread_home is None:
        skipped += 1
        print(f"  ⏭ {matchup} — no odds yet")
        continue

    # Phase gate: pre-game snapshots keep refreshing close_*; once the game tips,
    # close_* is frozen (the last pre-game write is the true closing line).
    pregame = is_pregame(status, now_utc)
    phase   = "final" if game_is_over(status) else ("pregame" if pregame else "live")

    # ── Update live odds on games table ──────────────────────────────────────
    games_update = {
        "ml_home":          int(ml_home)       if ml_home     is not None else None,
        "ml_away":          int(ml_away)        if ml_away     is not None else None,
        "spread_home":      float(spread_home)  if spread_home is not None else None,
        "spread_away":      float(spread_away)  if spread_away is not None else None,
        "total":            float(total)        if total       is not None else None,
        "odds_vendor":      vendor,
        "odds_updated_at":  now_iso,
    }
    # Freeze the CLOSING line: write close_* ONLY while still pre-tip. Once the game
    # is live/final we leave close_* alone, so it holds the last pre-game number.
    if pregame:
        games_update.update({
            "close_spread_home": float(spread_home) if spread_home is not None else None,
            "close_spread_away": float(spread_away) if spread_away is not None else None,
            "close_total":       float(total)       if total       is not None else None,
            "close_ml_home":     int(ml_home)       if ml_home     is not None else None,
            "close_ml_away":     int(ml_away)       if ml_away     is not None else None,
            "close_locked_at":   now_iso,
        })
    try:
        supabase.table("games").update(games_update) \
            .eq("slate_id", slate_id).eq("matchup", matchup).execute()
    except Exception as e:
        print(f"  ⚠ games update failed ({matchup}): {e}")

    # ── Log snapshot to odds_history ──────────────────────────────────────────
    # Use the pre-fetched set — no extra Supabase round-trip per game
    is_open = matchup not in already_logged_today

    try:
        supabase.table("odds_history").insert({
            "game_id":      matchup,
            "slate_id":     slate_id,
            "date":         game_date,
            "is_open":      is_open,
            "ml_home":      int(ml_home)       if ml_home     is not None else None,
            "ml_away":      int(ml_away)        if ml_away     is not None else None,
            "spread_home":  float(spread_home)  if spread_home is not None else None,
            "spread_away":  float(spread_away)  if spread_away is not None else None,
            "total":        float(total)        if total       is not None else None,
            "odds_vendor":  vendor,
            "game_status":  status,
            "status_phase": phase,
        }).execute()
        tag = " 🔓 OPENING" if is_open else ("  🔒 CLOSE-FROZEN" if not pregame else "")
        print(f"  ✅ {matchup}{tag}  ML: {ml_home}/{ml_away}  Spread: {spread_home}  [{phase}]")
        logged += 1
    except Exception as e:
        print(f"  ⚠ odds_history insert failed ({matchup}): {e}")

print(f"\n  Odds history: {logged} logged, {skipped} skipped")
print(f"\n{'=' * 50}")
print(f"  ✅ Refresh complete — {datetime.now().strftime('%I:%M %p ET')}")
print(f"{'=' * 50}\n")
