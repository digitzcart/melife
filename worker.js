// Melife AI proxy — Cloudflare Worker
// Brain = Claude (Anthropic API, uses your Max plan's monthly API credits).
// Voice transcription (iPhone) = Gemini, only if you also add a GEMINI_KEY secret.
// Setup:
//   1) Add a Secret named ANTHROPIC_KEY  (your key from console.anthropic.com)
//   2) (optional) Add a Secret named GEMINI_KEY for iPhone voice transcription
// The app calls this Worker; the Worker calls the AI. Your keys stay secret here.

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });

    // Health check (diagnostics): GET ...?health=melife  — reports key presence and a live Claude test.
    if (request.method === "GET") {
      const u = new URL(request.url);
      if (u.searchParams.get("health") === "melife") {
        let claude = "not-tested";
        if (env.ANTHROPIC_KEY) {
          try {
            const r = await fetch("https://api.anthropic.com/v1/messages", {
              method: "POST",
              headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_KEY, "anthropic-version": "2023-06-01" },
              body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 16, messages: [{ role: "user", content: "Say OK" }] }),
            });
            const t = await r.text();
            claude = "HTTP " + r.status + " :: " + t.slice(0, 400);
          } catch (e) { claude = "fetch-error: " + (e.message || e); }
        }
        return new Response(JSON.stringify({ anthropicKey: !!env.ANTHROPIC_KEY, geminiKey: !!env.GEMINI_KEY, claudeTest: claude }, null, 2),
          { headers: { ...cors, "Content-Type": "application/json" } });
      }
      return new Response("POST only", { status: 405, headers: cors });
    }
    if (request.method !== "POST")
      return new Response("POST only", { status: 405, headers: cors });

    // Only allow your own site to use this proxy:
    const origin = request.headers.get("Origin") || "";
    const ALLOW = "https://digitzcart.github.io";
    if (origin && origin.indexOf(ALLOW) !== 0) {
      return new Response(JSON.stringify({ error: "forbidden" }), {
        status: 403, headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    let prompt = "", audio = "", mime = "", maxTokens = 8192;
    try { const b = await request.json(); prompt = b.prompt || ""; audio = b.audio || ""; mime = b.mime || "audio/webm"; maxTokens = Math.min(Math.max(parseInt(b.max_tokens, 10) || 8192, 256), 16000); } catch (e) {}
    if (!prompt && !audio)
      return new Response(JSON.stringify({ text: "" }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });

    const json = (obj, status) => new Response(JSON.stringify(obj), {
      status: status || 200, headers: { ...cors, "Content-Type": "application/json" },
    });

    // ---- AUDIO -> text : Claude can't transcribe, so use Gemini if a key is present ----
    if (audio) {
      if (!env.GEMINI_KEY) return json({ text: "" });
      const parts = [
        { text: "Transcribe this audio exactly, word for word, in the language actually spoken (Malayalam or English). Output ONLY the transcription text, nothing else." },
        { inline_data: { mime_type: mime, data: audio } },
      ];
      const gmodels = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.0-flash"];
      let text = "";
      for (const m of gmodels) {
        try {
          const r = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/models/" + m + ":generateContent",
            { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY }, body: JSON.stringify({ contents: [{ parts }] }) }
          );
          if (r.ok) {
            const j = await r.json();
            const p = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
            text = p.map((x) => x.text || "").join("").trim();
            if (text) break;
          }
        } catch (e) {}
      }
      return json({ text });
    }

    // ---- TEXT (the assistant's brain) : Claude first, Gemini as a backup ----
    if (env.ANTHROPIC_KEY) {
      // Current cheap Haiku first; older alias as a fallback if the account lacks 5.5 access.
      const cmodels = ["claude-haiku-5-5", "claude-3-5-haiku-latest"];
      for (const m of cmodels) {
        try {
          const r = await fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-api-key": env.ANTHROPIC_KEY,
              "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify({ model: m, max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] }),
          });
          if (r.ok) {
            const j = await r.json();
            const text = (j.content || []).map((c) => c.text || "").join("").trim();
            if (text) return json({ text });
          } else if (r.status === 429) {
            // Claude busy/limit — fall through to Gemini backup if available
            break;
          }
        } catch (e) {}
      }
    }

    // ---- TEXT backup : Gemini (only if a GEMINI_KEY secret exists) ----
    if (env.GEMINI_KEY) {
      const models = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-pro-latest"];
      for (const m of models) {
        try {
          const r = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/models/" + m + ":generateContent",
            { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) }
          );
          if (r.ok) {
            const j = await r.json();
            const p = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
            const text = p.map((x) => x.text || "").join("").trim();
            if (text) return json({ text });
          } else if (r.status === 429) {
            return json({ text: "", error: "rate" }, 429);
          }
        } catch (e) {}
      }
    }

    return json({ text: "" });
  },
};
