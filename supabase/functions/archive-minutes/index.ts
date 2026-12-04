// Archive approved minutes:
//   1. Receive markdown content + meeting metadata from the client
//   2. Convert markdown -> HTML
//   3. Use Google Drive API to create a Google Doc in the Approved Minutes folder
//   4. Export that Doc as PDF
//   5. Upload the PDF to the same folder
//   6. Delete the intermediate Google Doc
//   7. Return the PDF's file ID + webViewLink to the client
//
// Auth: Caller must have a valid Supabase auth token AND be an officer.
//
// Service account: needs at least the broader `drive` scope (not `drive.readonly`)
//   and the target folder must be shared with the service account as Editor.
// Configured via secrets:
//   GOOGLE_SERVICE_ACCOUNT_KEY (existing, reused from drive function)
//   APPROVED_MINUTES_FOLDER_ID (new, set per Supabase project)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ---------------- CORS ----------------

function getCorsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...getCorsHeaders(), "Content-Type": "application/json" },
  });
}

function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

// ---------------- Google Service Account ----------------

let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;

function base64UrlEncode(data: Uint8Array): string {
  const binString = Array.from(data, (b) => String.fromCharCode(b)).join("");
  return btoa(binString).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function textToBase64Url(text: string): string {
  return base64UrlEncode(new TextEncoder().encode(text));
}

async function getGoogleAccessToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && now < tokenExpiresAt - 60) {
    return cachedAccessToken;
  }

  const keyJson = JSON.parse(Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY") ?? "{}");
  const { client_email, private_key } = keyJson;
  if (!client_email || !private_key) {
    throw new Error("Invalid GOOGLE_SERVICE_ACCOUNT_KEY");
  }

  const header = textToBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = textToBase64Url(
    JSON.stringify({
      iss: client_email,
      // BROADER scope than drive function — needs write access to create + export + delete files
      scope: "https://www.googleapis.com/auth/drive",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const unsignedJwt = `${header}.${claims}`;

  const pemBody = private_key
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s/g, "");
  const keyData = Uint8Array.from(atob(pemBody), (c) => c.charCodeAt(0));

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    keyData,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsignedJwt)
  );
  const signedJwt = `${unsignedJwt}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${signedJwt}`,
  });

  if (!tokenRes.ok) {
    throw new Error(`Google token exchange failed: ${await tokenRes.text()}`);
  }

  const { access_token, expires_in } = await tokenRes.json();
  cachedAccessToken = access_token;
  tokenExpiresAt = now + (expires_in ?? 3600);
  return access_token;
}

// ---------------- Markdown → HTML ----------------

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderInline(text: string): string {
  // Escape first, then apply formatting
  let out = escapeHtml(text);
  // Bold: **text**
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  // Italic: *text*
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  return out;
}

/**
 * Renders minutes in the club's approved format (see the October 28 and
 * November 18, 2025 minutes): the logo, then the title block centered and bold
 * (the "# " line plus the lines directly under it), plain bold section
 * headings, and lines that sit together (e.g. Moved by / Seconded by / result)
 * kept together as one paragraph. Inline styles, because Google Docs' HTML
 * import ignores most stylesheet rules.
 */
