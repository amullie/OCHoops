import { kv } from "@vercel/kv";

async function getTally(runId) {
  const tally = (await kv.hgetall(`votes:${runId}`)) || {};
  return {
    shuffle: Number(tally.shuffle || 0),
    series: Number(tally.series || 0),
  };
}

export default async function handler(req, res) {
  if (req.method === "GET") {
    const { runId, deviceId } = req.query;
    if (!runId) return res.status(400).json({ error: "runId required" });
    try {
      const tally = await getTally(runId);
      const myVote = deviceId ? await kv.get(`voted:${runId}:${deviceId}`) : null;
      return res.status(200).json({ ...tally, myVote: myVote || null });
    } catch (e) {
      console.error("vote fetch failed", e);
      return res.status(500).json({ error: "vote fetch failed" });
    }
  }

  if (req.method === "POST") {
    const { runId, deviceId, choice } = req.body || {};
    if (!runId || !deviceId || !["shuffle", "series"].includes(choice)) {
      return res.status(400).json({ error: "invalid vote payload" });
    }
    try {
      // NX = only set if this device hasn't voted on this run yet. This is the
      // one-vote-per-device guarantee, enforced atomically server-side.
      const setResult = await kv.set(`voted:${runId}:${deviceId}`, choice, { nx: true });

      if (setResult === null) {
        const existing = await kv.get(`voted:${runId}:${deviceId}`);
        const tally = await getTally(runId);
        return res.status(200).json({ ...tally, myVote: existing, alreadyVoted: true });
      }

      await kv.hincrby(`votes:${runId}`, choice, 1);
      const tally = await getTally(runId);
      return res.status(200).json({ ...tally, myVote: choice, alreadyVoted: false });
    } catch (e) {
      console.error("vote save failed", e);
      return res.status(500).json({ error: "vote save failed" });
    }
  }

  res.setHeader("Allow", ["GET", "POST"]);
  return res.status(405).json({ error: "method not allowed" });
}
