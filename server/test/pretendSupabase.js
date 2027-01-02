// A pretend Supabase for the card table tests. Login tokens are simply "token-<user id>".
const Module = require("module");

// Call this before requiring a room: from then on, rooms talk to these profiles and this ledger.
function pretendSupabase(profiles, ledger) {
    const supabase = {
        auth: { getUser: async (t) => (t.startsWith("token-") ? { data: { user: { id: t.slice(6) } }, error: null } : { data: {}, error: { message: "bad token" } }) },
        from(table) {
            const where = [];
            let patch = null;
            const run = async () => {
                await new Promise((r) => setTimeout(r, Math.random() * 4));
                const hit = (table === "profiles" ? Object.entries(profiles) : []).filter(([id, p]) => where.every(([k, v]) => (k === "user_id" ? id : p[k]) === v));
                return { data: hit.map(([, p]) => ({ ...Object.assign(p, patch) })), error: null };
            };
            const q = {
                select: () => q, update: (x) => { patch = x; return q; },
                eq: (k, v) => { where.push([k, v]); return q; }, is: (k, v) => q.eq(k, v),
                single: async () => { const { data } = await run(); return data[0] ? { data: data[0], error: null } : { data: null, error: { code: "PGRST116" } }; },
                insert: async (row) => { if (table === "bucks_ledger") ledger.push(row); return { error: null }; },
                then: (ok, no) => run().then(ok, no),
            };
            return q;
        },
    };
    const load = Module._load;
    Module._load = (name, ...rest) => (name === "@supabase/supabase-js" ? { createClient: () => supabase } : load(name, ...rest));
}

module.exports = { pretendSupabase };
