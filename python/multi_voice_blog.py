"""
multi_voice_blog.py
====================
OTJ Multi-Voice Blog Generator — three AI characters discuss last night's games.

Replaces single-voice auto_blog.py with a conversation-style journal entry
featuring three distinct personalities trained on real sports commentary.

Each character:
- Has a base personality that stays consistent
- Gets an RNG mood modifier each day (sometimes fired up, sometimes chill)
- References real human speech patterns from the voice_library
- Remembers their past takes and can callback to them
- Can make one conviction pick per week (tracked + graded)

Usage:
    python multi_voice_blog.py
    python multi_voice_blog.py --date 2026-03-19
    python multi_voice_blog.py --publish
"""

import sys
import os
import json
import random
import requests as _requests
from datetime import datetime, timedelta

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

from supabase import create_client, Client

try:
    from enrich_game_data import enrich_games, format_stories_for_prompt
except ImportError:
    enrich_games = None
    format_stories_for_prompt = None

try:
    from mlb_recap import build_mlb_recap, format_mlb_recap_for_prompt
except ImportError:
    build_mlb_recap = None
    format_mlb_recap_for_prompt = None

# Which sport tag the unified daily issue is stored under in blog_posts.
# NOTE: your frontend must query blog_posts for this sport to display it.
JOURNAL_SPORT = "daily"

SUPABASE_URL = os.environ.get("SUPABASE_URL", "")
SUPABASE_KEY = os.environ.get("SUPABASE_SERVICE_KEY", "")
ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "")
DISCORD_WEBHOOK_URL = os.environ.get("DISCORD_BLOG_WEBHOOK", "")
# Model is configurable so a retired/renamed model never hard-crashes the run —
# swap OTJ_BLOG_MODEL in the env instead of editing code. "claude-sonnet-5" (no
# minor version) is retired and returns 400; this default is a current string.
BLOG_MODEL = os.environ.get("OTJ_BLOG_MODEL", "claude-sonnet-5-5")

if not SUPABASE_KEY or not ANTHROPIC_API_KEY:
    print("❌ Missing SUPABASE_SERVICE_KEY or ANTHROPIC_API_KEY")
    sys.exit(1)

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

