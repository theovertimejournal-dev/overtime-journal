"""
otj_verdicts.py  -  one verdict per market, shared by everything Python posts
=============================================================================
Python twin of reconcileVerdicts() in src/components/nba/NBAEdgeSignals.jsx.
Discord used to post the raw model lean while the site showed the reconciled
verdict, so the same game could be "DEN -6.5" in one and "MIN +6.5" in the other.

If you change the rules in one file, change the other too.

Each market returns {"verdict": "LEAN"|"FADE"|"PASS", "pick": str|None, ...}.
"""
import re


def _num(x):
    if x is None:
        return None
    m = re.match(r"[+-]?\d*\.?\d+", re.sub(r"[^0-9.\-+]", "", str(x)))
    return float(m.group()) if m else None


def _team(game, side):
    return (game.get(side) or {}).get("team")


def _other(game, team):
    h, a = _team(game, "home"), _team(game, "away")
    return a if team == h else h if team == a else None


def _spread_pick(game, team):
    sh = _num(game.get("spread_home") if game.get("spread_home") is not None else game.get("spread"))
    if sh is None or not team:
        return team or None
    line = sh if team == _team(game, "home") else -sh
    return f"{team} {line:+g}" if line else f"{team} 0"


def _ml_pick(game, team):
    side = "home" if team == _team(game, "home") else "away"
    ml = game.get(f"opening_ml_{side}")
    n = _num(ml if ml is not None else game.get(f"ml_{side}"))
    return f"{team} {int(n):+d}" if n is not None else team or None


def _market(sig):
    t = sig.get("type") or ""
    if t in ("CHALK_TRAP", "HOME_DOG_VALUE"):
        return "ml"
    if t in ("SPREAD_VALUE", "SPREAD_TRAP", "SPREAD_TRUSTED"):
        return "spread"
    d = (sig.get("detail") or "").lower()
    if "moneyline" in d or "road favorite" in d or "home dog" in d:
        return "ml"
    if "total" in d or "over/under" in d or " pace" in d:
        return "total"
    return "context"


def reconcile_verdicts(game):
    edge = game.get("edge") or {}
    signals = [s for s in (edge.get("signals") or []) if s]
    lean = edge.get("lean") or None
    is_info = edge.get("confidence") == "INFO" or game.get("open_confidence") == "INFO"

    # ---- spread ----
    by_type = {}
    for s in signals:
        by_type.setdefault(s.get("type"), s)
    sig, verdict = by_type.get("SPREAD_VALUE"), "LEAN"
    if not sig:
        sig, verdict = by_type.get("SPREAD_TRAP"), "FADE"
    if not sig:
        spread = {"verdict": "PASS", "pick": None}
    else:
        side, pick = sig.get("favors"), _spread_pick(game, sig.get("favors"))
        if is_info:
            spread = {"verdict": "PASS", "pick": None, "info_only": True, "note": pick}
        elif lean and side and side != lean:
            spread = {"verdict": "PASS", "pick": None, "conflict": True, "lean": lean, "note": pick}
        else:
            spread = {"verdict": verdict, "pick": pick}

    # ---- moneyline ----
    favors = []   # (team, veto_only)
    su = edge.get("su_ml") or {}
    if su.get("su_pick"):
        tag = su.get("ml_value") or su.get("tag")
        if tag == "VALUE":
            favors.append((su["su_pick"], False))
        elif tag == "TRAP" and _other(game, su["su_pick"]):
            favors.append((_other(game, su["su_pick"]), True))
    favors += [(s["favors"], False) for s in signals if _market(s) == "ml" and s.get("favors")]
    sides = list(dict.fromkeys(t for t, _ in favors))
    if not sides or all(veto for _, veto in favors):
        ml = {"verdict": "PASS", "pick": None}
    elif len(sides) > 1:
        ml = {"verdict": "PASS", "pick": None, "conflict": True}
    elif is_info:
        ml = {"verdict": "PASS", "pick": None, "info_only": True, "note": _ml_pick(game, sides[0])}
    else:
        ml = {"verdict": "LEAN", "pick": _ml_pick(game, sides[0])}

    # ---- total ----
    ou = edge.get("ou_lean") or (game.get("narrative") or {}).get("ou_lean") or game.get("narrative_ou_lean")
    total = {"verdict": "LEAN", "pick": ou} if ou else {"verdict": "PASS", "pick": None}
    return {"spread": spread, "ml": ml, "total": total}
