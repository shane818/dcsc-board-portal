// Does what is due after a conflict-of-interest disclosure is signed. Safe to
// call more than once: each step is recorded on the disclosure and never repeated.
//
//   1. Reported a possible conflict → email the Executive Committee (not the
//      answers) that a conflict needs a decision. The filer is left off.
//   2. Countersigned → save a PDF of the signed form to the cycle's Google
//      Drive folder (disclosure_cycles.archive_folder_id).
//   3. Countersigned → email the PDF to the Executive Director and the chair of
//      the Nominating and Governance committee.
//
// Called by the portal right after someone signs or countersigns. Who may call:
// the filer, the cycle's reviewers, or an officer (to retry a step).
//
// Secrets:
//   GOOGLE_SERVICE_ACCOUNT_KEY  existing; the folder must be shared with this
//                               account as Editor (and be in a shared drive)
//   RESEND_API_KEY              optional; without it the emails are skipped and
//                               retried on the next call
//   RESEND_FROM_ADDRESS         optional; defaults to portal@islandpeakcapital.com

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { disclosureDocumentHtml, escapeHtml as esc, formatSignedStamp } from "../_shared/disclosureDocument.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...CORS, "Content-Type": "application/json" } });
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

function safeLogoUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && /\.(png|jpe?g|gif|svg)$/i.test(u.pathname) ? u.href : null;
  } catch {
    return null;
  }
}

// ---------------- Google service account ----------------

let cachedToken: string | null = null;
let tokenExpiresAt = 0;

function b64url(data: Uint8Array): string {
  return btoa(Array.from(data, (b) => String.fromCharCode(b)).join(""))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function googleToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && now < tokenExpiresAt - 60) return cachedToken;
  const { client_email, private_key } = JSON.parse(Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY") ?? "{}");
  if (!client_email || !private_key) throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY is not set");
  const enc = new TextEncoder();
  const unsigned =
    b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" }))) +
    "." +
    b64url(
      enc.encode(
        JSON.stringify({
          iss: client_email,
          scope: "https://www.googleapis.com/auth/drive",
          aud: "https://oauth2.googleapis.com/token",
          iat: now,
          exp: now + 3600,
        }),
      ),
    );
  const pem = private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s/g, "");
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(unsigned)));
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${unsigned}.${b64url(sig)}`,
  });
  if (!res.ok) throw new Error(`Google sign-in failed: ${await res.text()}`);
  const { access_token, expires_in } = await res.json();
  cachedToken = access_token;
  tokenExpiresAt = now + (expires_in ?? 3600);
  return access_token;
}

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3";

function multipart(metadata: unknown, contentType: string, content: Uint8Array): { body: Uint8Array<ArrayBuffer>; type: string } {
  const boundary = "----disclosure_" + crypto.randomUUID();
  const enc = new TextEncoder();
  const head = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + content.length + tail.length);
  body.set(head, 0);
  body.set(content, head.length);
  body.set(tail, head.length + content.length);
  return { body, type: `multipart/related; boundary=${boundary}` };
}

async function driveCreate(token: string, metadata: unknown, contentType: string, content: Uint8Array) {
  const { body, type } = multipart(metadata, contentType, content);
  const res = await fetch(`${DRIVE_UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,webViewLink`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": type },
    body,
  });
  if (!res.ok) throw new Error(`Drive upload failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as { id: string; webViewLink?: string };
}

