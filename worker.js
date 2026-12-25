// Melife AI proxy — Cloudflare Worker
// Keeps your Gemini key SECRET. The app calls this Worker; the Worker calls Google.
// Setup: paste this code, then add a Secret named GEMINI_KEY with your Gemini key value.

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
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

    let prompt = "", audio = "", mime = "";
    try { const b = await request.json(); prompt = b.prompt || ""; audio = b.audio || ""; mime = b.mime || "audio/webm"; } catch (e) {}
    if (!prompt && !audio)
      return new Response(JSON.stringify({ text: "" }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });

    // Build the request parts: either a text prompt, or audio to transcribe.
    let parts;
    if (audio) {
      parts = [
        { text: "Transcribe this audio exactly, word for word, in the language actually spoken (Malayalam or English). Output ONLY the transcription text, nothing else." },
        { inline_data: { mime_type: mime, data: audio } },
      ];
    } else {
      parts = [{ text: prompt }];
    }

    const models = ["gemini-flash-latest", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-pro-latest"];
    let text = "";
    for (const m of models) {
      try {
        const r = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/models/" + m + ":generateContent",
          {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
            body: JSON.stringify({ contents: [{ parts: parts }] }),
          }
        );
        if (r.ok) {
          const j = await r.json();
          const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
          text = parts.map((p) => p.text || "").join("").trim();
          if (text) break;
        } else if (r.status === 429) {
          return new Response(JSON.stringify({ text: "", error: "rate" }), {
            status: 429, headers: { ...cors, "Content-Type": "application/json" },
          });
        }
      } catch (e) {}
    }
    return new Response(JSON.stringify({ text }), {
      headers: { ...cors, "Content-Type": "application/json" },
    });
  },
};
