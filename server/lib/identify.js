// Turns a browser's login token into a user id by asking Supabase, or null if it isn't valid.
const createIdentify = (supabase) => async (token) => {
    if (typeof token !== "string") return null;
    const { data, error } = await supabase.auth.getUser(token);
    return error ? null : data.user.id;
};

module.exports = { createIdentify };
