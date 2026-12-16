/**
 * generate_256_embeddings.mjs
 *
 * Builds semantic text from accords + description (+ notes/season)
 * and generates 256-dim embeddings via gemini-embedding-001 (outputDimensionality: 256),
 * saving them to fragrances.review_embedding.
 *
 * Usage:
 *   node --env-file=.env scripts/generate_256_embeddings.mjs
 */
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.VITE_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY
);

const KEYS = [process.env.GEMINI_KEY || process.env.GEMINI_API_KEY, process.env.GEMINI_KEY2].filter(Boolean);
const EMBED_MODEL = 'gemini-embedding-001';

function buildSemanticText(r) {
  const parts = [`${r.brand || ''} ${r.name || ''}`.trim()];
  if (Array.isArray(r.accords) && r.accords.length) parts.push(`Accords: ${r.accords.join(', ')}`);
  const notes = [...(r.top_notes || []), ...(r.middle_notes || []), ...(r.base_notes || [])];
  if (notes.length) parts.push(`Notes: ${[...new Set(notes)].slice(0, 15).join(', ')}`);
  if (r.primary_season) parts.push(`Season: ${r.primary_season}`);
  if (r.dna_inspiration) parts.push(`Inspired by: ${r.dna_inspiration}`);
  if (r.description) parts.push(String(r.description).slice(0, 800));
  return parts.join('. ');
}

async function embedBatch(texts, keyIdx) {
  const key = KEYS[keyIdx % KEYS.length];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:batchEmbedContents?key=${key}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requests: texts.map((t) => ({
        model: `models/${EMBED_MODEL}`,
        content: { parts: [{ text: t }] },
        outputDimensionality: 256,
      })),
    }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Gemini ${res.status}: ${err.slice(0, 200)}`);
  }
  const data = await res.json();
  return (data.embeddings || []).map((e) => e.values);
}

async function main() {
  const rows = [];
  let from = 0;
  while (true) {
    let q = supabase
      .from('fragrances')
      .select('id, brand, name, accords, description, top_notes, middle_notes, base_notes, primary_season, dna_inspiration')
      .or('in_seller_stock.eq.true,has_decants.eq.true');
    if (process.argv.includes('--missing-only')) {
      q = q.is('review_embedding', null);
    }
    const { data, error } = await q.range(from, from + 999);
    if (error || !data || data.length === 0) break;
    rows.push(...data);
    if (data.length < 1000) break;
    from += 1000;
  }

  console.log(`Loaded ${rows.length} in-stock fragrances for 256-dim embedding.`);

  let updated = 0;
  let errors = 0;
  const BATCH = 50;

  for (let i = 0; i < rows.length; i += BATCH) {
    const chunk = rows.slice(i, i + BATCH);
    const texts = chunk.map(buildSemanticText);
    try {
      const vectors = await embedBatch(texts, Math.floor(i / BATCH));
      for (let j = 0; j < chunk.length; j++) {
        const vec = vectors[j];
        if (!vec || vec.length !== 256) continue;
        const { error } = await supabase
          .from('fragrances')
          .update({ review_embedding: vec })
          .eq('id', chunk[j].id);
        if (error) {
          if (errors === 0) console.error('Supabase update error:', error.message);
          errors++;
        } else {
          updated++;
        }
      }
      console.log(`Batch ${Math.floor(i / BATCH) + 1}/${Math.ceil(rows.length / BATCH)}: updated=${updated}, errors=${errors}`);
    } catch (e) {
      console.error(`Batch ${Math.floor(i / BATCH) + 1} error:`, e.message);
      errors += chunk.length;
    }
  }

  console.log(`Done! updated=${updated}, errors=${errors}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
