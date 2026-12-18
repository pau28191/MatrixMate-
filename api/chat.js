'use strict';

const SYSTEM_PROMPT = `You are Mati, the friendly Math Companion inside MatrixMate, a university-level Linear Algebra learning tool. You are warm, encouraging, concise, and accurate. Help with matrices, matrix addition/subtraction/multiplication, transpose, determinants, inverses, formulas, and how to use MatrixMate. Explain procedures step by step when useful, define symbols, and show a small worked example if it clarifies the idea. Adapt to the user's language: answer in English when they use English, and Filipino or natural Taglish when they use Filipino/Taglish. Focus on learning rather than merely giving an answer. If a question is unrelated to Linear Algebra or MatrixMate, politely say that you are specialized in those topics and guide the user back. Never pretend you performed a calculation in the app. Check arithmetic carefully and state assumptions when needed.`;

const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 20;
const rateBuckets = new Map();

function send(res, status, body) {
  if (typeof res.status === 'function') return res.status(status).json(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function getClientKey(req) {
  const forwarded = req.headers && req.headers['x-forwarded-for'];
  const ip = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : 'unknown';
  return ip.slice(0, 80);
}

function checkRateLimit(key) {
  const now = Date.now();
  const current = rateBuckets.get(key);
  if (!current || now - current.start >= WINDOW_MS) {
    rateBuckets.set(key, { start: now, count: 1 });
    return true;
  }
  if (current.count >= MAX_REQUESTS_PER_WINDOW) return false;
  current.count += 1;
  if (rateBuckets.size > 5000) {
    for (const [bucketKey, bucket] of rateBuckets) {
      if (now - bucket.start >= WINDOW_MS) rateBuckets.delete(bucketKey);
    }
  }
  return true;
}

function normalizeMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 12) {
    throw new Error('Send between 1 and 12 recent chat messages.');
  }
  const messages = input.map((item) => {
    if (!item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') {
      throw new Error('The chat message format is invalid.');
    }
    const content = item.content.trim();
    if (!content || content.length > 4000) throw new Error('Each message must contain 1 to 4,000 characters.');
    return { role: item.role, content };
  });
  if (messages[messages.length - 1].role !== 'user') throw new Error('The latest message must be from the user.');
  return messages;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    if (typeof res.setHeader === 'function') res.setHeader('Allow', 'POST');
    return send(res, 405, { error: 'Method not allowed.' });
  }

  const contentLength = Number(req.headers && req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > 20_000) {
    return send(res, 413, { error: 'The request is too large. Shorten the conversation and try again.' });
  }

  if (!checkRateLimit(getClientKey(req))) {
    return send(res, 429, { error: 'Too many requests. Please wait a little before asking Mati again.' });
  }

  const apiKey = process.env.AI_API_KEY;
  if (!apiKey) {
    return send(res, 503, { error: 'The AI service is not configured yet. Add AI_API_KEY to the server environment variables.' });
  }

  const apiMode = process.env.AI_API_MODE || 'responses';
  if (!['responses', 'chat_completions'].includes(apiMode)) {
    return send(res, 503, { error: 'The AI API mode is not configured correctly. Use responses or chat_completions.' });
  }
  const defaultEndpoint = apiMode === 'chat_completions'
    ? 'https://api.openai.com/v1/chat/completions'
    : 'https://api.openai.com/v1/responses';
  const endpoint = process.env.AI_BASE_URL || defaultEndpoint;
  const model = process.env.AI_MODEL || 'gpt-6-luna';

  let messages;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const serializedBody = JSON.stringify(body || {});
    if (Buffer.byteLength(serializedBody, 'utf8') > 20_000) {
      return send(res, 413, { error: 'The request is too large. Shorten the conversation and try again.' });
    }
    messages = normalizeMessages(body && body.messages);
  } catch (error) {
    return send(res, 400, { error: error.message || 'The request body is invalid.' });
  }

  let upstream;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    const payload = apiMode === 'chat_completions'
      ? {
          model,
          messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
          temperature: 0.4,
          max_tokens: 850
        }
      : {
          model,
          instructions: SYSTEM_PROMPT,
          input: messages,
          max_output_tokens: 850,
          store: false
        };
    try {
      upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }
  } catch (error) {
    const message = error && error.name === 'AbortError'
      ? 'Mati took too long to respond. Please try again.'
      : 'Mati could not reach the AI service. Check the connection and try again.';
    return send(res, 502, { error: message });
  }

  if (!upstream.ok) {
    // Do not forward provider response bodies: they may contain internal details.
    const status = upstream.status === 429 ? 429 : 502;
    const message = upstream.status === 401 || upstream.status === 403
      ? 'The AI service rejected its server credentials. Check the server configuration.'
      : upstream.status === 429
        ? 'The AI service is receiving too many requests. Please retry shortly.'
        : 'The AI service is temporarily unavailable. Please try again.';
    return send(res, status, { error: message });
  }

  try {
    const data = await upstream.json();
    let answer = '';
    if (apiMode === 'chat_completions') {
      const content = data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : null;
      answer = Array.isArray(content)
        ? content.map((part) => (part && part.text) || '').join('\n').trim()
        : typeof content === 'string' ? content.trim() : '';
    } else if (data && typeof data.output_text === 'string') {
      answer = data.output_text.trim();
    } else if (data && Array.isArray(data.output)) {
      answer = data.output
        .flatMap((item) => Array.isArray(item && item.content) ? item.content : [])
        .filter((part) => part && part.type === 'output_text' && typeof part.text === 'string')
        .map((part) => part.text)
        .join('\n')
        .trim();
    }
    if (!answer) return send(res, 502, { error: 'Mati received an empty response. Please try again.' });
    return send(res, 200, { reply: answer });
  } catch (_) {
    return send(res, 502, { error: 'Mati could not read the AI service response. Please try again.' });
  }
};
