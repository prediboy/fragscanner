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
    SELECT
      name,
      MAX(brand) AS brand,
      MAX(format) AS format,
      COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click')::int AS views,
      COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click'))::int AS whatsapp_clicks,
      ROUND(AVG(price_num))::int AS avg_price
    FROM perfume_events
    GROUP BY name
    HAVING COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click') > 0
    ORDER BY views DESC, whatsapp_clicks DESC
    LIMIT 40
  ),
  top_bottles AS (
    SELECT
      name,
      MAX(brand) AS brand,
      COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click'))::int AS clicks,
      COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click')::int AS views,
      ROUND(AVG(price_num) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click')))::int AS avg_price
    FROM perfume_events
    WHERE format = 'bottle'
    GROUP BY name
    HAVING COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click')) > 0
    ORDER BY clicks DESC
    LIMIT 40
  ),
  top_decants AS (
    SELECT
      name,
      MAX(brand) AS brand,
      COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click'))::int AS clicks,
      COUNT(*) FILTER (WHERE umbrella_title = 'EVENT:card_click')::int AS views,
      ROUND(AVG(price_num) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click')))::int AS avg_price
    FROM perfume_events
    WHERE format = 'decant'
    GROUP BY name
    HAVING COUNT(*) FILTER (WHERE umbrella_title IN ('EVENT:whatsapp_click', 'EVENT:seller_click', 'EVENT:decant_click')) > 0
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
