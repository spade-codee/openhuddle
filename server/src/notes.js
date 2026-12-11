// AI meeting notes from the live-caption transcript, using any OpenAI-compatible chat API:
// Ollama, LM Studio, vLLM, llama.cpp server, or a hosted provider. Nothing is stored; the
// transcript is sent to the model you configure (AI_BASE_URL) and the notes come straight back.
//
// Long meetings are summarized in two steps (map-reduce): each chunk is condensed to bullet
// points, then the bullets are turned into the final notes.

const LANG_NAMES = { en: 'English', fr: 'French', es: 'Spanish', pt: 'Portuguese', de: 'German' };

export const SYSTEM_PROMPT = `You are a meticulous meeting assistant. You write meeting notes from a transcript.
Rules:
- Use only what is in the transcript. Never invent names, dates, numbers or decisions.
- Transcripts come from automatic captions and may contain recognition errors; fix obvious ones silently.
- Be concise and concrete. Attribute decisions and tasks to people by name when the transcript says who.
- Output GitHub-flavoured Markdown with exactly these sections, in this order, omitting none:
## Summary
(3-6 bullet points)
## Decisions
(bullets, or "- None recorded")
## Action items
(task list items like "- [ ] Name: task (due date if stated)", or "- None recorded")
## Open questions
(bullets, or "- None recorded")`;

const CHUNK_PROMPT = `Condense this part of a meeting transcript into 5-12 factual bullet points.
Keep who said or decided what, any tasks, owners, dates and numbers. No introduction, bullets only.`;

export function formatTranscript(lines) {
  return lines
    .map((l) => {
      const t = new Date(l.at);
      const hh = String(t.getUTCHours()).padStart(2, '0');
      const mm = String(t.getUTCMinutes()).padStart(2, '0');
      return `[${hh}:${mm}] ${l.name}: ${l.text}`;
    })
    .join('\n');
}

/** Splits transcript text into chunks of at most `size` characters, on line boundaries. */
export function chunkText(text, size) {
  const chunks = [];
  let cur = '';
  for (const line of text.split('\n')) {
    const piece = line.length > size ? line.slice(0, size) : line;
    if (cur && cur.length + piece.length + 1 > size) {
      chunks.push(cur);
      cur = '';
    }
    cur += (cur ? '\n' : '') + piece;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/** Validates the transcript a client sent. Returns cleaned lines or throws with a user message. */
export function cleanTranscript(input, { maxLines = 5000, maxChars = 400_000 } = {}) {
  if (!Array.isArray(input) || input.length === 0) throw new Error('There is no transcript yet. Turn on captions and talk for a bit first.');
  if (input.length > maxLines) throw new Error('The transcript is too long.');
  let total = 0;
  const out = [];
  for (const l of input) {
    if (!l || typeof l.text !== 'string' || typeof l.name !== 'string') continue;
    const text = l.text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 2000);
    const name = l.name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60) || 'Someone';
    const at = Number.isFinite(l.at) ? l.at : Date.now();
    if (!text) continue;
    total += text.length + name.length;
    if (total > maxChars) throw new Error('The transcript is too long.');
    out.push({ name, text, at });
  }
  if (!out.length) throw new Error('There is no transcript yet. Turn on captions and talk for a bit first.');
  return out;
}

export function createNotesClient({ baseUrl, model, apiKey, fetchImpl = fetch, timeoutMs = 180_000, chunkChars = 12_000 }) {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

  async function complete(messages) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({ model, messages, temperature: 0.2, stream: false }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw Object.assign(new Error(`Couldn't reach the AI model at ${baseUrl}.`), { status: 502, cause: e });
    }
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      throw Object.assign(new Error(`The AI model returned an error (${res.status}).`), { status: 502, detail });
    }
    const body = await res.json().catch(() => null);
    const text = body?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw Object.assign(new Error('The AI model returned an empty answer.'), { status: 502 });
    // Some reasoning models wrap their thinking in <think> tags; drop it.
    return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  }

  return {
    model,
    async notes({ transcript, room, language = 'en' }) {
      const lang = LANG_NAMES[language] || 'English';
      const text = formatTranscript(transcript);
      const chunks = chunkText(text, chunkChars);
      let material = text;
      if (chunks.length > 1) {
        const parts = [];
        // Sequential on purpose: local models usually serve one request at a time.
        for (const [i, c] of chunks.entries()) {
          parts.push(`Part ${i + 1}:\n` + (await complete([
            { role: 'system', content: CHUNK_PROMPT },
            { role: 'user', content: c },
          ])));
        }
        material = parts.join('\n\n');
      }
      const markdown = await complete([
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Meeting: ${room}\nWrite the notes in ${lang}.\n\n${chunks.length > 1 ? 'Condensed transcript (in parts)' : 'Transcript'}:\n${material}`,
        },
      ]);
      return { markdown, model, parts: chunks.length };
    },
  };
}
