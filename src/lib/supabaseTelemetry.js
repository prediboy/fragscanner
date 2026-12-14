import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = (typeof import.meta !== 'undefined' && import.meta.env)
  ? (import.meta.env.VITE_SUPABASE_URL || import.meta.env.SUPABASE_URL || '')
  : (typeof process !== 'undefined' && process.env ? (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '') : '');

const SUPABASE_ANON_KEY = (typeof import.meta !== 'undefined' && import.meta.env)
  ? (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.SUPABASE_ANON_KEY || '')
  : (typeof process !== 'undefined' && process.env ? (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '') : '');

const loggedFetch = (typeof window !== 'undefined' && typeof fetch === 'function')
  ? async (url, options = {}) => {
      const t0 = performance.now();
      const res = await fetch(url, options);
      try {
        const clone = res.clone();
        const text = await clone.text();
        const u = new URL(String(url));
        const entry = {
          ts: new Date().toISOString(),
          method: (options.method || 'GET').toUpperCase(),
          path: u.pathname,
          query: u.search.slice(0, 300),
          status: res.status,
          kb: Number((text.length / 1024).toFixed(2)),
          ms: Math.round(performance.now() - t0)
        };
        window.__sbQueries = window.__sbQueries || [];
        window.__sbQueries.push(entry);
        if (window.__sbQueries.length > 200) window.__sbQueries.shift();
        localStorage.setItem('fragscanner_sb_queries', JSON.stringify(window.__sbQueries));
      } catch {}
      return res;
    }
  : undefined;

export const supabase = (SUPABASE_URL && SUPABASE_ANON_KEY)
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, loggedFetch ? { global: { fetch: loggedFetch } } : undefined)
  : null;

// Persistent anonymous session ID per browser
function getSessionId() {
  try {
    let sess = localStorage.getItem('fragscanner_session_id');
    if (!sess) {
      sess = 'sess_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now().toString(36);
      localStorage.setItem('fragscanner_session_id', sess);
    }
    return sess;
  } catch (e) {
    return 'anon_session';
  }
}

// Persistent acquisition and referrer tracker
export function getAcquisitionInfo() {
  try {
    let stored = localStorage.getItem('fragscanner_acquisition');
    if (stored) {
      return JSON.parse(stored);
    }

    const ref = typeof document !== 'undefined' ? (document.referrer || '') : '';
    let source = 'direct';
    let hostname = '';

    if (ref) {
      try {
        hostname = new URL(ref).hostname;
      } catch (e) {
        hostname = ref;
      }
    }

    const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
    const utmSource = urlParams.get('utm_source');
    const utmMedium = urlParams.get('utm_medium');
    const utmCampaign = urlParams.get('utm_campaign');

    if (utmSource) {
      source = utmSource.toLowerCase();
    } else if (hostname.includes('reddit.com') || hostname.includes('redd.it')) {
      source = 'reddit';
    } else if (hostname.includes('google.')) {
      source = 'google';
    } else if (hostname.includes('instagram.')) {
      source = 'instagram';
    } else if (hostname.includes('twitter.') || hostname.includes('t.co') || hostname.includes('x.com')) {
      source = 'twitter';
    } else if (hostname.includes('facebook.')) {
      source = 'facebook';
    } else if (hostname.includes('youtube.') || hostname.includes('youtu.be')) {
      source = 'youtube';
    } else if (hostname) {
      source = hostname;
    }

    const info = {
      source,
      referrer: ref || 'direct',
      hostname: hostname || 'direct',
      utm_source: utmSource || null,
      utm_medium: utmMedium || null,
      utm_campaign: utmCampaign || null,
      first_visit: new Date().toISOString()
    };

    localStorage.setItem('fragscanner_acquisition', JSON.stringify(info));
    return info;
  } catch (e) {
    return { source: 'direct', referrer: 'direct', hostname: 'direct' };
  }
}

/**
 * Logs session visit once per browser session with acquisition attribution
 */