/** HTML → Google Doc → PDF bytes; the temporary Doc is deleted. */
async function htmlToPdf(token: string, folderId: string, name: string, html: string): Promise<Uint8Array> {
  const doc = await driveCreate(
    token,
    { name: `${name} (temporary)`, mimeType: "application/vnd.google-apps.document", parents: [folderId] },
    "text/html; charset=UTF-8",
    new TextEncoder().encode(html),
  );
  try {
    const res = await fetch(`${DRIVE_API}/files/${doc.id}/export?mimeType=application/pdf&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`PDF export failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    return new Uint8Array(await res.arrayBuffer());
  } finally {
    await fetch(`${DRIVE_API}/files/${doc.id}?supportsAllDrives=true`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }
}

async function driveDownload(token: string, fileId: string): Promise<Uint8Array> {
  const res = await fetch(`${DRIVE_API}/files/${fileId}?alt=media&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Drive download failed (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// ---------------- People ----------------

interface Person {
  id: string;
  full_name: string;
  email: string;
}

async function committeeMembers(
  admin: SupabaseClient,
  namePattern: string,
  role: string | null,
): Promise<Person[]> {
  const { data: committees } = await admin
    .from("committees")
    .select("id")
    .ilike("name", namePattern)
    .eq("is_active", true);
  const ids = (committees ?? []).map((c: { id: string }) => c.id);
  if (ids.length === 0) return [];
  let q = admin
    .from("committee_memberships")
    .select("profile:profiles(id, full_name, email, is_active)")
    .in("committee_id", ids);
  if (role) q = q.eq("role", role);
  const { data } = await q;
  return ((data ?? []) as unknown as { profile: (Person & { is_active: boolean }) | null }[])
    .map((r) => r.profile)
    .filter((p): p is Person & { is_active: boolean } => !!p && p.is_active && !!p.email);
}

async function executiveDirectors(admin: SupabaseClient): Promise<Person[]> {
  const { data } = await admin
    .from("profiles")
    .select("id, full_name, email")
    .eq("is_active", true)
    .ilike("job_title", "%executive director%");
  return ((data ?? []) as Person[]).filter((p) => !!p.email);
}

function unique(people: Person[]): Person[] {
  const seen = new Set<string>();
  return people.filter((p) => {
    const k = p.email.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function sendEmail(opts: {
  apiKey: string;
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
  attachment?: { filename: string; content: string };
}): Promise<boolean> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: opts.from,
      to: opts.to,
      subject: opts.subject,
      text: opts.text,
      html: opts.html,
      ...(opts.attachment ? { attachments: [opts.attachment] } : {}),
    }),
  });
  return res.ok;
}

const BOARD_OFFICER_ROLES = new Set(["chair", "vice_chair", "secretary", "treasurer"]);
const EMAIL_STYLE = "font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2937";
const BUTTON_STYLE =
  "display:inline-block;background:#2B2D6B;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:bold";

// ---------------- Handler ----------------

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Missing Authorization header" }, 401);

  let body: { disclosure_id?: string; portal_url?: string; logo_url?: string; org_name?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  const id = body.disclosure_id;
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "disclosure_id is required" }, 400);
  const portalUrl = safePortalUrl(body.portal_url) ?? safePortalUrl(req.headers.get("Origin"));
  const logoUrl = safeLogoUrl(body.logo_url);
  const orgName = (typeof body.org_name === "string" ? body.org_name : "").trim().slice(0, 60) || "Board";

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const caller = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await caller.auth.getUser();
  if (!user) return json({ error: "Invalid or expired token" }, 401);
  const admin = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: d } = await admin.from("conflict_disclosures").select("*").eq("id", id).maybeSingle();
  if (!d) return json({ error: "Disclosure not found" }, 404);
  const { data: cycle } = await admin
    .from("disclosure_cycles")
    .select("id, title, reviewer_ids, archive_folder_id")
    .eq("id", d.cycle_id)
    .single();
  const { data: me } = await admin.from("profiles").select("role, is_admin, is_active").eq("id", user.id).maybeSingle();
  const allowed =
    !!me?.is_active &&
    (d.profile_id === user.id ||
      (cycle?.reviewer_ids ?? []).includes(user.id) ||
      BOARD_OFFICER_ROLES.has(me.role) ||
      me.is_admin === true);
  if (!allowed || !cycle) return json({ error: "Not allowed" }, 403);
  if (d.status !== "signed" && d.status !== "countersigned") return json({ error: "Not signed yet" }, 409);

  const apiKey = Deno.env.get("RESEND_API_KEY") ?? "";
  const from = `${orgName} Board Portal <${Deno.env.get("RESEND_FROM_ADDRESS") || "portal@islandpeakcapital.com"}>`;
  const link = portalUrl ? `${portalUrl}/disclosures/${d.id}` : null;
  const result: Record<string, string> = {};

  // 1. Possible conflict → Executive Committee
  if (d.has_conflicts === true && !d.conflict_flagged_at) {
    if (!apiKey) {
      result.conflict_flag = "email_not_set_up";
    } else {
      const to = unique(await committeeMembers(admin, "%executive%", null)).filter((p) => p.id !== d.profile_id);
      if (to.length === 0) {
        result.conflict_flag = "no_executive_committee";
      } else {
        const { data: reviewers } = await admin.from("profiles").select("full_name").in("id", cycle.reviewer_ids);
        const reviewerNames = (reviewers ?? []).map((r: { full_name: string }) => r.full_name).join(", ");
        const subject = `Conflict of interest reported: ${d.filer_name}`;
        const lines = [
          `${d.filer_name} reported a possible conflict of interest on their ${cycle.title}.`,
          `Under the conflict of interest policy, the Executive Committee decides how it is handled.`,
          `The reviewers (${reviewerNames}) can read the disclosure in the board portal and will record the committee's decision when they countersign it.`,
        ];
        const ok = await sendEmail({
          apiKey,
          from,
          to: to.map((p) => p.email),
          subject,
          text: lines.join("\n\n") + (link ? `\n\nReviewers can open it here: ${link}` : "") + `\n\n${orgName} Board Portal`,
          html:
            `<div style="${EMAIL_STYLE}">` +
            lines.map((l) => `<p>${esc(l)}</p>`).join("") +
            (link ? `<p><a href="${esc(link)}" style="${BUTTON_STYLE}">Open in the portal (reviewers)</a></p>` : "") +
            `<p>${esc(orgName)} Board Portal</p></div>`,
        });
        if (ok) {
          await admin.from("conflict_disclosures").update({ conflict_flagged_at: new Date().toISOString() }).eq("id", d.id);
          result.conflict_flag = "sent";
        } else {
          result.conflict_flag = "failed";
        }
      }
    }
  }

  if (d.status !== "countersigned") return json(result);

  const fileName = `${d.filer_name} - ${cycle.title}${d.version > 1 ? ` (update ${d.version})` : ""}`
    .replace(/[\\/:*?"<>|]/g, "-")
    .slice(0, 150);
  let pdf: Uint8Array | null = null;
  let driveUrl: string | null = d.archived_file_url;

  // 2. Save the PDF to Drive
  if (!d.archived_file_id) {
    if (!cycle.archive_folder_id) {
      result.archive = "no_folder";
    } else {
      try {
        const doc = disclosureDocumentHtml(d, { logoUrl, portalName: orgName });
        if (!doc) throw new Error("This disclosure has no signed copy");
        const html =
          `<html><head><meta charset="utf-8"></head>` +
          `<body style="font-family:Arial,Helvetica,sans-serif;font-size:10.5pt">${doc}</body></html>`;
        const token = await googleToken();
        pdf = await htmlToPdf(token, cycle.archive_folder_id, fileName, html);
        const file = await driveCreate(
          token,
          { name: `${fileName}.pdf`, mimeType: "application/pdf", parents: [cycle.archive_folder_id] },
          "application/pdf",
          pdf,
        );
        driveUrl = file.webViewLink ?? `https://drive.google.com/file/d/${file.id}/view`;
        await admin
          .from("conflict_disclosures")
          .update({ archived_file_id: file.id, archived_file_url: driveUrl, archived_at: new Date().toISOString() })
          .eq("id", d.id);
        result.archive = "saved";
      } catch (e) {
        result.archive = "failed";
        result.archive_error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      }
    }
  }

  // 3. Email the copy to the Executive Director and the Nominating & Governance chair
  //    (after the Drive copy, so the email can carry it; a failed save is retried first)
  if (!d.copies_sent_at) {
    if (result.archive === "failed") {
      result.copies = "waiting_for_drive_copy";
    } else if (!apiKey) {
      result.copies = "email_not_set_up";
    } else {
      const to = unique([
        ...(await executiveDirectors(admin)),
        ...(await committeeMembers(admin, "%governance%", "chair")),
      ]);
      if (to.length === 0) {
        result.copies = "no_recipients";
      } else {
        if (!pdf && d.archived_file_id) {
          try {
            pdf = await driveDownload(await googleToken(), d.archived_file_id);
          } catch {
            pdf = null;
          }
        }
        const when = d.countersigned_at ? formatSignedStamp(d.countersigned_at) : "";
        const lines = [
          `${d.filer_name}'s ${cycle.title} was countersigned by ${d.countersign_name ?? "a reviewer"}${when ? ` on ${when}` : ""}.`,
          d.has_conflicts
            ? "It reports a possible conflict of interest; the review notes are on the form."
            : "It reports nothing to disclose.",
          pdf ? "The signed copy is attached." : "Open the portal to see the signed copy.",
        ];
        const ok = await sendEmail({
          apiKey,
          from,
          to: to.map((p) => p.email),
          subject: `Signed conflict of interest disclosure: ${d.filer_name}`,
          text:
            lines.join("\n\n") +
            (driveUrl ? `\n\nGoogle Drive copy: ${driveUrl}` : "") +
            (link ? `\n\nIn the portal: ${link}` : "") +
            `\n\n${orgName} Board Portal`,
          html:
            `<div style="${EMAIL_STYLE}">` +
            lines.map((l) => `<p>${esc(l)}</p>`).join("") +
            (link ? `<p><a href="${esc(link)}" style="${BUTTON_STYLE}">Open in the portal</a></p>` : "") +
            (driveUrl ? `<p style="font-size:13px"><a href="${esc(driveUrl)}">Google Drive copy</a></p>` : "") +
            `<p>${esc(orgName)} Board Portal</p></div>`,
          attachment: pdf ? { filename: `${fileName}.pdf`, content: toBase64(pdf) } : undefined,
        });
        if (ok) {
          await admin.from("conflict_disclosures").update({ copies_sent_at: new Date().toISOString() }).eq("id", d.id);
          result.copies = "sent";
        } else {
          result.copies = "failed";
        }
      }
    }
  }

  return json(result);
});
