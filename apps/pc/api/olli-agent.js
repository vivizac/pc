const SHARED_AGENT_SERVER_URL = 'https://vivizac-feedback.vercel.app/api/olli-agent';

function reviewPreviewEndpoint() {
  if (process.env.VERCEL_ENV !== 'preview') return null;
  try {
    const url = new URL(process.env.OLLI_AUTOMATION_REVIEW_AGENT_URL);
    if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.vercel\.app$/.test(url.hostname) ||
        url.origin === new URL(SHARED_AGENT_SERVER_URL).origin || url.username ||
        url.password || url.port || url.pathname !== '/api/olli-agent' || url.search || url.hash) return null;
    return url.href;
  } catch (_) {
    return null;
  }
}

async function pipeResponse(upstream, res) {
  res.statusCode = upstream.status;

  const contentType = upstream.headers.get('content-type');
  if (contentType) res.setHeader('Content-Type', contentType);

  const cacheControl = upstream.headers.get('cache-control');
  if (cacheControl) res.setHeader('Cache-Control', cacheControl);

  if (!upstream.body || typeof upstream.body.getReader !== 'function') {
    const body = await upstream.text();
    return res.end(body);
  }

  const reader = upstream.body.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) res.write(Buffer.from(value));
  }
  return res.end();
}

export default async function handler(req, res) {
  const requestStartedAt = process.hrtime.bigint();
  let upstreamStartedAt = null;
  let upstreamHeaderDurationMs = null;
  res.once('finish', () => {
    if (process.env.NODE_ENV === 'test' || process.env.OLLI_AGENT_PERF_LOGS === '0') return;
    const durationMs = Math.round((Number(process.hrtime.bigint() - requestStartedAt) / 1e6) * 10) / 10;
    console.info('[OLLI Agent Perf] ' + JSON.stringify({
      version:1,
      phase:'pc_agent_proxy_total',
      status:res.statusCode >= 500 ? 'error' : 'ok',
      durationMs,
      httpStatus:res.statusCode,
      upstreamHeaderDurationMs,
    }));
  });
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ error:'Method not allowed' });
  }

  const body = req.body || {};
  const isReview = String(body.mode || '').trim().slice(0,40) === 'automation_review';
  const endpoint = isReview ? reviewPreviewEndpoint() : SHARED_AGENT_SERVER_URL;
  const headers = { 'Content-Type':'application/json' };
  if (isReview) {
    res.setHeader('Cache-Control','no-store, private');
    if (!endpoint) return res.status(404).json({ok:false,code:'AUTOMATION_REVIEW_DISABLED'});
    const bypass = process.env.OLLI_AUTOMATION_REVIEW_AGENT_PREVIEW_SECRET;
    if (bypass) headers['x-vercel-protection-bypass'] = bypass;
  }
  try {
    upstreamStartedAt = process.hrtime.bigint();
    const upstream = await fetch(endpoint, {
      method:'POST',
      headers,
      body:JSON.stringify(body),
      ...(isReview ? {redirect:'error'} : {}),
    });
    upstreamHeaderDurationMs = Math.round((Number(process.hrtime.bigint() - upstreamStartedAt) / 1e6) * 10) / 10;
    return pipeResponse(upstream, res);
  } catch (error) {
    if (res.writableEnded) return;
    if (isReview) return res.status(502).json({ok:false,code:'AUTOMATION_REVIEW_UNAVAILABLE'});
    return res.status(502).json({
      error:error?.message || '공용 Agent 서버 연결에 실패했습니다.',
    });
  }
}
