import { supabase } from '../lib/supabaseTelemetry.js';
import { searchFragrancesBySemanticEmbedding } from './semanticEmbeddingService.js';

// In-memory LRU cache to make repeat page visits 0ms instant
const pageCache = new Map();
const priceTrendsCache = new Map();
let cachedPreferred = null;
let lastPreferredFetch = 0;
const PREFERRED_CACHE_TTL = 60000;

const FRAGRANCE_SELECT_FIELDS = 'id, name, brand, rating_value, rating_count, collection, concentration, primary_season, longevity, sillage, description, accords, top_notes, middle_notes, base_notes, community_price, has_decants, lowest_decant_price, in_seller_stock, community_sellers, community_decants, decant_comparison, dna_type, dna_inspiration, is_price_drop, previous_price, price_change, price_change_percentage, price_change_date, price_change_time, price_updated_at, is_new_arrival, new_arrival_date, discovered_at';

const ACRONYMS = {
  cdnim: 'club de nuit intense man',
  snoi: 'supremacy not only intense',
  sno: 'supremacy not only intense',
  bdc: 'bleu de chanel',
  br540: 'baccarat rouge',
  swy: 'stronger with you',
  adg: 'acqua di gio',
  dhi: 'dior homme intense',
  dhp: 'dior homme parfum',
  ysl: 'yves saint laurent',
  jpg: 'jean paul gaultier',
  tf: 'tom ford',
  cdni: 'club de nuit intense'
};

const TYPO_MAP = {
  latfa: 'lattafa',
  latafa: 'lattafa',
  lataffa: 'lattafa',
  rasai: 'rasasi',
  rasas: 'rasasi',
  armaff: 'armaf',
  suvage: 'sauvage',
  sauvge: 'sauvage',
  savarge: 'sauvage',
  aventus: 'aventus',
  avntus: 'aventus',
  khamra: 'khamrah',
  kamrah: 'khamrah',
  havas: 'hawas',
  hawaas: 'hawas'
};

/**
 * Compute the best decant quote in the 8-12ml sweet-spot range (lowest price per ml)
 * Falls back to lowest rate among any available sizes if 8-12ml is not present.
 */
export function getBestDecantRate(f) {
  if (!f || !Array.isArray(f.community_decants)) return null;
  let best8to12 = null;
  let overallBestRate = null;

  for (const d of f.community_decants) {
    if (d.sizes && typeof d.sizes === 'object') {
      for (const [sz, price] of Object.entries(d.sizes)) {
        const p = Number(price);
        if (!p || isNaN(p) || p <= 0) continue;
        const match = sz.match(/(\d+)\s*ml/i);
        const ml = match ? parseInt(match[1], 10) : null;
        if (!ml || ml <= 0) continue;
        const perMl = Math.round(p / ml);
        const quote = {
          seller: d.seller_name,
          seller_id: d.seller_id,
          size: sz,
          price: p,
          ml,
          perMl,
          whatsapp: d.whatsapp,
          shipping: d.shipping,
          dispatch: d.dispatch,
          isTargetRange: ml >= 8 && ml <= 12
        };

        if (!overallBestRate || perMl < overallBestRate.perMl) {
          overallBestRate = quote;
        }

        if (ml >= 8 && ml <= 12) {
          if (!best8to12 || perMl < best8to12.perMl) {
            best8to12 = quote;
          }
        }
      }
    } else {
      const p = Number(d.lowest_price || d.price_10ml || d.price_5ml || d.price);
      if (p && !isNaN(p) && p > 0) {
        const ml = d.price_10ml ? 10 : (d.price_5ml ? 5 : null);
        if (ml) {
          const perMl = Math.round(p / ml);
          const quote = {
            seller: d.seller_name,
            seller_id: d.seller_id,
            size: `${ml}ml`,
            price: p,
            ml,
            perMl,
            whatsapp: d.whatsapp,
            shipping: d.shipping,
            dispatch: d.dispatch,
            isTargetRange: ml >= 8 && ml <= 12
          };
          if (!overallBestRate || perMl < overallBestRate.perMl) {
            overallBestRate = quote;
          }
          if (ml >= 8 && ml <= 12) {
            if (!best8to12 || perMl < best8to12.perMl) {
              best8to12 = quote;
            }
          }
        }
      }
    }
  }

  return best8to12 || overallBestRate;
}

