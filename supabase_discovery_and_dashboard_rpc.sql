-- 1. Scent Discovery of the Day table (seller-nominated, admin-approved, zero dead stock)
CREATE TABLE IF NOT EXISTS daily_discoveries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  discovery_date date NULL,
  fragrance_id text NOT NULL,
  fragrance_name text NOT NULL,
  brand text DEFAULT '',
  seller_name text NOT NULL,
  pitch text NOT NULL,
  rating_value numeric DEFAULT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  approved_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_daily_discoveries_date_status
  ON daily_discoveries (discovery_date, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_discoveries_unique_approved_date
  ON daily_discoveries (discovery_date)
  WHERE status = 'approved';

ALTER TABLE daily_discoveries ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'daily_discoveries' AND policyname = 'Allow public read daily_discoveries'
  ) THEN
    CREATE POLICY "Allow public read daily_discoveries"
      ON daily_discoveries FOR SELECT
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'daily_discoveries' AND policyname = 'Allow insert daily_discoveries'
  ) THEN
    CREATE POLICY "Allow insert daily_discoveries"
      ON daily_discoveries FOR INSERT
      WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'daily_discoveries' AND policyname = 'Allow update daily_discoveries'
  ) THEN
    CREATE POLICY "Allow update daily_discoveries"
      ON daily_discoveries FOR UPDATE
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;


