"""
otj_matchup_signals.py  —  on-card edge tags from data you already store
========================================================================
Turns this week's findings into card signals, computed from the off_rating /
def_rating / spread / moneyline already on every game. Returns a list of
signal dicts in the SAME shape the card already renders
(type, label, detail, favors, strength, impact), so wiring is one line:

    from otj_matchup_signals import matchup_signals
    edge["signals"].extend(
        matchup_signals(home_profile, away_profile, spread_home, ml_h, ml_a)
    )

Call it right after calculate_edge() in the slate build, where spread_home
and the moneylines are already in hand (push_to_supabase main loop).

Signals produced
----------------
  SPREAD BACKED    the side we lean is laying FEWER points than the net-rating
                   fair line — the number is short, lay it (green, affirmative)
  LIVE DOG VALUE   the dog we lean is getting MORE points than net rating says —
                   take the points (green, affirmative)
  PAPER TIGER      a big-spread favorite whose net rating is offense-propped
                   (leaky defense) — wins games, doesn't cover big numbers
  BACKDOOR RISK    a big-spread favorite vs a dog that can still score —
                   shootout keeps the dog within the number
  DEFENSE-BACKED   a big-spread favorite that actually defends vs a dog that
                   can't score — the number you can trust
  CHALK TRAP       a road favorite priced -100..-200 (the bleed bucket)
  HOME DOG VALUE   a home dog priced +100..+149 (the biggest ML edge)

SPREAD BACKED / LIVE DOG VALUE are VALUE calls (fair spread vs the number);
PAPER TIGER / BACKDOOR RISK are VARIANCE calls (how the game plays). They are
different axes: a number can be fair value AND high variance (e.g. BOS -8.5),
so the affirmative call is gated to the side we lean and suppressed whenever a
CAUTION spread flag is already fading that side — green and red never collide.

Tunables live at the top — retune LEAGUE_AVG_RTG once a season as pace/
scoring drift (no dates, no per-season code changes needed).
"""

# ── Tunables (retune per season; ratings inflate over time) ──────────────────
LEAGUE_AVG_RTG   = 113.5   # league-avg offensive = defensive rating
BIG_SPREAD       = 6.5     # "big number" threshold (points the fav lays)
GOOD_D_MARGIN    = 2.5     # def this far BELOW avg = a real defense
LEAKY_D_MARGIN   = 0.5     # def this far ABOVE avg = offense-propped
WEAK_O_MARGIN    = 2.5     # off this far BELOW avg = can't score
LIVE_O_MARGIN    = 2.0     # off within this of avg (or better) = can hang
ROAD_FAV_TRAP    = (-200, -100)   # road-favorite ML bleed bucket (inclusive)
HOME_DOG_VALUE   = (100, 149)     # home-dog ML edge bucket (inclusive)
HOME_COURT_ADV   = 2.5     # NBA home-court worth ~this many points (fair-spread model)
SPREAD_VALUE_PTS = 2.5     # net-rating fair line must beat the number by this to call it
HOLIDAY_BUFF_PTS = 1.0     # fair line shifts this many pts toward the DOG in holiday weeks
HOLIDAY_WINDOW   = 3       # +/- this many days around Thanksgiving / Christmas

import datetime as _dt     # for the holiday-window buff (dynamic, no hardcoded years)


def _num(x, default=None):
    try:
        return float(x)
    except (TypeError, ValueError):
        return default


def _rtg(profile, key):
    return _num(profile.get(key), LEAGUE_AVG_RTG)


def _net(profile):
    """Net rating for a team: use stored net_rating, else off - def, else None."""
    nr = _num(profile.get("net_rating"))
    if nr is not None:
        return nr
    off, dfn = _num(profile.get("off_rating")), _num(profile.get("def_rating"))
    if off is not None and dfn is not None:
        return off - dfn
    return None


def _code(team):
    """Normalize a team label for comparison (strip the _NBA suffix)."""
    return str(team or "").replace("_NBA", "").strip()