export async function logSessionVisit() {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (sessionStorage.getItem('fragscanner_visit_logged')) return;

    if (!supabase) return;
    sessionStorage.setItem('fragscanner_visit_logged', 'true');
    const sessionId = getSessionId();
    const acq = getAcquisitionInfo();

    const payload = {
      session_id: sessionId,
      umbrella_title: 'EVENT:session_visit',
      umbrella_season: `source:${acq.source}`,
      liked_perfumes: [{
        event: 'session_visit',
        source: acq.source,
        referrer: acq.referrer,
        hostname: acq.hostname,
        utm_source: acq.utm_source,
        utm_medium: acq.utm_medium,
        timestamp: new Date().toISOString()
      }],
      disliked_perfumes: [],
      top_recommendations: []
    };

    await supabase.from('wardrobe_logs').insert([payload]);
    console.log('[FragSeeker Telemetry] Visit logged with acquisition:', acq.source, acq.referrer);
  } catch (err) {
    console.warn('[FragSeeker Telemetry] Visit log error:', err);
  }
}

let wardrobeDebounceTimer = null;

/**
 * Debounced logger: captures likes/dislikes 2.5 seconds after user stops checking boxes
 */
export function logWardrobeSelection({
  likedPerfumes = [],
  dislikedPerfumes = [],
  umbrella = null,
  topRecommendations = []
}) {
  if (!supabase) return;
  if (likedPerfumes.length === 0 && dislikedPerfumes.length === 0) {
    return;
  }

  if (wardrobeDebounceTimer) {
    clearTimeout(wardrobeDebounceTimer);
  }

  wardrobeDebounceTimer = setTimeout(async () => {
    try {
      const sessionId = getSessionId();

      const payload = {
        session_id: sessionId,
        liked_perfumes: likedPerfumes.map(f => ({
          id: f.id,
          name: f.name,
          brand: f.brand
        })),
        disliked_perfumes: dislikedPerfumes.map(f => ({
          id: f.id,
          name: f.name,
          brand: f.brand
        })),
        umbrella_title: umbrella?.title || 'Custom Profile',
        umbrella_season: umbrella?.bestSeason || 'All Season',
        top_recommendations: topRecommendations.slice(0, 5).map(r => ({
          name: r.fragrance?.name || r.name,
          brand: r.fragrance?.brand || r.brand,
          match: r.matchOutOfFive || 0
        }))
      };

      const { error } = await supabase
        .from('wardrobe_logs')
        .insert([payload]);

      if (error) {
        console.warn('[FragSeeker Telemetry] Log skipped:', error.message);
      } else {
        console.log('[FragSeeker Telemetry] Preference logged successfully:', payload);
      }
    } catch (err) {
      console.warn('[FragSeeker Telemetry] Error:', err);
    }
  }, 2500);
}

/**
 * Real-time Lead Logger: records every time a user taps an outbound WhatsApp button to buy
 */
export async function logWhatsAppClick({
  sellerName = 'Community Seller',
  fragranceName = '',
  brand = '',
  price = null,
  format = 'bottle', // 'bottle' | 'decant' | 'decant_bundle'
  size = null,
  items = [] // optional array of items in bundle: [{ fragranceName, brand, size, price, sellerName }]
}) {
  if (!supabase) return;
  try {
    const sessionId = getSessionId();
    const acq = getAcquisitionInfo();
    
    // Construct liked_perfumes array: if items array is passed (cart order), log each individual decant
    const perfumesLogged = [];

    if (Array.isArray(items) && items.length > 0) {
      items.forEach(it => {
        perfumesLogged.push({
          event: 'whatsapp_click',
          seller_name: it.sellerName || sellerName,
          name: it.fragranceName || fragranceName,
          brand: it.brand || brand,
          price: it.price || price,
          size: it.size || size,
          format: 'decant',
          source: acq.source,
          referrer: acq.referrer,
          timestamp: new Date().toISOString()
        });
      });
    } else {
      perfumesLogged.push({
        event: 'whatsapp_click',
        seller_name: sellerName,
        name: fragranceName,
        brand: brand,
        price: price,
        size: size,
        format: format,
        source: acq.source,
        referrer: acq.referrer,
        timestamp: new Date().toISOString()
      });
    }

    const payload = {
      session_id: sessionId,
      umbrella_title: 'EVENT:whatsapp_click',
      umbrella_season: `${format}|source:${acq.source}`,
      liked_perfumes: perfumesLogged,
      disliked_perfumes: [],
      top_recommendations: []
    };

    // 1. Record lead event in wardrobe_logs
    await supabase.from('wardrobe_logs').insert([payload]);

    // 2. Record structured price point in price_trends table for historical charting
    const trendsToInsert = perfumesLogged
      .filter(p => p.price && !isNaN(Number(p.price)))
      .map(p => ({
        fragrance_name: p.name,
        brand: p.brand,
        seller_name: p.seller_name,
        price: Number(p.price),
        format: p.format || format || 'retail',
        source: 'whatsapp_lead',
        recorded_at: new Date().toISOString()
      }));

    if (trendsToInsert.length > 0) {
      await supabase.from('price_trends').insert(trendsToInsert).catch(() => {});
    }

    console.log('[FragSeeker Telemetry] WhatsApp lead logged:', sellerName, fragranceName, price, `(${perfumesLogged.length} items)`);
  } catch (err) {
    console.warn('[FragSeeker Telemetry] WhatsApp log error:', err);
  }
}