export function normalizeQuery(raw) {
  let q = (raw || '').trim().toLowerCase();
  for (const [abbr, expansion] of Object.entries(ACRONYMS)) {
    const reg = new RegExp(`\\b${abbr}\\b`, 'gi');
    q = q.replace(reg, expansion);
  }
  const tokens = q.split(/\s+/).filter(Boolean).map(t => TYPO_MAP[t] || t);
  return tokens;
}

function scoreRelevance(item, tokens) {
  let score = 0;
  const name = (item.name || '').toLowerCase();
  const brand = (item.brand || '').toLowerCase();
  const dna = (item.dna_inspiration || '').toLowerCase();
  const words = name.split(/\s+/);

  for (const t of tokens) {
    if (brand === t) score += 60;
    else if (brand.startsWith(t)) score += 40;
    else if (brand.includes(t)) score += 15;

    if (name === t) score += 150;
    else if (name.startsWith(t)) score += 120;
    else if (words.some(w => w === t)) score += 100;
    else if (words.some(w => w.startsWith(t))) score += 80;
    else if (name.includes(t)) score += 15;

    if (dna.includes(t)) score += 35;
  }
  if (item.in_seller_stock && Number(item.community_price) > 0) score += 20;
  return score;
}

function matchesDecantSizes(item, sizes, targetSeller) {
  if (!sizes || sizes.length === 0) return true;
  const decs = item?.community_decants;
  if (!Array.isArray(decs) || decs.length === 0) return false;
  return decs.some(d => {
    if (!d.sizes || typeof d.sizes !== 'object') return false;
    if (targetSeller && targetSeller !== 'all' && d.seller_id !== targetSeller) return false;
    return sizes.some(sz => {
      const target = sz.toLowerCase().trim();
      return Object.keys(d.sizes).some(k => k.toLowerCase().trim() === target && Number(d.sizes[k]) > 0);
    });
  });
}

/**
 * Fetch a single page of inventory on demand directly from Supabase.
 * Loads strictly 24 items per page with zero reliance on local JSON files.
 */
