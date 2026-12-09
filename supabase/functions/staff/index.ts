// IslandTill POS — back office logins for staff, created by the business owner.
// POST https://<project>.supabase.co/functions/v1/staff   (signed in as the owner)
//   {"action":"create","business":"<id>","email":"...","password":"...","name":"..."}
//   {"action":"password","business":"<id>","user":"<user id>","password":"..."}
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (msg: string, status = 400) => reply(status, { error: msg });

async function isOwner(userId: string, business: string) {
  const { data: adm } = await db.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle();
  if (adm) return true;
  const { data } = await db.from("business_members").select("role").eq("business_id", business).eq("user_id", userId).maybeSingle();
  return data?.role === "owner";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("Use POST.", 405);
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who } = await db.auth.getUser(token);
  if (!who?.user) return fail("Sign in first.", 401);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail("Send JSON."); }
  const business = String(body.business || "");
  if (!business || !(await isOwner(who.user.id, business))) return fail("Only the owner can manage back office logins.", 403);
  const password = String(body.password || "");
  if (password.length < 8) return fail("Use a password of at least 8 characters.");

  if (body.action === "create") {
    const email = String(body.email || "").trim().toLowerCase();
    const name = String(body.name || "").trim().slice(0, 80);
    if (!/^\S+@\S+\.\S+$/.test(email)) return fail("Enter a valid email.");
    // Existing account? Add them to this business, but never change a password they already have.
    const { data: found } = await db.rpc("tally_user_id_by_email", { p_email: email });
    let userId = found as string | null, existed = !!found;
    if (!userId) {
      const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
      if (error || !data.user) return fail(error?.message || "Couldn't create the login.");
      userId = data.user.id;
    }
    const { data: mem } = await db.from("business_members").select("role").eq("business_id", business).eq("user_id", userId).maybeSingle();
    if (mem) return fail(mem.role === "owner" ? "That email is the owner's login." : "That email already has a login here.");
    const { error: e2 } = await db.from("business_members").insert({ business_id: business, user_id: userId, role: "manager" });
    if (e2) return fail(e2.message);
    return reply(200, { ok: true, user: userId, existed });
  }

  if (body.action === "password") {
    const target = String(body.user || "");
    const { data: mem } = await db.from("business_members").select("business_id, role").eq("user_id", target);
    const here = (mem || []).find((m) => m.business_id === business);
    if (!here) return fail("That login isn't part of this business.");
    if (here.role === "owner") return fail("The owner changes their own password with “Forgot your password?”.");
    // Only if every business this person belongs to is one the caller owns.
    for (const m of mem || []) if (!(await isOwner(who.user.id, m.business_id))) return fail("This person also works for another business, so they need to reset their own password.");
    const { error } = await db.auth.admin.updateUserById(target, { password });
    if (error) return fail(error.message);
    return reply(200, { ok: true });
  }
  return fail("Unknown action.");
});