let searchDebounceTimer = null;

/**
 * Debounced Search Logger: captures final search queries 1.5s after user stops typing
 */
export function logSearchQuery(query, resultsCount = 0) {
  if (!supabase) return;
  const cleanQ = (query || '').trim();
  if (!cleanQ || cleanQ.length < 2) return;

  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
  }

  searchDebounceTimer = setTimeout(async () => {
    try {
      const sessionId = getSessionId();
      const acq = getAcquisitionInfo();
      const payload = {
        session_id: sessionId,
        umbrella_title: 'EVENT:search_query',
        umbrella_season: `${resultsCount} results|source:${acq.source}`,
        liked_perfumes: [{
          event: 'search_query',
          query: cleanQ,
          results_count: resultsCount,
          source: acq.source,
          referrer: acq.referrer,
          timestamp: new Date().toISOString()
        }],
        disliked_perfumes: [],
        top_recommendations: []
      };

      // 1. Try dedicated table if created
      const { error } = await supabase.from('search_logs').insert([{
        session_id: sessionId,
        query: cleanQ,
        results_count: resultsCount
      }]);

      // 2. If table doesn't exist, store reliably in wardrobe_logs
      if (error) {
        await supabase.from('wardrobe_logs').insert([payload]);
      }

      console.log('[FragSeeker Telemetry] Search query logged:', cleanQ, `(${resultsCount} results)`);
    } catch (err) {
      console.warn('[FragSeeker Telemetry] Search log error:', err);
    }
  }, 1500);
}

let filterDebounceTimer = null;

/**
 * Debounced Filter Logger: captures active catalog filters applied by shoppers
 */
export function logFilterApplied({
  formats = [],
  decantSizes = [],
  maxBudget = null,
  seller = 'all',
  brand = 'all',
  sortBy = 'price_asc',
  dealsOnly = null,
  selectedDna = null,
  selectedVibe = null,
  quickFilterTab = 'all',
  resultsCount = 0
}) {
  if (!supabase) return;

  // Build summary list of active non-default filters
  const activeFilters = [];
  if (seller && seller !== 'all') activeFilters.push(`seller:${seller}`);
  if (brand && brand !== 'all') activeFilters.push(`brand:${brand}`);
  if (formats && formats.length > 0 && !(formats.length === 1 && formats[0] === 'retail')) {
    activeFilters.push(`formats:${formats.join(',')}`);
  }
  if (decantSizes && decantSizes.length > 0) {
    activeFilters.push(`decant_sizes:${decantSizes.join(',')}`);
  }
  if (maxBudget && maxBudget < 15000) activeFilters.push(`budget:<=₹${maxBudget}`);
  if (dealsOnly) activeFilters.push(`deals:${dealsOnly}`);
  if (selectedDna) activeFilters.push(`dna:${selectedDna}`);
  if (selectedVibe) activeFilters.push(`vibe:${selectedVibe}`);
  if (quickFilterTab && quickFilterTab !== 'all') activeFilters.push(`tab:${quickFilterTab}`);
  if (sortBy && sortBy !== 'price_asc') activeFilters.push(`sort:${sortBy}`);

  // Don't log if completely unfiltered / default state
  if (activeFilters.length === 0) return;

  const summary = activeFilters.join(' | ');

  if (filterDebounceTimer) {
    clearTimeout(filterDebounceTimer);
  }

  filterDebounceTimer = setTimeout(async () => {
    try {
      const sessionId = getSessionId();
      const acq = getAcquisitionInfo();
      const payload = {
        session_id: sessionId,
        umbrella_title: 'EVENT:filter_applied',
        umbrella_season: `${summary}|source:${acq.source}`,
        liked_perfumes: [{
          event: 'filter_applied',
          summary,
          seller: seller !== 'all' ? seller : null,
          brand: brand !== 'all' ? brand : null,
          formats: formats || [],
          decant_sizes: decantSizes || [],
          max_budget: maxBudget < 15000 ? maxBudget : null,
          deals_only: dealsOnly || null,
          dna: selectedDna || null,
          vibe: selectedVibe || null,
          quick_tab: quickFilterTab !== 'all' ? quickFilterTab : null,
          sort_by: sortBy || 'price_asc',
          results_count: resultsCount,
          source: acq.source,
          referrer: acq.referrer,
          timestamp: new Date().toISOString()
        }],
        disliked_perfumes: [],
        top_recommendations: []
      };

      await supabase.from('wardrobe_logs').insert([payload]);
      console.log('[FragSeeker Telemetry] Filter applied logged:', summary, `(${resultsCount} results)`);
    } catch (err) {
      console.warn('[FragSeeker Telemetry] Filter log error:', err);
    }
  }, 1800);
}

