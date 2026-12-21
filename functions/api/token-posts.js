const MAX_MESSAGE_LENGTH = 1000;
const MAX_BODY_BYTES = 4096;
const POSTS_PER_MINUTE = 10;

export async function onRequestGet({ env, request }) {
  if (!env.TOKEN_POSTS) return json({ error: "Token feed storage is not configured" }, 503);

  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor") || undefined;
  const result = await env.TOKEN_POSTS.list({ prefix: "post:", limit: 50, cursor });
  const posts = await Promise.all(result.keys.map(async ({ name }) => {
    const value = await env.TOKEN_POSTS.get(name, "json");
    return value ? { ...value, id: name } : null;
  }));

  return json({ posts: posts.filter(Boolean), cursor: result.list_complete ? null : result.cursor });
}

export async function onRequestPost({ request, env }) {
  if (!env.TOKEN_POSTS) return json({ error: "Token feed storage is not configured" }, 503);
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) return json({ error: "Post is too large" }, 413);

  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) return json({ error: "Request could not be verified" }, 400);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  const ratePrefix = `rate:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}:`;
  const now = Date.now();
  let body;
  try {
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
      return json({ error: "Post is too large" }, 413);
    }
    body = JSON.parse(rawBody);
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ error: "Invalid post body" }, 400);
  }

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > MAX_MESSAGE_LENGTH) {
    return json({ error: `Message must be between 1 and ${MAX_MESSAGE_LENGTH} characters` }, 400);
  }

  const tokenMint = body.tokenMint || null;
  const tokenName = body.tokenName || null;
  const tokenSymbol = body.tokenSymbol || null;
  if (tokenMint !== null && (typeof tokenMint !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(tokenMint))) {
    return json({ error: "Invalid token mint" }, 400);
  }
  if (tokenName !== null && (typeof tokenName !== "string" || tokenName.length > 64)) {
    return json({ error: "Invalid token name" }, 400);
  }
  if (tokenSymbol !== null && (typeof tokenSymbol !== "string" || tokenSymbol.length > 16)) {
    return json({ error: "Invalid token symbol" }, 400);
  }

  const recentRequests = await env.TOKEN_POSTS.list({ prefix: ratePrefix, limit: 1000 });
  const count = recentRequests.keys.filter(({ name }) => Number(name.split(":")[2]) > now - 60000).length;
  if (count >= POSTS_PER_MINUTE) return json({ error: "Posting limit reached. Try again in a minute." }, 429);
  await env.TOKEN_POSTS.put(`${ratePrefix}${now}:${crypto.randomUUID()}`, "1", { expirationTtl: 120 });

  const createdAt = Date.now();
  const id = `post:${String(9999999999999 - createdAt).padStart(13, "0")}:${crypto.randomUUID()}`;
  const post = { tokenMint, tokenName, tokenSymbol, message, createdAt };
  await env.TOKEN_POSTS.put(id, JSON.stringify(post));
  return json({ post: { ...post, id } }, 201);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
