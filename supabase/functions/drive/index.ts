import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ---- CORS ----
// Wildcard origin: auth is enforced via the Supabase JWT, so the origin does not
// gate access. Using a static "*" ensures ALL responses (success and error) carry
// matching CORS headers regardless of which portal (DCSC or DC SCORES) calls.
// (A previous per-origin scheme only set the right origin on the OPTIONS preflight
//  but defaulted error/success responses to the DCSC origin, breaking DC SCORES.)

function getCorsHeaders(_requestOrigin?: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Expose-Headers": "content-type, content-disposition, x-file-name, x-file-kind, x-file-source",
  };
}

const corsHeaders: Record<string, string> = getCorsHeaders();

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errorResponse(message: string, status = 400): Response {
  return jsonResponse({ error: message }, status);
}

// ---- Google Service Account Auth ----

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
    throw new Error("Invalid GOOGLE_SERVICE_ACCOUNT_KEY: missing client_email or private_key");
  }

  // Build JWT header and claims
  const header = textToBase64Url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = textToBase64Url(
    JSON.stringify({
      iss: client_email,
      scope: "https://www.googleapis.com/auth/drive.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    })
  );
  const unsignedJwt = `${header}.${claims}`;

  // Import the private key and sign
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

  // Exchange for access token
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${signedJwt}`,
  });

  if (!tokenRes.ok) {
    const err = await tokenRes.text();
    throw new Error(`Google token exchange failed: ${err}`);
  }

  const { access_token, expires_in } = await tokenRes.json();
  cachedAccessToken = access_token;
  tokenExpiresAt = now + (expires_in ?? 3600);

  return access_token;
}

// ---- Google Drive API Helpers ----

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...init, signal: controller.signal }).finally(() =>
    clearTimeout(timeout)
  );
}

async function listFilesInFolder(folderId: string): Promise<unknown[]> {
  const token = await getGoogleAccessToken();
  const query = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const fields = encodeURIComponent(
    "files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink,thumbnailLink)"
  );

  const res = await fetchWithTimeout(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&orderBy=modifiedTime+desc&pageSize=100`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Drive API list failed: ${err}`);
  }

  const data = await res.json();
  return data.files ?? [];
}

async function getFileMetadata(
  fileId: string
): Promise<{ webViewLink: string; name: string; mimeType: string }> {
  const token = await getGoogleAccessToken();
  const fields = encodeURIComponent("id,name,mimeType,webViewLink");

  const res = await fetchWithTimeout(
    `https://www.googleapis.com/drive/v3/files/${fileId}?fields=${fields}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );

  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Drive API get failed: ${err}`);
  }

  return await res.json();
}

// ---- "Share with the portal" helpers ----
// Members share a Drive file (or folder) with the service account's email, then
// paste the link. The portal can then read the file itself, so other board
// members can view it without any Google access of their own.

function portalEmail(): string | null {
  try {
    return JSON.parse(Deno.env.get("GOOGLE_SERVICE_ACCOUNT_KEY") ?? "{}").client_email ?? null;
  } catch {
    return null;
  }
}

const DRIVE_ID = /^[A-Za-z0-9_-]{10,}$/;

/** Mirrors src/lib/driveLinks.ts parseDriveLink(). */
function parseDriveLink(raw: string): { kind: "file" | "folder" | "not_drive" | "invalid"; id?: string } {
  const text = (raw ?? "").trim();
  if (!text) return { kind: "invalid" };
  if (DRIVE_ID.test(text)) return { kind: "file", id: text };
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return { kind: "invalid" };
  }
  if (!/^(drive|docs)\.google\.com$/i.test(u.hostname)) return { kind: "not_drive" };
  const folder = u.pathname.match(/\/folders\/([A-Za-z0-9_-]{10,})/);
  if (folder) return { kind: "folder", id: folder[1] };
  const d = u.pathname.match(/\/d\/([A-Za-z0-9_-]{10,})/);
  if (d) return { kind: "file", id: d[1] };
  const q = u.searchParams.get("id");
  if (q && DRIVE_ID.test(q)) return { kind: "file", id: q };
  return { kind: "invalid" };
}

type FileKind = "doc" | "sheet" | "slides" | "drawing" | "pdf" | "image" | "html" | "office" | "folder" | "other";

/** HTML dashboards are read whole into the browser, so keep them reasonably small. */
const MAX_HTML_BYTES = 15 * 1024 * 1024;

const GOOGLE_EXPORTABLE: Record<string, FileKind> = {
  "application/vnd.google-apps.document": "doc",
  "application/vnd.google-apps.spreadsheet": "sheet",
  "application/vnd.google-apps.presentation": "slides",
  "application/vnd.google-apps.drawing": "drawing",
};

const GOOGLE_EXPORTABLE_KINDS: Record<string, true> = { doc: true, sheet: true, slides: true, drawing: true };

function classify(mimeType: string): FileKind {
  if (GOOGLE_EXPORTABLE[mimeType]) return GOOGLE_EXPORTABLE[mimeType];
  if (mimeType === "application/vnd.google-apps.folder") return "folder";
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType === "text/html" || mimeType === "application/xhtml+xml") return "html";
  if (/msword|ms-excel|ms-powerpoint|officedocument/.test(mimeType)) return "office";
  return "other";
}

interface PortalFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  parents?: string[];
  owners?: { displayName?: string; emailAddress?: string }[];
  driveId?: string;
}

/** Whose Google Drive a file lives in: a person's My Drive, or a shared drive. */
interface FileSource {
  type: "person" | "shared_drive";
  name: string;
  email?: string;
}

const sharedDriveNames = new Map<string, string>();

async function describeSource(meta: PortalFileMeta): Promise<FileSource | null> {
  if (meta.driveId) {
    let name = sharedDriveNames.get(meta.driveId);
    if (!name) {
      try {
        const token = await getGoogleAccessToken();
        const res = await fetchWithTimeout(
          `https://www.googleapis.com/drive/v3/drives/${meta.driveId}?fields=name`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        name = res.ok ? ((await res.json()).name as string) : "a shared drive";
      } catch {
        name = "a shared drive";
      }
      sharedDriveNames.set(meta.driveId, name);
    }
    return { type: "shared_drive", name };
  }
  const owner = meta.owners?.[0];
  if (!owner) return null;
  return {
    type: "person",
    name: owner.displayName || owner.emailAddress || "Unknown",
    email: owner.emailAddress,
  };
}