def _nth_thursday_nov(year, n=4):
    """Thanksgiving = 4th Thursday of November (weekday()==3)."""
    thurs = [_dt.date(year, 11, d) for d in range(1, 31)
             if _dt.date(year, 11, d).weekday() == 3]
    return thurs[n - 1]


def _holiday_buff(game_date):
    """Points to shift the fair line TOWARD THE DOG during Thanksgiving / Christmas
    weeks, else 0.0. Backtest (2018-26, mobile-betting era): holiday dogs beat the
    number by ~1 pt more than baseline and cover ~56% ATS — casual money floods in,
    overbacks favorites/overs, books shade the line, value lands on the dog.
    Windows are computed dynamically (4th Thu of Nov, Dec 25 +/- HOLIDAY_WINDOW) so
    there are no hardcoded years to roll over."""
    if not game_date:
        return 0.0
    try:
        d = _dt.datetime.strptime(str(game_date)[:10], "%Y-%m-%d").date()
    except Exception:
        return 0.0
    tg = _nth_thursday_nov(d.year)
    xm = _dt.date(d.year, 12, 25)
    if abs((d - tg).days) <= HOLIDAY_WINDOW or abs((d - xm).days) <= HOLIDAY_WINDOW:
        return HOLIDAY_BUFF_PTS
    return 0.0