function markdownToHtml(markdown: string, logoUrl: string | null): string {
  const FONT = "font-family:Arial,Helvetica,sans-serif;color:#000000;";
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  // Title block
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i < lines.length && lines[i].startsWith("# ")) {
    if (logoUrl) {
      out.push(`<p style="text-align:center;margin:0 0 10pt 0"><img src="${escapeHtml(logoUrl)}" alt="" height="110"></p>`);
    }
    const title: string[] = [lines[i].slice(2)];
    i++;
    while (i < lines.length && lines[i].trim() !== "" && !lines[i].startsWith("#")) {
      title.push(lines[i].trim().replace(/^\*\*(.*)\*\*$/, "$1"));
      i++;
    }
    for (const t of title) {
      out.push(`<p style="${FONT}text-align:center;font-size:14pt;font-weight:bold;margin:0 0 12pt 0">${renderInline(t)}</p>`);
    }
    out.push(`<p style="margin:0 0 6pt 0">&nbsp;</p>`);
  }

  let para: string[] = [];
  let list: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p style="${FONT}font-size:11pt;line-height:1.35;margin:0 0 10pt 0">${para.join("<br>")}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list.length) out.push(`<ul style="${FONT}font-size:11pt;margin:0 0 10pt 0">${list.join("")}</ul>`);
    list = [];
  };

  for (; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (line.trim() === "") {
      flushPara();
      flushList();
    } else if (/^#{1,3} /.test(line)) {
      flushPara();
      flushList();
      const level = line.indexOf(" ");
      const size = level === 1 ? "13pt" : level === 2 ? "11.5pt" : "11pt";
      out.push(`<p style="${FONT}font-size:${size};font-weight:bold;margin:14pt 0 6pt 0">${renderInline(line.slice(level + 1))}</p>`);
    } else if (line.startsWith("- ")) {
      flushPara();
      list.push(`<li>${renderInline(line.slice(2))}</li>`);
    } else {
      flushList();
      para.push(renderInline(line));
    }
  }
  flushPara();
  flushList();

  return `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body style="${FONT}">${out.join("\n")}</body></html>`;
}

/** Only an https image link may be embedded (Drive fetches it during conversion). */
function safeLogoUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && /\.(png|jpe?g|gif|svg)$/i.test(u.pathname) ? u.href : null;
  } catch {
    return null;
  }
}

// ---------------- Drive API helpers ----------------

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3";

interface DriveFileMeta {
  id: string;
  webViewLink?: string;
  name?: string;
}

/** Create a Google Doc by uploading HTML and letting Drive auto-convert. */
async function createGoogleDocFromHtml(
  token: string,
  folderId: string,
  filename: string,
  html: string
): Promise<DriveFileMeta> {
  // Multipart upload: metadata + html body
  const boundary = "----minutes_boundary_" + crypto.randomUUID();
  const metadata = {
    name: filename,
    mimeType: "application/vnd.google-apps.document", // tells Drive to convert
    parents: [folderId],
  };
  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: text/html\r\n\r\n` +
    `${html}\r\n` +
    `--${boundary}--`;

  const res = await fetch(`${DRIVE_UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw new Error(`Drive create-doc failed: ${await res.text()}`);
  }
  return await res.json();
}

/** Export a Google Doc as PDF, returning the PDF bytes. */
async function exportDocAsPdf(token: string, fileId: string): Promise<Uint8Array> {
  const res = await fetch(
    `${DRIVE_API}/files/${fileId}/export?mimeType=application/pdf&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Drive export failed: ${await res.text()}`);
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

/** Upload PDF bytes to a Drive folder. */
async function uploadPdf(
  token: string,
  folderId: string,
  filename: string,
  pdfBytes: Uint8Array
): Promise<DriveFileMeta> {
  const boundary = "----minutes_pdf_boundary_" + crypto.randomUUID();
  const metadata = {
    name: filename,
    mimeType: "application/pdf",
    parents: [folderId],
  };
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/pdf\r\n\r\n`;
  const closingBoundary = `\r\n--${boundary}--`;

  // Concatenate string parts and binary PDF
  const encoder = new TextEncoder();
  const metaBytes = encoder.encode(metaPart);
  const closingBytes = encoder.encode(closingBoundary);
  const body = new Uint8Array(metaBytes.length + pdfBytes.length + closingBytes.length);
  body.set(metaBytes, 0);
  body.set(pdfBytes, metaBytes.length);
  body.set(closingBytes, metaBytes.length + pdfBytes.length);

  const res = await fetch(`${DRIVE_UPLOAD}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw new Error(`Drive upload-pdf failed: ${await res.text()}`);
  }
  return await res.json();
}

async function deleteDriveFile(token: string, fileId: string): Promise<void> {
  await fetch(`${DRIVE_API}/files/${fileId}?supportsAllDrives=true`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  // Ignore errors — best effort cleanup
}

// ---------------- Supabase auth ----------------

function createAuthenticatedClient(authHeader: string) {
  return createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { global: { headers: { Authorization: authHeader } } }
  );
}