/** Metadata as the portal (service account) sees it; null = not shared with the portal / not found. */
async function getPortalFileMeta(fileId: string): Promise<PortalFileMeta | null> {
  const token = await getGoogleAccessToken();
  const fields = encodeURIComponent("id,name,mimeType,size,parents,owners(displayName,emailAddress),driveId");
  const res = await fetchWithTimeout(
    `https://www.googleapis.com/drive/v3/files/${fileId}?fields=${fields}&supportsAllDrives=true`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`Drive API get failed: ${await res.text()}`);
  return await res.json();
}

/** Children of a folder the portal can read (works for shared drives too). */
async function listPortalFolder(folderId: string): Promise<{ id: string; name: string; mimeType: string; size?: string; modifiedTime?: string }[]> {
  const token = await getGoogleAccessToken();
  const query = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const fields = encodeURIComponent("nextPageToken,files(id,name,mimeType,size,modifiedTime)");
  const out: { id: string; name: string; mimeType: string; size?: string; modifiedTime?: string }[] = [];
  let pageToken = "";
  do {
    const res = await fetchWithTimeout(
      `https://www.googleapis.com/drive/v3/files?q=${query}&fields=${fields}&orderBy=folder,name_natural&pageSize=200` +
        `&supportsAllDrives=true&includeItemsFromAllDrives=true${pageToken ? `&pageToken=${pageToken}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!res.ok) throw new Error(`Drive API list failed: ${await res.text()}`);
    const data = await res.json();
    out.push(...(data.files ?? []));
    pageToken = data.nextPageToken ?? "";
  } while (pageToken && out.length < 1000);
  return out;
}

/** True when the item sits somewhere inside rootId (checks up to 8 levels of parents). */
async function isInsideFolder(meta: PortalFileMeta, rootId: string): Promise<boolean> {
  let level = meta.parents ?? [];
  const seen = new Set<string>();
  for (let depth = 0; depth < 8 && level.length; depth++) {
    if (level.includes(rootId)) return true;
    const next: string[] = [];
    for (const id of level) {
      if (seen.has(id)) continue;
      seen.add(id);
      const m = await getPortalFileMeta(id);
      if (m?.parents) next.push(...m.parents);
    }
    level = next;
  }
  return false;
}