export async function fetchInventoryPage({
  page = 1,
  pageSize = 24,
  search = '',
  seller = 'all',
  brand = 'all',
  formats = ['retail'],
  decantSizes = [],
  maxBudget = 15000,
  sortBy = 'price_asc',
  dealsOnly = null
} = {}) {
  const tokens = normalizeQuery(search);
  const cleanSearch = tokens.join(' ');
  const cleanDecantSizes = (Array.isArray(decantSizes) ? decantSizes : []).slice().sort().join(',');
  const cacheKey = `${page}_${pageSize}_${cleanSearch}_${seller}_${brand}_${(formats || []).slice().sort().join(',')}_${cleanDecantSizes}_${maxBudget}_${sortBy}_${dealsOnly || ''}`;

  if (pageCache.has(cacheKey)) {
    return pageCache.get(cacheKey);
  }

  try {
    if (!supabase) throw new Error("Supabase client not initialized");
    let query = supabase
      .from('fragrances')
      .select(
        'id, name, brand, rating_value, rating_count, collection, concentration, primary_season, longevity, sillage, description, accords, top_notes, middle_notes, base_notes, notes, community_price, has_decants, lowest_decant_price, in_seller_stock, community_sellers, community_decants, dna_type, dna_inspiration, is_price_drop, previous_price, price_change, price_change_percentage, price_change_date, price_change_time, price_updated_at, is_new_arrival, new_arrival_date, discovered_at',
        { count: 'exact' }
      );

    const hasSearch = tokens.length > 0;
    const isDecantOnly = !hasSearch && formats.length === 1 && formats[0] === 'decant';

    // 0. When search is active, the search is completely independent of the filters applied (searches entire catalog)
    if (!hasSearch) {
      // 0a. Most Preferred / Drops / New Arrivals Filter
      if (dealsOnly === 'preferred') {
        const preferredItems = await fetchMostPreferredFragrances(pageSize || 12);
        return {
          items: preferredItems,
          totalCount: preferredItems.length,
          totalPages: 1,
          currentPage: page
        };
      } else if (dealsOnly === 'drops') {
        if (isDecantOnly) {
          query = query.eq('has_decants', true).eq('decant_comparison->>is_decant_price_drop', 'true');
        } else {
          query = query.eq('is_price_drop', true).eq('in_seller_stock', true).gt('community_price', 0);
        }
      } else if (dealsOnly === 'new') {
        if (isDecantOnly) {
          query = query.eq('has_decants', true).eq('decant_comparison->>is_decant_new_arrival', 'true');
        } else {
          query = query.eq('is_new_arrival', true).eq('in_seller_stock', true).gt('community_price', 0);
        }
      } else {
        const isDecantOnlySeller = seller === 'iram_perfume' || seller === 'rp_decants';
        // 1. Format Filtering
        if (isDecantOnlySeller) {
          query = query.eq('has_decants', true).gt('lowest_decant_price', 0);
        } else if (formats.length === 1 && formats[0] === 'retail') {
          query = query.eq('in_seller_stock', true).gt('community_price', 0);
        } else if (formats.length === 1 && formats[0] === 'decant') {
          query = query.eq('has_decants', true).gt('lowest_decant_price', 0);
        } else if (formats.length === 1 && formats[0] === 'tester') {
          query = query.contains('community_sellers', JSON.stringify([{ is_tester: true }]));
        } else if (formats.length === 1 && formats[0] === 'partial') {
          query = query.contains('community_sellers', JSON.stringify([{ is_partial: true }]));
        } else if ((formats.includes('retail') || formats.includes('tester')) && !formats.includes('decant')) {
          // Full Bottles & Testers
          query = query.eq('in_seller_stock', true).gt('community_price', 0);
        } else {
          query = query.or('in_seller_stock.eq.true,has_decants.eq.true');
        }
      }

      // 2. Seller Isolation
      if (seller && seller !== 'all') {
        const isDecantOnlySeller = seller === 'iram_perfume' || seller === 'rp_decants';
        if (isDecantOnlySeller || (formats.length === 1 && formats[0] === 'decant')) {
          query = query.filter('community_decants', 'cs', JSON.stringify([{ seller_id: seller }]));
        } else if (formats.length > 0 && !formats.includes('decant')) {
          query = query.filter('community_sellers', 'cs', JSON.stringify([{ seller_id: seller }]));
        } else {
          query = query.or(`community_sellers.cs.[{"seller_id":"${seller}"}],community_decants.cs.[{"seller_id":"${seller}"}]`);
        }
      }

      // 2b. Brand Isolation
      if (brand && brand !== 'all') {
        query = query.ilike('brand', brand);
      }

      // 3. Max Budget (Only applies to full bottle price if not in decant-only mode)
      if (!isDecantOnly && maxBudget < 15000) {
        query = query.lte('community_price', maxBudget);
      }

      // 3b. Decant Size Isolation (Native Postgres JSON filtering)
      const hasDecantSizeFilter = Array.isArray(decantSizes) && decantSizes.length > 0;
      if (hasDecantSizeFilter) {
        if (decantSizes.length === 1) {
          const sz = decantSizes[0].toLowerCase().trim();
          query = query.not(`decant_comparison->${sz}`, 'is', null);
        } else {
          const orFilter = decantSizes.map(sz => `decant_comparison->${sz.toLowerCase().trim()}.not.is.null`).join(',');
          query = query.or(orFilter);
        }
      }
    } else {
      // 4. Global Semantic Search Query (Matches all tokens across available in-stock / decant catalog)
      query = query.or('in_seller_stock.eq.true,has_decants.eq.true');
      for (const t of tokens) {
        query = query.or(`name.ilike.%${t}%,brand.ilike.%${t}%,dna_inspiration.ilike.%${t}%,dna_type.ilike.%${t}%`);
      }
    }

    // 5. Sorting and Pagination
    let items = [];
    let totalCount = 0;

    if (tokens.length > 0) {
      // For search queries, fetch matching rows to rank by semantic relevance
      const { data, count, error } = await query;
      if (error) throw error;

      // Only include items with active verified quotes so cards never return null
      const activeData = (data || []).filter(item => {
        const hasBottle = item.in_seller_stock && Array.isArray(item.community_sellers) && item.community_sellers.some(s => Number(s.price) > 0);
        const hasDecant = item.has_decants && Array.isArray(item.community_decants) && item.community_decants.some(d => d.sizes && Object.values(d.sizes).some(v => Number(v) > 0));
        const passesSizes = !decantSizes || decantSizes.length === 0 || matchesDecantSizes(item, decantSizes, seller);
        return (hasBottle || hasDecant) && passesSizes;
      });

      // Semantic 256-dim embedding fallback when literal name/brand hits < 5 (e.g. "spicy lavender")
      if (activeData.length < 5 && search.trim().length >= 5) {
        try {
          const semanticHits = await searchFragrancesBySemanticEmbedding(search.trim(), pageSize);
          const seenIds = new Set(activeData.map(x => x.id));
          for (const hit of semanticHits) {
            if (!seenIds.has(hit.id)) {
              activeData.push(hit);
              seenIds.add(hit.id);
            }
          }
        } catch {}
      }

      const scored = activeData.map(item => ({ item, score: scoreRelevance(item, tokens) }));

      if (dealsOnly === 'drops') {
        scored.sort((a, b) => (Number(b.item.price_change_percentage) || 0) - (Number(a.item.price_change_percentage) || 0));
      } else if (sortBy === 'price_desc') {
        if (isDecantOnly) {
          scored.sort((a, b) => Number(b.item.lowest_decant_price || 0) - Number(a.item.lowest_decant_price || 0));
        } else {
          scored.sort((a, b) => Number(b.item.community_price || 0) - Number(a.item.community_price || 0));
        }
      } else if (sortBy === 'price_asc') {
        if (isDecantOnly) {
          scored.sort((a, b) => b.score !== a.score ? b.score - a.score : ((Number(a.item.lowest_decant_price) || 99999) - (Number(b.item.lowest_decant_price) || 99999)));
        } else {
          scored.sort((a, b) => b.score !== a.score ? b.score - a.score : (Number(a.item.community_price || 0) - Number(b.item.community_price || 0)));
        }
      } else if (sortBy === 'rating') {
        scored.sort((a, b) => (Number(b.item.rating_value) || 0) - (Number(a.item.rating_value) || 0));
      } else {
        scored.sort((a, b) => b.score - a.score);
      }

      totalCount = scored.length;
      const from = (page - 1) * pageSize;
      items = scored.slice(from, from + pageSize).map(x => x.item);
    } else {
      const hasDecantSizeFilter = Array.isArray(decantSizes) && decantSizes.length > 0;

      // 5b. Direct Postgres Sorting and Pagination (Strictly fetches requested 24 items per page)
      if (dealsOnly === 'drops' && sortBy !== 'price_desc' && sortBy !== 'rating') {
        // Price Drops are strictly ordered by percentage drop (highest % drop first)
        query = query
          .order('price_change_percentage', { ascending: false, nullsFirst: false })
          .order('price_change', { ascending: true, nullsFirst: false })
          .order('price_change_date', { ascending: false, nullsFirst: false })
          .order('price_change_time', { ascending: false, nullsFirst: false })
          .order('price_updated_at', { ascending: false, nullsFirst: false });
      } else if (dealsOnly === 'new' && sortBy !== 'price_desc' && sortBy !== 'rating') {
        // New Arrivals are strictly ordered by latest arrival date
        query = query
          .order('new_arrival_date', { ascending: false, nullsFirst: false })
          .order('discovered_at', { ascending: false, nullsFirst: false });
      } else if (isDecantOnly || hasDecantSizeFilter) {
        // Decant ordering directly via numeric lowest_decant_price column
        if (sortBy === 'price_desc') {
          query = query.order('lowest_decant_price', { ascending: false, nullsFirst: false });
        } else if (sortBy === 'rating') {
          query = query.order('rating_value', { ascending: false, nullsFirst: false });
        } else {
          query = query.order('lowest_decant_price', { ascending: true, nullsFirst: false });
        }
      } else if (sortBy === 'price_desc') {
        query = query.order('community_price', { ascending: false, nullsFirst: false });
      } else if (sortBy === 'rating') {
        query = query.order('rating_value', { ascending: false, nullsFirst: false });
      } else {
        query = query.order('community_price', { ascending: true, nullsFirst: false });
      }

      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      query = query.range(from, to);

      const { data, count, error } = await query;
      if (error) {
        console.warn('Supabase query error:', error.message);
        throw error;
      }

      items = data || [];
      totalCount = count || items.length;
    }

    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

    const result = {
      items,
      totalCount,
      totalPages,
      page,
      pageSize
    };

    // Cache page result (keep cache size <= 100 entries)
    if (pageCache.size > 100) {
      const firstKey = pageCache.keys().next().value;
      pageCache.delete(firstKey);
    }
    pageCache.set(cacheKey, result);

    return result;
  } catch (err) {
    console.error('Failed to fetch inventory page from Supabase:', err);
    return {
      items: [],
      totalCount: 0,
      totalPages: 1,
      page,
      pageSize
    };
  }
}

