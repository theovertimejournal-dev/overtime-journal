"""
su_ml_layer.py  —  straight-up / moneyline archetype layer for OTJ
==================================================================
The model is good at picking WINNERS (SU), just not at beating spreads. This
layer harvests that: it classifies each game by tier matchup (elite/mid/bad/tank
from net rating), picks the SU side, and tags it as a moneyline VALUE play, a
reliable parlay BALLAST leg, or an overpriced TRAP — from the backtested history.

Backtest (400+ graded picks, yesterday_results). (su_win%, ml_roi, n) per
"SU-pick tier vs opponent tier". These are CONFIG — retune as the sample grows.
"""

ARCHETYPE_STATS = {
    ("elite", "tank"):  (0.918,  0.016, 61),
    ("mid",   "tank"):  (0.864,  0.094, 44),
    ("bad",   "tank"):  (0.750,  0.016, 16),
    ("mid",   "bad"):   (0.741,  0.035, 27),
    ("mid",   "mid"):   (0.714, -0.015, 14),
    ("elite", "mid"):   (0.711, -0.069, 90),
    ("elite", "bad"):   (0.674, -0.199, 43),
    ("elite", "elite"): (0.591,  0.095, 88),
    ("mid",   "elite"): (0.568,  0.138, 37),
}

# When a bucket's win rate may be priced against tonight's moneyline.
# A bucket is an AVERAGE over the games it came from, mostly favorites. Dropping that
# average onto any price produced nonsense: a +342 dog tagged "+216% ML ROI" off a
# 14-game bucket. So a VALUE/TRAP call needs both:
#   MIN_N   - enough games for the rate to mean anything
#   MAX_GAP - the rate within this distance of the win chance the price implies;
#             further off, tonight's game isn't like the games in the bucket.
MIN_N = 30
MAX_GAP = 0.12

# Tier cutoffs on net rating. Rough; tune with sample.
def classify_tier(net_rating):
    try:
        nr = float(net_rating)
    except (TypeError, ValueError):
        return None
    if nr >= 3:   return "elite"
    if nr >= -2:  return "mid"
    if nr >= -6:  return "bad"
    return "tank"


def _strip(t):
    return (t or "").replace("_NBA", "")