/**
 * Google often reports only an account's short name (e.g. "jdoe"). When the
 * owner is on the board roster, use their portal name instead. Uses the
 * caller's JWT, so only names the caller may already see are used.
 */
async function withRosterNames(
  supabase: ReturnType<typeof createClient>,
  sources: (FileSource | null)[]
): Promise<void> {
  const emails = [...new Set(sources.filter((x) => x?.type === "person" && x.email).map((x) => x!.email!.toLowerCase()))];
  if (emails.length === 0) return;
  const { data } = await supabase.from("profiles").select("email, full_name").in("email", emails);
  const byEmail = new Map(
    ((data ?? []) as { email: string; full_name: string }[]).map((p) => [p.email.toLowerCase(), p.full_name])
  );
  for (const src of sources) {
    if (src?.type !== "person" || !src.email) continue;
    const rosterName = byEmail.get(src.email.toLowerCase());
    if (rosterName) src.name = rosterName;
    else if (src.name === src.email.split("@")[0]) src.name = src.email; // bare username → show the address
  }
}

// ---- Supabase Helpers ----

function createAuthenticatedClient(authHeader: string) {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

  return createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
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

async function getUserId(supabase: ReturnType<typeof createClient>): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}

async function checkCommitteeAccess(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  committeeId: string
): Promise<{ allowed: boolean; driveFolderId: string | null }> {
  // Load the user's role and whether the committee is restricted
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_admin, is_active")
    .eq("id", userId)
    .single();

  const { data: committeeRow } = await supabase
    .from("committees")
    .select("is_restricted")
    .eq("id", committeeId)
    .single();

  const isRestricted = committeeRow?.is_restricted === true;

  // For restricted committees (e.g. Compensation), the officer/staff bypass does
  // NOT apply — access requires explicit committee membership, full stop.
  // Otherwise officers and admins (matching public.is_officer()) can read any committee.
  const isOfficer = !isRestricted && hasOfficerAccess(profile);

  if (!isOfficer) {
    // Check committee membership
    const { data: membership } = await supabase
      .from("committee_memberships")
      .select("id")
      .eq("profile_id", userId)
      .eq("committee_id", committeeId)
      .maybeSingle();

    if (!membership) {
      return { allowed: false, driveFolderId: null };
    }
  }

  // Get the committee's Drive folder ID
  const { data: committee } = await supabase
    .from("committees")
    .select("drive_folder_id")
    .eq("id", committeeId)
    .single();

  return {
    allowed: true,
    driveFolderId: committee?.drive_folder_id ?? null,
  };
}

// ---- Request Handlers ----

async function handleList(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  committeeId: string
): Promise<Response> {
  const { allowed, driveFolderId } = await checkCommitteeAccess(
    supabase,
    userId,
    committeeId
  );

  if (!allowed) {
    return errorResponse("Not authorized to access this committee", 403);
  }

  // Treat null, empty, or obviously invalid folder IDs as unconfigured
  // Valid Drive folder IDs are 28+ alphanumeric chars (with - and _)
  const trimmed = (driveFolderId ?? "").trim();
  const looksValid = trimmed.length >= 10 && /^[A-Za-z0-9_\-]+$/.test(trimmed);
  if (!looksValid) {
    return jsonResponse({
      files: [],
      message: `No valid Drive folder configured (got: "${trimmed}"). Go to Admin → Committees and paste the folder's Google Drive link.`,
    });
  }

  try {
    const files = await listFilesInFolder(trimmed);
    return jsonResponse({ files });
  } catch (e) {
    return errorResponse(`Failed to list files (folder: "${trimmed}"): ${(e as Error).message}`, 500);
  }
}

async function handleUrl(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  fileId: string,
  committeeId: string
): Promise<Response> {
  const { allowed } = await checkCommitteeAccess(supabase, userId, committeeId);

  if (!allowed) {
    return errorResponse("Not authorized to access this committee", 403);
  }

  try {
    const metadata = await getFileMetadata(fileId);

    // Log the access in the audit log
    await supabase.from("audit_log").insert({
      profile_id: userId,
      action: "download",
      resource_type: "document",
      resource_id: fileId,
      metadata: { filename: metadata.name, mime_type: metadata.mimeType, committee_id: committeeId },
    });

    return jsonResponse(metadata);
  } catch (e) {
    return errorResponse(`Failed to get file URL: ${(e as Error).message}`, 500);
  }
}

