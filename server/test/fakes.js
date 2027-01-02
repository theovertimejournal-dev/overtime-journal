// A pretend Supabase with just enough in it to try wallet.js and the kitchen table without the real one.
function fakeSupabase(profiles) {
    const ledger = [];
    const from = (table) => {
        const where = [];
        let patch = null;
        const hit = () => Object.entries(profiles).filter(([id, p]) => where.every(([k, v]) => (k === "user_id" ? id : p[k]) === v));
        const run = async () => {
            await new Promise((r) => setTimeout(r, Math.random() * 4));
            const rows = hit().map(([, p]) => { if (patch) Object.assign(p, patch); return { ...p }; });
            return { data: rows, error: null };
        };
        const q = {
            select: () => q, update: (x) => { patch = x; return q; },
            eq: (k, v) => { where.push([k, v]); return q; }, is: (k, v) => q.eq(k, v),
            single: async () => { const { data } = await run(); return data[0] ? { data: data[0], error: null } : { data: null, error: { code: "PGRST116" } }; },
            insert: async (row) => { ledger.push({ table, ...row }); return { error: null }; },
            then: (ok, no) => run().then(ok, no),
        };
        return q;
    };
    return { from, ledger };
}

// In these tests the "login token" is simply "token-<user id>".
function setUp(profiles) {
    const { KitchenRoom, TIME } = require("../rooms/KitchenRoom");
    const { createWallet } = require("../lib/wallet");
    const supabase = fakeSupabase(profiles);
    KitchenRoom.wallet = createWallet(supabase);
    KitchenRoom.identify = async (t) => (typeof t === "string" && t.startsWith("token-") ? t.slice(6) : null);
    return { KitchenRoom, TIME, ledger: supabase.ledger };
}

module.exports = { setUp };
