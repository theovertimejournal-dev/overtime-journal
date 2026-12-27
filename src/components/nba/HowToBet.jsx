import { useState } from "react";
import { useTierRecord, tierText, BREAK_EVEN } from "../../hooks/useTierRecord";

/**
 * HowToBet — self-contained "how to read the card" guide.
 * Renders a small trigger button + a modal. Drop <HowToBet /> anywhere
 * (e.g. the NBA dashboard header). No props, manages its own state.
 *
 * Hit rates come live from graded picks (useTierRecord). Don't type them in here.
 */
export default function HowToBet() {
  const [open, setOpen] = useState(false);
  const record = useTierRecord();

  return (
    <>
      <button className="htb-trigger" onClick={() => setOpen(true)}>
        📖 How to bet
      </button>

      {open && (
        <div className="htb-overlay" onClick={() => setOpen(false)}>
          <div className="htb-modal" onClick={(e) => e.stopPropagation()}>
            <div className="htb-head">
              <span className="htb-title">How to read the card</span>
              <button className="htb-close" onClick={() => setOpen(false)}>✕</button>
            </div>

            <p className="htb-intro">
              Here's what every tag and number means, with each tier's real record
              against the spread. Break-even at -110 is <b>{BREAK_EVEN}%</b>. A tier below
              that is losing money.
            </p>

            {/* TIERS */}
            <div className="htb-section">CONFIDENCE TIER</div>
            <div className="htb-row">
              <span className="htb-tag sharp">SHARP</span>
              <div>
                <b>The model's strongest lean.</b> Home team with a moderate model edge.
                Record: <b>{tierText(record, "SHARP")}</b>.
              </div>
            </div>
            <div className="htb-row">
              <span className="htb-tag lean">LEAN</span>
              <div>
                <b>A lighter lean.</b> Small edge on a road team.
                Record: <b>{tierText(record, "LEAN")}</b>.
              </div>
            </div>
            <div className="htb-row">
              <span className="htb-tag info">INFO</span>
              <div>
                <b>No real edge — context only.</b> The market line is fair.
                We show the game, but don't treat it as a play.
              </div>
            </div>
            <div className="htb-row">
              <span className="htb-tag fade">FADE</span>
              <div>
                <b>The model likes a big road favorite too much.</b> That
                looked like its worst spot in a very small sample, so we flag it. It's
                unproven, so treat it as something to watch, not a bet.
              </div>
            </div>

            {/* SCORE */}
            <div className="htb-section">SCORE</div>
            <p className="htb-p">
              How far the model disagrees with the Vegas spread.
              <b> Positive = it leans the home team, negative = the road team.</b> The
              catch we learned the hard way: a <i>huge</i> score (±10 or more) usually means
              the model is <b>missing something</b> (an injury, rest, a letdown spot) — not
              that it found gold.
            </p>

            {/* STAKE */}
            <div className="htb-section">BET SIZE</div>
            <p className="htb-p">
              Suggested sizes are <b>turned off</b>. Sizing only makes sense when a tier is
              beating the spread, so they stay off until the graded record supports them.
            </p>

            {/* MONEYLINE TAGS */}
            <div className="htb-section">MONEYLINE TAGS</div>
            <p className="htb-p" style={{ marginBottom: 10 }}>
              A separate read on the <b>straight-up moneyline</b> (who wins the game, not the
              spread). The model picks winners even when it can't beat a number — these say
              where the ML is actually worth it.
            </p>
            <div className="htb-row">
              <span className="htb-tag value">💰&nbsp;VALUE</span>
              <div>
                <b>Play the moneyline.</b> Underdogs &amp; coin-flips that win more often than
                the price implies — the real ML money-makers.
              </div>
            </div>
            <div className="htb-row">
              <span className="htb-tag ballast">🔒&nbsp;BALLAST</span>
              <div>
                <b>Reliable, low payout.</b> A near-lock that pays little on its own. Good as a
                parlay anchor, not a standalone bet.
              </div>
            </div>
            <div className="htb-row">
              <span className="htb-tag trap">⚠️&nbsp;TRAP</span>
              <div>
                <b>Skip the moneyline.</b> A favorite priced way too high for how often it
                actually wins. Looks safe, bleeds money.
              </div>
            </div>
            <div className="htb-row">
              <span className="htb-tag solid">✅&nbsp;SOLID</span>
              <div>A fine winner with no special moneyline edge either way.</div>
            </div>

            {/* HOW TO BET */}
            <div className="htb-section">THE SHORT VERSION</div>
            <ul className="htb-list">
              <li>Check the tier's <b>ATS record</b> first. Under {BREAK_EVEN}% is losing money.</li>
              <li><b>PASS</b> means no bet, whatever the tier says. Skip INFO.</li>
              <li>Bigger score ≠ better bet.</li>
              <li>Straights beat parlays. If you parlay, keep it light.</li>
              <li><b>💰 VALUE</b> = play the moneyline · <b>⚠️ TRAP</b> = skip it.</li>
              <li>Tap a team name to see its <b>roster + averages</b> and who's OUT.</li>
            </ul>

            <p className="htb-foot">
              Not financial advice. Bet what you can afford to lose. 🏀
            </p>
          </div>
        </div>
      )}

      <style>{`
        .htb-trigger{background:#1b2230;color:#cfe0ff;border:1px solid #2b3647;
          border-radius:8px;padding:6px 12px;font-size:13px;font-weight:600;cursor:pointer;}
        .htb-trigger:hover{background:#222c3c;}
        .htb-overlay{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:1100;
          display:flex;align-items:center;justify-content:center;padding:16px;}
        .htb-modal{width:min(560px,96vw);max-height:88vh;overflow-y:auto;
          background:#12161c;color:#e8edf2;border:1px solid #263040;border-radius:14px;
          padding:22px 24px;box-shadow:0 20px 60px rgba(0,0,0,.5);}
        .htb-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;}
        .htb-title{font-size:19px;font-weight:800;letter-spacing:.2px;}
        .htb-close{background:none;border:none;color:#9aa6b2;font-size:18px;cursor:pointer;}
        .htb-intro{color:#aeb9c6;font-size:13px;line-height:1.5;margin:0 0 6px;}
        .htb-section{font-size:11px;font-weight:800;letter-spacing:1.2px;color:#7f8c9b;
          margin:18px 0 8px;border-bottom:1px solid #1d2531;padding-bottom:5px;}
        .htb-row{display:flex;gap:12px;align-items:flex-start;margin:11px 0;font-size:13.5px;line-height:1.5;color:#dbe3ec;}
        .htb-p{font-size:13.5px;line-height:1.55;color:#dbe3ec;margin:0;}
        .htb-list{margin:6px 0 0;padding-left:18px;font-size:13.5px;line-height:1.7;color:#dbe3ec;}
        .htb-tag{flex:0 0 auto;font-size:11px;font-weight:800;letter-spacing:.5px;
          border-radius:5px;padding:3px 9px;margin-top:1px;min-width:52px;text-align:center;}
        .htb-tag.sharp{background:#3b1d1d;color:#ff6b6b;border:1px solid #ff6b6b;}
        .htb-tag.lean{background:#2a2410;color:#f5c451;border:1px solid #f5c451;}
        .htb-tag.info{background:#1a2230;color:#8aa0b8;border:1px solid #3a4a5e;}
        .htb-tag.fade{background:#2a1530;color:#d08bff;border:1px solid #d08bff;}
        .htb-tag.value{background:#12301d;color:#34d17f;border:1px solid #34d17f;min-width:74px;}
        .htb-tag.ballast{background:#122238;color:#60a5fa;border:1px solid #60a5fa;min-width:74px;}
        .htb-tag.trap{background:#2e1414;color:#ff6b6b;border:1px solid #ff6b6b;min-width:74px;}
        .htb-tag.solid{background:#1b222c;color:#9fb0c0;border:1px solid #3a4a5e;min-width:74px;}
        .htb-foot{margin:18px 0 0;font-size:12px;color:#7f8c9b;}
        b{color:#f1f5f9;}
      `}</style>
    </>
  );
}