/**
 * Card Open / View Logger: records every time a buyer taps/clicks to open a fragrance detail card
 */
export async function logFragranceCardClick({
  fragranceName = '',
  brand = '',
  price = null,
  format = 'bottle'
}) {
  if (!supabase) return;
  try {
    const sessionId = getSessionId();
    const acq = getAcquisitionInfo();
    const payload = {
      session_id: sessionId,
      umbrella_title: 'EVENT:card_click',
      umbrella_season: `${format}|source:${acq.source}`,
      liked_perfumes: [{
        event: 'card_click',
        name: fragranceName,
        brand: brand,
        price: price,
        format: format,
        source: acq.source,
        referrer: acq.referrer,
        timestamp: new Date().toISOString()
      }],
      disliked_perfumes: [],
      top_recommendations: []
    };
    await supabase.from('wardrobe_logs').insert([payload]);
    console.log('[FragSeeker Telemetry] Card view logged:', brand, fragranceName);
  } catch (err) {
    console.warn('[FragSeeker Telemetry] Card view error:', err);
  }
}

let trayBuildTimeout = null;
let lastTrayComboKey = '';

/**
 * Decant Tray Build Logger: records multi-decant combos users assemble in their tray
 * (debounced & deduplicated per unique sorted combo within the session)
 */
export function logDecantTrayBuild(items = []) {
  if (!supabase || !Array.isArray(items) || items.length < 2) return;

  const comboKey = items
    .map(it => `${(it.brand || '').trim()}|${(it.fragranceName || it.name || '').trim()}`.toLowerCase())
    .sort()
    .join('+');

  if (!comboKey || comboKey === lastTrayComboKey) return;

  if (trayBuildTimeout) clearTimeout(trayBuildTimeout);

  trayBuildTimeout = setTimeout(async () => {
    if (comboKey === lastTrayComboKey) return;
    lastTrayComboKey = comboKey;
    try {
      const sessionId = getSessionId();
      const acq = getAcquisitionInfo();
      const payload = {
        session_id: sessionId,
        umbrella_title: 'EVENT:decant_tray_build',
        umbrella_season: `items:${items.length}|source:${acq.source}`,
        liked_perfumes: items.map(it => ({
          event: 'decant_tray_build',
          name: it.fragranceName || it.name || '',
          brand: it.brand || '',
          size: it.size || null,
          price: it.price || null,
          seller_name: it.sellerName || '',
          format: 'decant',
          source: acq.source,
          timestamp: new Date().toISOString()
        })),
        disliked_perfumes: [],
        top_recommendations: []
      };
      await supabase.from('wardrobe_logs').insert([payload]);
      console.log('[FragSeeker Telemetry] Decant tray build logged:', items.length, 'items');
    } catch (err) {
      console.warn('[FragSeeker Telemetry] Decant tray build error:', err);
    }
  }, 2000);
}
