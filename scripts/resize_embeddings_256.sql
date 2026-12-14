-- Resize review_embedding from vector(3072) -> vector(256) using Matryoshka truncation
-- Run this in Supabase SQL Editor (cuts embedding storage & vector size by 12x).

DROP INDEX IF EXISTS idx_fragrances_review_embedding;

ALTER TABLE public.fragrances
  ALTER COLUMN review_embedding TYPE vector(256)
  USING (review_embedding::real[])[1:256]::vector(256);

CREATE INDEX IF NOT EXISTS idx_fragrances_review_embedding
  ON public.fragrances USING hnsw (review_embedding vector_cosine_ops);

DROP FUNCTION IF EXISTS match_fragrances_semantic(vector(3072), double precision, integer);
DROP FUNCTION IF EXISTS match_fragrances_semantic(vector(256), double precision, integer);

CREATE OR REPLACE FUNCTION match_fragrances_semantic(
  query_embedding vector(256),
  match_threshold float DEFAULT 0.20,
  match_count int DEFAULT 20
)
RETURNS TABLE (
  id text,
  name text,
  brand text,
  community_price numeric,
  lowest_decant_price numeric,
  in_seller_stock boolean,
  has_decants boolean,
  community_sellers jsonb,
  best_bottle_seller text,
  primary_season text,
  rating_value numeric,
  accords jsonb,
  dna_inspiration text,
  dna_type text,
  similarity float
)
LANGUAGE sql STABLE
AS $$
  SELECT
    f.id, f.name, f.brand, f.community_price, f.lowest_decant_price,
    f.in_seller_stock, f.has_decants, f.community_sellers, f.best_bottle_seller,
    f.primary_season, f.rating_value, f.accords, f.dna_inspiration, f.dna_type,
    1 - (f.review_embedding <=> query_embedding) AS similarity
  FROM public.fragrances f
  WHERE f.review_embedding IS NOT NULL
    AND (f.in_seller_stock = true OR f.has_decants = true)
    AND 1 - (f.review_embedding <=> query_embedding) > match_threshold
  ORDER BY f.review_embedding <=> query_embedding
  LIMIT match_count;
$$;
