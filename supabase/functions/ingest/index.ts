// IslandTill POS — record payments made in other systems (HostView, Skooli Concierge, ...)
// POST https://<project>.supabase.co/functions/v1/ingest
// Header:  x-islandtill-key: itk_...   (created in Back office → Connections)
// Body (JSON):
// {
//   "event": "payment" | "refund",          // default "payment"
//   "id": "INV-1042",                        // your own unique payment id (used to avoid duplicates)
//   "amount": 65.00,                         // total paid, including any VAT
//   "tax": 0,                                // VAT included in amount (optional)
//   "paid_at": "2026-12-09T15:04:00Z",       // optional, defaults to now
//   "method": "SunCash",                     // how the customer paid (shown on the receipt)
//   "description": "Skooli VOD — 3 months",  // used when there are no items
//   "items": [{"name": "Skooli VOD 3 months", "qty": 1, "price": 65}],  // optional
//   "customer": {"name": "Kenya Rolle", "email": "kenya@example.com", "phone": "242-555-0100"},
//   "reference": "SunCash TX 88231"          // optional, shown on the receipt
// }
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-islandtill-key, authorization, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const clean = (v: unknown, max = 200) => String(v ?? "").trim().slice(0, max);

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Use POST." });

  const key = req.headers.get("x-islandtill-key") || "";
  if (!key.startsWith("itk_")) return reply(401, { error: "Missing or invalid x-islandtill-key header." });
  const { data: conn } = await db.from("integration_keys").select("id,business_id,label,uses").eq("key_hash", await sha256(key)).maybeSingle();
  if (!conn) return reply(401, { error: "This connection key isn't valid. It may have been removed." });

  let body: any;
  try { body = await req.json(); } catch { return reply(400, { error: "Body must be JSON." }); }
  const event = body.event === "refund" ? "refund" : "payment";
  const extId = clean(body.id, 120);
  if (!extId) return reply(400, { error: "Send a unique id for each payment." });
  const receiptId = `ext:${conn.id}:${extId}`;

  const { data: biz } = await db.from("businesses").select("id,tax_rate").eq("id", conn.business_id).single();
  await db.from("integration_keys").update({ last_used_at: new Date().toISOString(), uses: (conn.uses || 0) + 1 }).eq("id", conn.id);

  if (event === "refund") {
    const { data: rec } = await db.from("records").select("data").eq("business_id", biz.id).eq("kind", "receipt").eq("id", receiptId).maybeSingle();
    if (!rec) return reply(404, { error: `No payment with id ${extId} was recorded.` });
    if (rec.data.refunded) return reply(200, { ok: true, already: true, receipt: rec.data.no });
    const data = { ...rec.data, refunded: true, refundAt: clean(body.refunded_at) || new Date().toISOString(), refundBy: null, refundNote: `Refunded in ${conn.label}` };
    await db.from("records").update({ data, updated_at: new Date().toISOString() }).eq("business_id", biz.id).eq("kind", "receipt").eq("id", receiptId);
    return reply(200, { ok: true, refunded: true, receipt: data.no });
  }

  const amount = Number(body.amount);
  if (!(amount > 0)) return reply(400, { error: "amount must be a number above 0." });
  const tax = Math.max(0, Math.min(Number(body.tax) || 0, amount));
  let at = new Date();
  if (body.paid_at) { const d = new Date(body.paid_at); if (!isNaN(+d)) at = d; }

  // Match the customer by email or phone, or add them.
  let customerId: string | null = null;
  const c = body.customer || {};
  const email = clean(c.email, 160).toLowerCase(), phone = clean(c.phone, 40), name = clean(c.name, 120);
  if (email || phone || name) {
    const { data: custs } = await db.from("records").select("id,data").eq("business_id", biz.id).eq("kind", "customer");
    const digits = phone.replace(/\D/g, "");
    const hit = (custs || []).find((x: any) =>
      (email && String(x.data.email || "").toLowerCase() === email) ||
      (digits.length >= 7 && String(x.data.phone || "").replace(/\D/g, "") === digits));
    if (hit) customerId = hit.id;
    else if (name || email) {
      customerId = crypto.randomUUID();
      await db.from("records").insert({
        business_id: biz.id, kind: "customer", id: customerId,
        data: { id: customerId, name: name || email, phone, email, address: "", code: "", note: `Added from ${conn.label}`, createdAt: at.toISOString().slice(0, 10) },
      });
    }
  }

  const items = Array.isArray(body.items) && body.items.length
    ? body.items.slice(0, 100).map((i: any) => ({ itemId: null, name: clean(i.name, 120) || "Item", qty: Math.max(1, Number(i.qty) || 1), price: r2(Number(i.price) || 0), cost: 0, mods: [] }))
    : [{ itemId: null, name: clean(body.description, 120) || `${conn.label} payment`, qty: 1, price: r2(amount), cost: 0, mods: [] }];
  const ref = clean(body.reference || extId, 80);
  const receipt = {
    id: receiptId, no: `WEB-${extId.replace(/[^A-Za-z0-9]/g, "").slice(-10).toUpperCase() || Date.now()}`,
    at: at.toISOString(), empId: null, lines: items, discount: null, disc: 0, pts: 0,
    sub: r2(amount - tax), tax: r2(tax), total: r2(amount), taxRate: Number(biz.tax_rate),
    method: "online", payMethod: clean(body.method, 40) || "Online", tendered: r2(amount), change: 0,
    refunded: false, refundAt: null, refundBy: null, ageCheckedBy: null, ticketName: null,
    customerId, pointsEarned: 0, pointsBalance: 0, source: conn.label, sourceRef: ref,
  };
  const { error } = await db.from("records").insert({ business_id: biz.id, kind: "receipt", id: receiptId, data: receipt, ts: receipt.at });
  if (error) {
    if (error.code === "23505") return reply(200, { ok: true, duplicate: true, receipt: receipt.no });
    return reply(500, { error: error.message });
  }
  return reply(200, { ok: true, receipt: receipt.no });
});