async function handleRegister(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  body: {
    drive_file_id: string;
    filename: string;
    mime_type?: string;
    committee_id: string;
    meeting_id?: string;
    description?: string;
    drive_folder_id?: string;
  }
): Promise<Response> {
  if (!body.drive_file_id || !body.filename || !body.committee_id) {
    return errorResponse("Missing required fields: drive_file_id, filename, committee_id");
  }

  const { allowed } = await checkCommitteeAccess(supabase, userId, body.committee_id);

  if (!allowed) {
    return errorResponse("Not authorized to access this committee", 403);
  }

  const { data, error } = await supabase
    .from("document_references")
    .insert({
      drive_file_id: body.drive_file_id,
      drive_folder_id: body.drive_folder_id ?? null,
      filename: body.filename,
      mime_type: body.mime_type ?? null,
      committee_id: body.committee_id,
      meeting_id: body.meeting_id ?? null,
      uploaded_by: userId,
      description: body.description ?? null,
    })
    .select()
    .single();

  if (error) {
    return errorResponse(`Failed to register document: ${error.message}`, 500);
  }

  return jsonResponse(data, 201);
}

async function handleCheck(supabase: ReturnType<typeof createClient>, link: string): Promise<Response> {
  const parsed = parseDriveLink(link);
  if (parsed.kind === "invalid" || parsed.kind === "not_drive") {
    return jsonResponse({ ok: false, reason: parsed.kind });
  }
  const meta = await getPortalFileMeta(parsed.id!);
  if (!meta) return jsonResponse({ ok: false, reason: "not_shared", linkKind: parsed.kind });
  const kind = classify(meta.mimeType);
  return jsonResponse({
    ok: true,
    name: meta.name,
    kind,
    previewable: kind in { doc: 1, sheet: 1, slides: 1, drawing: 1, pdf: 1, image: 1, html: 1 },
    source: await (async () => {
      const src = await describeSource(meta);
      await withRosterNames(supabase, [src]);
      return src;
    })(),
  });
}

/** The saved Drive link for a row the caller can see (RLS), or null. */
async function linkForRow(
  supabase: ReturnType<typeof createClient>,
  source: string,
  rowId: string
): Promise<string | null> {
  const src = CONTENT_SOURCES[source];
  if (!src || !rowId) return null;
  const { data: row } = await supabase.from(src.table).select(src.column).eq("id", rowId).maybeSingle();
  return row ? ((row as Record<string, string | null>)[src.column] ?? null) : null;
}

/**
 * Batch "whose Drive is this from?" for saved links, e.g. a meeting's materials.
 * Body: { items: [{ source, id }] }. Returns { sources: { "<source>:<id>": FileSource | null } }
 * (null = not a Drive file, or not shared with the portal).
 */
async function handleSources(
  supabase: ReturnType<typeof createClient>,
  body: { items?: { source: string; id: string }[] }
): Promise<Response> {
  const items = (body.items ?? []).slice(0, 100);
  const result: Record<string, FileSource | null> = {};
  const queue = [...items];
  async function worker() {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const key = `${item.source}:${item.id}`;
      try {
        const link = await linkForRow(supabase, item.source, item.id);
        const parsed = link ? parseDriveLink(link) : null;
        const meta = parsed && (parsed.kind === "file" || parsed.kind === "folder") ? await getPortalFileMeta(parsed.id!) : null;
        result[key] = meta ? await describeSource(meta) : null;
      } catch {
        result[key] = null;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, items.length) }, worker));
  await withRosterNames(supabase, Object.values(result));
  return jsonResponse({ sources: result });
}

/**
 * Files inside a Drive folder that's saved as a link (a meeting material or
 * board resource). The row is read with the caller's JWT, so RLS decides who
 * may browse it. `sub` opens a subfolder, which must sit inside that folder.
 */