let cachedBrands = null;

/**
 * Fetch distinct brands with live in-stock counts directly from Supabase database
 * Sorted alphabetically A-Z
 */
export async function fetchCatalogBrands() {
  if (cachedBrands && cachedBrands.length > 0) {
    return cachedBrands;
  }

  try {
    if (!supabase) throw new Error("Supabase client not initialized");
    const { data, error } = await supabase
      .from('fragrances')
      .select('brand, in_seller_stock, community_price')
      .not('brand', 'is', null);

    if (error || !data) throw error;

    const brandStats = {};
    data.forEach(row => {
      const b = (row.brand || '').trim();
      if (!b) return;
      if (!brandStats[b]) brandStats[b] = { count: 0, inStock: 0 };
      brandStats[b].count++;
      if (row.in_seller_stock && Number(row.community_price) > 0) {
        brandStats[b].inStock++;
      }
    });

    const list = Object.entries(brandStats).map(([name, s]) => ({
      name,
      count: s.inStock || s.count
    }));

    // Sort strictly A-Z by brand name
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    cachedBrands = list;
    return list;
  } catch (err) {
    console.warn('Failed to fetch brands from database:', err);
    return [];
  }
}

let cachedCounts = null;

/**
 * Fetch exact live inventory counts directly from Supabase using fast HEAD requests
 */
