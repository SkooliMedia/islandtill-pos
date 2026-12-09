// IslandTill POS — set up a register with a one-time register code (no owner password on the device).
// POST https://<project>.supabase.co/functions/v1/pair   {"code":"K7QF-3MZP"}
// The code (made in Back office → Employees → Register code) is single use and lasts 30 minutes.
// Each register gets its own login, so the owner can cut one off later without affecting the others.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

function secret(n: number) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Use POST." });
  let code = "";
  try { code = String((await req.json()).code || ""); } catch { /* empty */ }
  if (code.replace(/[^A-Za-z0-9]/g, "").length !== 8) return reply(400, { error: "Enter the 8-character register code." });
  const { data: business } = await db.rpc("tally_use_register_code", { p_code: code });
  if (!business) return reply(400, { error: "That code isn’t valid. Codes work once and expire after 30 minutes. Make a new one in the back office." });

  const { data: biz } = await db.from("businesses").select("name").eq("id", business).single();
  const email = `register-${secret(6)}@devices.islandtill.app`, password = secret(24);
  const stamp = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Nassau" });
  const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: `Register set up ${stamp}`, device: true } });
  if (error || !data.user) return reply(500, { error: "Couldn’t set up the register. Try again." });
  const { error: e2 } = await db.from("business_members").insert({ business_id: business, user_id: data.user.id, role: "register" });
  if (e2) return reply(500, { error: "Couldn’t set up the register. Try again." });
  return reply(200, { email, password, business, name: biz?.name || "" });
});