// Admin access mirrors public.is_officer(): an active member who holds a board
// officer role OR has the is_admin flag. Staff get access only via is_admin.
const BOARD_OFFICER_ROLES = new Set(["chair", "vice_chair", "secretary", "treasurer"]);

function hasOfficerAccess(
  p: { role?: string | null; is_admin?: boolean | null; is_active?: boolean | null } | null | undefined,
): boolean {
  if (!p || p.is_active === false) return false;
  return BOARD_OFFICER_ROLES.has(p.role as string) || p.is_admin === true;
}

async function checkIsOfficer(
  supabase: ReturnType<typeof createClient>,
  userId: string
): Promise<boolean> {
  const { data } = await supabase
    .from("profiles")
    .select("role, is_admin, is_active")
    .eq("id", userId)
    .single();
  return hasOfficerAccess(data);
}

// ---------------- Filename ----------------

function formatFilename(meetingTitle: string, meetingDate: string): string {
  const d = new Date(meetingDate);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  // Sortable prefix; safe chars only
  const safeTitle = meetingTitle.replace(/[<>:"/\\|?*]/g, "").trim();
  return `${yyyy}-${mm}-${dd} - ${safeTitle}.pdf`;
}

// ---------------- Main handler ----------------

interface ArchivePayload {
  meetingTitle: string;
  meetingDate: string; // ISO
  markdown: string;
  logoUrl?: string; // https link to the organization's logo, shown above the title
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: getCorsHeaders() });
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return errorResponse("Missing Authorization header", 401);
  }

  const supabase = createAuthenticatedClient(authHeader);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return errorResponse("Invalid or expired token", 401);
  }

  const isOfficer = await checkIsOfficer(supabase, user.id);
  if (!isOfficer) {
    return errorResponse("Only officers can archive minutes", 403);
  }

  const folderId = Deno.env.get("APPROVED_MINUTES_FOLDER_ID");
  if (!folderId) {
    return errorResponse(
      "APPROVED_MINUTES_FOLDER_ID secret is not configured for this project",
      500
    );
  }

  if (req.method !== "POST") {
    return errorResponse("Method not allowed", 405);
  }

  let payload: ArchivePayload;
  try {
    payload = (await req.json()) as ArchivePayload;
  } catch {
    return errorResponse("Invalid JSON body", 400);
  }
  if (!payload.meetingTitle || !payload.meetingDate || !payload.markdown) {
    return errorResponse("Missing required fields: meetingTitle, meetingDate, markdown", 400);
  }

  let docId: string | undefined;
  try {
    const token = await getGoogleAccessToken();
    const html = markdownToHtml(payload.markdown, safeLogoUrl(payload.logoUrl));
    const filename = formatFilename(payload.meetingTitle, payload.meetingDate);
    const docFilename = filename.replace(/\.pdf$/, ""); // Doc has no extension

    // 1. Create intermediate Google Doc
    const doc = await createGoogleDocFromHtml(token, folderId, docFilename, html);
    docId = doc.id;

    // 2. Export as PDF
    const pdfBytes = await exportDocAsPdf(token, doc.id);

    // 3. Upload the PDF as a separate file in the same folder
    const pdf = await uploadPdf(token, folderId, filename, pdfBytes);

    // 4. Delete the intermediate Doc (best effort)
    if (docId) {
      await deleteDriveFile(token, docId);
      docId = undefined;
    }

    return jsonResponse({
      fileId: pdf.id,
      webViewLink: pdf.webViewLink ?? `https://drive.google.com/file/d/${pdf.id}/view`,
      filename,
    });
  } catch (e) {
    // Cleanup intermediate doc if it exists
    if (docId) {
      try {
        const token = await getGoogleAccessToken();
        await deleteDriveFile(token, docId);
      } catch { /* ignore */ }
    }
    console.error("[archive-minutes] error:", (e as Error).message);
    return errorResponse((e as Error).message, 500);
  }
});