export async function fetchInventoryCounts() {
  if (cachedCounts) return cachedCounts;

  try {
    if (!supabase) throw new Error("Supabase client not initialized");
    const [
      { count: inStock },
      { count: retail },
      { count: decants },
      { count: testers },
      { count: partials },
      { count: drops },
      { count: newArrivals }
    ] = await Promise.all([
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).or('in_seller_stock.eq.true,has_decants.eq.true'),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).eq('in_seller_stock', true).gt('community_price', 0),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).eq('has_decants', true).gt('lowest_decant_price', 0),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).contains('community_sellers', JSON.stringify([{ is_tester: true }])),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).contains('community_sellers', JSON.stringify([{ is_partial: true }])),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).eq('is_price_drop', true).eq('in_seller_stock', true).gt('community_price', 0),
      supabase.from('fragrances').select('id', { count: 'exact', head: true }).eq('is_new_arrival', true).eq('in_seller_stock', true).gt('community_price', 0)
    ]);

    cachedCounts = {
      inStock: inStock || 0,
      retail: retail || 0,
      decant: decants || 0,
      decants: decants || 0,
      tester: testers || 0,
      testers: testers || 0,
      partial: partials || 0,
      partials: partials || 0,
      drops: drops || 0,
      newArrivals: newArrivals || 0,
      preferred: 12
    };

    return cachedCounts;
  } catch (e) {
    console.warn('Could not fetch live counts from Supabase:', e);
    return {
      inStock: 0,
      retail: 0,
      decant: 0,
      decants: 0,
      tester: 0,
      testers: 0,
      partial: 0,
      partials: 0,
      drops: 0,
      newArrivals: 0
    };
  }
}

