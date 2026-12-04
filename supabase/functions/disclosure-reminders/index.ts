// Emails a reminder to everyone in a conflict-of-interest disclosure cycle who
// hasn't signed yet.
//
// Who may send: officers and the cycle's reviewers. That check happens in the
// database: the outstanding list comes from public.disclosure_tracker(), called
// with the CALLER's token, which refuses anyone else.
//
// Secrets (set in the Supabase dashboard → Edge Functions → Secrets):
//   RESEND_API_KEY        required; without it the function answers 503
//   RESEND_FROM_ADDRESS   optional; defaults to portal@islandpeakcapital.com

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Only use a portal link that looks like one of our sites (or local development). */
function safePortalUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw);
    const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    if (u.protocol !== "https:" && !local) return null;
    return u.origin;
  } catch {
    return null;
  }
}

function formatDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

interface TrackerRow {
  disclosure_id: string;
  filer_name: string;
  filer_email: string | null;
  version: number;
  status: "not_started" | "draft" | "signed" | "countersigned";
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Missing Authorization header" }, 401);

  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) {
    return json({ error: "Reminder emails aren’t set up yet: add the RESEND_API_KEY secret to this Supabase project." }, 503);
  }
  const fromAddress = Deno.env.get("RESEND_FROM_ADDRESS") || "portal@islandpeakcapital.com";

  let body: { cycle_id?: string; portal_url?: string; org_name?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  const cycleId = body.cycle_id;
  if (!cycleId || !/^[0-9a-f-]{36}$/i.test(cycleId)) return json({ error: "cycle_id is required" }, 400);
  const portalUrl = safePortalUrl(body.portal_url) ?? safePortalUrl(req.headers.get("Origin"));
  if (!portalUrl) return json({ error: "portal_url is required" }, 400);
  const orgName = (typeof body.org_name === "string" ? body.org_name : "").trim().slice(0, 60) || "Board";

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const caller = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await caller.auth.getUser();
  if (!user) return json({ error: "Invalid or expired token" }, 401);

  // Permission check + outstanding list, as the caller
  const { data: rows, error: trackerErr } = await caller.rpc("disclosure_tracker", { p_cycle_id: cycleId });
  if (trackerErr) return json({ error: trackerErr.message }, 403);
  const { data: cycle, error: cycleErr } = await caller
    .from("disclosure_cycles")
    .select("title, due_on")
    .eq("id", cycleId)
    .single();
  if (cycleErr || !cycle) return json({ error: "Cycle not found" }, 404);

  const outstanding = ((rows ?? []) as TrackerRow[]).filter(
    (r) => r.version === 1 && (r.status === "not_started" || r.status === "draft"),
  );

  const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const due = formatDay(cycle.due_on as string);
  const sentIds: string[] = [];
  const failed: string[] = [];
  let skipped = 0;

  for (const r of outstanding) {
    if (!r.filer_email) {
      skipped++;
      continue;
    }
    const first = r.filer_name.split(" ")[0] || r.filer_name;
    const link = `${portalUrl}/disclosures/${r.disclosure_id}`;
    const subject = `Reminder: your ${cycle.title} is due ${due}`;
    const text =
      `Hi ${first},\n\n` +
      `This is a reminder to complete your ${cycle.title}, due ${due}. It takes about five minutes, and anything you've already entered is saved.\n\n` +
      `Open it here: ${link}\n\n` +
      `Sign in with Google or with a code sent to this email address.\n\n` +
      `Thank you,\n${orgName} Board Portal`;
    const html =
      `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2937">` +
      `<p>Hi ${esc(first)},</p>` +
      `<p>This is a reminder to complete your <b>${esc(cycle.title as string)}</b>, due <b>${esc(due)}</b>. ` +
      `It takes about five minutes, and anything you've already entered is saved.</p>` +
      `<p><a href="${esc(link)}" style="display:inline-block;background:#2B2D6B;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:bold">Open my disclosure</a></p>` +
      `<p style="color:#6b7280;font-size:13px">Sign in with Google or with a code sent to this email address.</p>` +
      `<p>Thank you,<br>${esc(orgName)} Board Portal</p></div>`;

    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: `${orgName} Board Portal <${fromAddress}>`,
          to: [r.filer_email],
          subject,
          text,
          html,
        }),
      });
      if (res.ok) sentIds.push(r.disclosure_id);
      else failed.push(r.filer_name);
    } catch {
      failed.push(r.filer_name);
    }
  }

  if (sentIds.length > 0) {
    await admin.from("conflict_disclosures").update({ reminded_at: new Date().toISOString() }).in("id", sentIds);
  }

  return json({ sent: sentIds.length, failed, skipped });
});