-- 2. Accurate server-side GROUP BY RPC for FragDashboard (verifies every KPI, search, card, bottle & decant metric)
CREATE OR REPLACE FUNCTION get_fragdashboard_analytics(
  since_ts timestamptz DEFAULT NULL,
  until_ts timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH events AS (
    SELECT
      w.created_at,
      w.session_id,
      w.umbrella_title,
      w.umbrella_season,
      w.liked_perfumes->0 AS e
    FROM wardrobe_logs w
    WHERE (since_ts IS NULL OR w.created_at >= since_ts)
      AND (until_ts IS NULL OR w.created_at <= until_ts)
      AND w.session_id IS NOT NULL
      AND w.session_id NOT IN ('anon', 'anon_session')
  ),
  totals AS (
    SELECT
      COUNT(*)::int AS total_events,
      COUNT(DISTINCT session_id)::int AS unique_sessions,
      COUNT(*) FILTER (
        WHERE umbrella_title = 'EVENT:search_query'
          AND length(trim(COALESCE(e->>'query', umbrella_season, ''))) >= 2
      )::int AS total_searches,
      COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click')::int AS total_card_views,
      COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click'))::int AS total_whatsapp_clicks,
      COUNT(*) FILTER (
        WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click')
          AND COALESCE(e->>'format', e->>'type', umbrella_season, 'bottle') <> 'decant'
      )::int AS bottle_clicks,
      COUNT(*) FILTER (
        WHERE umbrella_title = 'EVENT:decant_click'
          OR (
            umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click')
            AND COALESCE(e->>'format', e->>'type', umbrella_season, '') = 'decant'
          )
      )::int AS decant_clicks
    FROM events
  ),
  session_clicks AS (
    SELECT
      session_id,
      COUNT(*)::int AS clicks
    FROM events
    WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click')
    GROUP BY session_id
  ),
  search_sessions AS (
    SELECT
      lower(trim(COALESCE(e->>'query', umbrella_season, ''))) AS query,
      session_id,
      COUNT(*)::int AS searches,
      COUNT(*) FILTER (WHERE COALESCE((e->>'results_count')::int, 1) = 0)::int AS zero_results
    FROM events
    WHERE umbrella_title = 'EVENT:search_query'
      AND length(trim(COALESCE(e->>'query', umbrella_season, ''))) >= 2
      AND lower(trim(COALESCE(e->>'query', umbrella_season, ''))) NOT LIKE 'anchor:%'
    GROUP BY 1, 2
  ),
  search_insights AS (
    SELECT
      ss.query,
      SUM(ss.searches)::int AS searches,
      SUM(ss.zero_results)::int AS zero_results,
      COUNT(DISTINCT ss.session_id)::int AS unique_sessions,
      COALESCE(SUM(sc.clicks), 0)::int AS whatsapp_clicks
    FROM search_sessions ss
    LEFT JOIN session_clicks sc ON sc.session_id = ss.session_id
    GROUP BY ss.query
    ORDER BY searches DESC
    LIMIT 60
  ),
  perfume_events AS (
    SELECT
      COALESCE(NULLIF(e->>'perfume_name', ''), NULLIF(e->>'fragrance_name', ''), NULLIF(e->>'name', ''), 'Unknown') AS name,
      COALESCE(NULLIF(e->>'brand', ''), '') AS brand,
      CASE
        WHEN umbrella_title = 'EVENT:decant_click'
          OR COALESCE(e->>'format', e->>'type', umbrella_season, '') ILIKE '%decant%'
        THEN 'decant'
        ELSE 'bottle'
      END AS format,
      umbrella_title,
      CASE WHEN (e->>'price') ~ '^[0-9]+(\.[0-9]+)?$' THEN (e->>'price')::numeric ELSE NULL END AS price_num
    FROM events
    WHERE umbrella_title IN ('EVENT:card_click', 'EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click')
      AND COALESCE(NULLIF(e->>'perfume_name', ''), NULLIF(e->>'fragrance_name', ''), NULLIF(e->>'name', '')) IS NOT NULL
  ),
  top_cards AS (
    SELECT * FROM (
      SELECT
        name,
        MAX(brand) AS brand,
        MAX(format) AS format,
        COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click')::int AS views,
        COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click'))::int AS whatsapp_clicks,
        ROUND(AVG(price_num))::int AS avg_price
      FROM perfume_events
      GROUP BY name
    ) sub
    WHERE views > 0
    ORDER BY views DESC, whatsapp_clicks DESC
    LIMIT 40
  ),
  top_bottles AS (
    SELECT * FROM (
      SELECT
        name,
        MAX(brand) AS brand,
        COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click'))::int AS clicks,
        COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click')::int AS views,
        ROUND(AVG(price_num) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click')))::int AS avg_price
      FROM perfume_events
      WHERE format = 'bottle'
      GROUP BY name
    ) sub
    WHERE clicks > 0
    ORDER BY clicks DESC
    LIMIT 40
  ),
  top_decants AS (
    SELECT * FROM (
      SELECT
        name,
        MAX(brand) AS brand,
        COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click'))::int AS clicks,
        COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click')::int AS views,
        ROUND(AVG(price_num) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click')))::int AS avg_price
      FROM perfume_events
      WHERE format = 'decant'
      GROUP BY name
    ) sub
    WHERE clicks > 0
    ORDER BY clicks DESC
    LIMIT 40
  ),
  daily_velocity AS (
    SELECT
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
      COUNT(*) FILTER (
        WHERE umbrella_title = 'EVENT:search_query'
          AND length(trim(COALESCE(e->>'query', umbrella_season, ''))) >= 2
      )::int AS searches,
      COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click'))::int AS clicks,
      COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click')::int AS views
    FROM events
    GROUP BY 1
    ORDER BY day DESC
    LIMIT 30
  )
  SELECT jsonb_build_object(
    'totals', (SELECT row_to_json(totals) FROM totals),
    'search_insights', COALESCE((SELECT jsonb_agg(row_to_json(search_insights)) FROM search_insights), '[]'::jsonb),
    'top_cards', COALESCE((SELECT jsonb_agg(row_to_json(top_cards)) FROM top_cards), '[]'::jsonb),
    'top_bottles', COALESCE((SELECT jsonb_agg(row_to_json(top_bottles)) FROM top_bottles), '[]'::jsonb),
    'top_decants', COALESCE((SELECT jsonb_agg(row_to_json(top_decants)) FROM top_decants), '[]'::jsonb),
    'daily_velocity', COALESCE((SELECT jsonb_agg(row_to_json(daily_velocity)) FROM daily_velocity), '[]'::jsonb)
  );
$$;


-- 3. Server-side IST (Asia/Kolkata) Scent Discovery of the Day pipeline (persisted in daily_discoveries)
CREATE OR REPLACE FUNCTION get_daily_discovery()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  pick record;
  frag jsonb;
  candidate record;
  accords_text text;
  desc_first text;
  generated_pitch text;
BEGIN
  -- 1. Check if today's IST discovery is already saved & approved
  SELECT d.fragrance_id, d.pitch, d.discovery_date, d.seller_name
  INTO pick
  FROM daily_discoveries d
  WHERE d.status = 'approved'
    AND d.discovery_date = today_ist
  LIMIT 1;

  -- 2. Otherwise auto-pick an underrated 4.1★+ in-stock gem not used in last 30 days & save to DB
  IF pick IS NULL THEN
    SELECT f.id, f.name, f.brand, f.rating_value, f.description, f.accords, f.primary_season, f.longevity
    INTO candidate
    FROM fragrances f
    WHERE f.in_seller_stock = true
      AND f.rating_value >= 4.1
      AND f.rating_count BETWEEN 50 AND 2500
      AND f.community_price > 0
      AND NOT EXISTS (
        SELECT 1
        FROM daily_discoveries prev
        WHERE prev.fragrance_id = f.id
          AND prev.status = 'approved'
          AND prev.discovery_date >= (today_ist - 30)
      )
    ORDER BY f.rating_value DESC, f.id
    LIMIT 1;

    IF candidate IS NOT NULL THEN
      SELECT string_agg(COALESCE(elem->>'name', trim(both '"' from elem::text)), ', ')
      INTO accords_text
      FROM (
        SELECT elem
        FROM jsonb_array_elements(COALESCE(candidate.accords, '[]'::jsonb)) AS elem
        LIMIT 3
      ) a;

      desc_first := NULLIF(trim(split_part(regexp_replace(COALESCE(candidate.description, ''), '\s+', ' ', 'g'), '.', 1)), '');
      IF desc_first IS NOT NULL AND length(desc_first) >= 25 THEN
        generated_pitch := CASE
          WHEN length(desc_first) > 140 THEN left(desc_first, 137) || '...'
          ELSE desc_first || '.'
        END;
      ELSE
        generated_pitch := 'Underrated ' || to_char(candidate.rating_value, 'FM9.00') || '★ gem'
          || CASE WHEN COALESCE(accords_text, '') <> '' THEN ' — ' || accords_text ELSE '' END
          || CASE WHEN COALESCE(candidate.longevity, '') <> '' THEN ' • ' || candidate.longevity || ' longevity' ELSE '' END
          || '.';
      END IF;

      INSERT INTO daily_discoveries (
        discovery_date,
        fragrance_id,
        fragrance_name,
        brand,
        seller_name,
        pitch,
        rating_value,
        status,
        approved_at
      )
      VALUES (
        today_ist,
        candidate.id,
        candidate.name,
        COALESCE(candidate.brand, ''),
        'Auto-Curated',
        generated_pitch,
        candidate.rating_value,
        'approved',
        now()
      )
      ON CONFLICT (discovery_date) WHERE status = 'approved' DO NOTHING;

      SELECT d.fragrance_id, d.pitch, d.discovery_date, d.seller_name
      INTO pick
      FROM daily_discoveries d
      WHERE d.status = 'approved'
        AND d.discovery_date = today_ist
      LIMIT 1;
    END IF;
  END IF;

  IF pick IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'id', f.id,
    'name', f.name,
    'brand', f.brand,
    'rating_value', f.rating_value,
    'rating_count', f.rating_count,
    'collection', f.collection,
    'concentration', f.concentration,
    'primary_season', f.primary_season,
    'day_night', f.day_night,
    'longevity', f.longevity,
    'sillage', f.sillage,
    'gender', f.gender,
    'dna_type', f.dna_type,
    'dna_inspiration', f.dna_inspiration,
    'accords', f.accords,
    'top_notes', f.top_notes,
    'middle_notes', f.middle_notes,
    'base_notes', f.base_notes,
    'in_seller_stock', f.in_seller_stock,
    'community_price', f.community_price,
    'has_decants', f.has_decants,
    'lowest_decant_price', f.lowest_decant_price,
    'community_sellers', f.community_sellers,
    'community_decants', f.community_decants,
    'best_bottle_seller', f.best_bottle_seller,
    'best_decant_seller', f.best_decant_seller
  )
  INTO frag
  FROM fragrances f
  WHERE f.id = pick.fragrance_id;

  IF frag IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'discovery_date', pick.discovery_date,
    'pitch', pick.pitch,
    'is_curated_pick', COALESCE(pick.seller_name, '') <> 'Auto-Curated',
    'fragrance', frag
  );
END;
$$;