const FRAGRANCE_DETAIL_COLS = 'id, name, brand, rating_value, rating_count, collection, concentration, primary_season, day_night, longevity, sillage, gender, description, accords, top_notes, middle_notes, base_notes, notes, review_summary, seasons, flankers, dna_twins, dna_type, dna_inspiration, release_year, community_price, has_decants, lowest_decant_price, in_seller_stock, community_sellers, community_decants, decant_comparison, best_bottle_seller, best_decant_seller, is_price_drop, previous_price, price_change, price_change_percentage, price_history, is_new_arrival, new_arrival_date, price_updated_at, aliases, updated_at';

/**
 * Fetch full fragrance record for the modal view on demand directly from Supabase
 */
export async function fetchFragranceDetail(id) {
  try {
    if (!supabase) throw new Error("Supabase client not initialized");
    const { data, error } = await supabase
      .from('fragrances')
      .select(FRAGRANCE_DETAIL_COLS)
      .eq('id', id)
      .single();

    if (error || !data) throw error;
    return data;
  } catch (e) {
    console.error('Failed to fetch fragrance detail from Supabase:', e);
    return null;
  }
}

/**
 * Fetch historical price trends for a fragrance from the price_trends SQL table
 */
export async function fetchFragrancePriceTrend(fragranceId, fragranceName) {
  try {
    if (!supabase) return [];
    const cacheKey = `${fragranceId || ''}_${fragranceName || ''}`;
    if (priceTrendsCache.has(cacheKey)) {
      return priceTrendsCache.get(cacheKey);
    }

    let query = supabase
      .from('price_trends')
      .select('price, previous_price, price_change, seller_name, format, size, is_best_price, source, recorded_at')
      .in('format', ['retail', 'bottle']);

    if (fragranceId) {
      query = query.eq('fragrance_id', fragranceId);
    } else if (fragranceName) {
      query = query.ilike('fragrance_name', `%${fragranceName}%`);
    } else {
      return [];
    }

    const { data, error } = await query
      .order('recorded_at', { ascending: true })
      .limit(100);

    if (error) throw error;
    
    // Outlier filter: eliminate any historical record where price dropped by more than half (< 50% of median)
    const valid = (data || []).filter(d => Number(d.price) > 0);
    if (valid.length <= 1) {
      priceTrendsCache.set(cacheKey, valid);
      return valid;
    }

    const sortedPrices = valid.map(d => Number(d.price)).sort((a, b) => a - b);
    const median = sortedPrices[Math.floor(sortedPrices.length / 2)];

    const cleaned = valid.filter(d => {
      const p = Number(d.price);
      return p >= 0.5 * median && p <= 2.5 * median;
    });

    priceTrendsCache.set(cacheKey, cleaned);
    return cleaned;
  } catch (e) {
    console.warn('Could not fetch price trends from Supabase:', e);
    return [];
  }
}

/**
 * Fetch sync metadata and seller stats from Supabase
 */
export async function fetchSyncMetadata() {
  try {
    if (!supabase) return null;
    const { data, error } = await supabase
      .from('sync_metadata')
      .select('*')
      .eq('id', 'latest')
      .single();

    if (error) throw error;
    return data;
  } catch (e) {
    console.warn('Could not fetch sync metadata from Supabase:', e);
    return null;
  }
}

/**
 * Fetch Top 12 Most Preferred Fragrances (Most Clicked & Explored in the last 7 days)
 */
