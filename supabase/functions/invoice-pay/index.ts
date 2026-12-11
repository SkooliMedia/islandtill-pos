// IslandTill POS — "Pay now with SunCash" for invoices.
//   POST {b, i, t, action:"info"|"start"}  from the pay page (islandtill.netlify.app/pay/)
//   GET  /invoice-pay/cb/<online payment id>/<result>  SunCash sends the customer back here
// The payment is only recorded after SunCash confirms it (get_checkout_details: PROCESSED, same amount).
// Secrets: SUNCASH_USER, SUNCASH_PASS, SUNCASH_MERCHANT, SUNCASH_ENV ("prod"), optional SUNCASH_METHODS.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ENV = (Deno.env.get("SUNCASH_ENV") || "dev").toLowerCase();
const BASE = ENV === "prod" ? "https://prod.mysuncash.com/api" : "http://dev.mysuncash.com/api";
const WEB = "https://islandtill.netlify.app/pay/";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info", "Access-Control-Allow-Methods": "POST, GET, OPTIONS" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const r2 = (n: number) => Math.round(n * 100) / 100;
const clean = (s: unknown, n: number) => String(s ?? "").replace(/[|~]/g, " ").trim().slice(0, n);

async function post(url: string, params: Record<string, string>) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params).toString() });
  const t = await r.text(); try { return JSON.parse(t); } catch { return { _raw: t.slice(0, 300) }; }
}
const ok = (j: any) => j && (j.ResponseCode === "YES" || j.Success === "YES");
async function login() {
  const j = await post(`${BASE}/business.php`, { method: "business_login", P01: Deno.env.get("SUNCASH_USER") || "", P02: Deno.env.get("SUNCASH_PASS") || "" });
  const sid = j?.ResponseMessage?.SessionID; if (!sid) throw new Error("SunCash login failed"); return sid as string;
}
async function load(b: string, i: string, t: string) {
  if (!b || !i || !t || t.length < 16) return { err: "This payment link isn’t complete." };
  const { data: biz } = await db.from("businesses").select("id, name, logo, currency, online_pay").eq("id", b).maybeSingle();
  if (!biz) return { err: "This payment link isn’t valid." };
  if (!biz.online_pay) return { err: "Online payment isn’t switched on for this business." };
  const { data: rec } = await db.from("records").select("data").eq("business_id", b).eq("kind", "invoice").eq("id", i).maybeSingle();
  const inv: any = rec?.data;
  if (!inv || inv.payToken !== t) return { err: "This payment link isn’t valid." };
  return { biz, inv };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const path = new URL(req.url).pathname.split("/").filter(Boolean), at = path.indexOf("invoice-pay");
  const rest = at >= 0 ? path.slice(at + 1) : [];

  // SunCash sends the customer back here
  if (rest[0] === "cb") {
    const opId = rest[1] || "", b64 = rest[rest.length - 1] || "";
    const back = async (status: string) => {
      const { data: op } = await db.from("online_payments").select("business_id, invoice_id").eq("id", opId).maybeSingle();
      let q = `done=${status}`;
      if (op) { const { data: rec } = await db.from("records").select("data").eq("business_id", op.business_id).eq("kind", "invoice").eq("id", op.invoice_id).maybeSingle();
        const t = (rec?.data as any)?.payToken; if (t) q += `&b=${op.business_id}&i=${encodeURIComponent(op.invoice_id)}&t=${encodeURIComponent(t)}`; }
      return Response.redirect(WEB + "?" + q, 302);
    };
    try {
      const { data: op } = await db.from("online_payments").select("*").eq("id", opId).maybeSingle();
      if (!op) return back("error");
      if (op.status === "paid") return back("success");
      let said = ""; try { said = (atob(decodeURIComponent(b64)).split("||").find((p) => /success|cancel|fail/i.test(p)) || "").toLowerCase(); } catch { /* verify below */ }
      if (said && !said.includes("success")) { await db.from("online_payments").update({ status: "cancelled" }).eq("id", op.id); return back("cancel"); }
      const sid = await login();
      const det = await post(`${BASE}/business.php`, { method: "get_checkout_details", P01: sid, P02: String(op.suncash_ref || "") });
      const m = det?.ResponseMessage || {}, amt = Number(m.total_amount ?? m.amount ?? NaN);
      if (ok(det) && String(m.status || "").toUpperCase() === "PROCESSED" && Number.isFinite(amt) && Math.abs(amt - Number(op.amount)) < 0.01) {
        const { error } = await db.rpc("record_online_invoice_payment", { p_op: op.id });
        return back(error ? "pending" : "success");
      }
      return back("pending");
    } catch { return back("pending"); }
  }

  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  let body: any = {}; try { body = await req.json(); } catch { /* empty */ }
  const L: any = await load(String(body.b || ""), String(body.i || ""), String(body.t || ""));
  if (L.err) return json({ error: L.err }, 404);
  const { biz, inv } = L, due = r2(Number(inv.payDue ?? 0)), cur = biz.currency || "B$";
  const info = { business: biz.name, logo: biz.logo || null, currency: cur, no: inv.no, customer: inv.billTo?.name || "", total: r2(Number(inv.total || 0)), due,
    dueDate: inv.due || null, status: inv.status === "void" ? "void" : due <= 0 ? "paid" : "open" };
  if (body.action !== "start") return json(info);
  if (info.status === "void") return json({ error: "This invoice was cancelled." }, 409);
  if (info.status === "paid") return json({ error: "This invoice is already paid." }, 409);
  if (!Deno.env.get("SUNCASH_USER") || !Deno.env.get("SUNCASH_MERCHANT")) return json({ error: "Online payment isn’t set up yet." }, 503);

  const { data: op, error: e1 } = await db.from("online_payments").insert({ business_id: biz.id, invoice_id: String(body.i), amount: due }).select("id").single();
  if (e1 || !op) return json({ error: "Couldn’t start the payment. Try again." }, 500);
  try {
    const sid = await login(), bt = inv.billTo || {};
    const resp = await post(`${BASE}/checkout.php`, { method: "paymentv2", P01: sid, P02: Deno.env.get("SUNCASH_MERCHANT") || "", P03: due.toFixed(2),
      P04: `${inv.no}-${op.id.slice(0, 6)}`, P05: `${URL_}/functions/v1/invoice-pay/cb/${op.id}`, P06: `${clean(biz.name, 40)} invoice ${clean(inv.no, 20)}|1|${due.toFixed(2)}`,
      P07: String(inv.customerId || body.i), P08: "Sale", P09: Deno.env.get("SUNCASH_METHODS") || "0", P10: clean(bt.name, 60) || "Customer", P11: clean(bt.phone, 30), P12: clean(bt.email, 80) });
    const url = resp?.ResponseMessage?.url;
    if (!ok(resp) || !url) { await db.from("online_payments").update({ status: "failed" }).eq("id", op.id); console.error("suncash", JSON.stringify(resp).slice(0, 300)); return json({ error: "SunCash didn’t start the payment. Try again in a minute." }, 502); }
    await db.from("online_payments").update({ suncash_ref: String(resp.ResponseMessage.reference_id || "") }).eq("id", op.id);
    return json({ url });
  } catch (e) {
    await db.from("online_payments").update({ status: "failed" }).eq("id", op.id);
    return json({ error: "Couldn’t reach SunCash. Try again in a minute." }, 502);
  }
});