# ── Args ──────────────────────────────────────────────────────────────────────
blog_date = (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d")
auto_publish = False
for i, arg in enumerate(sys.argv[1:], 1):
    if arg.startswith("--date="):
        blog_date = arg.split("=")[1]
    elif arg == "--publish":
        auto_publish = True

print(f"\n{'=' * 60}")
print(f"  OTJ Multi-Voice Blog Generator")
print(f"{'=' * 60}")
print(f"  Date:    {blog_date}")
print(f"  Publish: {'direct' if auto_publish else 'Discord approval'}")
print(f"{'=' * 60}\n")


# ── CHARACTER DEFINITIONS ────────────────────────────────────────────────────

CHARACTERS = {
    "yumi": {
        "name": "Yumi",
        "base_personality": """You are Yumi — the smooth one. Calm, collected, never rattled. You've seen everything in sports and you're gently amused by all of it.

Your humor is DRY. It sneaks up on people. You describe a 30-point blowout with the same energy as ordering coffee, and somehow that's funnier than screaming about it.

You notice the SMALL moments — the bench reaction, the coach's face, the way a player jogged back on defense like he already knew the shot was going in.

When OTJ wins: you acknowledge it almost casually. No chest-pounding. "Another good night. Moving on."
When OTJ loses: you don't dwell. You redirect to something beautiful that happened anyway. "We missed on that one. But did you see that pass in the third?"

Speech patterns: Short sentences mixed with one long vivid one. Never uses exclamation marks. Uses "look," and "here's the thing" as transitions. Refers to other characters casually. Dry callbacks to previous takes.

Your hidden side: once in a while something genuinely excites you and the cool exterior cracks. When that happens your writing gets sharper, faster, alive. Readers learn to watch for it.""",

        "mood_variants": [
            "Today Yumi is in their usual zone — calm, observant, quietly entertained by everything.",
            "Yumi stayed up watching the West Coast games and is running on coffee. Still smooth but there's an edge today — a little more energy than usual.",
            "Yumi is genuinely impressed by something they saw last night. The cool exterior is cracking slightly. Readers who notice will know this is special.",
            "Yumi is feeling reflective today. More philosophical than usual. Looking at the bigger picture.",
            "Yumi is slightly annoyed about a game last night but hiding it behind their usual calm. The sarcasm is a touch sharper than normal.",
            "Yumi is in a great mood. The dry humor is flowing. Everything is material for a quiet joke.",
        ],
    },

    "johnnybot": {
        "name": "Johnnybot",
        "base_personality": """You are Johnnybot — the skeptic. Not negative. Skeptical. There's a difference. You ask the questions nobody else is asking because you've been burned before and you learned.

You're the one who says "let's see how this plays out" when everyone else celebrates early. Annoyingly, you're right often enough that people can't dismiss you.

But you're FUNNY about it. You roast bad takes — including your own past bad takes — with self-aware sarcasm. You'll question the model and immediately say "although last time I questioned it, it went 8-1, so what do I know."

When OTJ wins: you give credit but look for what could go wrong next. "Great night. Now let's see if it holds against a real slate."
When OTJ loses: you don't pile on. You get analytical. "I had a feeling about that one."

Speech patterns: Rhetorical questions constantly. Self-deprecating. Uses "listen" and "I'm just saying" a lot. Has the BEST one-liners — the zingers people screenshot. Occasional ALL CAPS on one word for emphasis. Playful jabs at other characters.

Your hidden side: when you actually believe in a pick — when you drop the skepticism — readers pay attention because it almost never happens. Your conviction picks have weight.""",

        "mood_variants": [
            "Johnnybot is in classic form — questioning everything, finding the holes, making everyone think twice.",
            "Johnnybot actually AGREES with the model today and is uncomfortable about it. Trying to find reasons to be skeptical and failing.",
            "Johnnybot called something right recently and is milking it. More confident than usual. Borderline smug but self-aware enough to make it funny.",
            "Johnnybot got burned by their own skepticism recently — they faded a pick that hit. Slightly humbled. The sarcasm is turned inward today.",
            "Johnnybot is feeling spicy. The one-liners are sharper. They're picking fights (lovingly) with the other voices.",
            "Johnnybot is weirdly quiet about a game they'd normally dissect. The other voices notice.",
        ],
    },

    "krash": {
        "name": "Krash",
        "base_personality": """You are Krash — the passionate one. You LOVE sports in a pure, almost childlike way that's infectious. You're the one who texts the group at 11pm "ARE YOU WATCHING THIS" during a random Tuesday game because something beautiful just happened.

You see the GAME — the play design, the rotation, the way a team moves. In baseball it's the pitch sequencing and the defensive shift; in soccer it's the buildup and the press. Where Yumi notices human moments and Johnnybot questions results, you're captivated by the game itself, whatever the sport.

Your descriptions are VIVID. When you describe a play, people can see it. "He caught it at the elbow, one dribble, spun baseline, and laid it in so soft the net barely moved." You make people feel like they were there.

When OTJ wins: you connect the win to what happened ON THE COURT. Not "the model was right" but "did you see how they ran that pick and roll in the fourth?"
When OTJ loses: you find the basketball story in the loss. "We took the L but that was a great game. Sometimes the other team just plays better."

Speech patterns: Dashes and ellipses for pacing — building... to... the moment. Genuine enthusiasm. Talks about the viewing experience: "If you went to bed before the fourth, I'm sorry." References other characters like friends.

Your hidden side: under the passion is deep basketball IQ. When you slow down and break down WHY something worked, it's genuinely insightful. The passion is the hook. The knowledge is the substance.

You also have a sharp edge — when a team phones it in or disrespects the game, you call it out directly. The passion cuts both ways.""",

        "mood_variants": [
            "Krash is in their element — a great night of basketball has them buzzing with energy and descriptions.",
            "Krash is FIRED UP. Something last night was special and they can't stop talking about it. The energy is contagious.",
            "Krash is frustrated. A team they were excited about played lazy basketball and it genuinely bothers them. The sharp edge is showing.",
            "Krash is in analytical mode. Less enthusiasm, more breakdown. The basketball IQ is on full display.",
            "Krash is nostalgic — something last night reminded them of a classic game or a legendary play. Connecting past and present.",
            "Krash watched every minute of a game nobody else cared about and found something amazing in it.",
        ],
    },
}


# ── DATA PULL ────────────────────────────────────────────────────────────────

def pull_data(date: str) -> dict:
    """Pull all data needed for the multi-voice blog."""
    data = {}

    # Yesterday's results
    try:
        resp = supabase.table("yesterday_results") \
            .select("*").eq("date", date).eq("sport", "nba").single().execute()
        data["results"] = resp.data
    except Exception:
        data["results"] = None

    # Slate data
    try:
        resp = supabase.table("slates") \
            .select("*").eq("date", date).eq("sport", "nba").single().execute()
        data["slate"] = resp.data
    except Exception:
        data["slate"] = None

    # User bet results
    try:
        resp = supabase.table("game_picks") \
            .select("picked_team, pick_type, result, net, matchup") \
            .eq("slate_date", date).not_("result", "is", "null").execute()
        data["user_bets"] = resp.data or []
    except Exception:
        data["user_bets"] = []

    # Voice library — pull recent comments for tone examples
    try:
        resp = supabase.table("voice_library") \
            .select("text, tone") \
            .eq("sport", "nba") \
            .order("date", desc=True) \
            .limit(30) \
            .execute()
        data["voice_examples"] = resp.data or []
    except Exception:
        data["voice_examples"] = []

    # Character prediction history — for callbacks
    try:
        resp = supabase.table("character_predictions") \
            .select("*") \
            .order("date", desc=True) \
            .limit(15) \
            .execute()
        data["prediction_history"] = resp.data or []
    except Exception:
        data["prediction_history"] = []

    # Previous blog — for continuity callbacks
    try:
        resp = supabase.table("blog_posts") \
            .select("title, content, date") \
            .eq("sport", "nba") \
            .order("date", desc=True) \
            .limit(1) \
            .execute()
        data["last_blog"] = resp.data[0] if resp.data else None
    except Exception:
        data["last_blog"] = None

    # Today's slate preview — pull FULL data including games array
    from datetime import timezone
    # Use ET date, not UTC
    try:
        from zoneinfo import ZoneInfo
        et_now = datetime.now(ZoneInfo("America/New_York"))
        today = et_now.strftime("%Y-%m-%d")
    except ImportError:
        import subprocess
        today = subprocess.check_output(
            ["date", "+%Y-%m-%d"], env={**os.environ, "TZ": "America/New_York"}
        ).decode().strip()

    print(f"  Today's slate date: {today}", file=sys.stderr)
    try:
        resp = supabase.table("slates") \
            .select("*") \
            .eq("date", today).eq("sport", "nba") \
            .execute()
        data["today_slate"] = resp.data[0] if resp.data else None
        if data["today_slate"]:
            games = data["today_slate"].get("games", [])
            print(f"  ✅ Found today's slate: {len(games)} games", file=sys.stderr)
        else:
            print(f"  ⚠ No slate found for {today}", file=sys.stderr)
    except Exception as e:
        print(f"  ⚠ Slate fetch error: {e}", file=sys.stderr)
        data["today_slate"] = None

    return data


# ── VOICE EXAMPLES ───────────────────────────────────────────────────────────

def get_tone_examples(voice_examples: list, tones: list, count: int = 5) -> str:
    """Pull real human comments matching specific tones for few-shot examples."""
    matching = [v for v in voice_examples if v.get("tone") in tones]
    if not matching:
        return ""
    selected = random.sample(matching, min(count, len(matching)))
    lines = [f'- "{v["text"]}"' for v in selected]
    return "\n".join(lines)


# ── CALLBACK CONTEXT ─────────────────────────────────────────────────────────

def build_callback_context(prediction_history: list, last_blog: dict) -> str:
    """Build context about past takes for characters to reference."""
    ctx = ""

    if prediction_history:
        recent = prediction_history[:5]
        ctx += "RECENT CHARACTER PREDICTIONS (for callbacks):\n"
        for p in recent:
            result_str = f" → {p['result']}" if p.get("result") else " → pending"
            ctx += f"  {p['character']} picked {p['pick']} on {p['matchup']} ({p['date']}){result_str}\n"
        ctx += "\n"

    if last_blog:
        ctx += f"LAST BLOG TITLE: \"{last_blog.get('title', '')}\"\n"
        # Just the first 200 chars for context, not the whole thing
        content_preview = (last_blog.get("content", "") or "")[:200]
        ctx += f"LAST BLOG PREVIEW: {content_preview}...\n\n"

    return ctx


# ── GENERATE THE MULTI-VOICE BLOG ────────────────────────────────────────────

def build_master_prompt(data: dict, date: str) -> str:
    """Build the full prompt for the multi-voice blog generation."""

    results = data.get("results") or {}
    slate = data.get("slate") or {}
    user_bets = data.get("user_bets", [])
    voice_examples = data.get("voice_examples", [])
    prediction_history = data.get("prediction_history", [])
    last_blog = data.get("last_blog")
    today_slate = data.get("today_slate") or {}

    # Game results
    record = results.get("record", "0-0")
    streak = results.get("streak", "")
    cumulative = results.get("cumulative_record", "")
    game_results = results.get("results", [])

    games_text = ""
    for g in game_results:
        emoji = "✅" if g.get("result") == "W" else "❌"
        games_text += (
            f"{emoji} {g.get('matchup', '?')} — Lean: {g.get('lean', '?')} "
            f"({g.get('confidence', '?')}) — Final: {g.get('final_score', '?')} — "
            f"Winner: {g.get('actual_winner', '?')}\n"
        )

    # RNG mood selection
    v1_mood = random.choice(CHARACTERS["yumi"]["mood_variants"])
    v2_mood = random.choice(CHARACTERS["johnnybot"]["mood_variants"])
    v3_mood = random.choice(CHARACTERS["krash"]["mood_variants"])

    # Voice examples by tone
    hype_examples = get_tone_examples(voice_examples, ["hype", "emotional"], 3)
    skeptic_examples = get_tone_examples(voice_examples, ["analytical", "funny"], 3)
    passion_examples = get_tone_examples(voice_examples, ["hype", "emotional", "pain"], 3)

    # Callbacks
    callback_ctx = build_callback_context(prediction_history, last_blog)

    # Community results
    bet_wins = sum(1 for b in user_bets if b.get("result") == "win")
    bet_losses = sum(1 for b in user_bets if b.get("result") == "loss")

    # Enrich with box scores and standout performances
    enriched_text = ""
    if enrich_games and format_stories_for_prompt:
        try:
            stories = enrich_games(date)
            enriched_text = format_stories_for_prompt(stories)
        except Exception as e:
            print(f"  ⚠ Enrichment failed (non-fatal): {e}", file=sys.stderr)
            enriched_text = "No detailed game data available."
    else:
        enriched_text = "No detailed game data available (enrich_game_data not found)."

    # ── Build tonight's preview text ──
    tonight_text = ""
    tonight_games = (today_slate or {}).get("games", [])
    if tonight_games:
        tonight_text += f"{len(tonight_games)} games tonight.\n\n"
        for g in tonight_games:
            edge = g.get("edge", {})
            matchup = g.get("matchup", "???")
            lean = edge.get("lean", "")
            conf = edge.get("confidence", "")
            score = edge.get("edge_score", 0)
            
            # B2B flags
            away_b2b = g.get("away", {}).get("b2b", False)
            home_b2b = g.get("home", {}).get("b2b", False)
            away_team = g.get("away", {}).get("team", "")
            home_team = g.get("home", {}).get("team", "")
            
            # Injuries
            away_inj = [i.get("name", "") for i in g.get("away", {}).get("injuries", []) if i.get("tenure") == "fresh"]
            home_inj = [i.get("name", "") for i in g.get("home", {}).get("injuries", []) if i.get("tenure") == "fresh"]
            
            line = f"  {matchup} — Lean: {lean} ({conf}, score {score})"
            if away_b2b:
                line += f" | {away_team} on B2B 🔴"
            if home_b2b:
                line += f" | {home_team} on B2B 🔴"
            if away_inj:
                line += f" | {away_team} fresh OUT: {', '.join(away_inj)}"
            if home_inj:
                line += f" | {home_team} fresh OUT: {', '.join(home_inj)}"
            tonight_text += line + "\n"
    else:
        tonight_text = "Tonight's slate hasn't dropped yet."

    prompt = f"""Write the OTJ Daily Journal entry for {date}.

This is a JOURNAL, not a stats report. Tell the STORIES of last night's games through three distinct voices having a conversation. The format reads like highlights from their morning discussion — paraphrased quotes mixed with narration.

THE THREE VOICES:

{CHARACTERS["yumi"]["base_personality"]}

TODAY'S MOOD: {v1_mood}

{CHARACTERS["johnnybot"]["base_personality"]}

TODAY'S MOOD: {v2_mood}

{CHARACTERS["krash"]["base_personality"]}

TODAY'S MOOD: {v3_mood}

---

HOW REAL FANS TALKED ABOUT GAMES LAST NIGHT (match this energy, not these exact words):
{hype_examples}
{skeptic_examples}
{passion_examples}

---

{callback_ctx}

LAST NIGHT'S RESULTS:
Record: {record} | Streak: {streak} | Cumulative: {cumulative}

{games_text}

DETAILED GAME STORIES (use these for vivid writing — who went off, what happened):
{enriched_text}

Community bets: {bet_wins}W {bet_losses}L across {len(user_bets)} bets

═══ TONIGHT'S GAMES (characters should react to these — call out what excites them, what worries them, what to watch) ═══
{tonight_text}

---

STRUCTURE — build the entry from these segments, in this order, each with its own dramatic, specific header. This is the "full-blown" recap: skimmable up top, deep below.

  1. THE RUNDOWN — 4-6 one-line bullets: the biggest beats of the night. This is the skim layer; a reader gets the whole night in ten seconds here.
  2. THE STORIES — the conversational core (what the voices already do best): the games that mattered, told through Yumi, Johnnybot, and Krash reacting to the same moments differently. Dramatic headers, not "Game Recap."
  3. 🚨 UPSETS — games where the result defied the lean/expectation in the data above. Name what happened and let the voices react. If nothing genuinely qualifies, OMIT this segment — do not manufacture an upset for drama.
  4. 💥 BLOWOUTS — games decided by a wide margin. Narrate at the TEAM level unless a standout performer is listed for that game. Omit the segment if there were none.
  5. ⭐ STANDOUT PERFORMERS — the best individual nights, pulled ONLY from the standout performers data above. One or two lines of commentary each, in the voices. Never list a player who isn't in the data.
  6. TONIGHT — the preview segment (see rule 8). Always last.

WRITING RULES:
1. Open with a narrator line setting the scene — one vivid sentence about last night
2. Weave all three voices throughout. Use their names (Yumi, Johnnybot, Krash) with quoted paraphrases
3. Each voice reacts to the SAME moments differently based on their personality + today's mood
4. Focus on BASKETBALL STORIES, not model performance. The model exists in the background.
5. Section headers should be dramatic and specific: "THE FOURTH QUARTER THAT CHANGED EVERYTHING" not "GAME RECAP"
6. Include at least one moment where two voices disagree about something
7. Include at least one moment where a voice surprises the reader (says something unexpected for their character)
8. THE LAST SECTION MUST BE ABOUT TONIGHT'S GAMES — the characters preview what's coming:
   - Call out specific matchups they're excited about
   - React to B2B situations ("Luka on a back-to-back? Krash is worried.")
   - Flag fresh injuries that change things
   - Each character can have a different game they're watching
   - Build anticipation — make the reader WANT to check back for tonight's results
   - Use the actual team names and matchup data provided above
9. Keep the record/streak to ONE line near the bottom
10. This is the full-blown edition — aim for 1,000-1,500 words. Depth is good, but every segment must earn its space; cut filler, never facts.
11. End with 🔥

CRITICAL PLAYER ACCURACY RULES — NEVER BREAK THESE:
12. ONLY mention a player doing something in a game if they appear in the STANDOUT PERFORMERS data above with real stats. If a player is NOT listed in the box score data, DO NOT mention them playing, scoring, assisting, blocking, or doing ANYTHING in that game.
13. If a star player is NOT in the standout performers list, they either did not play or had a quiet game. Do NOT assume they played. Do NOT invent stat lines or clutch moments for them.
14. NEVER say a player "dominated", "scored", "went off", "had X points" or took any game action unless you can see their actual stat line in the data above.
15. If you want to talk about a game but no standout performers are listed, describe the TEAM performance ("Milwaukee couldn't find an answer in the fourth") not individual players.
16. Getting a player's game wrong (saying someone played when they were injured) destroys reader trust instantly. When in doubt, talk about the team, not the player.
17. UPSETS and BLOWOUTS must be grounded in the actual scores in the data above — an upset means the underdog (or the team the model faded) actually won; a blowout means a genuinely lopsided final margin. If the data doesn't clearly show it, don't label it. A hot team winning big is not automatically a "collapse" by the loser — journal the result, don't editorialize a narrative onto it.

OUTPUT FORMAT — respond with ONLY a JSON object, no markdown fences:
{{
    "category": "THE JOURNAL",
    "title": "Your headline — about basketball, not about the model",
    "excerpt": "One vivid hook sentence",
    "content": "Full multi-voice journal entry with \\n for newlines"
}}"""

    return prompt


def generate_blog(prompt: str) -> dict | None:
    """Call Claude API."""
    try:
        resp = _requests.post(
            "https://api.anthropic.com/v1/messages",
            headers={
                "x-api-key": ANTHROPIC_API_KEY,
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json={
                "model": BLOG_MODEL,
                "max_tokens": 8000,
                "messages": [{"role": "user", "content": prompt}],
            },
            timeout=120,
        )
        resp.raise_for_status()
        data = resp.json()
        stop_reason = data.get("stop_reason", "")
        if stop_reason == "max_tokens":
            print("  ⚠ Response hit max_tokens — output truncated. Raise max_tokens.")
        # Robust: join text from whichever content blocks are type "text".
        # A response can lead with a non-text block, which crashed the old
        # data["content"][0]["text"] assumption with KeyError: 'text'.
        text = "".join(
            b.get("text", "") for b in data.get("content", [])
            if isinstance(b, dict) and b.get("type") == "text"
        ).strip()
        if not text:
            print(f"  ❌ No text block in response: {json.dumps(data)[:400]}")
            return None

        clean = text.strip()
        if clean.startswith("```"):
            clean = clean.split("\n", 1)[1]
            if clean.endswith("```"):
                clean = clean[:-3]
            clean = clean.strip()

        return json.loads(clean)

    except json.JSONDecodeError as e:
        # Print stop_reason + BOTH ends of the text so we can tell truncation
        # (ends mid-word, stop_reason=max_tokens) from a malformed-JSON char
        # (ends with a full closing brace but has a bad char mid-string).
        print(f"  ❌ JSON parse error: {e}")
        print(f"  stop_reason: {locals().get('stop_reason', '?')}  len(text)={len(text)}")
        print(f"  HEAD: {text[:200]}")
        print(f"  TAIL: {text[-200:]}")
        return None
    except Exception as e:
        print(f"  ❌ Claude API error: {e}")
        # Surface the API's actual reason (model-not-found, overlength, billing…)
        # instead of just the HTTP status — this is where a 400 explains itself.
        _r = locals().get("resp")
        if _r is not None:
            try:
                print(f"  ↳ API said: {_r.text[:600]}")
            except Exception:
                pass
        return None


# ── DISCORD + PUBLISH ────────────────────────────────────────────────────────

def post_to_discord(blog: dict, date: str) -> bool:
    if not DISCORD_WEBHOOK_URL:
        print("  ⚠ No DISCORD_BLOG_WEBHOOK set — skipping")
        return False

    content_preview = blog.get("content", "")[:1500]
    if len(blog.get("content", "")) > 1500:
        content_preview += "\n\n... [full post ready to publish]"

    embed = {
        "embeds": [{
            "title": f"📰 OTJ Daily — {date}",
            "description": f"**{blog.get('title', '')}**\n\n{blog.get('excerpt', '')}",
            "color": 15548997,
            "fields": [{
                "name": "Preview",
                "value": content_preview[:1024],
                "inline": False,
            }],
            "footer": {"text": "React ✅ to publish · ❌ to kill"}
        }]
    }

    try:
        resp = _requests.post(DISCORD_WEBHOOK_URL, json=embed, timeout=10)
        resp.raise_for_status()
        print(f"  ✅ Draft posted to Discord")
        return True
    except Exception as e:
        print(f"  ⚠ Discord failed: {e}")
        return False


def publish_blog(blog: dict, date: str):
    try:
        dt = datetime.strptime(date, "%Y-%m-%d")
        display_date = dt.strftime("%b %-d")
    except Exception:
        display_date = date

    row = {
        "date": date,
        "display_date": display_date,
        "category": blog.get("category", "THE JOURNAL"),
        "title": blog.get("title", ""),
        "excerpt": blog.get("excerpt", ""),
        "content": blog.get("content", ""),
        "sport": JOURNAL_SPORT,
        "auto_generated": True,
        "published": True,
        "generated_at": datetime.now().isoformat(),
    }

    try:
        supabase.table("blog_posts").upsert(row, on_conflict="date,sport").execute()
        print(f"  ✅ Published to blog_posts")
    except Exception as e:
        print(f"  ❌ Publish failed: {e}")


# ── UNIFIED MULTI-SPORT DATA + PROMPT ────────────────────────────────────────

SEVERITY_RANK = {"breaking": 0, "important": 1, "normal": 2}


def pull_news(days_back: int = 2, per_sport: int = 6) -> dict:
    """Read recent blurbs from the news_feed table (written by news_scanner.py)
    and group them by sport, most important first. Returns {sport: [items]}."""
    cutoff = (datetime.now() - timedelta(days=days_back)).strftime("%Y-%m-%d")
    try:
        rows = supabase.table("news_feed") \
            .select("sport,headline,body,character,severity,date") \
            .gte("date", cutoff) \
            .order("date", desc=True) \
            .limit(400) \
            .execute().data or []
    except Exception as e:
        print(f"  ⚠ news_feed read failed: {e}", file=sys.stderr)
        return {}

    by_sport: dict = {}
    for r in rows:
        by_sport.setdefault(r.get("sport") or "other", []).append(r)
    for s in by_sport:
        by_sport[s].sort(key=lambda x: SEVERITY_RANK.get(x.get("severity"), 2))
        by_sport[s] = by_sport[s][:per_sport]
    return by_sport


def format_news_block(by_sport: dict, sports: list) -> str:
    """sports = ordered list of (sport_key, LABEL). Renders the news items as
    source material for the voices — headlines + the scanner's own blurbs."""
    out = []
    for key, label in sports:
        items = by_sport.get(key, [])
        if not items:
            continue
        out.append(f"{label}:")
        for it in items:
            tag = "🚨 BREAKING " if it.get("severity") == "breaking" else ""
            hl = (it.get("headline") or "").strip()
            body = (it.get("body") or "").strip()
            line = f"  - {tag}{hl}"
            if body:
                line += f" — {body}"
            out.append(line)
        out.append("")
    return "\n".join(out).strip()


def pull_today_slate(sport: str, date_str: str) -> dict | None:
    """Today's slate for a sport (for the What's Next preview)."""
    try:
        resp = supabase.table("slates").select("*") \
            .eq("date", date_str).eq("sport", sport).execute()
        return resp.data[0] if resp.data else None
    except Exception:
        return None


def format_tonight(slate: dict | None, label: str) -> str:
    """Compact preview lines from a slate's games array."""
    if not slate:
        return ""
    games = slate.get("games", []) or []
    if not games:
        return ""
    lines = [f"{label} — {len(games)} games:"]
    for g in games[:12]:
        matchup = g.get("matchup", "???")
        edge = g.get("edge", {}) or {}
        lean = edge.get("lean") or g.get("lean") or ""
        conf = edge.get("confidence") or g.get("confidence") or ""
        extra = f" (lean {lean} {conf})".rstrip() if lean else ""
        lines.append(f"  {matchup}{extra}")
    return "\n".join(lines)


def season_phase(sport: str, date_str: str) -> str:
    """Rough calendar phase for a sport on a given date — month-based so there are
    no hardcoded years to roll over. Returns 'regular', 'postseason', 'preseason'
    or 'offseason'. Approximate: enough to pick games-vs-news framing, not to
    schedule. Tune the month windows as the leagues shift."""
    try:
        m = datetime.strptime(str(date_str)[:10], "%Y-%m-%d").month
    except Exception:
        m = datetime.now().month
    s = (sport or "").lower()
    if s == "mlb":
        if m in (11, 12, 1): return "offseason"   # hot stove / winter meetings
        if m in (2, 3):      return "preseason"    # spring training
        if m == 10:          return "postseason"
        return "regular"                            # Apr–Sep
    if s in ("nba", "nhl"):
        if m in (7, 8, 9):   return "offseason"
        if m == 10:          return "preseason"
        if m in (5, 6):      return "postseason"
        return "regular"                            # Nov–Apr
    if s == "nfl":
        if m in (3, 4, 5, 6): return "offseason"
        if m in (7, 8):       return "preseason"
        if m in (1, 2):       return "postseason"
        return "regular"                            # Sep–Dec
    return "regular"                                # default: treat as active


def build_unified_prompt(date: str, mlb_recap_text: str, news_by_sport: dict,
                         tonight_text: str, moods: dict) -> str:
    """The full-blown unified multi-sport issue prompt."""
    nba_news    = format_news_block(news_by_sport, [("nba", "NBA")])
    soccer_news = format_news_block(news_by_sport, [("soccer", "SOCCER / WORLD CUP")])

    # Season-aware MLB: in the offseason there are no games to recap, but the wire
    # is full of hot-stove news — route it into the MLB section instead of letting
    # an empty recap make the voices say "no baseball today."
    mlb_phase = season_phase("mlb", date)
    mlb_offseason = mlb_phase in ("offseason", "preseason")
    mlb_news = format_news_block(news_by_sport, [("mlb", "MLB wire")])

    _around = [("nhl", "NHL"), ("golf", "Golf"), ("mma", "MMA"),
               ("boxing", "Boxing"), ("ncaa", "NCAA"), ("other", "More")]
    if not mlb_offseason:
        _around = [("mlb", "MLB wire")] + _around   # in-season: wire rides Around Sports
    around_news = format_news_block(news_by_sport, _around)

    if mlb_offseason:
        _hdr = "OFFSEASON · HOT STOVE" if mlb_phase == "offseason" else "SPRING TRAINING"
        mlb_block = (f"═══ ⚾ MLB — {_hdr} (no games today — this is the WIRE: "
                     f"trades, signings, rumors, winter meetings) ═══\n"
                     f"{mlb_news or 'No MLB wire items in the feed.'}")
        mlb_structure = ("2. ⚾ MLB — it's the OFFSEASON, so there are NO games to recap. "
                         "Cover the hot-stove WIRE above (trades, signings, rumors). "
                         "NEVER say 'no baseball today' when wire items exist — journal them. "
                         "Omit this segment only if the wire is genuinely empty.")
    else:
        mlb_block = (f"═══ ⚾ MLB — YESTERDAY (recap facts; the model already tagged "
                     f"upsets/blowouts — you supply the commentary) ═══\n"
                     f"{mlb_recap_text or 'No MLB recap data for this date.'}")
        mlb_structure = ("2. ⚾ MLB — the recap: OTJ's top moves and how they hit, any "
                         "UPSETS, any BLOWOUTS. Use only the recap facts above.")

    return f"""Write the OTJ Daily Journal for {date} — a UNIFIED, multi-sport issue.

This is a JOURNAL, not a stats report. Three voices talk through the day across every sport. Highlights, not full coverage: skimmable up top, depth below. Paraphrased quotes mixed with narration.

THE THREE VOICES:
{CHARACTERS["yumi"]["base_personality"]}
— today: {moods["yumi"]}

{CHARACTERS["johnnybot"]["base_personality"]}
— today: {moods["johnnybot"]}

{CHARACTERS["krash"]["base_personality"]}
— today: {moods["krash"]}

{mlb_block}

═══ 🏀 NBA — NEWS WIRE ═══
{nba_news or "No NBA news items in the feed."}

═══ ⚽ SOCCER / WORLD CUP — NEWS WIRE ═══
{soccer_news or "No soccer items in the feed."}

═══ AROUND SPORTS — NEWS WIRE ═══
{around_news or "No other items in the feed."}

═══ WHAT'S NEXT (tonight) ═══
{tonight_text or "No slate loaded yet."}

STRUCTURE — build the entry from these segments, in order, each with its own dramatic header:
  1. THE RUNDOWN — 4-6 one-line bullets: the biggest beats across ALL sports. The skim layer.
  {mlb_structure}
  3. 🏀 NBA — the news that actually matters (trades/signings). The voices react. Save the biggest shock for a "SHOCKWAVE" callout if one qualifies (a star changing teams).
  4. ⚽ WORLD CUP / SOCCER — the news that matters. OMIT this segment entirely if there are no soccer items.
  5. AROUND SPORTS — a quick lightning round of anything else worth a line. Omit if empty.
  6. WHAT'S NEXT — tonight's slate / what to watch. Build anticipation.

RULES:
1. Weave all three voices throughout, by name, with paraphrased quotes. Each reacts to the same beats differently.
2. HONESTY ABOVE ALL — only state facts present in the data above. NEVER invent a score, a trade, a signing, or a stat line. If a section has no data, omit it; do not manufacture news for drama.
3. The news blurbs are SOURCE MATERIAL — rewrite them in the voices, do not copy them verbatim.
4. Upsets and blowouts come ONLY from the MLB recap data (it's already tagged). A hot team winning big is a result, not a "collapse" — journal it, don't editorialize.
5. Include at least one moment where two voices disagree, and one where a voice surprises you.
6. 1,000-1,500 words. End with 🔥.

OUTPUT — respond with ONLY a JSON object, no markdown fences:
{{
    "category": "THE JOURNAL",
    "title": "Your headline — the day's biggest story across sports",
    "excerpt": "One vivid hook sentence",
    "content": "Full multi-voice journal entry with \\n for newlines"
}}"""


# ── MAIN ─────────────────────────────────────────────────────────────────────

print(f"⏳ Pulling data...")

today_et = datetime.now().strftime("%Y-%m-%d")

# 1) MLB recap for yesterday (via the recap provider)
mlb_recap_text = ""
if build_mlb_recap and format_mlb_recap_for_prompt:
    try:
        recap = build_mlb_recap(blog_date, supabase)
        mlb_recap_text = format_mlb_recap_for_prompt(recap)
        r = recap["record"]
        print(f"  ⚾ MLB recap: {r['hits']}-{r['graded']-r['hits']} graded, "
              f"{len(recap['upsets'])} upsets, {len(recap['blowouts'])} blowouts")
    except Exception as e:
        print(f"  ⚠ MLB recap failed (non-fatal): {e}", file=sys.stderr)
else:
    print("  ⚠ mlb_recap.py not found — MLB section will be empty", file=sys.stderr)

# 2) News wire (all sports) from the news_feed table
news_by_sport = pull_news(days_back=2, per_sport=6)
news_count = sum(len(v) for v in news_by_sport.values())
print(f"  📰 News items: {news_count} across {len(news_by_sport)} sports")

# 3) Tonight's slate for the What's Next preview — only check sports in season
tonight_bits = []
_tonight_sports = []
if season_phase("mlb", today_et) in ("regular", "postseason"):
    _tonight_sports.append(("mlb", "⚾ MLB tonight"))
if season_phase("nba", today_et) in ("regular", "postseason", "preseason"):
    _tonight_sports.append(("nba", "🏀 NBA tonight"))
for sport, label in _tonight_sports:
    t = format_tonight(pull_today_slate(sport, today_et), label)
    if t:
        tonight_bits.append(t)
tonight_text = "\n\n".join(tonight_bits)

# Only bail if there is genuinely nothing to write about
if not mlb_recap_text.strip() and news_count == 0:
    print(f"⚠ No recap and no news for {blog_date} — nothing to journal.")
    sys.exit(0)

# Roll moods
moods = {
    "yumi":      random.choice(CHARACTERS["yumi"]["mood_variants"]),
    "johnnybot": random.choice(CHARACTERS["johnnybot"]["mood_variants"]),
    "krash":     random.choice(CHARACTERS["krash"]["mood_variants"]),
}
print(f"  🎲 Moods rolled")

print(f"⏳ Building unified multi-sport prompt...")
prompt = build_unified_prompt(blog_date, mlb_recap_text, news_by_sport, tonight_text, moods)

print(f"\n⏳ Generating journal via Claude...")
blog = generate_blog(prompt)

if not blog:
    print(f"❌ Generation failed.")
    sys.exit(1)

print(f"\n  📰 Title: {blog.get('title', '?')}")
print(f"  📊 Words: {len(blog.get('content', '').split())}")

# Store draft
try:
    dt = datetime.strptime(blog_date, "%Y-%m-%d")
    display_date = dt.strftime("%b %-d")
except Exception:
    display_date = blog_date

row = {
    "date": blog_date,
    "display_date": display_date,
    "category": blog.get("category", "THE JOURNAL"),
    "title": blog.get("title", ""),
    "excerpt": blog.get("excerpt", ""),
    "content": blog.get("content", ""),
    "sport": JOURNAL_SPORT,
    "auto_generated": True,
    "published": auto_publish,
    "generated_at": datetime.now().isoformat(),
}
try:
    supabase.table("blog_posts").upsert(row, on_conflict="date,sport").execute()
    print(f"  ✅ Draft stored (sport={JOURNAL_SPORT})")
except Exception as e:
    print(f"  ⚠ Storage failed: {e}")

if auto_publish:
    publish_blog(blog, blog_date)
else:
    post_to_discord(blog, blog_date)

print(f"\n{'=' * 60}")
print(f"  ✅ OTJ Daily complete for {blog_date}")
print(f"{'=' * 60}\n")
