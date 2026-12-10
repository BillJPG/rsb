// GET /api/health → { ok, openrouterKey, model, anamKey, region }
// Deploy check only: says WHETHER keys are set on the server, never their values.
export async function GET(): Promise<Response> {
  const key = (process.env.OPENROUTER_API_KEY ?? '').trim()
  return Response.json(
    {
      ok: true,
      openrouterKey: key.length > 0,
      model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
      anamKey: !!(process.env.ANAM_API_KEY ?? '').trim(),
      region: process.env.VERCEL_REGION ?? null,
      env: process.env.VERCEL_ENV ?? 'local',
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}