async function handleFolder(
  supabase: ReturnType<typeof createClient>,
  params: URLSearchParams
): Promise<Response> {
  const source = params.get("source") ?? "";
  const rowId = params.get("id") ?? "";
  if (!CONTENT_SOURCES[source] || !rowId) return errorResponse("Unknown source or missing id");
  const link = await linkForRow(supabase, source, rowId);
  if (!link) return errorResponse("Not found, or you do not have access", 403);
  const parsed = parseDriveLink(link);
  if (parsed.kind !== "folder") return jsonResponse({ error: "Not a Drive folder", reason: parsed.kind }, 422);
  const rootId = parsed.id!;

  const rootMeta = await getPortalFileMeta(rootId);
  if (!rootMeta) return jsonResponse({ error: "The portal cannot open this folder", reason: "not_shared" }, 404);

  let current = rootMeta;
  const sub = params.get("sub");
  if (sub && sub !== rootId) {
    if (!DRIVE_ID.test(sub)) return errorResponse("Invalid subfolder");
    const subMeta = await getPortalFileMeta(sub);
    if (!subMeta || classify(subMeta.mimeType) !== "folder" || !(await isInsideFolder(subMeta, rootId))) {
      return errorResponse("That folder is not inside this link", 403);
    }
    current = subMeta;
  }

  const children = await listPortalFolder(current.id);
  const source_ = await describeSource(rootMeta);
  await withRosterNames(supabase, [source_]);
  return jsonResponse({
    root: { id: rootMeta.id, name: rootMeta.name },
    folder: { id: current.id, name: current.name },
    items: children.map((f) => ({
      id: f.id,
      name: f.name,
      kind: classify(f.mimeType),
      size: f.size ? Number(f.size) : null,
      modifiedTime: f.modifiedTime ?? null,
    })),
    source: source_,
  });
}

// Which saved link a viewer may stream. The row is read with the CALLER's JWT,
// so existing RLS decides visibility; raw file IDs are never accepted here.
const CONTENT_SOURCES: Record<string, { table: string; column: string }> = {
  board_resources: { table: "board_resources", column: "drive_url" },
  document_references: { table: "document_references", column: "drive_file_id" },
  agenda_items: { table: "agenda_items", column: "drive_file_url" },
  meeting_minutes: { table: "meeting_minutes", column: "drive_file_url" },
};

async function handleContent(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  params: URLSearchParams
): Promise<Response> {
  const source = params.get("source") ?? "";
  let fileId: string | null = null;
  let committeeFolderId: string | null = null;
  let linkedFolderId: string | null = null;

  if (source === "committee") {
    // Files listed from a committee's Drive folder (Documents / Committees pages)
    const committeeId = params.get("committee_id");
    const requested = params.get("file_id");
    if (!committeeId || !requested || !DRIVE_ID.test(requested)) return errorResponse("Missing committee_id or file_id");
    const { allowed, driveFolderId } = await checkCommitteeAccess(supabase, userId, committeeId);
    if (!allowed) return errorResponse("Not authorized to access this committee", 403);
    fileId = requested;
    committeeFolderId = driveFolderId;
  } else {
    const src = CONTENT_SOURCES[source];
    const rowId = params.get("id");
    if (!src || !rowId) return errorResponse("Unknown source or missing id");
    const { data: row } = await supabase.from(src.table).select(src.column).eq("id", rowId).maybeSingle();
    const link = row ? (row as Record<string, string | null>)[src.column] : null;
    if (!link) return errorResponse("Not found, or you do not have access", 403);
    const parsed = parseDriveLink(link);
    const inFolder = params.get("file_id");
    if (inFolder && parsed.kind === "folder") {
      // A file inside a linked folder: must really be inside it (checked below)
      if (!DRIVE_ID.test(inFolder)) return errorResponse("Invalid file_id");
      fileId = inFolder;
      linkedFolderId = parsed.id!;
    } else {
      if (parsed.kind !== "file") return jsonResponse({ error: "Not a Drive file", reason: parsed.kind }, 422);
      fileId = parsed.id!;
    }
  }

  const meta = await getPortalFileMeta(fileId);
  if (!meta) return jsonResponse({ error: "The portal cannot open this file", reason: "not_shared" }, 404);
  if (committeeFolderId && !(meta.parents ?? []).includes(committeeFolderId)) {
    return errorResponse("File is not in this committee's folder", 403);
  }
  if (linkedFolderId && !(await isInsideFolder(meta, linkedFolderId))) {
    return errorResponse("File is not inside the linked folder", 403);
  }

  const kind = classify(meta.mimeType);
  if (kind === "folder" || kind === "other") {
    return jsonResponse({ error: "This item can't be shown in the portal", reason: kind }, 422);
  }
  if (kind === "html" && Number(meta.size ?? 0) > MAX_HTML_BYTES) {
    return jsonResponse({ error: "File is too large to show in the portal", reason: "too_large" }, 413);
  }

  const token = await getGoogleAccessToken();
  const exportPdf = kind in GOOGLE_EXPORTABLE_KINDS;
  const driveUrl = exportPdf
    ? `https://www.googleapis.com/drive/v3/files/${fileId}/export?mimeType=application%2Fpdf&supportsAllDrives=true`
    : `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`;
  // Timeout covers the response headers only; the body then streams through.
  const res = await fetchWithTimeout(driveUrl, { headers: { Authorization: `Bearer ${token}` } }, 30000);
  if (!res.ok || !res.body) {
    const err = await res.text();
    const tooLarge = /exportSizeLimitExceeded|too large/i.test(err);
    return jsonResponse(
      { error: tooLarge ? "File is too large to show in the portal" : "Drive download failed", reason: tooLarge ? "too_large" : "drive_error" },
      tooLarge ? 413 : 502
    );
  }

  await supabase.from("audit_log").insert({
    profile_id: userId,
    action: "view",
    resource_type: "document",
    resource_id: fileId,
    metadata: { source, row_id: params.get("id"), committee_id: params.get("committee_id"), filename: meta.name },
  });

  const fileSource = await describeSource(meta);
  await withRosterNames(supabase, [fileSource]);

  // HTML is sent as plain text so nothing ever renders it with the portal's
  // privileges; the viewer shows it in a sandboxed frame with its own origin.
  const contentType = exportPdf
    ? "application/pdf"
    : kind === "html"
      ? "text/plain; charset=utf-8"
      : meta.mimeType || "application/octet-stream";
  const fileName = exportPdf ? `${meta.name}.pdf` : meta.name;
  const disposition = kind === "office" || kind === "html" ? "attachment" : "inline";
  return new Response(res.body, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Content-Type": contentType,
      "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "X-File-Name": encodeURIComponent(fileName),
      "X-File-Kind": kind,
      "X-File-Source": encodeURIComponent(JSON.stringify(fileSource)),
      "Cache-Control": "private, no-store",
    },
  });
}

