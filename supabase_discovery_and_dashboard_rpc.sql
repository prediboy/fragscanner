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

ALTER TABLE daily_discoveries
  ADD COLUMN IF NOT EXISTS votes_count numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS seller_count int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS clicks_30d int NOT NULL DEFAULT 0;

ALTER TABLE daily_discoveries
  ALTER COLUMN votes_count TYPE numeric USING votes_count::numeric;

CREATE TABLE IF NOT EXISTS discovery_votes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  discovery_id bigint NOT NULL REFERENCES daily_discoveries(id) ON DELETE CASCADE,
  voter_name text NOT NULL,
  vote_weight numeric NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (discovery_id, voter_name)
);

ALTER TABLE discovery_votes
  ALTER COLUMN vote_weight TYPE numeric USING vote_weight::numeric;

-- Normalize any existing FragSeeker votes to 0.5
UPDATE discovery_votes SET vote_weight = 0.5 WHERE lower(voter_name) = 'fragseeker';
UPDATE daily_discoveries d
SET votes_count = COALESCE((SELECT SUM(v.vote_weight) FROM discovery_votes v WHERE v.discovery_id = d.id), 0);

ALTER TABLE discovery_votes ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'discovery_votes' AND policyname = 'Allow public read discovery_votes'
  ) THEN
    CREATE POLICY "Allow public read discovery_votes"
      ON discovery_votes FOR SELECT
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'discovery_votes' AND policyname = 'Allow insert discovery_votes'
  ) THEN
    CREATE POLICY "Allow insert discovery_votes"
      ON discovery_votes FOR INSERT
      WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'discovery_votes' AND policyname = 'Allow delete discovery_votes'
  ) THEN
    CREATE POLICY "Allow delete discovery_votes"
      ON discovery_votes FOR DELETE
      USING (true);
  END IF;
END $$;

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

  -- 2. Otherwise promote #1 from the open leaderboard (highest votes, then least-clicked/most-sellers)
  IF pick IS NULL THEN
    UPDATE daily_discoveries
    SET status = 'approved',
        discovery_date = today_ist,
        approved_at = now()
    WHERE id = (
      SELECT d.id
      FROM daily_discoveries d
      WHERE d.status = 'pending'
        AND d.discovery_date IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM daily_discoveries prev
          WHERE prev.fragrance_id = d.fragrance_id
            AND prev.status = 'approved'
            AND prev.discovery_date >= (today_ist - 200)
        )
      ORDER BY d.votes_count DESC, d.clicks_30d ASC, d.seller_count DESC, d.rating_value DESC NULLS LAST, d.created_at ASC
      LIMIT 1
    )
    AND NOT EXISTS (
      SELECT 1 FROM daily_discoveries ex
      WHERE ex.status = 'approved' AND ex.discovery_date = today_ist
    )
    RETURNING fragrance_id, pitch, discovery_date, seller_name
    INTO pick;

    -- 3. If leaderboard was empty, seed 300 candidates and promote #1
    IF pick IS NULL THEN
      PERFORM seed_discovery_pipeline(300);
      UPDATE daily_discoveries
      SET status = 'approved',
          discovery_date = today_ist,
          approved_at = now()
      WHERE id = (
        SELECT d.id
        FROM daily_discoveries d
        WHERE d.status = 'pending'
          AND d.discovery_date IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM daily_discoveries prev
            WHERE prev.fragrance_id = d.fragrance_id
              AND prev.status = 'approved'
              AND prev.discovery_date >= (today_ist - 200)
          )
        ORDER BY d.votes_count DESC, d.clicks_30d ASC, d.seller_count DESC, d.rating_value DESC NULLS LAST, d.created_at ASC
        LIMIT 1
      )
      AND NOT EXISTS (
        SELECT 1 FROM daily_discoveries ex
        WHERE ex.status = 'approved' AND ex.discovery_date = today_ist
      )
      RETURNING fragrance_id, pitch, discovery_date, seller_name
      INTO pick;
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


