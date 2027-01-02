import { supabase } from './supabase';

// Proof of who is signed in, for the game server to check with Supabase.
export async function loginToken() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token;
}