// ---- Main Handler ----

Deno.serve(async (req: Request): Promise<Response> => {
  // Handle CORS preflight
  const requestOrigin = req.headers.get("origin");
  const dynamicCors = getCorsHeaders(requestOrigin);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: dynamicCors });
  }

  // Verify authorization header
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return errorResponse("Missing Authorization header", 401);
  }

  const supabase = createAuthenticatedClient(authHeader);
  const userId = await getUserId(supabase);

  if (!userId) {
    return errorResponse("Invalid or expired token", 401);
  }

  // Route by action query parameter
  const url = new URL(req.url);
  const action = url.searchParams.get("action");

  try {
    if (req.method === "GET" && action === "list") {
      const committeeId = url.searchParams.get("committee_id");
      if (!committeeId) return errorResponse("Missing committee_id parameter");
      return await handleList(supabase, userId, committeeId);
    }

    if (req.method === "GET" && action === "url") {
      const fileId = url.searchParams.get("file_id");
      const committeeId = url.searchParams.get("committee_id");
      if (!fileId || !committeeId) return errorResponse("Missing file_id or committee_id parameter");
      return await handleUrl(supabase, userId, fileId, committeeId);
    }

    if (req.method === "GET" && action === "portal-email") {
      return jsonResponse({ email: portalEmail() });
    }

    if (req.method === "GET" && action === "check") {
      return await handleCheck(supabase, url.searchParams.get("url") ?? "");
    }

    if (req.method === "POST" && action === "sources") {
      return await handleSources(supabase, await req.json());
    }

    if (req.method === "GET" && action === "folder") {
      return await handleFolder(supabase, url.searchParams);
    }

    if (req.method === "GET" && action === "content") {
      return await handleContent(supabase, userId, url.searchParams);
    }

    if (req.method === "POST" && action === "register") {
      const body = await req.json();
      return await handleRegister(supabase, userId, body);
    }

    return errorResponse("Unknown action. Use: list, url, check, content, folder, portal-email or register", 404);
  } catch (e) {
    return errorResponse(`Internal error: ${(e as Error).message}`, 500);
  }
});
