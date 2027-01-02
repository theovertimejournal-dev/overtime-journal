/**
 * wallet.js — moves OTJ Bucks between a player's bankroll and a game table.
 *
 * Every change says "only if the balance is still what I just read", so two
 * games paying the same player at once can't overwrite each other.
 */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FLOOR = 1000; // same safety net as the 2D poker table

function createWallet(supabase) {
    async function read(userId) {
        const { data, error } = await supabase
            .from("profiles").select("bankroll, username").eq("user_id", userId).single();
        if (error && error.code === "PGRST116") return null; // no such profile
        if (error) throw error;
        return data;
    }

    // change: (balance) => new balance, or null to leave it alone.
    async function update(userId, type, note, change) {
        for (let attempt = 0; attempt < 6; attempt++) {
            const profile = await read(userId);
            if (!profile) throw new Error("no profile");
            const { bankroll } = profile;
            const before = bankroll || 0;
            const after = change(before);
            if (after === null) return { ok: false, bank: before };

            let q = supabase.from("profiles").update({ bankroll: after }).eq("user_id", userId);
            q = bankroll === null ? q.is("bankroll", null) : q.eq("bankroll", bankroll);
            const { data, error } = await q.select("bankroll");
            if (error) throw error;
            if (data.length) {
                const { error: logError } = await supabase.from("bucks_ledger").insert({
                    user_id: userId, type, amount: after - before, balance_after: after, note,
                });
                if (logError) console.error("Ledger entry failed:", logError.message);
                return { ok: true, bank: after };
            }
            await sleep(40 * (attempt + 1)); // someone else changed it first, so read again
        }
        throw new Error("bankroll kept changing");
    }

    return {
        read,
        take: (userId, amount, type, note) =>
            update(userId, type, note, (b) => (b >= amount ? b - amount : null)),

        // Paying out must not give up easily: these are the player's chips.
        async give(userId, amount, type, note) {
            for (let attempt = 0; ; attempt++) {
                try {
                    return await update(userId, type, note, (b) => b + amount);
                } catch (err) {
                    if (attempt === 4) {
                        console.error(`❌ UNPAID: ${amount} OTJ Bucks owed to ${userId} (${note}):`, err.message);
                        return { ok: false };
                    }
                    await sleep(500 * 2 ** attempt);
                }
            }
        },

        floor: (userId) =>
            update(userId, "bankroll_floor", "Bankroll floor top-up", (b) => (b < FLOOR ? FLOOR : null)),
    };
}

module.exports = { createWallet };