def matchup_signals(home, away, spread_home, ml_home=None, ml_away=None, lean=None,
                    game_date=None):
    """Return new card signals for this matchup. Pure function, no side effects.

    `lean` is the team code the model is backing (edge["lean"]). It gates the
    affirmative SPREAD BACKED / LIVE DOG VALUE calls so a green "bet this" tag
    only ever appears on the side we are actually picking.

    `game_date` (ISO 'YYYY-MM-DD...') activates the HOLIDAY BUFF: inside a
    Thanksgiving/Christmas window the fair line is shifted ~1 pt toward the dog,
    so it strengthens a dog read and dampens a favorite lay — it buffs the spread
    read we already compute rather than firing a separate tag.
    """
    out = []
    sh = _num(spread_home, 0.0) or 0.0

    # Sign convention (confirmed from the slate): spread_home > 0 => HOME is the
    # underdog getting points (AWAY favored); spread_home < 0 => HOME favored.
    if sh < 0:
        fav, dog = home, away
    elif sh > 0:
        fav, dog = away, home
    else:
        fav = dog = None
    fav_lays = abs(sh)

    # ── Spread quality: is this big number defense-backed or a paper tiger? ──
    if fav and dog and fav_lays >= BIG_SPREAD:
        fav_def = _rtg(fav, "def_rating")
        dog_off = _rtg(dog, "off_rating")
        fav_t, dog_t = fav.get("team", "Fav"), dog.get("team", "Dog")

        offense_propped = fav_def >= LEAGUE_AVG_RTG + LEAKY_D_MARGIN
        dog_can_score   = dog_off >= LEAGUE_AVG_RTG - LIVE_O_MARGIN
        defense_backed  = fav_def <= LEAGUE_AVG_RTG - GOOD_D_MARGIN
        dog_cant_score  = dog_off <= LEAGUE_AVG_RTG - WEAK_O_MARGIN

        if offense_propped:
            out.append({
                "type": "SPREAD_TRAP",
                "label": "PAPER TIGER",
                "detail": (f"PAPER TIGER — {fav_t} laying {fav_lays:.1f} but its "
                           f"{fav_def:.1f} defense is below league average. "
                           f"Offense-propped favorites win games, not covers. "
                           f"Lean {dog_t} +{fav_lays:.1f}."),
                "favors": dog_t, "strength": "CAUTION", "impact": -2.5,
            })
        elif dog_can_score:
            out.append({
                "type": "SPREAD_TRAP",
                "label": "BACKDOOR RISK",
                "detail": (f"BACKDOOR RISK — {dog_t} still scores "
                           f"({dog_off:.1f} offense), so this stays a shootout and "
                           f"the dog hangs within {fav_lays:.1f}. Take the points."),
                "favors": dog_t, "strength": "CAUTION", "impact": -2.0,
            })
        elif defense_backed and dog_cant_score:
            out.append({
                "type": "SPREAD_TRUSTED",
                "label": "DEFENSE-BACKED",
                "detail": (f"DEFENSE-BACKED — {fav_t} defends ({fav_def:.1f}) and "
                           f"{dog_t} can't score ({dog_off:.1f} offense). "
                           f"The kind of blowout that covers {fav_lays:.1f}."),
                "favors": fav_t, "strength": "STRONG", "impact": 2.5,
            })

    # ── Affirmative spread value: the number is SHORT, lay/take it ───────────
    # Fair spread from power rating: expected home margin = home_net - away_net +
    # home court. Compare to the posted number; if the side we lean has points of
    # value, say so in green. This is the "take the spread" counterweight to the
    # fade flags above — a value call, independent of the variance warnings.
    home_net, away_net = _net(home), _net(away)
    lean_c = _code(lean)
    if home_net is not None and away_net is not None and lean_c:
        home_t0, away_t0 = home.get("team", "Home"), away.get("team", "Away")
        lean_is_home = lean_c == _code(home_t0)
        lean_is_away = lean_c == _code(away_t0)
        if lean_is_home or lean_is_away:
            fair_home_margin = home_net - away_net + HOME_COURT_ADV   # + => home favored
            # HOLIDAY BUFF: shift the fair line toward the dog in holiday weeks.
            # sh < 0 => home favored (dog is away), so push home's margin down;
            # sh > 0 => home is the dog, so push it up. sh == 0 (pickem) => no side.
            hbuff = _holiday_buff(game_date)
            if hbuff and sh != 0:
                fair_home_margin += (hbuff if sh > 0 else -hbuff)
            cover_edge_home  = fair_home_margin + sh                  # + => home side has value
            value_is_home    = cover_edge_home > 0
            value_pts        = abs(cover_edge_home)
            agrees = (value_is_home and lean_is_home) or ((not value_is_home) and lean_is_away)

            # Don't green-light a side a CAUTION spread flag is already fading.
            lean_team = home_t0 if lean_is_home else away_t0
            caution_against = any(
                s.get("type") == "SPREAD_TRAP" and s.get("strength") == "CAUTION"
                and s.get("favors") not in (None, lean_team)
                for s in out
            )

            if agrees and value_pts >= SPREAD_VALUE_PTS and not caution_against:
                lean_spread = sh if lean_is_home else -sh            # the leaned side's number
                # expected margin for the leaned team (+ => they win by)
                fair_lean = fair_home_margin if lean_is_home else -fair_home_margin
                # The buff only ever adds value to the DOG side, so note it there.
                hol_note = f" (includes +{hbuff:.1f} holiday public-fade buff)" if hbuff else ""
                if lean_spread < 0:   # leaned side is the favorite — lay the points
                    out.append({
                        "type": "SPREAD_VALUE",
                        "label": "SPREAD BACKED",
                        "detail": (f"SPREAD BACKED — {lean_team} laying "
                                   f"{abs(lean_spread):.1f}, but net rating makes the "
                                   f"fair line {lean_team} -{fair_lean:.1f} "
                                   f"({value_pts:.1f} pts of value). Lay it."),
                        "favors": lean_team, "strength": "STRONG", "impact": 2.0,
                    })
                else:                 # leaned side is the dog — take the points
                    within = (f"should only lose by {abs(fair_lean):.1f}"
                              if fair_lean < 0 else
                              f"is actually the better team by {fair_lean:.1f}")
                    out.append({
                        "type": "SPREAD_VALUE",
                        "label": "LIVE DOG VALUE",
                        "detail": (f"LIVE DOG VALUE — {lean_team} getting "
                                   f"+{lean_spread:.1f}, but net rating says it "
                                   f"{within} ({value_pts:.1f} pts of value)"
                                   f"{hol_note}. Take the points."),
                        "favors": lean_team, "strength": "STRONG", "impact": 2.0,
                    })

    # ── Price buckets: chalk trap & home-dog value ──────────────────────────
    ml_h, ml_a = _num(ml_home), _num(ml_away)
    home_t, away_t = home.get("team", "Home"), away.get("team", "Away")

    # A real road favorite: away priced in the bucket AND actually favored over
    # the home side (more negative ML). Guards against a near-pickem like
    # MIA -102 getting flagged when the home team (PHI -116) is the true favorite.
    away_is_favorite = ml_a is not None and ml_a < 0 and (ml_h is None or ml_a < ml_h)
    if away_is_favorite and ROAD_FAV_TRAP[0] <= ml_a <= ROAD_FAV_TRAP[1]:
        # away = road team; negative ML = favored
        out.append({
            "type": "CHALK_TRAP",
            "label": "CHALK TRAP",
            "detail": (f"CHALK TRAP — {away_t} is a road favorite at {int(ml_a)}. "
                       f"Road favorites in the -100 to -200 bucket bleed -17% to "
                       f"-30% ROI. Lean the home dog {home_t}"
                       + (f" {int(ml_h):+d}." if ml_h is not None else ".")),
            "favors": home_t, "strength": "CAUTION", "impact": 0,
        })

    if ml_h is not None and HOME_DOG_VALUE[0] <= ml_h <= HOME_DOG_VALUE[1]:
        out.append({
            "type": "HOME_DOG_VALUE",
            "label": "HOME DOG VALUE",
            "detail": (f"HOME DOG VALUE — {home_t} home dog at +{int(ml_h)}. "
                       f"The +100/+149 home-dog bucket is the model's single "
                       f"biggest ML edge (~+27% ROI). Live moneyline play."),
            "favors": home_t, "strength": "STRONG", "impact": 0,
        })

    return out


