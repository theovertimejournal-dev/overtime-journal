/**
 * kitchenLine.js — the phone line between The Back Kitchen and the game server.
 *
 * Phones drop their connection whenever the browser goes to the background, so
 * most of this file is about quietly getting back to the same table.
 */
import { client } from './colyseusClient';
import { supabase } from './supabase';

const LEFT_ON_PURPOSE = 4000;
const OPENED_ELSEWHERE = 4001;
const GIVE_UP_AFTER = 170000; // the server holds a dropped player's seat for 3 minutes
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// view: the 3D screen (window.Kitchen inside the frame)
// onTable: called with the table code, or null when there is no table
export function kitchenLine({ view, onTable, onExit }) {
  let room = null;
  let visit = 0; // goes up whenever we join or leave, so old callbacks know to stop

  async function signIn(extra) {
    const { data } = await supabase.auth.getSession();
    return { token: data.session?.access_token, ...extra };
  }

  function friendly(err) {
    if (err?.code === 401 || err?.code === 403) return err.message;
    if (/not found/i.test(err?.message || '')) return 'That table has closed. Ask for a new link, or open your own.';
    if (/full|locked|seat reservation/i.test(err?.message || '')) return 'That table is full.';
    return 'The game server isn’t answering. Try again in a minute.';
  }

  function listen(r, mine) {
    room = r;
    const live = () => mine === visit && room === r;
    r.onMessage('batch', (b) => live() && view.batch(b));
    r.onMessage('emote', (e) => live() && view.emoted(e));
    r.onMessage('note', (n) => live() && view.note(n.text));
    r.onLeave((code) => {
      if (!live() || code === LEFT_ON_PURPOSE) return;
      if (code === OPENED_ELSEWHERE) return close('You opened this table somewhere else, so this one is closed.');
      comeBack(r.roomId, mine);
    });
  }

  async function comeBack(code, mine) {
    view.dropped();
    const since = Date.now();
    for (let wait = 300; Date.now() - since < GIVE_UP_AFTER; wait = Math.min(wait * 2, 5000)) {
      await sleep(wait);
      if (mine !== visit) return;
      try {
        const r = await client.joinById(code, await signIn());
        if (mine !== visit) { r.leave(); return; }
        listen(r, mine);
        view.note('');
        return;
      } catch (err) {
        if (/not found/i.test(err?.message || '')) break; // the table is gone, so waiting won't help
      }
    }
    if (mine === visit) close('The table closed. Any chips you had there go back to your Bucks.');
  }

  function close(message) {
    visit++;
    room = null;
    onTable(null);
    view.front(message);
  }

  async function enter(connect) {
    const mine = ++visit;
    let r;
    try { r = await connect(); } catch (err) { throw new Error(friendly(err), { cause: err }); }
    if (mine !== visit) { r.leave(); return; }
    view.seated();
    listen(r, mine);
    onTable(r.roomId);
  }

  return {
    open: (tier) => enter(async () => client.create('kitchen', await signIn({ tier }))),
    join: (code) => enter(async () => client.joinById(code, await signIn())),
    send: (type, data) => { if (room?.connection.isOpen) room.send(type, data); },
    leave() {
      visit++;
      room?.leave();
      room = null;
      onTable(null);
    },
    exit: onExit,
    // Closing the page is not the same as leaving: the seat is held for a while.
    hangUp() {
      visit++;
      room?.connection.close();
      room = null;
    },
  };
}