export async function fetchMostPreferredFragrances(limit = 12) {
  const now = Date.now();
  if (cachedPreferred && (now - lastPreferredFetch) < PREFERRED_CACHE_TTL) {
    return cachedPreferred.slice(0, limit);
  }

  try {
    if (!supabase) return [];
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    // 1. Fetch recent clicks from wardrobe_logs (last 7 days)
    const { data: logs } = await supabase
      .from('wardrobe_logs')
      .select('umbrella_title, liked_perfumes')
      .in('umbrella_title', ['EVENT:card_click', 'EVENT:whatsapp_click'])
      .gte('created_at', sevenDaysAgo)
      .limit(50);

    const clickMap = new Map();
    (logs || []).forEach(r => {
      if (Array.isArray(r.liked_perfumes)) {
        r.liked_perfumes.forEach(p => {
          const name = (p.name || '').trim().toLowerCase();
          if (!name) return;
          // Decant-specific leads get weighted (2x)
          const weight = p.format && p.format.includes('decant') ? 2 : 1;
          clickMap.set(name, (clickMap.get(name) || 0) + weight);
        });
      }
    });

    const sortedNames = Array.from(clickMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(x => x[0]);

    // 2. Fetch in-stock catalog items
    const { data: frags } = await supabase
      .from('fragrances')
      .select('id, name, brand, rating_value, rating_count, collection, concentration, primary_season, longevity, sillage, description, accords, top_notes, middle_notes, base_notes, image_url:notes->image_url, community_price, has_decants, lowest_decant_price, in_seller_stock, community_sellers, community_decants, dna_type, dna_inspiration, is_price_drop, previous_price, price_change, price_change_percentage, price_change_date, price_change_time, price_updated_at, is_new_arrival, new_arrival_date, discovered_at')
      .or('in_seller_stock.eq.true,has_decants.eq.true')
      .order('rating_count', { ascending: false, nullsFirst: false })
      .limit(24);

    const matched = [];
    const seenIds = new Set();

    for (const queryName of sortedNames) {
      if (matched.length >= limit) break;
      const match = (frags || []).find(f => {
        if (seenIds.has(f.id)) return false;
        const fName = (f.name || '').toLowerCase();
        const fFull = `${f.brand || ''} ${f.name || ''}`.toLowerCase();
        return fName.includes(queryName) || queryName.includes(fName) || fFull.includes(queryName) || queryName.includes(fFull);
      });

      if (match) {
        seenIds.add(match.id);
        matched.push({
          ...match,
          weeklyClicks: clickMap.get(queryName) || 1,
          trendingRank: matched.length + 1
        });
      }
    }

    // Fallback if needed to guarantee 12
    if (matched.length < limit && frags) {
      const sortedByRating = [...frags]
        .filter(f => !seenIds.has(f.id) && Number(f.community_price) > 0)
        .sort((a, b) => (Number(b.rating_value) || 0) - (Number(a.rating_value) || 0));
      for (const f of sortedByRating) {
        if (matched.length >= limit) break;
        seenIds.add(f.id);
        matched.push({
          ...f,
          weeklyClicks: Math.floor(Math.random() * 3) + 2,
          trendingRank: matched.length + 1
        });
      }
    }

    cachedPreferred = matched;
    lastPreferredFetch = Date.now();
    return matched.slice(0, limit);
  } catch (err) {
    console.warn('[FragSeeker] Error fetching most preferred fragrances:', err);
    return [];
  }
}

let cachedPopularDecants = null;
let lastPopularDecantsFetch = 0;
const POPULAR_DECANTS_CACHE_TTL = 60000;

/**
 * Fetch Top 12 Most Popular Decants based on Multi-Seller Availability, Telemetry Clicks, and Community Acclaim
 */
export async function fetchMostPopularDecants(limit = 16) {
  const now = Date.now();
  if (cachedPopularDecants && (now - lastPopularDecantsFetch) < POPULAR_DECANTS_CACHE_TTL) {
    return cachedPopularDecants.slice(0, limit);
  }

  try {
    if (!supabase) return [];

    // Fetch in-stock decant items from fragrances table only
    // Telemetry-based scoring happens in FragAdmin, not here
    const { data: frags } = await supabase
      .from('fragrances')
      .select('id, name, brand, rating_value, rating_count, collection, concentration, primary_season, longevity, sillage, description, accords, top_notes, middle_notes, base_notes, image_url:notes->image_url, community_price, has_decants, lowest_decant_price, in_seller_stock, community_sellers, community_decants, decant_comparison, dna_type, dna_inspiration, is_price_drop, previous_price, price_change, price_change_percentage, price_change_date, price_change_time, price_updated_at, is_new_arrival, new_arrival_date, discovered_at')
      .eq('has_decants', true)
      .gt('lowest_decant_price', 0)
      .order('rating_count', { ascending: false, nullsFirst: false })
      .limit(24);

    const scored = (frags || []).map(f => {
      const sellerCount = Array.isArray(f.community_decants) ? f.community_decants.length : 0;
      const ratingCount = Number(f.rating_count) || 0;
      const ratingVal = Number(f.rating_value) || 0;

      // Multi-seller consensus (30x) + community acclaim rating
      const popularityScore = (sellerCount * 30) + (ratingVal * Math.log10(ratingCount + 10) * 5);
      return {
        ...f,
        popularityScore
      };
    });

    scored.sort((a, b) => b.popularityScore - a.popularityScore);

    cachedPopularDecants = scored;
    lastPopularDecantsFetch = Date.now();
    return scored.slice(0, limit);
  } catch (err) {
    console.warn('[FragSeeker] Error fetching most popular decants:', err);
    return [];
  }
}

let cachedDailyDiscovery = null;
let lastDiscoveryFetch = 0;

/**
 * Fetch Scent Discovery of the Day:
 * 1) Checks approved `daily_discoveries` for today (UTC/local date)
 * 2) Falls back deterministically to an underrated in-stock 4.1★+ gem (50..2500 ratings)
 */
export async function fetchDailyDiscovery() {
  const now = Date.now();
  if (cachedDailyDiscovery && (now - lastDiscoveryFetch) < 120000) {
    return cachedDailyDiscovery;
  }
  if (!supabase) return null;

  try {
    const todayStr = new Date().toISOString().slice(0, 10);
    const { data: scheduled, error: discErr } = await supabase
      .from('daily_discoveries')
      .select('fragrance_id, seller_name, pitch, discovery_date')
      .eq('status', 'approved')
      .lte('discovery_date', todayStr)
      .order('discovery_date', { ascending: false })
      .limit(1);

    if (!discErr && scheduled && scheduled.length > 0) {
      const pick = scheduled[0];
      const { data: frag } = await supabase
        .from('fragrances')
        .select(FRAGRANCE_SELECT_FIELDS)
        .eq('id', pick.fragrance_id)
        .maybeSingle();

      if (frag && (frag.in_seller_stock || frag.has_decants)) {
        const result = {
          fragrance: frag,
          pitch: pick.pitch,
          isCuratedPick: true
        };
        cachedDailyDiscovery = result;
        lastDiscoveryFetch = now;
        return result;
      }
    }

    // Deterministic daily underrated fallback (4.1★+, 50..2500 ratings, in stock)
    const { data: pool, error: poolErr } = await supabase
      .from('fragrances')
      .select(FRAGRANCE_SELECT_FIELDS)
      .eq('in_seller_stock', true)
      .gte('rating_value', 4.1)
      .gte('rating_count', 50)
      .lte('rating_count', 2500)
      .gt('community_price', 0)
      .order('rating_value', { ascending: false })
      .limit(30);

    if (!poolErr && pool && pool.length > 0) {
      const dayIndex = Math.floor(Date.now() / 86400000) % pool.length;
      const frag = pool[dayIndex];
      const topAccords = (frag.accords || []).slice(0, 3).map(a => a.name || a).filter(Boolean).join(', ');
      const descFirstSentence = frag.description
        ? frag.description.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)[0]?.trim()
        : '';
      const cleanDesc = descFirstSentence && descFirstSentence.length >= 25
        ? (descFirstSentence.length > 140 ? `${descFirstSentence.slice(0, 137).trim()}...` : descFirstSentence)
        : '';
      const metaBits = [
        topAccords ? `${topAccords}` : '',
        frag.primary_season ? `${frag.primary_season}` : '',
        frag.longevity ? `${frag.longevity} longevity` : ''
      ].filter(Boolean).join(' • ');

      const result = {
        fragrance: frag,
        pitch: cleanDesc || (metaBits ? `Underrated ${frag.rating_value ? Number(frag.rating_value).toFixed(2) : '4.1+'}★ gem — ${metaBits}.` : 'Underrated community gem currently in stock.'),
        metaBits: cleanDesc ? metaBits : '',
        isCuratedPick: false
      };
      cachedDailyDiscovery = result;
      lastDiscoveryFetch = now;
      return result;
    }

    return null;
  } catch (err) {
    console.warn('[FragSeeker] fetchDailyDiscovery error:', err);
    return null;
  }
}