if __name__ == "__main__":
    # Smoke test with tonight's DEN -? paper-tiger shape and a defense-backed one.
    den = {"team": "DEN", "off_rating": 118.8, "def_rating": 115.8}
    dal = {"team": "DAL", "off_rating": 111.8, "def_rating": 114.0}
    bos = {"team": "BOS", "off_rating": 116.9, "def_rating": 107.8}
    sac = {"team": "SAC", "off_rating": 108.3, "def_rating": 119.3}
    print("DEN -8 vs DAL (home dog):")
    for s in matchup_signals(dal, den, spread_home=8.0, ml_home=260, ml_away=-330):
        print("  ", s["label"], "·", s["favors"], "·", s["strength"])
    print("BOS -10 vs SAC (home dog):")
    for s in matchup_signals(sac, bos, spread_home=10.0, ml_home=400, ml_away=-520):
        print("  ", s["label"], "·", s["favors"], "·", s["strength"])
    print("DET -2.5 road fav vs ORL (real chalk trap — should fire):")
    for s in matchup_signals({"team": "ORL", "off_rating": 112.5, "def_rating": 114.2},
                             {"team": "DET", "off_rating": 115.2, "def_rating": 109.1},
                             spread_home=2.5, ml_home=120, ml_away=-142):
        print("  ", s["label"], "·", s["favors"], "·", s["strength"])
    print("MIA -102 @ PHI -116 (near pickem, PHI is fav — should NOT chalk-trap):")
    _mia = {"team": "MIA", "off_rating": 116.7, "def_rating": 115.3}
    _phi = {"team": "PHI", "off_rating": 115.0, "def_rating": 114.1}
    res = matchup_signals(_phi, _mia, spread_home=1.5, ml_home=-116, ml_away=-102)
    print("  ", [s["label"] for s in res] or "(no false tags) ✓")
