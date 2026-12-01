// Daily keep-alive. Supabase's free plan pauses a project after ~7 days with no
// database activity, and the boards only meet every 6-8 weeks. The Vercel cron in
// vercel.json calls this once a day; each deployment (DCSC, DC SCORES) reads from
// its own Supabase project using the same env vars the site is built with.
export async function GET(request: Request): Promise<Response> {
  // Vercel sends this header on cron runs when CRON_SECRET is configured.
  const secret = process.env.CRON_SECRET
  if (secret && request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 })
  }

  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) {
    return Response.json({ ok: false, error: 'Supabase env vars missing' }, { status: 500 })
  }

  // A real table query (not just a health ping) so it counts as database activity.
  const res = await fetch(`${url}/rest/v1/committees?select=id&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  })
  return Response.json(
    { ok: res.ok, status: res.status, checkedAt: new Date().toISOString() },
    { status: res.ok ? 200 : 502 }
  )
}
