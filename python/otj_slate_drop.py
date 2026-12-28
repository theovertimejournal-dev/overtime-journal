"""
otj_slate_drop.py  —  post the morning board to Discord
========================================================
Runs right after otj_slate_push (see otj_slate_push.yml). Reads the finished
slate from Supabase and posts a clean daily "here's the board" drop to the
channel so the whole crew gets it. Picks come from otj_verdicts, the same rules
the site's cards use, so Discord and the site always show the same side.

Reads only — it never writes. A failure here never affects the slate.

Needs: SUPABASE_SERVICE_KEY, OTJ_ALERT_WEBHOOK  (env / secrets).

    python otj_slate_drop.py
    python otj_slate_drop.py --date=2026-11-24
"""
import sys
import os
import requests
from datetime import datetime

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

from supabase import create_client, Client
from otj_verdicts import reconcile_verdicts

SUPABASE_URL = os.environ.get("SUPABASE_URL", "https://nuemrevwtawatrjsmxbj.supabase.co")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
WEBHOOK      = os.environ.get("OTJ_ALERT_WEBHOOK", "")

if not SUPABASE_KEY:
    print("❌ SUPABASE_SERVICE_KEY not set"); sys.exit(0)
if not WEBHOOK:
    print("⚠ OTJ_ALERT_WEBHOOK not set — nothing to post"); sys.exit(0)

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

game_date = datetime.now().strftime("%Y-%m-%d")
for arg in sys.argv[1:]:
    if arg.startswith("--date="):
        game_date = arg.split("=")[1]

# ── Load slate ───────────────────────────────────────────────────────────────
try:
    slate = supabase.table("slates").select("games") \
        .eq("sport", "nba").eq("date", game_date).single().execute()
    games = slate.data.get("games") or []
except Exception as e:
    print(f"  ❌ no slate for {game_date}: {e}"); sys.exit(0)
if not games:
    print("  ℹ️  no games — nothing to drop"); sys.exit(0)

spreads, mls, skips = [], [], []
for g in games:
    v = reconcile_verdicts(g)
    name = g.get("matchup", "")
    if v["spread"]["verdict"] != "PASS":
        spreads.append(f"🏀 **{v['spread']['pick']}**  _{name}_")
    elif v["spread"].get("conflict"):
        skips.append(f"⚠️ {name} spread — _model and spread signal disagree_")
    if v["ml"]["verdict"] != "PASS":
        mls.append(f"💰 **{v['ml']['pick']} ML**  _{name}_")
    su = (g.get("edge") or {}).get("su_ml") or {}
    if su.get("ml_value") == "TRAP" and su.get("su_pick"):
        skips.append(f"⚠️ {su['su_pick']} ML — _favorite priced too high_")

# ── Build the drop ───────────────────────────────────────────────────────────
blocks = []
if spreads:
    blocks.append("**Spread**\n" + "\n".join(spreads))
if mls:
    blocks.append("**Moneyline**\n" + "\n".join(mls))
if not blocks:
    blocks.append("**No plays tonight**\n_Nothing on the board clears the bar._")
if skips:
    blocks.append("**Skip**\n" + "\n".join(skips))

desc = "\n\n".join(blocks)
desc += "\n\n_Verify lines at your book · not financial advice 🏀_"

pretty_date = datetime.strptime(game_date, "%Y-%m-%d").strftime("%a %b %-d")
try:
    r = requests.post(WEBHOOK, json={"embeds": [{
        "title": f"🏀 OTJ Board — {pretty_date} · {len(games)} games",
        "description": desc[:4000],
        "color": 3447003,
        "footer": {"text": "overtimejournal.com"},
    }]}, timeout=15)
    r.raise_for_status()
    print(f"  📣 slate drop posted — {len(spreads)} spread, {len(mls)} ML, {len(skips)} skips")
except Exception as e:
    print(f"  ⚠ slate drop failed (non-fatal): {e}")
