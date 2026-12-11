// IslandTill POS — email an invoice PDF to a customer through Brevo.
// POST https://<project>.supabase.co/functions/v1/send-invoice   (signed in as the owner or a staff login of the business)
// { business, to, subject, message, filename, pdf (base64), fromName, replyTo }
// Needs the secrets BREVO_API_KEY and INVOICE_FROM_EMAIL (a sender address verified in Brevo).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const KEY = Deno.env.get("BREVO_API_KEY") || "";
const FROM = Deno.env.get("INVOICE_FROM_EMAIL") || "";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Use POST." });
  if (!KEY || !FROM) return reply(503, { error: "not_setup" });

  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who } = await db.auth.getUser(token);
  if (!who?.user) return reply(401, { error: "Sign in again." });
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return reply(400, { error: "Send JSON." }); }

  const business = String(b.business || "");
  const { data: adm } = await db.from("platform_admins").select("user_id").eq("user_id", who.user.id).maybeSingle();
  const { data: mem } = await db.from("business_members").select("role").eq("business_id", business).eq("user_id", who.user.id).maybeSingle();
  if (!adm && !(mem && ["owner", "manager"].includes(mem.role))) return reply(403, { error: "You can’t send invoices for this business." });
  const { data: biz } = await db.from("businesses").select("name, owner_email").eq("id", business).maybeSingle();
  if (!biz) return reply(404, { error: "Business not found." });

  const to = String(b.to || "").trim().toLowerCase();
  if (!isEmail(to)) return reply(400, { error: "Enter a valid email address." });
  const pdf = String(b.pdf || "");
  if (!pdf || pdf.length > 7_000_000) return reply(400, { error: "The PDF is missing or too large." });
  const subject = String(b.subject || "Invoice").slice(0, 200);
  const message = String(b.message || "").slice(0, 3000);
  const fromName = String(b.fromName || biz.name || "IslandTill POS").slice(0, 80);
  const replyTo = String(b.replyTo || biz.owner_email || "").trim();
  const filename = (String(b.filename || "Invoice.pdf").replace(/[\\/:*?"<>|]+/g, "").slice(0, 120)) || "Invoice.pdf";

  const payUrl = String(b.payUrl || "");
  const pay = payUrl.startsWith("https://islandtill.netlify.app/pay/") ? payUrl : "";
  const payLabel = String(b.payLabel || "Pay now with SunCash").slice(0, 80);
  const msg = pay ? message.replace(/\n*Pay online: \S+/, "") : message;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#13222b">
    <p>${esc(msg).replace(/\n/g, "<br>")}</p>
    ${pay ? `<p style="margin:22px 0"><a href="${esc(pay)}" style="background:#f2b705;color:#1c1400;font-weight:bold;text-decoration:none;padding:13px 22px;border-radius:8px;display:inline-block">${esc(payLabel)}</a></p>` : ""}
    <p style="color:#566771;font-size:13px">Your invoice is attached as a PDF.</p>
    <p style="color:#566771;font-size:13px">${esc(fromName)}</p></div>`;
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": KEY, "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      sender: { name: fromName, email: FROM },
      to: [{ email: to }],
      ...(isEmail(replyTo) ? { replyTo: { email: replyTo, name: fromName } } : {}),
      subject, htmlContent: html, textContent: msg + (pay ? `\n\nPay online: ${pay}` : ""),
      attachment: [{ name: filename.endsWith(".pdf") ? filename : filename + ".pdf", content: pdf }],
    }),
  });
  if (!r.ok) {
    const t = await r.text();
    const why = /sender|not valid|verif/i.test(t) ? "The sending address isn’t verified in Brevo." : r.status === 401 ? "The Brevo key isn’t valid." : "Brevo couldn’t send the email.";
    console.error("brevo", r.status, t.slice(0, 300));
    return reply(502, { error: why });
  }
  return reply(200, { ok: true });
});