-- 4. Non-anonymous Seller + FragSeeker Voting RPC (toggles 1 vote per voter per item)
CREATE OR REPLACE FUNCTION vote_discovery(p_discovery_id bigint, p_voter_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  clean_voter text := trim(COALESCE(p_voter_name, ''));
  existing_id bigint;
  weight numeric;
  new_total numeric;
BEGIN
  IF clean_voter = '' OR lower(clean_voter) IN ('anon', 'anonymous') THEN
    RAISE EXCEPTION 'Verified seller name or FragSeeker identity required to vote';
  END IF;

  weight := CASE WHEN lower(clean_voter) = 'fragseeker' THEN 0.5 ELSE 1 END;

  SELECT id INTO existing_id
  FROM discovery_votes
  WHERE discovery_id = p_discovery_id
    AND lower(voter_name) = lower(clean_voter)
  LIMIT 1;

  IF existing_id IS NOT NULL THEN
    DELETE FROM discovery_votes WHERE id = existing_id;
  ELSE
    INSERT INTO discovery_votes (discovery_id, voter_name, vote_weight)
    VALUES (p_discovery_id, clean_voter, weight)
    ON CONFLICT (discovery_id, voter_name) DO NOTHING;
  END IF;

  SELECT COALESCE(SUM(vote_weight), 0)::numeric INTO new_total
  FROM discovery_votes
  WHERE discovery_id = p_discovery_id;

  UPDATE daily_discoveries
  SET votes_count = new_total
  WHERE id = p_discovery_id;

  RETURN jsonb_build_object(
    'discovery_id', p_discovery_id,
    'votes_count', new_total,
    'voted', existing_id IS NULL
  );
END;
$$;


-- 5. Build 300-Gem Open Leaderboard Pipeline (single fast set-based CTE, < 1s)
CREATE OR REPLACE FUNCTION seed_discovery_pipeline(p_days int DEFAULT 300)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  existing_pending int := 0;
  needed int := 0;
  inserted_count int := 0;
BEGIN
  -- Move any pre-locked future auto-seeded dates back into the open voting leaderboard
  UPDATE daily_discoveries
  SET status = 'pending',
      discovery_date = NULL,
      approved_at = NULL
  WHERE discovery_date > today_ist
    AND seller_name = 'FragSeeker'
    AND status = 'approved';

  SELECT COUNT(*)::int INTO existing_pending
  FROM daily_discoveries
  WHERE status = 'pending' AND discovery_date IS NULL;

  needed := GREATEST(0, p_days - existing_pending);
  IF needed = 0 THEN
    RETURN jsonb_build_object('seeded_candidates', 0, 'total_queue', existing_pending);
  END IF;

  WITH click_counts AS (
    SELECT
      pname,
      clicks,
      RANK() OVER (ORDER BY clicks DESC) AS click_rank
    FROM (
      SELECT
        lower(trim(COALESCE(w.liked_perfumes->0->>'perfume_name', w.liked_perfumes->0->>'fragrance_name', w.liked_perfumes->0->>'name', ''))) AS pname,
        COUNT(*)::int AS clicks
      FROM wardrobe_logs w
      WHERE w.created_at >= now() - interval '30 days'
        AND w.umbrella_title = 'EVENT:card_click'
      GROUP BY 1
    ) raw_clicks
  ),
  ranked AS (
    SELECT
      f.id,
      f.name,
      COALESCE(f.brand, '') AS brand,
      f.rating_value,
      jsonb_array_length(COALESCE(f.community_sellers, '[]'::jsonb))::int AS seller_cnt,
      COALESCE(c.clicks, 0)::int AS click_cnt,
      CASE
        WHEN COALESCE(f.primary_season, '') ILIKE '%all%'
          OR (
            COALESCE((f.seasons->>'spring')::numeric, 0) >= 15
            AND COALESCE((f.seasons->>'summer')::numeric, 0) >= 15
            AND COALESCE((f.seasons->>'fall')::numeric, 0) >= 15
            AND COALESCE((f.seasons->>'winter')::numeric, 0) >= 10
          )
        THEN 1
        ELSE 0
      END AS is_all_weather,
      COALESCE(
        NULLIF(trim(split_part(regexp_replace(COALESCE(f.description, ''), '\s+', ' ', 'g'), '.', 1)), ''),
        ''
      ) AS desc_first,
      (
        SELECT string_agg(COALESCE(elem->>'name', trim(both '"' from elem::text)), ', ')
        FROM (
          SELECT elem
          FROM jsonb_array_elements(COALESCE(f.accords, '[]'::jsonb)) AS elem
          LIMIT 3
        ) a
      ) AS accords_text
    FROM fragrances f
    LEFT JOIN click_counts c ON c.pname = lower(trim(f.name))
    WHERE f.in_seller_stock = true
      AND f.rating_value > 4.0
      AND f.rating_count >= 30
      AND f.community_price > 0
      AND f.community_price < 4500
      AND jsonb_array_length(COALESCE(f.community_sellers, '[]'::jsonb)) >= 3
      AND COALESCE(c.clicks, 0) <= 10
      AND COALESCE(c.click_rank, 999999) > 50
      AND NOT EXISTS (
        SELECT 1 FROM daily_discoveries prev
        WHERE prev.fragrance_id = f.id
          AND prev.status IN ('approved', 'pending')
          AND (prev.discovery_date IS NULL OR prev.discovery_date >= (today_ist - 200))
      )
    ORDER BY click_cnt ASC, is_all_weather DESC, seller_cnt DESC, f.rating_value DESC
    LIMIT needed
  ),
  inserted AS (
    INSERT INTO daily_discoveries (
      discovery_date,
      fragrance_id,
      fragrance_name,
      brand,
      seller_name,
      pitch,
      rating_value,
      status,
      votes_count,
      seller_count,
      clicks_30d
    )
    SELECT
      NULL,
      r.id,
      r.name,
      r.brand,
      'FragSeeker',
      CASE
        WHEN r.desc_first <> '' AND length(r.desc_first) >= 25 THEN
          CASE WHEN length(r.desc_first) > 140 THEN left(r.desc_first, 137) || '...' ELSE r.desc_first || '.' END
        ELSE
          'Carried by ' || r.seller_cnt || ' sellers yet flying under the radar — '
          || to_char(r.rating_value, 'FM9.00') || '★'
          || CASE WHEN COALESCE(r.accords_text, '') <> '' THEN ' (' || r.accords_text || ')' ELSE '' END
          || '.'
      END,
      r.rating_value,
      'pending',
      0.5,
      r.seller_cnt,
      r.click_cnt
    FROM ranked r
    RETURNING id
  ),
  ins_votes AS (
    INSERT INTO discovery_votes (discovery_id, voter_name, vote_weight)
    SELECT id, 'FragSeeker', 0.5 FROM inserted
    ON CONFLICT (discovery_id, voter_name) DO NOTHING
  )
  SELECT COUNT(*)::int INTO inserted_count FROM inserted;

  RETURN jsonb_build_object('seeded_candidates', inserted_count, 'total_queue', existing_pending + inserted_count);
END;
$$;


-- 6. Ultra-slim candidate search RPC (< 1 KB egress): >4.0★, <₹4,500, >=3 sellers, <=10 card clicks & not top 50
CREATE OR REPLACE FUNCTION search_discovery_candidates(p_query text)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
  WITH click_counts AS (
    SELECT
      pname,
      clicks,
      RANK() OVER (ORDER BY clicks DESC) AS click_rank
    FROM (
      SELECT
        lower(trim(COALESCE(w.liked_perfumes->0->>'perfume_name', w.liked_perfumes->0->>'fragrance_name', w.liked_perfumes->0->>'name', ''))) AS pname,
        COUNT(*)::int AS clicks
      FROM wardrobe_logs w
      WHERE w.created_at >= now() - interval '30 days'
        AND w.umbrella_title = 'EVENT:card_click'
      GROUP BY 1
    ) raw_clicks
  )
  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  FROM (
    SELECT
      f.id,
      f.name,
      f.brand,
      f.rating_value,
      jsonb_array_length(COALESCE(f.community_sellers, '[]'::jsonb))::int AS seller_count
    FROM fragrances f
    LEFT JOIN click_counts c ON c.pname = lower(trim(f.name))
    WHERE f.in_seller_stock = true
      AND f.rating_value > 4.0
      AND f.community_price > 0
      AND f.community_price < 4500
      AND jsonb_array_length(COALESCE(f.community_sellers, '[]'::jsonb)) >= 3
      AND COALESCE(c.clicks, 0) <= 10
      AND COALESCE(c.click_rank, 999999) > 50
      AND (
        f.name ILIKE '%' || trim(p_query) || '%'
        OR f.brand ILIKE '%' || trim(p_query) || '%'
      )
    ORDER BY f.rating_value DESC, seller_count DESC
    LIMIT 8
  ) t;
$$;
