import { kv } from "@vercel/kv";

export default async function handler(req, res) {
  const { key } = req.query;
  if (!key || Array.isArray(key)) {
    return res.status(400).json({ error: "key is required" });
  }

  if (req.method === "GET") {
    try {
      const value = await kv.get(key);
      return res.status(200).json({ value: value ?? null });
    } catch (e) {
      console.error("kv get failed", e);
      return res.status(500).json({ error: "kv get failed" });
    }
  }

  if (req.method === "POST") {
    try {
      const { value } = req.body || {};
      await kv.set(key, value);
      return res.status(200).json({ ok: true });
    } catch (e) {
      console.error("kv set failed", e);
      return res.status(500).json({ error: "kv set failed" });
    }
  }

  res.setHeader("Allow", ["GET", "POST"]);
  return res.status(405).json({ error: "method not allowed" });
}