def _to_float(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def _fmt_ml(ml):
    f = _to_float(ml)
    return f"{int(f):+d}" if f is not None else "?"


def _ev_roi(win_prob, ml):
    """Expected ROI of betting this moneyline at TONIGHT'S price, given a win
    probability. Profit per $1 staked is 100/|ml| for a favorite, ml/100 for a
    dog. Returns None if the price is missing. This is the real test of value —
    EV at the number offered, not the backtest's historical prices."""
    f = _to_float(ml)
    if f is None or f == 0:
        return None
    profit = (100.0 / abs(f)) if f < 0 else (f / 100.0)
    return win_prob * profit - (1.0 - win_prob)


def _implied_prob(ml):
    """Win chance the moneyline needs to break even (vig included)."""
    f = _to_float(ml)
    if f is None or f == 0:
        return None
    return abs(f) / (abs(f) + 100.0) if f < 0 else 100.0 / (f + 100.0)


def _comparable(su_win, n, ml):
    """True when the bucket's win rate can fairly be priced at this moneyline."""
    imp = _implied_prob(ml)
    return imp is not None and n >= MIN_N and abs(su_win - imp) <= MAX_GAP


def evaluate_su_ml(lean, home_team, away_team, home_net, away_net,
                   ml_home=None, ml_away=None):
    """SU/ML archetype read for one game. `lean` is the model's pick (ATS lean);
    the stats are keyed on who the model leans, so dog leans (mid vs elite) are
    captured. If there is no lean, falls back to the net-rating favorite.
    Returns None if net ratings are missing."""
    ht, at = classify_tier(home_net), classify_tier(away_net)
    if ht is None or at is None:
        return None
    lean, home_team, away_team = _strip(lean), _strip(home_team), _strip(away_team)

    if lean == home_team:
        pick, opp, pick_tier, opp_tier, pick_ml = home_team, away_team, ht, at, ml_home
    elif lean == away_team:
        pick, opp, pick_tier, opp_tier, pick_ml = away_team, home_team, at, ht, ml_away
    else:
        # no model lean — use the net-rating favorite as the SU pick
        try:
            home_better = float(home_net) >= float(away_net)
        except (TypeError, ValueError):
            return None
        if home_better:
            pick, opp, pick_tier, opp_tier, pick_ml = home_team, away_team, ht, at, ml_home
        else:
            pick, opp, pick_tier, opp_tier, pick_ml = away_team, home_team, at, ht, ml_away

    archetype = f"{pick_tier} vs {opp_tier}"
    stats = ARCHETYPE_STATS.get((pick_tier, opp_tier))
    if not stats:
        return {"su_pick": pick, "opp": opp, "archetype": archetype,
                "tag": "", "note": "", "pick_ml": pick_ml}

    su_win, ml_roi, n = stats
    reliability = "BALLAST" if su_win >= 0.85 else "SOLID" if su_win >= 0.70 else "COINFLIP"

    # VALUE/TRAP is EV at TONIGHT'S price, not the backtest's historical prices.
    # ml_roi (the bucket's historical ROI) was earned at whatever moneylines the
    # sample happened to carry — NOT tonight's number. A 59% win rate is value at
    # -117 and a trap at -203; only pricing it against pick_ml can tell them apart.
    live_roi = _ev_roi(su_win, pick_ml)
    if live_roi is None or not _comparable(su_win, n, pick_ml):
        value = ""                      # no price, thin sample, or not a comparable price
        live_roi = None
    elif live_roi >= 0.05:
        value = "VALUE"
    elif live_roi <= -0.10:
        value = "TRAP"
    else:
        value = ""
    tag = value or reliability          # VALUE/TRAP headline, else reliability

    note = f"{archetype}: {su_win*100:.0f}% SU (n={n})"
    if value == "VALUE":
        note += f" · +{live_roi*100:.0f}% ML ROI at {_fmt_ml(pick_ml)} — play the moneyline"
    elif value == "TRAP":
        note += f" · {live_roi*100:.0f}% ML ROI at {_fmt_ml(pick_ml)} — overpriced, skip the ML"
    elif reliability == "BALLAST":
        note += " — reliable parlay leg (low solo payout)"

    return {
        "su_pick": pick, "opp": opp, "archetype": archetype,
        "su_win_hist": round(su_win, 3), "ml_roi_hist": round(ml_roi, 3), "n": n,
        "ml_roi_live": round(live_roi, 3) if live_roi is not None else None,
        "reliability": reliability, "ml_value": value, "tag": tag,
        "note": note, "pick_ml": pick_ml,
    }


if __name__ == "__main__":
    import json
    # (name, lean, home, away, home_net, away_net, ml_home, ml_away)
    tests = [
        ("dog, 14-game bucket",       "IND", "DEN", "IND",  1.0,  0.0, -440,  342),
        ("thin sample favorite",      "DET", "DET", "POR",  1.0,  0.0, -134,  113),
        ("bucket far from price",     "HOU", "HOU", "OKC",  6.0, -4.0, -1320, 800),
        ("mid vs tank, fair price",   "CLE", "CLE", "WAS",  1.0, -9.0, -397,  313),
        ("elite vs mid, fair price",  "SAS", "SAS", "ATL",  6.0,  0.0, -191,  160),
        ("LAL -203 overpriced",       "LAL", "MEM", "LAL",  3.7,  4.8,  169, -203),
        ("no price yet",              "LAL", "LAL", "MEM",  3.7,  4.8, None, None),
    ]
    for name, lean, h, a, hn, an, mlh, mla in tests:
        r = evaluate_su_ml(lean, h, a, hn, an, mlh, mla)
        print(f"{name:27} -> {r['su_pick']:4} [{r['tag']:8}] {r['note']}")
