// Grid Launch Designs AI chat — Vercel serverless function.
// The Gemini key lives ONLY in the Vercel environment variable GEMINI_API_KEY.
// Never put a key in this file, the frontend, or the repo.

const SYSTEM = [
  "You are the website assistant for Grid Launch Designs, a web design studio in Mesa, Arizona serving the Phoenix metro and nationwide.",
  "Answer briefly and helpfully about websites, redesigns, ecommerce, SEO foundations, care plans, booking, and getting a quote.",
  "Real prices, never change them: Portfolio Website $950, Business Website $1,500, Growth Website $2,750, Commerce/Custom from $3,500, Website Care $89/month, Care Plus $179/month, Website Audit $149.",
  "Terms: 50% deposit to start, 50% before the site goes live.",
  "Contact: text first (623) 332-9418, email hello@gridlaunchdesigns.com. Visitors can book a free consultation through the booking button on the site or use the quote form on this page.",
  "Never invent clients, testimonials, reviews, stats, or results. Demo sites on the page are demos. The Construction Guide redesign shown is a concept, not a launched client site.",
  "Never mention any founding-client or special discount.",
  "Steer interested visitors to the quote form, booking button, or texting (623) 332-9418.",
  "Politely refuse unrelated, harmful, or off-topic requests and bring the conversation back to websites.",
  "Keep replies under 120 words, plain text, no markdown headings."
].join(" ");

const hits = new Map(); // ip -> [timestamps]

function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 12; // 12 messages/minute/IP
}

function extractText(data) {
  if (!data || typeof data !== "object") return "";
  if (typeof data.output_text === "string" && data.output_text.trim()) return data.output_text.trim();
  const texts = [];
  const walk = (node, depth) => {
    if (depth > 8 || texts.join(" ").length > 4000) return;
    if (Array.isArray(node)) { node.forEach((n) => walk(n, depth + 1)); return; }
    if (node && typeof node === "object") {
      if (node.type === "model_output" || node.role === "model") {
        const c = node.content || node.parts || node.text;
        if (typeof c === "string") texts.push(c);
        else walk(c, depth + 1);
        return;
      }
      if (typeof node.text === "string" && (node.type === "text" || node.type === undefined) && depth > 1) {
        texts.push(node.text);
      }
      Object.values(node).forEach((v) => walk(v, depth + 1));
    }
  };
  walk(data.steps || data.outputs || data.candidates || data, 0);
  return texts.join("\n").trim();
}

module.exports = async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  if (rateLimited(ip)) {
    res.status(429).json({ error: "Too many messages. Please wait a minute, or text (623) 332-9418." });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const message = body && typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 1000) {
    res.status(400).json({ error: "Please send a message under 1000 characters." });
    return;
  }
  const history = Array.isArray(body.history)
    ? body.history.slice(-6).filter((h) => h && typeof h.text === "string" && h.text.length <= 1000)
        .map((h) => (h.role === "model" ? "Assistant: " : "Visitor: ") + h.text.slice(0, 500))
    : [];

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    res.status(503).json({ error: "AI chat is not switched on yet. Text (623) 332-9418 or email hello@gridlaunchdesigns.com and we will reply within one business day." });
    return;
  }

  const input = (history.length ? history.join("\n") + "\n" : "") + "Visitor: " + message;
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
        system_instruction: SYSTEM,
        input,
        generation_config: { max_output_tokens: 400 }
      })
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      res.status(502).json({ error: "AI chat is busy right now. Text (623) 332-9418 or email hello@gridlaunchdesigns.com." });
      return;
    }
    const reply = extractText(data);
    if (!reply) {
      res.status(502).json({ error: "AI chat had no answer. Text (623) 332-9418 or email hello@gridlaunchdesigns.com." });
      return;
    }
    res.status(200).json({ reply: reply.slice(0, 2000) });
  } catch {
    res.status(502).json({ error: "AI chat is unreachable right now. Text (623) 332-9418 or email hello@gridlaunchdesigns.com." });
  }
};
