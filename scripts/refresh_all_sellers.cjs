const https = require("https");
const fs = require("fs");
const path = require("path");

// Auto-load .env if environment variables are not set in the shell
const envPath = path.join(__dirname, "../.env");
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, "utf-8");
  envContent.split("\n").forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const match = trimmed.match(/^([^=]+)=(.*)$/);
    if (match) {
      const key = match[1].trim();
      const val = match[2].trim().replace(/^['"](.*)['"]$/, '$1');
      if (!process.env[key]) process.env[key] = val;
    }
  });
}

const { enrichAndAddPerfume } = require("./fragrantica_enricher.cjs");
const { scrapeAromaticRabbit, AR_META } = require("./scrape_aromatic_rabbit.cjs");
const { scrapeIramPerfume, IRAM_META } = require("./scrape_iram_perfume.cjs");

function getAlternateGoogleSheetUrl(url) {
  if (!url || !url.includes("docs.google.com/spreadsheets/d/")) return null;
  if (url.includes("/gviz/tq")) {
    return url.replace(/\/gviz\/tq\?tqx=out:csv/, "/export?format=csv");
  } else if (url.includes("/export?format=csv")) {
    return url.replace(/\/export\?format=csv/, "/gviz/tq?tqx=out:csv");
  }
  return null;
}

async function fetchUrl(url, timeoutMs = 10000, maxRetries = 3) {
  let targetUrl = url;
  const altUrl = getAlternateGoogleSheetUrl(url);

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(targetUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept": "text/csv,application/xhtml+xml,text/html;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          "Cache-Control": "no-cache"
        },
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (res.status === 429 || res.status === 403 || res.status === 503) {
        console.warn(`  [HTTP ${res.status}] Throttled/Blocked on attempt ${attempt} for ${targetUrl}`);
        if (altUrl && targetUrl !== altUrl) {
          console.log(`  ↳ Swapping to alternate Google Sheets endpoint: ${altUrl}`);
          targetUrl = altUrl;
        }
        await new Promise(r => setTimeout(r, 2000 * attempt));
        continue;
      }

      if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${targetUrl}`);
      const text = await res.text();
      if (!text || text.length < 5) throw new Error("Received empty response payload");
      return text;
    } catch (e) {
      console.warn(`  ↳ Attempt ${attempt} failed for ${targetUrl}: ${e.message}`);
      if (altUrl && targetUrl !== altUrl) {
        console.log(`  ↳ Swapping to alternate Google Sheets endpoint: ${altUrl}`);
        targetUrl = altUrl;
      }
      if (attempt === maxRetries) throw e;
      await new Promise(r => setTimeout(r, 1500 * attempt));
    }
  }
}

function parseCSV(text) {
  const rows = [];
  let row = [];
  let entry = "";
  let insideQuote = false;
  const s = String(text || "");

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"') {
      if (insideQuote && s[i + 1] === '"') {
        entry += '"';
        i++;
      } else {
        insideQuote = !insideQuote;
      }
    } else if (c === ',' && !insideQuote) {
      row.push(entry.trim());
      entry = "";
    } else if ((c === '\n' || c === '\r') && !insideQuote) {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(entry.trim());
      if (row.some(cell => cell.length > 0)) rows.push(row);
      row = [];
      entry = "";
    } else {
      entry += c;
    }
  }
  row.push(entry.trim());
  if (row.some(cell => cell.length > 0)) rows.push(row);
  return rows;
}

const DESIGNER_EXCLUDES = [
  "chanel", "chan*l", "dior", "yves saint laurent", "ysl", "gucci", "prada", "versace",
  "guerlain", "givenchy", "hermes", "tom ford", "armani", "giorgio armani",
  "emporio armani", "dolce & gabbana", "dolce", "d&g", "burberry", "valentino", "hugo boss",
  "hugo", "ralph lauren", "calvin klein", "viktor & rolf", "narciso rodriguez",
  "jean paul gaultier", "jpg", "creed", "parfums de marly", "xerjoff", "roja",
  "amouage", "kilian", "byredo", "diptyque", "le labo", "maison francis kurkdjian",
  "mfk", "nishane", "sospiro", "montale", "mancera", "chopard", "kenzo"
];

function isDesigner(brandOrName) {
  const s = (brandOrName || "").toLowerCase().trim();
  return DESIGNER_EXCLUDES.some(d => s === d || s.includes(` ${d} `) || s.startsWith(`${d} `) || s.endsWith(` ${d}`) || s === `${d}`);
}

const canonicalBrands = {
  'afnan': 'Afnan', 'ahmed al maghribi': 'Ahmed Al Maghribi', 'ahmed': 'Ahmed Al Maghribi',
  'ajmal': 'Ajmal', 'al hambra': 'Maison Alhambra', 'maison al hambra': 'Maison Alhambra',
  'maison alhambra': 'Maison Alhambra', 'alhambra': 'Maison Alhambra',
  'al haramain': 'Al Haramain', 'al harmain': 'Al Haramain', 'al majed oud': 'Al Majed Oud',
  'al rehab': 'Al Rehab', 'al wataniah': 'Al Wataniah', 'albait aldimashqi': 'Albait Aldimashqi',
  'albait niche': 'Albait Aldimashqi', 'albait': 'Albait Aldimashqi',
  'anfar': 'Anfar', 'arabiyat': 'Arabiyat', 'arabiyat prestige': 'Arabiyat Prestige',
  'arabiyat presitige': 'Arabiyat Prestige', 'arabiat prestige': 'Arabiyat Prestige',
  'ard al zaafaran': 'Ard Al Zaafaran', 'ard al zafran': 'Ard Al Zaafaran',
  'armaf': 'Armaf', 'aromatix': 'French Avenue', 'assaf': 'Assaf', 'parisbelle': 'Parisbelle',
  'caneza': 'Caneza', 'dumont': 'Dumont', 'dumont paris': 'Dumont',
  'fragrance world': 'Fragrance World', 'french avenue': 'French Avenue', 'gissah': 'Gissah', 'gulf orchid': 'Gulf Orchid',
  'ibraq': 'Ibraq', 'ibraheem al qurashi': 'Ibrahim Al Qureshi', 'ibrahim al qureshi': 'Ibrahim Al Qureshi',
  'ibraheem alqurashi': 'Ibrahim Al Qureshi', 'ibrahim al qurashi': 'Ibrahim Al Qureshi',
  'khadlaj': 'Khadlaj', 'lalique': 'Lalique', 'lattafa': 'Lattafa', 'laverne': 'Laverne',
  'maison asrar': 'Maison Asrar', 'mykonos': 'Mykonos', 'naseem': 'Naseem', 'nusuk': 'Nusuk',
  'paris corner': 'Paris Corner', 'pendora scent': 'Pendora Scents', 'pendora scents': 'Pendora Scents',
  'rasasi': 'Rasasi', 'rayhaan': 'Rayhaan', 'reef': 'Reef', 'reef33': 'Reef',
  'riiffs': 'Riiffs', 'riifs': 'Riiffs', 'riffs': 'Riiffs', 'rue broca': 'Rue Broca',
  'swiss arabian': 'Swiss Arabian', 'titan skinn': 'Titan Skinn', 'skinn by titan': 'Titan Skinn',
  'zimaya': 'Zimaya', 'bujairami': 'Bujairami', 'dkhoon': 'Dkhoon', 'surrati': 'Surrati',
  // Designer & Niche canonical houses
  'armani': 'Giorgio Armani', 'giorgio armani': 'Giorgio Armani', 'emporio armani': 'Giorgio Armani',
  'azzaro': 'Azzaro', 'baldessarini': 'Baldessarini', 'bentley': 'Bentley', 'burberry': 'Burberry',
  'bvlgari': 'Bvlgari', 'bulgari': 'Bvlgari', 'byredo': 'Byredo', 'calvin klein': 'Calvin Klein', 'ck': 'Calvin Klein',
  'carolina herrera': 'Carolina Herrera', 'caroline herrera': 'Carolina Herrera', 'ch': 'Carolina Herrera',
  'chanel': 'Chanel', 'blue de chanel': 'Chanel', 'bleu de chanel': 'Chanel',
  'chopard': 'Chopard', 'davidoff': 'Davidoff', 'dior': 'Dior', 'christian dior': 'Dior',
  'diptyque': 'Diptyque', 'dolce & gabbana': 'Dolce & Gabbana', 'dolce&gabbana': 'Dolce & Gabbana', 'd&g': 'Dolce & Gabbana',
  'elie saab': 'Elie Saab', 'elizabeth arden': 'Elizabeth Arden', 'e. arden': 'Elizabeth Arden', 'e arden': 'Elizabeth Arden', 'essential parfums': 'Essential Parfums',
  'givenchy': 'Givenchy', 'gucci': 'Gucci', 'guerlain': 'Guerlain', 'hermes': 'Hermès', 'hermès': 'Hermès',
  'hugo boss': 'Hugo Boss', 'issey miyake': 'Issey Miyake',
  'jean paul gaultier': 'Jean Paul Gaultier', 'jpg': 'Jean Paul Gaultier',
  'kayali': 'Kayali', 'lancome': 'Lancôme', 'lancôme': 'Lancôme',
  'mancera': 'Mancera', 'marc jacobs': 'Marc Jacobs', 'missoni': 'Missoni',
  'montale': 'Montale', 'montblanc': 'Montblanc', 'mont blanc': 'Montblanc', 'mugler': 'Mugler',
  'narciso rodriguez': 'Narciso Rodriguez', 'nautica': 'Nautica', 'nishane': 'Nishane',
  'paco rabanne': 'Rabanne', 'rabanne': 'Rabanne', 'prada': 'Prada', 'ralph lauren': 'Ralph Lauren',
  'serge lutens': 'Serge Lutens', 'sospiro perfumes': 'Sospiro', 'sospiro': 'Sospiro',
  'tom ford': 'Tom Ford', 'versace': 'Versace', 'viktor & rolf': 'Viktor & Rolf', 'viktor&rolf': 'Viktor & Rolf',
  'yves saint laurent': 'Yves Saint Laurent', 'ysl': 'Yves Saint Laurent',
  'creed': 'Creed', 'parfums de marly': 'Parfums de Marly', 'pdm': 'Parfums de Marly', 'xerjoff': 'Xerjoff',
  'initio': 'Initio Parfums Prives', 'initio parfums prives': 'Initio Parfums Prives',
  'kilian': 'By Kilian', 'by kilian': 'By Kilian', 'amouage': 'Amouage',
  'maison francis kurkdjian': 'Maison Francis Kurkdjian', 'mfk': 'Maison Francis Kurkdjian',
  'roja': 'Roja Dove', 'roja dove': 'Roja Dove', 'roja parfums': 'Roja Dove',
  'louis vuitton': 'Louis Vuitton', 'lv': 'Louis Vuitton', 'valentino': 'Valentino',
  'le labo': 'Le Labo', 'kenzo': 'Kenzo', 'lacoste': 'Lacoste', 'coach': 'Coach',
  'jimmy choo': 'Jimmy Choo', 'dunhill': 'Dunhill', 'mercedes': 'Mercedes-Benz', 'mercedes benz': 'Mercedes-Benz', 'mercedez': 'Mercedes-Benz', 'merc': 'Mercedes-Benz',
  'scentedelic': 'Scentedelic', 'bdk': 'BDK Parfums', 'bdk parfums': 'BDK Parfums',
  'tiziana terenzi': 'Tiziana Terenzi', 'acqua di parma': 'Acqua di Parma', 'jo malone': 'Jo Malone London',
  'penhaligons': "Penhaligon's", "penhaligon's": "Penhaligon's", 'maison crivelli': 'Maison Crivelli',
  'salvatore ferragamo': 'Salvatore Ferragamo', 'ferragamo': 'Salvatore Ferragamo', 'moschino': 'Moschino',
  'roberto cavalli': 'Roberto Cavalli', 'rochas': 'Rochas', 'cartier': 'Cartier', 'zara': 'Zara',
  'carolina harrera': 'Carolina Herrera', 'caroline herrera': 'Carolina Herrera',
  'franck oliver': 'Franck Olivier', 'franck olivier': 'Franck Olivier',
  'rue brocca': 'Rue Broca', 'rue broca': 'Rue Broca',
  'maison margelia': 'Maison Margiela', 'maison margiela': 'Maison Margiela', 'maison martin margiela': 'Maison Margiela',
  'dyptique': 'Diptyque', 'diptyque': 'Diptyque',
  'bottega venetta': 'Bottega Veneta', 'bottega veneta': 'Bottega Veneta',
  'memo': 'Memo Paris', 'memo paris': 'Memo Paris',
  'victoria secret': "Victoria's Secret", "victoria's secret": "Victoria's Secret",
  'armani prive': 'Giorgio Armani', 'armani privé': 'Giorgio Armani',
  'reef perfmes': 'Reef', 'reef perfumes': 'Reef',
  'emir': 'Paris Corner', 'paris corner emir': 'Paris Corner',
  'fragrance world & french avenue': 'Fragrance World'
};

function normalizeBrand(raw) {
  const l = (raw || "").toLowerCase().replace(/\s+/g, " ").trim();
  return canonicalBrands[l] || raw.replace(/\s+/g, " ").trim();
}

function cleanStr(s) {
  return (s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/9:00\s*pm/gi, "9pm")
    .replace(/shaikh/gi, "sheikh")
    .replace(/immortel/gi, "immortal")
    .replace(/[^a-z0-9]/g, "");
}

function extractBottleMetadata(brandRaw, nameRaw, defaultCatalogSize) {
  const brand = (brandRaw || "").trim();
  const name = (nameRaw || "").trim();
  const full = `${brand} ${name}`;

  // 1. Explicit ML extraction (e.g., 100ml, 100 ml, 100-ml, 100m.l.)
  const mlMatch = name.match(/\b(\d+(?:\.\d+)?)\s*(?:-|\s*)?(ml|m\.l\.)\b/i) || brand.match(/\b(\d+(?:\.\d+)?)\s*(?:-|\s*)?(ml|m\.l\.)\b/i);

  // 2. Fluid Ounce extraction (e.g., 3.4 oz, 3.4 fl oz)
  const ozMatch = name.match(/\b(\d+(?:\.\d+)?)\s*(?:fl\.?\s*oz\.?|oz\.?)\b/i);

  // 3. Recognized standard perfume bottle sizes (e.g. "SNOI 150", "Gold 60", "Iconic 105")
  const stdMatch = name.match(/\b(30|50|60|75|80|90|100|105|120|125|150|200|250)\b/);

  // 4. Modifier flags
  const isMini = /\b(mini|sample|travel|pocket|roller|roll\s*on|vial)\b/i.test(full);
  const isTester = /\btester\b/i.test(full);
  const isPartial = /\bpartial\b/i.test(full);

  let volume = null;
  let hasExplicitVolume = false;

  if (mlMatch) {
    volume = parseInt(mlMatch[1], 10);
    hasExplicitVolume = true;
  } else if (ozMatch) {
    volume = Math.round(parseFloat(ozMatch[1]) * 29.5735);
    hasExplicitVolume = true;
  } else if (stdMatch) {
    volume = parseInt(stdMatch[1], 10);
    hasExplicitVolume = true;
  } else if (/tobacco jam\s*60\b/i.test(name)) {
    volume = 60;
    hasExplicitVolume = true;
  } else if (/tobacco jam\s*50\b/i.test(name)) {
    volume = 50;
    hasExplicitVolume = true;
  } else if (defaultCatalogSize && /\b\d+\s*ml\b/i.test(defaultCatalogSize)) {
    volume = parseInt(defaultCatalogSize, 10) || null;
    hasExplicitVolume = !!volume;
  } else {
    // Brand/model known exact defaults when omitted by seller
    const bLower = brand.toLowerCase();
    const nLower = name.toLowerCase();

    if (bLower.includes("armaf") && nLower.includes("club de nuit") && !nLower.includes("pure parfum") && !nLower.includes("200")) {
      volume = 105;
      hasExplicitVolume = true;
    } else if (nLower.includes("wild colt") && !nLower.includes("150")) {
      volume = 200;
      hasExplicitVolume = true;
    } else if (bLower === "mykonos") {
      volume = 50;
      hasExplicitVolume = true;
    } else if (nLower.includes("sauvage elixir")) {
      volume = 60;
      hasExplicitVolume = true;
    } else {
      volume = 100;
      hasExplicitVolume = false; // Not explicitly mentioned on the bottle/listing
    }
  }

  // Human-readable size label with exact ML:
  let label = "";
  if (volume) {
    if (isMini || volume <= 20) {
      label = `${volume}ml Mini`;
    } else if (isPartial) {
      label = `${volume}ml Partial`;
    } else if (isTester) {
      label = `${volume}ml Tester`;
    } else {
      label = `${volume}ml Retail Bottle`;
    }
  } else {
    label = isPartial ? 'Partial Bottle' : (isTester ? 'Tester Bottle' : 'Retail Bottle');
  }

  return { volume: volume || 100, label, isMini, isTester, isPartial, hasExplicitVolume };
}

function extractBrandAndName(rawTitle, defaultBrandList) {
  const t = (rawTitle || "").trim();
  for (const b of defaultBrandList) {
    const pattern = new RegExp('^' + b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[\\s:-]+', 'i');
    if (pattern.test(t)) {
      return {
        brand: b,
        name: t.replace(pattern, '').trim()
      };
    }
  }
  return { brand: '', name: t };
}

const meBrandList = [
  "Ahmed Al Maghribi", "Albait Aldimashqi", "Arabiyat Prestige", "Ard Al Zaafaran",
  "Fragrance World", "French Avenue", "Gulf Orchid", "Ibrahim Al Qureshi", "Ibraheem Al Qurashi",
  "Maison Alhambra", "Maison Asrar", "Paris Corner", "Pendora Scents", "Rue Broca",
  "Swiss Arabian", "Titan Skinn", "Al Haramain", "Al Majed Oud", "Al Wataniah",
  "Al Rehab", "Al Hambra", "Albait Niche", "Arabiyat", "Afnan", "Ajmal",
  "Anfar", "Armaf", "Assaf", "Caneza", "Dumont", "Gissah", "Ibraq",
  "Khadlaj", "Lattafa", "Laverne", "Mykonos", "Naseem", "Nusuk", "Rasasi",
  "Rayhaan", "Reef", "Riiffs", "Riifs", "Riffs", "Zimaya", "Bujairami",
  "Dkhoon", "Surrati", "Emir"
].sort((a, b) => b.length - a.length);

const designerBrandList = [
  "Giorgio Armani", "Armani", "Azzaro", "Atkinson", "Atkinsons", "Bentley", "Burberry",
  "Bvlgari", "Bulgari", "Calvin Klein", "Carolina Herrera", "Chanel",
  "Chopard", "Davidoff", "Dior", "Christian Dior", "Diptyque", "Dolce & Gabbana",
  "Dolce&Gabbana", "D&G", "Elie Saab", "Elizabeth Arden", "Essential Parfums",
  "Givenchy", "Gucci", "Guerlain", "Hermes", "Hermès", "Hugo Boss", "Hugo", "Boss", "Issey Miyake",
  "Jean Paul Gaultier", "JPG", "Kayali", "Lancome", "Lancôme", "Mancera",
  "Marc Jacobs", "Missoni", "Montale", "Montblanc", "Mont Blanc", "Mugler",
  "Narciso Rodriguez", "Nautica", "Paco Rabanne", "Rabanne", "Prada", "Ralph Lauren",
  "Tom Ford", "Versace", "Viktor & Rolf", "Yves Saint Laurent", "YSL",
  "Moschino", "Salvatore Ferragamo", "Ferragamo", "Cartier", "Kenzo", "Lacoste", "Coach",
  "Jimmy Choo", "Dunhill", "Mercedes-Benz", "Mercedes Benz", "Guess", "Billie Eilish"
].sort((a, b) => b.length - a.length);

async function runMasterRefresh() {
  console.log("=========================================================");
  console.log("🚀 MASTER REFRESH: ALL 6 COMMUNITY SELLERS & RESOURCES");
  console.log("=========================================================");

  const fragrancesPath = path.join(__dirname, "../data/fragrances.json");
  const sellerConfigPath = path.join(__dirname, "../data/seller_config.json");
  const syncMetaPath = path.join(__dirname, "../data/sync_meta.json");

  // Initialize Supabase client
  let supabase = null;
  try {
    const { createClient } = require('@supabase/supabase-js');
    const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
    const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
    if (SUPABASE_URL && SUPABASE_ANON_KEY) {
      supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    }
  } catch (err) {
    console.warn("  Supabase init warning:", err.message);
  }

  // Load catalog directly from Supabase (fallback to local if present)
  let fragrances = [];
  if (supabase) {
    const CATALOG_SELECT_COLS = "id, name, brand, collection, concentration, aliases, in_seller_stock, community_price, has_decants, lowest_decant_price, community_sellers, community_decants, decant_comparison, best_bottle_seller, best_decant_seller, is_price_drop, previous_price, price_change, price_change_percentage, price_change_date, price_change_time, previous_price_date, price_history, is_new_arrival, new_arrival_date, discovered_at, price_updated_at, fragrantica_url:notes->fragrantica_url";
    let page = 0;
    while (true) {
      const { data, error } = await supabase
        .from('fragrances')
        .select(CATALOG_SELECT_COLS)
        .order('id')
        .range(page * 1000, (page + 1) * 1000 - 1);
      if (error) {
        console.error(`  ❌ Supabase catalog fetch error on page ${page}:`, error.message);
        break;
      }
      if (!data || data.length === 0) break;
      fragrances.push(...data);
      if (data.length < 1000) break;
      page++;
    }
    console.log(`Loaded ${fragrances.length} catalog fragrances live from Supabase.`);
  }

  if (fragrances.length === 0 && fs.existsSync(fragrancesPath)) {
    fragrances = JSON.parse(fs.readFileSync(fragrancesPath, "utf-8"));
    console.log(`Loaded ${fragrances.length} catalog fragrances from local fallback.`);
  }

  // Backup existing quotes & price snapshots to capture price history with dates
  const existingQuotes = {};
  const previousSnapshots = {};
  fragrances.forEach(f => {
    previousSnapshots[f.id] = {
      community_price: f.community_price ? Number(f.community_price) : null,
      in_seller_stock: Boolean(f.in_seller_stock),
      bottle_size: f.community_bottle_size || null,
      previous_price: f.previous_price || null,
      previous_price_date: f.previous_price_date || null,
      price_date: f.price_date || null,
      price_history: Array.isArray(f.price_history) ? f.price_history : [],
      sellers: f.community_sellers || []
    };
    existingQuotes[f.id] = {
      sellers: (f.community_sellers || []).filter(s => {
        const vol = s.volume_ml || parseInt(s.size, 10);
        const url = (s.product_url || '').toLowerCase();
        const size = (s.size || '').toLowerCase();
        const isNonPerfume = /\b(deo|deodorant|body[\s_-]*spray|body[\s_-]*mist|hair[\s_-]*mist|shower[\s_-]*gel|lotion|roll[\s_-]*on|after[\s_-]*shave)\b/i.test(url) ||
          /\b(deo|deodorant|body[\s_-]*spray|body[\s_-]*mist|hair[\s_-]*mist|shower[\s_-]*gel|lotion|roll[\s_-]*on|after[\s_-]*shave)\b/i.test(size);
        return !isNonPerfume && !url.includes('decant-set') && !url.includes('/decant') && !size.includes('vial') && (!vol || vol >= 14);
      }),
      decants: (f.community_decants || []).map(d => {
        if (d.seller_id === 'liquid_emotions') {
          return { ...d, seller_id: 'enigma_perfumes', seller_name: 'Enigma Perfumes' };
        }
        return d;
      })
    };
    const preserveWellScented = !(process.env.SYNC_WELL_SCENTED === "1" || process.argv.includes("--well-scented"));
    f.community_sellers = preserveWellScented && Array.isArray(f.community_sellers)
      ? f.community_sellers.filter(s => s && s.seller_id === 'well_scented')
      : [];
    f.community_decants = [];
    f._prevDecantComp = f.decant_comparison || null;
    f._hadDecants = !!f.has_decants;
    f.decant_comparison = null;
    f.in_seller_stock = false;
    f.community_price = null;
    f.lowest_seller = null;
    f.lowest_decant_seller = null;
    f.community_seller_name = null;
    f.community_whatsapp = null;
    f.has_decants = false;
    f.lowest_decant_price = null;
  });

  // 1. UPDATE seller_config.json
  const sellersList = [
    {
      id: "second_theory",
      seller_name: "Second Theory",
      type: "bottle",
      sheet_url: "https://docs.google.com/spreadsheets/d/1IoMk77atuzWEX9QibVPzmTruazspYZQ24sXeRmmne90/gviz/tq?tqx=out:csv",
      whatsapp: "8076851481",
      shipping: "Free Pan-India Delivery (Extra ₹70 for NE, J&K)",
      dispatch: "24-48 hrs",
      brand_col: 0,
      product_col: 1,
      price_col: 2,
      hot_col: 3
    },
    {
      id: "fragfever",
      seller_name: "FragFever",
      type: "bottle",
      sheet_url: "https://docs.google.com/spreadsheets/d/13kMrUoW_AHXEkqeTqOCri1szqmh1b1D8T5tPBtZFDfw/gviz/tq?tqx=out:csv&gid=0",
      whatsapp: "9971803392",
      shipping: "Free Regular Courier (Extra ₹50 for Blue Dart / Remote)",
      dispatch: "24-48 hrs",
      brand_col: 0,
      product_col: 1,
      price_col: 2,
      hot_col: -1
    },
    {
      id: "apex_aroma",
      seller_name: "Apex Aroma",
      type: "decant_and_bottle",
      sheet_url: "https://docs.google.com/spreadsheets/d/1JDLgpguWyg2gblX3uOw1naWTVbwWPta4rqYFG5xHsos/export?format=csv&gid=1236708900",
      sheet_url_decants: "https://docs.google.com/spreadsheets/d/1tDL78YDZOSLOWkiOnBy3XRInvO-1ETxsuA_wJWitPJI/export?format=csv&gid=0",
      whatsapp: "9456411103",
      alt_whatsapp: "8279794497",
      shipping: "Free Pan-India Delivery (Extra ₹60 for J&K, NE)",
      dispatch: "24-48 hrs",
      decant_sizes: ["8ml", "20ml"],
      brand_col: 0,
      product_col: 1,
      price_col: 2,
      inspired_col: 3,
      hot_col: -1,
      start_row: 9
    },
    {
      id: "enigma_perfumes",
      seller_name: "Enigma Perfumes",
      type: "decant_and_bottle",
      sheet_url: "https://docs.google.com/spreadsheets/d/14sQZhYjsWjZtAkZhFRgzq0rfzn1wKXqiVOMhwk6ks0E/gviz/tq?tqx=out:csv&gid=0",
      decant_url: "https://liquidemotions.vercel.app/",
      whatsapp: "7982410620",
      shipping: "Free Pan-India Delivery on orders above ₹1,200",
      dispatch: "24-48 hrs",
      decant_sizes: ["5ml", "10ml", "20ml", "30ml"],
      type_col: 0,
      brand_col: 1,
      product_col: 2,
      size_col: 3,
      price_col: 4,
      hot_col: -1,
      start_row: 1
    },
    {
      id: "rp_decants",
      seller_name: "RP Decants",
      type: "decant",
      sheet_url: "https://docs.google.com/spreadsheets/d/1Ti2RE9J1EuHCk6hvsWmxJyD121swkybci_BbmjAYkRQ/gviz/tq?tqx=out:csv&gid=2020759273",
      whatsapp: "9016445533",
      whatsapp_group: "https://chat.whatsapp.com/KcjUpP8RKXu98XNc7pv6Om",
      shipping: "₹90 Pan-India (Free above ₹1,200)",
      dispatch: "3-4 days",
      decant_sizes: ["2ml", "5ml", "10ml"]
    },
    {
      id: "gryv_scents",
      seller_name: "GRYV Scents",
      type: "decant_and_bottle",
      sheet_url_retail: "https://docs.google.com/spreadsheets/d/1IrMWUtwKIeKWY-f_z1JXO7Wp2nX2pSwEGCl7A2qtVgE/gviz/tq?tqx=out:csv&gid=816101257",
      sheet_url_decants: "https://docs.google.com/spreadsheets/d/1IrMWUtwKIeKWY-f_z1JXO7Wp2nX2pSwEGCl7A2qtVgE/gviz/tq?tqx=out:csv&gid=592974531",
      whatsapp: "6304654406",
      shipping: "Pan-India ₹100 (Free above ₹1,500 on 3+ decants)",
      dispatch: "2-3 days",
      decant_sizes: ["3ml", "5ml", "8ml", "10ml", "20ml", "30ml"]
    },
    {
      id: "bluewings",
      seller_name: "Blue Wings Fragrances",
      type: "decant_and_bottle",
      url: "https://bluewingsfnd.com/",
      whatsapp: "9899401419",
      shipping: "Free Pan-India Delivery on orders above ₹1,500",
      dispatch: "24-48 hrs",
      decant_sizes: ["5ml", "10ml", "20ml", "30ml"]
    },
    {
      id: "whiffculture",
      seller_name: "Whiff Culture",
      type: "decant_and_bottle",
      url: "https://www.whiffculture.com",
      api_url: "https://0dzeak-1m.myshopify.com/products.json",
      whatsapp: "9811377357",
      shipping: "Free Pan-India Delivery on orders above ₹1,499",
      dispatch: "24-48 hrs",
      decant_sizes: ["5ml", "8ml", "10ml", "20ml", "30ml"]
    },
    {
      id: "aar_fragrances",
      seller_name: "AAR Fragrances",
      type: "bottle",
      url: "https://www.aarfragrances.com/category/middle-east-collection",
      whatsapp: "9873520545",
      shipping: "Pan-India Shipping",
      dispatch: "24-48 hrs"
    },
    {
      id: "sovereign_scents",
      seller_name: "Sovereign Scents",
      type: "decant_and_bottle",
      sheet_url_decants_men: "https://docs.google.com/spreadsheets/d/118f-ZLbawdsi38eDv9TqV7pq-yxjaHPdunruCwuerb8/gviz/tq?tqx=out:csv&gid=0",
      sheet_url_decants_women: "https://docs.google.com/spreadsheets/d/118f-ZLbawdsi38eDv9TqV7pq-yxjaHPdunruCwuerb8/gviz/tq?tqx=out:csv&gid=1022333211",
      sheet_url_retail: "https://docs.google.com/spreadsheets/d/118f-ZLbawdsi38eDv9TqV7pq-yxjaHPdunruCwuerb8/gviz/tq?tqx=out:csv&gid=91520254",
      sheet_url_testers_retail: "https://docs.google.com/spreadsheets/d/118f-ZLbawdsi38eDv9TqV7pq-yxjaHPdunruCwuerb8/gviz/tq?tqx=out:csv&sheet=Testers%20%26%20Retail",
      whatsapp: "8826709398",
      shipping: "₹80 Pan-India (Free above ₹1,000 on 3+ decants) | Delhi-NCR ₹65",
      dispatch: "24-48 hrs",
      decant_sizes: ["3ml", "5ml", "8ml", "10ml", "20ml", "30ml"]
    },
    {
      id: "aromatic_rabbit",
      seller_name: "Aromatic Rabbit",
      type: "decant_and_bottle",
      sheet_url_xlsx: "https://docs.google.com/spreadsheets/d/1O-hEDehz5oNrka5UiuZOH_CuDD59dQv-/edit?gid=1327276606",
      whatsapp: AR_META.whatsapp,
      whatsapp_group: AR_META.whatsapp_group,
      shipping: AR_META.shipping_bnib,
      dispatch: AR_META.dispatch,
      decant_sizes: ["4ml", "8ml", "10ml", "20ml", "30ml"]
    },
    {
      id: "well_scented",
      seller_name: "Well Scented",
      type: "bottle_only",
      sheet_url_xlsx: "https://docs.google.com/spreadsheets/d/e/2PACX-1vQqT_Rp8coynBxbWvhfO7EYV0zgS-YQ9-QrabAZ7n4oY3ujgFegI80YI5zRlCzH6jOZ9RJr1FIHXFGh/pub?output=xlsx",
      whatsapp: "919315896961",
      shipping: "Pan-India Shipping",
      dispatch: "24-48 hrs"
    },
    {
      id: "scentverse",
      seller_name: "ScentVerse",
      type: "decant_and_bottle",
      sheet_url_me_bnib: "https://docs.google.com/spreadsheets/d/1reDOBi8XBfdeh0kSmdg28f4qJgh_2lDpqnIWWL5cQYU/gviz/tq?tqx=out:csv&sheet=Middle%20Eastern%20BNIB",
      sheet_url_designer_bnib: "https://docs.google.com/spreadsheets/d/1reDOBi8XBfdeh0kSmdg28f4qJgh_2lDpqnIWWL5cQYU/gviz/tq?tqx=out:csv&sheet=Designer%20BNIB",
      sheet_url_testers: "https://docs.google.com/spreadsheets/d/1reDOBi8XBfdeh0kSmdg28f4qJgh_2lDpqnIWWL5cQYU/gviz/tq?tqx=out:csv&sheet=Testers%20",
      sheet_url_decants: "https://docs.google.com/spreadsheets/d/1reDOBi8XBfdeh0kSmdg28f4qJgh_2lDpqnIWWL5cQYU/gviz/tq?tqx=out:csv&sheet=Decants",
      whatsapp: "9971803392",
      alt_whatsapp: "8905944638",
      whatsapp_group: "https://chat.whatsapp.com/KpeVnpK6UyW2ys6DAp6JZv",
      url: "https://scentverse.in",
      shipping: "Free on ₹1,000+ (3+ decants) | ₹100 Flat below ₹1,000",
      dispatch: "24-72 hrs",
      decant_sizes: ["3ml", "5ml", "10ml", "30ml"]
    },
    {
      id: "iram_perfume",
      seller_name: "IRAM Perfume",
      type: "decant",
      url: "https://iramperfume.in",
      whatsapp: "9355533509",
      whatsapp_group: "https://chat.whatsapp.com/JSWEIoCsFd96wzlRAeaewe",
      shipping: "Free Pan-India Delivery on orders above ₹999 (2+ decants) | ₹100 Flat",
      dispatch: "24-48 hrs",
      decant_sizes: ["3ml", "5ml", "7.5ml", "10ml", "20ml", "30ml"]
    }
  ];
  fs.writeFileSync(sellerConfigPath, JSON.stringify(sellersList, null, 2), "utf-8");

  function getBaseName(s) {
    return (s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b\d{1,3}\s*\/\s*\d{2,3}\s*ml\b/gi, ' ')
      .replace(/\b\d{2,3}\s*m\.?l\.?\b/gi, ' ')
      .replace(/\b(eau\s*de\s*(parfum|toilette|cologne)|extrait\s*de\s*parfum|edp|edt|edc|cologne|extrait|parfum|bnib|tester|open\s*box|without\s*cellophane|no\s*cellophane|without\s*box|no\s*box|cosmetic\s*flaw|cosmetic\s*defect|retail|bottle|spray)\b/gi, ' ')
      .replace(/\d+(ml)?$/i, '')
      .replace(/[^a-z0-9]/g, '');
  }

  function getExplicitConcentration(str) {
    const s = (str || '').toLowerCase();
    if (/\b(extrait(\s*de\s*parfum)?|elixir)\b/i.test(s)) return 'Extrait';
    if (/\b(eau\s*de\s*parfum|edp)\b/i.test(s)) return 'EDP';
    if (/\b(pure\s*parfum|parfum|\bpp\b)\b/i.test(s)) return 'Parfum';
    if (/\b(eau\s*de\s*toilette|edt)\b/i.test(s)) return 'EDT';
    if (/\b(cologne|edc)\b/i.test(s)) return 'Cologne';
    return null;
  }

  function getFragranceConcentration(frag) {
    const c = (frag.concentration || '').toLowerCase();
    const id = (frag.id || '').toLowerCase();
    const name = (frag.name || '').toLowerCase();
    const text = `${c} ${id} ${name}`;
    if (/\b(extrait(\s*de\s*parfum)?|elixir)\b/i.test(text)) return 'Extrait';
    if (/\b(eau\s*de\s*parfum|edp)\b/i.test(text)) return 'EDP';
    if (/\b(pure\s*parfum|parfum|\bpp\b)\b/i.test(text)) return 'Parfum';
    if (/\b(eau\s*de\s*toilette|edt)\b/i.test(text)) return 'EDT';
    if (/\b(cologne|edc)\b/i.test(text)) return 'Cologne';
    return null;
  }

  function calculateLongevityFromNotes(concentration, accords, notes) {
    let baseScore = 5.2; // Moderate EDP anchor
    const conc = (concentration || '').toLowerCase();
    if (conc.includes('extrait') || conc.includes('elixir')) baseScore = 7.8;
    else if (conc.includes('parfum')) baseScore = 6.8;
    else if (conc.includes('edp') || conc.includes('eau de parfum')) baseScore = 5.6;
    else if (conc.includes('edt') || conc.includes('eau de toilette')) baseScore = 4.2;
    else if (conc.includes('cologne') || conc.includes('edc')) baseScore = 3.2;

    const accNames = (accords || []).map(a => (typeof a === 'string' ? a : a.name || '').toLowerCase());
    const heavyAccords = ['amber', 'oud', 'woody', 'leather', 'vanilla', 'tobacco', 'sweet', 'warm spicy'];
    const lightAccords = ['citrus', 'aquatic', 'fresh', 'green', 'floral', 'ozonic'];

    const heavyCount = accNames.filter(a => heavyAccords.some(h => a.includes(h))).length;
    const lightCount = accNames.filter(a => lightAccords.some(l => a.includes(l))).length;

    baseScore += (heavyCount * 0.45) - (lightCount * 0.25);
    baseScore = Math.max(2.5, Math.min(10.5, baseScore));
    const rounded = Math.round(baseScore * 10) / 10;

    let label;
    if (rounded < 3.5) label = 'Weak';
    else if (rounded < 5.8) label = 'Moderate';
    else if (rounded < 7.8) label = 'Long Lasting';
    else if (rounded < 9.5) label = 'Very Long Lasting';
    else label = 'Eternal';

    return `${rounded.toFixed(1)}h (${label})`;
  }

  // Helper: Find best fragrance match in catalog (100% database & alias driven)
  function findBestMatch(brandRaw, nameRaw, inspoRaw = "", options = {}) {
    const allowDesigner = !!options.allowDesigner;
    const noAliases = !!options.noAliases;
    if (!allowDesigner && (isDesigner(brandRaw) || isDesigner(nameRaw))) return null;
    const brand = normalizeBrand(brandRaw);
    let bClean = cleanStr(brand);
    let nClean = cleanStr(nameRaw);
    let nAliasClean = cleanStr(
      String(nameRaw || '')
        .replace(/\(\s*new\s*launch\s*\)/gi, ' ')
        .replace(/\b(bnib|tester|open\s*box|without\s*cellophane|no\s*cellophane|without\s*box|no\s*box|cosmetic\s*flaw|cosmetic\s*defect|retail|partial)\b/gi, ' ')
        .replace(/\b\d{1,3}\s*\/\s*\d{2,3}\s*ml\b/gi, ' ')
        .replace(/\b\d{2,3}\s*m\.?l\.?\b/gi, ' ')
    );
    let nBase = getBaseName(nameRaw);
    const fullName = brandRaw ? (brandRaw + ' ' + nameRaw) : nameRaw;
    const fullClean = cleanStr(fullName);
    const fullAliasClean = cleanStr(`${brand || ''} ${nameRaw}`
      .replace(/\(\s*new\s*launch\s*\)/gi, ' ')
      .replace(/\b(bnib|tester|open\s*box|without\s*cellophane|no\s*cellophane|without\s*box|no\s*box|cosmetic\s*flaw|cosmetic\s*defect|retail|partial)\b/gi, ' ')
      .replace(/\b\d{2,3}\s*m\.?l\.?\b/gi, ' '));
    const fullBase = getBaseName(fullName);

    if (!nClean || nClean.length < 2) return null;

    // Filter candidate list strictly to the matching brand if provided
    let brandFrags = fragrances;
    if (bClean) {
      brandFrags = fragrances.filter(f => {
        const fbClean = cleanStr(f.brand);
        if ((bClean === 'ibraq' || bClean.includes('ibrahimalqur') || bClean.includes('ibraheemalqur')) && (fbClean === 'ibraq' || fbClean.includes('ibrahimalqur') || fbClean.includes('ibraheemalqur'))) return true;
        if (bClean.startsWith('albait') && fbClean.startsWith('albait')) return true;
        if (bClean.startsWith('reef') && fbClean.startsWith('reef')) return true;
        if ((bClean === 'pariscorner' || bClean === 'emir' || bClean === 'pariscorneremir' || bClean === 'pendorascents') && (fbClean === 'pariscorner' || fbClean === 'emir' || fbClean === 'pendorascents')) return true;
        if ((bClean === 'lattafa' || bClean === 'maisonalhambra' || bClean === 'alhambra') && (fbClean === 'lattafa' || fbClean === 'maisonalhambra')) return true;
        if ((bClean === 'fragranceworld' || bClean === 'frenchavenue') && (fbClean === 'fragranceworld' || fbClean === 'frenchavenue')) return true;
        if ((bClean === 'arabiyat' || bClean === 'arabiyatprestige') && (fbClean === 'arabiyat' || fbClean === 'arabiyatprestige')) return true;
        if ((bClean === 'giorgioarmani' || bClean === 'armani' || bClean === 'emporioarmani' || bClean === 'armaniprive') && (fbClean === 'giorgioarmani' || fbClean === 'armani')) return true;
        if ((bClean === 'rabanne' || bClean === 'pacorabanne') && (fbClean === 'rabanne' || fbClean === 'pacorabanne')) return true;
        return fbClean === bClean || (fbClean.length >= 5 && bClean.includes(fbClean)) || (bClean.length >= 5 && fbClean.includes(bClean));
      });
    }

    if (brandFrags.length === 0) return null;

    const incomingConc = getExplicitConcentration(nameRaw);
    function concentrationMismatch(frag) {
      if (!incomingConc) return false;
      const fragConc = getFragranceConcentration(frag);
      if (!fragConc) return false;
      return incomingConc !== fragConc;
    }

    // 0. Priority 0: Exact Registered Canonical Database Aliases (exact title saved in Supabase - skipped if noAliases)
    if (!noAliases) {
      let match = brandFrags.find(f => {
        if (!Array.isArray(f.aliases)) return false;
        const fbClean = cleanStr(f.brand);
        return f.aliases.some(a => {
          const aClean = cleanStr(a);
          if (aClean === nClean || aClean === nAliasClean || aClean === fullClean || aClean === fullAliasClean) return true;
          if (aClean.startsWith(fbClean) && (aClean.slice(fbClean.length) === nClean || aClean.slice(fbClean.length) === nAliasClean)) return true;
          if (aClean.startsWith(bClean) && (aClean.slice(bClean.length) === nClean || aClean.slice(bClean.length) === nAliasClean)) return true;
          return false;
        });
      });
      if (match) return match;
    }

    // 1. Priority 1: Exact Base Name Match (with strict Concentration Guard)
    let match = brandFrags.find(f => {
      if (concentrationMismatch(f)) return false;
      const fBase = getBaseName(f.name);
      return (fBase === nBase || fBase === fullBase) && fBase.length >= 2;
    });
    if (match) return match;

    // 2. Priority 2: Base alias match (with strict Concentration Guard - skipped if noAliases)
    if (!noAliases) {
      match = brandFrags.find(f => {
        if (concentrationMismatch(f)) return false;
        if (!Array.isArray(f.aliases)) return false;
        return f.aliases.some(a => {
          const aBase = getBaseName(a);
          return aBase.length >= 2 && (aBase === nBase || aBase === fullBase);
        });
      });
      if (match) return match;
    }

    // 3. Priority 3: Exact brand + clean name match
    match = brandFrags.find(f => {
      if (concentrationMismatch(f)) return false;
      const fnClean = cleanStr(f.name);
      return fnClean === nClean || fnClean === fullClean;
    });
    if (match) return match;

    // 4. Priority 4: Exact clone inspiration match (if unique - skipped if noAliases)
    if (!noAliases && inspoRaw && inspoRaw.length >= 4) {
      const iClean = cleanStr(inspoRaw);
      match = fragrances.find(f => {
        const fiClean = cleanStr(f.dna_inspiration);
        return fiClean && fiClean.length >= 4 && (fiClean === iClean || fiClean.includes(iClean));
      });
      if (match) return match;
    }

    return null;
  }

  // Helper: Add bottle seller quote with size-aware deduplication
  function addBottleQuote(frag, sellerObj) {
    if (!frag.community_sellers) frag.community_sellers = [];

    // Protect against decants, vials, or tiny samples sneaking into bottle quotes
    const vol = sellerObj.volume_ml || parseInt(sellerObj.size, 10);
    const url = (sellerObj.product_url || '').toLowerCase();
    const size = (sellerObj.size || '').toLowerCase();
    if (url.includes('decant-set') || url.includes('/decant') || size.includes('vial') || (vol && vol < 14)) {
      return;
    }

    // Protect against non-perfumes: Deodorants, Body Sprays, Hair Mists, Shower Gels, Lotions, Roll-ons
    const nonPerfumeRegex = /\b(deo|deodorant|body[\s_-]*spray|body[\s_-]*mist|hair[\s_-]*mist|shower[\s_-]*gel|lotion|roll[\s_-]*on|after[\s_-]*shave)\b/i;
    if (nonPerfumeRegex.test(url) || nonPerfumeRegex.test(size)) {
      return;
    }

    const isPartial = !!(sellerObj.is_partial || (sellerObj.size && /partial|\b\d+\/\d+\s*ml\b/i.test(sellerObj.size)) || (sellerObj.product_url && /partial/i.test(sellerObj.product_url)));
    sellerObj.is_partial = isPartial;

    const isTester = !isPartial && !!(sellerObj.is_tester || (sellerObj.size && /tester/i.test(sellerObj.size)) || (sellerObj.product_url && /tester/i.test(sellerObj.product_url)));
    sellerObj.is_tester = isTester;

    const explicitPkg = sellerObj.packaging_type && /open\s*box|cosmetic\s*flaw|tester|partial/i.test(sellerObj.packaging_type)
      ? sellerObj.packaging_type
      : null;
    sellerObj.packaging_type = isPartial ? 'Partial' : (isTester ? 'Tester' : (explicitPkg || 'Retail Bottle'));

    const defaultLabel = isPartial ? 'Partial Bottle' : (isTester ? 'Tester Bottle' : 'Retail Bottle');
    const sizeKey = `${sellerObj.seller_id}:${isPartial ? 'Partial' : (isTester ? 'Tester' : 'Normal')}:${sellerObj.size || defaultLabel}`;
    const existing = frag.community_sellers.find(s => `${s.seller_id}:${s.is_partial ? 'Partial' : (s.is_tester ? 'Tester' : 'Normal')}:${s.size || defaultLabel}` === sizeKey);
    if (existing) {
      if (sellerObj.price < existing.price) {
        existing.price = sellerObj.price;
        if (sellerObj.product_url) existing.product_url = sellerObj.product_url;
      }
    } else {
      frag.community_sellers.push(sellerObj);
    }
  }

  // Helper: Add decant seller quote
  function addDecantQuote(frag, decantObj) {
    if (!frag.community_decants) frag.community_decants = [];
    const existing = frag.community_decants.find(d => d.seller_id === decantObj.seller_id);
    if (existing) {
      existing.sizes = { ...existing.sizes, ...decantObj.sizes };
      existing.lowest_price = Math.min(...Object.values(existing.sizes).filter(v => typeof v === 'number' && v > 0));
    } else {
      frag.community_decants.push(decantObj);
    }
    frag.has_decants = true;
  }

  const stats = {
    second_theory: 0,
    fragfever: 0,
    apex_aroma: 0,
    apex_aroma_decants: 0,
    enigma_perfumes: 0,
    enigma_perfumes_decants: 0,
    bluewings_bottles: 0,
    bluewings_decants: 0,
    whiffculture_bottles: 0,
    whiffculture_decants: 0,
    rp_decants: 0,
    gryv_scents_bottles: 0,
    gryv_scents_decants: 0,
    sovereign_scents_bottles: 0,
    sovereign_scents_decants: 0,
    aromatic_rabbit_bottles: 0,
    aromatic_rabbit_decants: 0,
    scentverse_bottles: 0,
    scentverse_decants: 0,
    iram_perfume_decants: 0
  };

  let enrichedCount = 0;
  const MAX_AUTO_ENRICH_PER_SYNC = 5;
  const newlyEnrichedList = [];

  // ==========================================
  // SOURCE 1, 2, 3, 4: GOOGLE SHEETS (BOTTLES & TESTERS)
  // ==========================================
  const sheetSellers = sellersList.filter(s => s.sheet_url && (s.type === 'bottle' || s.type === 'decant_and_bottle'));
  console.log(`\n--- Syncing Google Sheets (${sheetSellers.map(s => s.seller_name).join(', ')}) ---`);
  for (const seller of sheetSellers) {
    try {
      console.log(`Fetching CSV for ${seller.seller_name}...`);
      const csvData = await fetchUrl(seller.sheet_url);
      const rows = parseCSV(csvData);
      console.log(`  Read ${rows.length} rows from ${seller.seller_name}`);
      const startRow = seller.start_row || 1;

      for (let rIdx = startRow; rIdx < rows.length; rIdx++) {
        const row = rows[rIdx];
        if (row.length <= Math.max(seller.brand_col, seller.product_col, seller.price_col)) continue;
        const brandRaw = row[seller.brand_col]?.trim() || "";
        const nameRaw = row[seller.product_col]?.trim() || "";
        const priceClean = (row[seller.price_col] || "").replace(/[^\d]/g, "");
        const typeRaw = seller.type_col !== undefined ? (row[seller.type_col]?.trim() || "") : "";
        const sizeRaw = seller.size_col !== undefined ? (row[seller.size_col]?.trim() || "") : "";

        // Skip sample vials or decants from full bottle sheets
        if (typeRaw && /vial|sample/i.test(typeRaw)) continue;
        if (sizeRaw && /\b(1\.5ml|1\.7ml|2ml|5ml|8ml|10ml)\b/i.test(sizeRaw)) continue;

        if (!brandRaw || !nameRaw || !priceClean || !/[a-zA-Z]{3,}/.test(nameRaw) || /^\d+$/.test(nameRaw.trim())) continue;
        const price = parseInt(priceClean, 10);
        if (price < 400 || price > 50000) continue;
        if (nameRaw.toLowerCase().includes("200ml") && price <= 450) continue;
        if (/\b(12ml|15ml)\b/i.test(nameRaw) && price <= 400) continue;

        const allowDesignerForSeller = seller.id === 'enigma_perfumes';
        const matched = findBestMatch(brandRaw, nameRaw, "", { allowDesigner: allowDesignerForSeller });
        if (matched) {
          const fullNameForMeta = sizeRaw ? `${nameRaw} ${sizeRaw}` : nameRaw;
          const meta = extractBottleMetadata(brandRaw, fullNameForMeta, matched.bottle_size);
          let isTester = (typeRaw.toLowerCase() === 'tester');
          const isOpenBox = /open\s*box/i.test(typeRaw) || /open\s*box|without\s*cellophane|no\s*cellophane/i.test(nameRaw);
          const isFlaw = /flaw|defect|dent|scratch/i.test(typeRaw) || /flaw|defect|dent|scratch/i.test(nameRaw);
          if (seller.id === 'enigma_perfumes' && /the most wanted/i.test(nameRaw)) {
            isTester = true;
          }
          let label = meta.label;
          if (isTester && !label.toLowerCase().includes('tester')) {
            label = `${meta.volume}ml Tester`;
          } else if (isOpenBox && !label.toLowerCase().includes('open box')) {
            label = `${meta.volume}ml Open Box`;
          } else if (isFlaw && !label.toLowerCase().includes('flaw')) {
            label = `${meta.volume}ml Cosmetic Flaw`;
          }
          const pkgType = isTester ? 'Tester' : (isOpenBox ? 'Open Box' : (isFlaw ? 'Cosmetic Flaw' : 'Retail Bottle'));
          addBottleQuote(matched, {
            seller_id: seller.id,
            seller_name: seller.seller_name,
            raw_title: nameRaw,
            price,
            size: label,
            is_tester: isTester,
            packaging_type: pkgType,
            volume_ml: meta.volume,
            whatsapp: seller.whatsapp,
            shipping: seller.shipping,
            dispatch: seller.dispatch,
            verified: true
          });
          stats[seller.id]++;
        } else if ((allowDesignerForSeller || (!isDesigner(brandRaw) && !isDesigner(nameRaw))) && price >= 800 && enrichedCount < MAX_AUTO_ENRICH_PER_SYNC) {
          const brandFrags = fragrances.filter(f => {
            const fbClean = cleanStr(f.brand);
            const bClean = cleanStr(normalizeBrand(brandRaw));
            return fbClean === bClean || (fbClean.length >= 5 && bClean.includes(fbClean)) || (bClean.length >= 5 && fbClean.includes(bClean));
          });
          const alreadyExists = brandFrags.some(f => cleanStr(f.name) === cleanStr(nameRaw));
          if (!alreadyExists) {
            const fullNameForMeta = sizeRaw ? `${nameRaw} ${sizeRaw}` : nameRaw;
            const meta = extractBottleMetadata(brandRaw, fullNameForMeta);
            if (meta.volume >= 30 && !meta.isMini) {
              try {
                const newEntry = await enrichAndAddPerfume(brandRaw, nameRaw, price, meta.label, {
                  id: seller.id,
                  seller_name: seller.seller_name,
                  whatsapp: seller.whatsapp,
                  shipping: seller.shipping,
                  dispatch: seller.dispatch
                }, brandFrags);
                if (newEntry) {
                  const inMem = fragrances.find(f => f.id === newEntry.id);
                  if (inMem) {
                    inMem.aliases = newEntry.aliases || inMem.aliases;
                    inMem.community_sellers = newEntry.community_sellers || inMem.community_sellers;
                    inMem.community_price = newEntry.community_price || inMem.community_price;
                  } else {
                    fragrances.push(newEntry);
                    newlyEnrichedList.push(newEntry);
                    enrichedCount++;
                  }
                  stats[seller.id]++;
                }
                // Pace API requests to stay smoothly within Gemini RPM quotas
                await new Promise(r => setTimeout(r, 2200));
              } catch (err) {
                console.log(`    ↳ Auto-enrichment skipped for "${brandRaw} ${nameRaw}":`, err.message);
              }
            }
          }
        }
      }
      console.log(`  ✓ Matched ${stats[seller.id]} bottles for ${seller.seller_name}`);
    } catch (err) {
      console.error(`  ❌ Error syncing ${seller.seller_name}:`, err.message);
    }
    await new Promise(r => setTimeout(r, 1200));
  }

  // ==========================================
  // SOURCE 5: RP DECANTS (GOOGLE SHEET)
  // ==========================================
  const rpSeller = sellersList.find(s => s.id === "rp_decants");
  if (rpSeller && rpSeller.sheet_url) {
    try {
      console.log(`\n--- Syncing RP Decants (${rpSeller.seller_name}) ---`);
      const csvData = await fetchUrl(rpSeller.sheet_url);
      const rows = parseCSV(csvData);
      console.log(`  Read ${rows.length} rows from ${rpSeller.seller_name}`);
      let currentBrand = "";

      for (let rIdx = 1; rIdx < rows.length; rIdx++) {
        const row = rows[rIdx];
        const b = row[0] ? row[0].trim() : "";
        if (b) currentBrand = b;
        const nameRaw = row[3] ? row[3].trim() : "";
        if (!nameRaw || nameRaw.length < 2) continue;

        const p2 = parseInt((row[6] || "").replace(/[^\d]/g, ""), 10);
        const p5 = parseInt((row[7] || "").replace(/[^\d]/g, ""), 10);
        const p10 = parseInt((row[8] || "").replace(/[^\d]/g, ""), 10);
        const inspiredBy = row[9] ? row[9].trim() : "";

        const sizes = {};
        if (p2 && p2 > 0) sizes["2ml"] = p2;
        if (p5 && p5 > 0) sizes["5ml"] = p5;
        if (p10 && p10 > 0) sizes["10ml"] = p10;

        const prices = Object.values(sizes);
        if (prices.length === 0) continue;

        const brandNorm = normalizeBrand(currentBrand);
        const matched = findBestMatch(brandNorm, nameRaw, inspiredBy, { allowDesigner: true });
        if (matched) {
          addDecantQuote(matched, {
            seller_id: rpSeller.id,
            seller_name: rpSeller.seller_name,
            whatsapp: rpSeller.whatsapp,
            shipping: rpSeller.shipping,
            dispatch: rpSeller.dispatch,
            sizes,
            lowest_price: Math.min(...prices),
            in_stock: true,
            verified: true
          });
          stats.rp_decants++;
        }
      }
      console.log(`  ✓ Matched ${stats.rp_decants} decants for ${rpSeller.seller_name}`);
    } catch (err) {
      console.error(`  ❌ Error syncing RP Decants:`, err.message);
    }
  }

  // ==========================================
  // SOURCE 6: GRYV SCENTS (RETAIL BOTTLES & DECANTS)
  // ==========================================
  const gryvSeller = sellersList.find(s => s.id === "gryv_scents");
  if (gryvSeller) {
    // 1. Retail Pack Catalog (GID: 816101257)
    if (gryvSeller.sheet_url_retail) {
      try {
        console.log(`\n--- Syncing GRYV Scents Retail Bottles ---`);
        const csvData = await fetchUrl(gryvSeller.sheet_url_retail);
        const rows = parseCSV(csvData);
        console.log(`  Read ${rows.length} rows from GRYV Scents Retail`);
        for (let rIdx = 1; rIdx < rows.length; rIdx++) {
          const row = rows[rIdx];
          const brandRaw = row[1]?.trim() || "";
          const nameRaw = row[2]?.trim() || "";
          const sizeRaw = row[3]?.trim() || "";
          const priceClean = (row[4] || "").replace(/[^\d]/g, "");
          const stockStatus = (row[5] || "").trim().toLowerCase();

          // Skip empty rows, header rows, notes, or out of stock
          if (!brandRaw || !nameRaw || !priceClean || stockStatus.includes("out of stock")) continue;
          if (brandRaw.toLowerCase().includes("brand name") || nameRaw.toLowerCase().includes("perfume name") || brandRaw.toLowerCase().includes("designer")) continue;

          const price = parseInt(priceClean, 10);
          if (price < 400 || price > 50000) continue;

          const brandNorm = normalizeBrand(brandRaw);
          let cleanedName = nameRaw.replace(/^afnan\s+/i, '');
          const matched = findBestMatch(brandNorm, cleanedName);
          if (matched) {
            const fullNameForMeta = sizeRaw ? `${cleanedName} ${sizeRaw}` : cleanedName;
            const meta = extractBottleMetadata(brandNorm, fullNameForMeta, matched.bottle_size);
            addBottleQuote(matched, {
              seller_id: gryvSeller.id,
              seller_name: gryvSeller.seller_name,
              raw_title: nameRaw,
              price,
              size: meta.label,
              volume_ml: meta.volume,
              whatsapp: gryvSeller.whatsapp,
              shipping: gryvSeller.shipping,
              dispatch: gryvSeller.dispatch,
              is_tester: false,
              packaging_type: 'Retail Bottle',
              verified: true
            });
            stats.gryv_scents_bottles++;
          }
        }
        console.log(`  ✓ Matched ${stats.gryv_scents_bottles} bottles for GRYV Scents`);
      } catch (err) {
        console.error(`  ❌ Error syncing GRYV Scents Retail:`, err.message);
      }
    }

    // 2. Decant Catalog (GID: 592974531)
    if (gryvSeller.sheet_url_decants) {
      try {
        console.log(`\n--- Syncing GRYV Scents Decants ---`);
        const csvData = await fetchUrl(gryvSeller.sheet_url_decants);
        const rows = parseCSV(csvData);
        console.log(`  Read ${rows.length} rows from GRYV Scents Decants`);
        for (let rIdx = 2; rIdx < rows.length; rIdx++) {
          const row = rows[rIdx];
          const brandRaw = row[0]?.trim() || "";
          const nameRaw = row[1]?.trim() || "";
          const inspiredBy = row[2]?.trim() || "";
          if (!brandRaw || !nameRaw || brandRaw.toLowerCase().includes("brand") || nameRaw.toLowerCase().includes("fragrance name")) continue;

          const p3 = parseInt((row[3] || "").replace(/[^\d]/g, ""), 10);
          const p5 = parseInt((row[4] || "").replace(/[^\d]/g, ""), 10);
          const p8 = parseInt((row[5] || "").replace(/[^\d]/g, ""), 10);
          const p10 = parseInt((row[6] || "").replace(/[^\d]/g, ""), 10);
          const p20 = parseInt((row[7] || "").replace(/[^\d]/g, ""), 10);
          const p30 = parseInt((row[8] || "").replace(/[^\d]/g, ""), 10);

          const sizes = {};
          if (p3 > 0) sizes["3ml"] = p3;
          if (p5 > 0) sizes["5ml"] = p5;
          if (p8 > 0) sizes["8ml"] = p8;
          if (p10 > 0) sizes["10ml"] = p10;
          if (p20 > 0) sizes["20ml"] = p20;
          if (p30 > 0) sizes["30ml"] = p30;

          const prices = Object.values(sizes);
          if (prices.length === 0) continue;

          const brandNorm = normalizeBrand(brandRaw);
          let cleanedName = nameRaw.replace(/^afnan\s+/i, '');
          const matched = findBestMatch(brandNorm, cleanedName, inspiredBy);
          if (matched) {
            addDecantQuote(matched, {
              seller_id: gryvSeller.id,
              seller_name: gryvSeller.seller_name,
              whatsapp: gryvSeller.whatsapp,
              shipping: gryvSeller.shipping,
              dispatch: gryvSeller.dispatch,
              sizes,
              lowest_price: Math.min(...prices),
              in_stock: true,
              verified: true
            });
            stats.gryv_scents_decants++;
          }
        }
        console.log(`  ✓ Matched ${stats.gryv_scents_decants} decants for GRYV Scents`);
      } catch (err) {
        console.error(`  ❌ Error syncing GRYV Scents Decants:`, err.message);
      }
    }
  }

  // ==========================================
  // SOURCE 3.5: SOVEREIGN SCENTS (BOTTLES & DECANTS)
  // ==========================================
  const sovSeller = sellersList.find(s => s.id === "sovereign_scents");
  if (sovSeller) {
    // 1. Retail Packs (Middle Eastern Retail Packs - GID: 91520254)
    if (sovSeller.sheet_url_retail) {
      try {
        console.log(`\n--- Syncing Sovereign Scents Retail Packs ---`);
        const csvData = await fetchUrl(sovSeller.sheet_url_retail);
        const rows = parseCSV(csvData);
        console.log(`  Read ${rows.length} rows from Sovereign Scents Retail Packs`);
        for (let rIdx = 1; rIdx < rows.length; rIdx++) {
          const row = rows[rIdx];
          const brandRaw = row[0]?.trim() || "";
          const nameRaw = row[1]?.trim() || "";
          const sizeRaw = row[2]?.trim() || "";
          const priceClean = (row[3] || "").replace(/[^\d]/g, "");
          if (!brandRaw || !nameRaw || !priceClean || brandRaw.toLowerCase().includes("brand")) continue;

          const price = parseInt(priceClean, 10);
          if (price < 400 || price > 50000) continue;

          const isPartial = /partial|\b\d+\/\d+\s*ml\b/i.test(nameRaw) || /partial|\b\d+\/\d+\s*ml\b/i.test(sizeRaw);
          if (isPartial) continue;
          const isTester = /\btester\b/i.test(nameRaw) || /\btester\b/i.test(sizeRaw);
          const brandNorm = normalizeBrand(brandRaw);
          const matched = findBestMatch(brandNorm, nameRaw, "", { allowDesigner: true });
          if (matched) {
            const fullNameForMeta = sizeRaw ? `${nameRaw} ${sizeRaw}` : nameRaw;
            const meta = extractBottleMetadata(brandNorm, fullNameForMeta, matched.bottle_size);
            addBottleQuote(matched, {
              seller_id: sovSeller.id,
              seller_name: sovSeller.seller_name,
              raw_title: nameRaw,
              price,
              size: isTester && !meta.label.toLowerCase().includes('tester') ? `${meta.volume}ml Tester` : meta.label,
              volume_ml: meta.volume,
              whatsapp: sovSeller.whatsapp,
              shipping: sovSeller.shipping,
              dispatch: sovSeller.dispatch,
              is_partial: false,
              is_tester: isTester,
              packaging_type: isTester ? 'Tester' : 'Retail Bottle',
              verified: true
            });
            stats.sovereign_scents_bottles++;
          }
        }
        console.log(`  ✓ Matched ${stats.sovereign_scents_bottles} ME retail bottles for Sovereign Scents`);
      } catch (err) {
        console.error(`  ❌ Error syncing Sovereign Scents Retail:`, err.message);
      }
    }

    // 1b. Sovereign Scents Testers & Retail (Designer/Niche/Retail/Tester full bottles)
    if (sovSeller.sheet_url_testers_retail) {
      try {
        console.log(`\n--- Syncing Sovereign Scents Testers & Retail ---`);
        const csvData = await fetchUrl(sovSeller.sheet_url_testers_retail);
        const rows = parseCSV(csvData);
        console.log(`  Read ${rows.length} rows from Sovereign Scents Testers & Retail`);
        let trCount = 0;
        let trTesterCount = 0;
        for (let rIdx = 1; rIdx < rows.length; rIdx++) {
          const row = rows[rIdx];
          const brandRaw = row[0]?.trim() || "";
          const nameRaw = row[1]?.trim() || "";
          const priceClean = (row[2] || "").replace(/[^\d]/g, "");
          if (!brandRaw || !nameRaw || !priceClean || brandRaw.toLowerCase().includes("brand")) continue;

          const price = parseInt(priceClean, 10);
          if (price < 400 || price > 50000) continue;

          // Focus purely on full bottles (Retail / BNIB / Open Box / Cosmetic Flaw / Tester)
          const isPartial = /\bpartial\b|\b\d{1,3}\/\d{2,3}\s*ml\b/i.test(nameRaw);
          if (isPartial) continue;

          const isTester = /\btester\b/i.test(nameRaw);
          const isOpenBox = /open\s*box|without\s*cellophane|no\s*cellophane|without\s*box|unboxed/i.test(nameRaw);
          const isFlaw = /cosmetic\s*(?:flaw|defect)|dent|scratch/i.test(nameRaw);
          const brandNorm = normalizeBrand(brandRaw);
          const matched = findBestMatch(brandNorm, nameRaw, "", { allowDesigner: true });
          if (matched) {
            const meta = extractBottleMetadata(brandNorm, nameRaw, matched.bottle_size);
            let label = meta.label;
            if (isTester && !label.toLowerCase().includes('tester')) {
              label = `${meta.volume}ml Tester`;
            } else if (isOpenBox && !label.toLowerCase().includes('open box')) {
              label = `${meta.volume}ml Open Box`;
            } else if (isFlaw && !label.toLowerCase().includes('flaw')) {
              label = `${meta.volume}ml Cosmetic Flaw`;
            }
            const pkgType = isTester ? 'Tester' : (isOpenBox ? 'Open Box' : (isFlaw ? 'Cosmetic Flaw' : 'Retail Bottle'));
            addBottleQuote(matched, {
              seller_id: sovSeller.id,
              seller_name: sovSeller.seller_name,
              raw_title: nameRaw,
              price,
              size: label,
              volume_ml: meta.volume,
              whatsapp: sovSeller.whatsapp,
              shipping: sovSeller.shipping,
              dispatch: sovSeller.dispatch,
              is_partial: false,
              is_tester: isTester,
              packaging_type: pkgType,
              verified: true
            });
            stats.sovereign_scents_bottles++;
            trCount++;
            if (isTester) trTesterCount++;
          }
        }
        console.log(`  ✓ Matched ${trCount} Testers & Retail bottles for Sovereign Scents (${trTesterCount} testers)`);
      } catch (err) {
        console.error(`  ❌ Error syncing Sovereign Scents Testers & Retail:`, err.message);
      }
    }

    // 2. Decants (Men-UNISEX GID: 0 & For Women GID: 1022333211)
    const decantTabs = [
      { name: "Men-UNISEX Decants", url: sovSeller.sheet_url_decants_men },
      { name: "Women Decants", url: sovSeller.sheet_url_decants_women }
    ];

    for (const tab of decantTabs) {
      if (!tab.url) continue;
      try {
        console.log(`\n--- Syncing Sovereign Scents ${tab.name} ---`);
        const csvData = await fetchUrl(tab.url);
        const rows = parseCSV(csvData);
        console.log(`  Read ${rows.length} rows from Sovereign Scents ${tab.name}`);
        for (let rIdx = 1; rIdx < rows.length; rIdx++) {
          const row = rows[rIdx];
          const brandRaw = row[0]?.trim() || "";
          const nameRaw = row[1]?.trim() || "";
          const inspiredBy = row[2]?.trim() || "";
          if (!brandRaw || !nameRaw || brandRaw.toLowerCase().includes("brand") || nameRaw.toLowerCase().includes("fragrance name")) continue;

          const p3 = parseInt((row[3] || "").replace(/[^\d]/g, ""), 10);
          const p5 = parseInt((row[4] || "").replace(/[^\d]/g, ""), 10);
          const p8 = parseInt((row[5] || "").replace(/[^\d]/g, ""), 10);
          const p10 = parseInt((row[6] || "").replace(/[^\d]/g, ""), 10);
          const p20 = parseInt((row[7] || "").replace(/[^\d]/g, ""), 10);
          const p30 = parseInt((row[8] || "").replace(/[^\d]/g, ""), 10);

          const sizes = {};
          if (p3 > 0) sizes["3ml"] = p3;
          if (p5 > 0) sizes["5ml"] = p5;
          if (p8 > 0) sizes["8ml"] = p8;
          if (p10 > 0) sizes["10ml"] = p10;
          if (p20 > 0) sizes["20ml"] = p20;
          if (p30 > 0) sizes["30ml"] = p30;

          const prices = Object.values(sizes);
          if (prices.length === 0) continue;

          const brandNorm = normalizeBrand(brandRaw);
          let cleanedName = nameRaw.replace(/^afnan\s+/i, '');
          const matched = findBestMatch(brandNorm, cleanedName, inspiredBy, { allowDesigner: true });
          if (matched) {
            addDecantQuote(matched, {
              seller_id: sovSeller.id,
              seller_name: sovSeller.seller_name,
              whatsapp: sovSeller.whatsapp,
              shipping: sovSeller.shipping,
              dispatch: sovSeller.dispatch,
              sizes,
              lowest_price: Math.min(...prices),
              in_stock: true,
              verified: true
            });
            stats.sovereign_scents_decants++;
          }
        }
        console.log(`  ✓ Matched ${stats.sovereign_scents_decants} decants for Sovereign Scents so far`);
      } catch (err) {
        console.error(`  ❌ Error syncing Sovereign Scents ${tab.name}:`, err.message);
      }
    }
  }

  // ==========================================
  // SOURCE 4: ENIGMA PERFUMES DECANTS
  // ==========================================
  console.log("\n--- Syncing Enigma Perfumes Decants ---");
  try {
    const leCode = await fetchUrl("https://liquidemotions.vercel.app/store.js");
    const leMatch = leCode.match(/const LE_ALL_FRAGRANCES\s*=\s*(\[[\s\S]*?\]);\s*(?:const|let|var|function|\/\*)/);
    if (leMatch) {
      const leItems = eval(leMatch[1]);
      console.log(`  Fetched ${leItems.length} products from Enigma Perfumes`);
      for (const item of leItems) {
        const brand = normalizeBrand(item.house);
        if (!item.name || isDesigner(brand || item.name)) continue;
        const matched = findBestMatch(brand, item.name, item.inspiredBy);
        if (matched) {
          const sizes = {};
          if (item.prices) {
            Object.entries(item.prices).forEach(([sz, pr]) => {
              const pNum = Number(pr);
              if (pNum && pNum > 0) sizes[sz] = pNum;
            });
          }

          const prices = Object.values(sizes);
          if (prices.length > 0) {
            addDecantQuote(matched, {
              seller_id: "enigma_perfumes",
              seller_name: "Enigma Perfumes",
              website: "https://liquidemotions.vercel.app/",
              whatsapp: "7982410620",
              shipping: "Free Pan-India Delivery on orders above ₹1,200",
              dispatch: "24-48 hrs",
              sizes,
              lowest_price: Math.min(...prices),
              in_stock: true,
              verified: true
            });
            stats.enigma_perfumes_decants++;
          }
        }
      }
      console.log(`  ✓ Matched ${stats.enigma_perfumes_decants} decants for Enigma Perfumes`);
    }
  } catch (err) {
    console.error("  ❌ Error syncing Enigma Perfumes Decants:", err.message);
  }

  // ==========================================
  // SOURCE 5: BLUE WINGS FRAGRANCES
  // ==========================================
  console.log("\n--- Syncing Blue Wings Fragrances ---");
  try {
    const bwHtml = await fetchUrl("https://bluewingsfnd.com/");
    const bwMatch = bwHtml.match(/eval\(_d\("([^"]+)"\)\)/);
    if (bwMatch) {
      const s = bwMatch[1];
      const k = "BWF2026";
      let b;
      try {
        b = decodeURIComponent(escape(Buffer.from(s, "base64").toString("binary")));
      } catch(e) {
        b = Buffer.from(s, "base64").toString("binary");
      }
      let bwCode = "";
      let j = 0;
      for (let i = 0; i < b.length; i++) {
        bwCode += String.fromCharCode(b.charCodeAt(i) ^ k.charCodeAt(j++ % k.length));
      }

      // Decants
      const prodMatch = bwCode.match(/let products\s*=\s*(\[[\s\S]*?\]);\s*(?:var|let|const)/);
      if (prodMatch) {
        const bwProducts = eval(prodMatch[1]);
        for (const p of bwProducts) {
          if (!p.name) continue;
          const rawName = p.name.replace(/^.*?-\s*/, "");
          const brand = normalizeBrand(p.brand);
          const matched = findBestMatch(brand, rawName, p.inspo, { allowDesigner: true });
          if (matched) {
            const sizes = {};
            if (p.p5 && Number(p.p5) > 50) sizes["5ml"] = Number(p.p5);
            if (p.p10 && Number(p.p10) > 50) sizes["10ml"] = Number(p.p10);
            if (p.p20 && Number(p.p20) > 50) sizes["20ml"] = Number(p.p20);
            if (p.p30 && Number(p.p30) > 50) sizes["30ml"] = Number(p.p30);

            const prices = Object.values(sizes);
            if (prices.length > 0) {
              addDecantQuote(matched, {
                seller_id: "bluewings",
                seller_name: "Blue Wings Fragrances",
                website: "https://bluewingsfnd.com/",
                whatsapp: "9899401419",
                shipping: "Free above ₹1,500",
                dispatch: "24-48 hrs",
                sizes,
                lowest_price: Math.min(...prices),
                in_stock: true,
                verified: true
              });
              stats.bluewings_decants++;
            }
          }
        }
      }

      // BNIB Bottles
      const bnibMatch = bwCode.match(/var bnibProducts\s*=\s*(\[[\s\S]*?\]);\s*(?:var|let|const)/);
      if (bnibMatch) {
        const bnibProducts = eval(bnibMatch[1]);
        for (const p of bnibProducts) {
          if (!p.name || !p.price) continue;
          const rawName = p.name.replace(/^.*?-\s*/, "");
          const brand = normalizeBrand(p.brand);
          const matched = findBestMatch(brand, rawName, "", { allowDesigner: true });
          if (matched) {
            const meta = extractBottleMetadata(brand, rawName, matched.bottle_size);
            addBottleQuote(matched, {
              seller_id: "bluewings",
              seller_name: "Blue Wings Fragrances",
              raw_title: rawName,
              price: Number(p.price),
              size: meta.label,
              volume_ml: meta.volume,
              whatsapp: "9899401419",
              shipping: "Free above ₹1,500",
              dispatch: "24-48 hrs",
              verified: true
            });
            stats.bluewings_bottles++;
          }
        }
      }
      console.log(`  ✓ Matched ${stats.bluewings_decants} decants & ${stats.bluewings_bottles} bottles for Blue Wings`);
    }
  } catch (err) {
    console.error("  ❌ Error syncing Blue Wings:", err.message);
  }

  // ==========================================
  // SOURCE 6: WHIFF CULTURE (SHOPIFY)
  // ==========================================
  console.log("\n--- Syncing Whiff Culture (0dzeak-1m.myshopify.com / www.whiffculture.com) ---");
  try {
    let allWcProducts = [];
    let page = 1;
    while (true) {
      const url = `https://0dzeak-1m.myshopify.com/products.json?limit=250&page=${page}`;
      const jsonStr = await fetchUrl(url);
      let data;
      try {
        data = JSON.parse(jsonStr);
      } catch(e) {
        console.log(`  Finished or stopped at page ${page}`);
        break;
      }
      if (!data.products || data.products.length === 0) break;
      allWcProducts.push(...data.products);
      if (data.products.length < 250) break;
      page++;
      if (page > 15) break;
      await new Promise(r => setTimeout(r, 600)); // Respect Shopify rate limit
    }
    console.log(`  Fetched ${allWcProducts.length} total products from Whiff Culture.`);

    const WC_BRANDS = [
      "Ahmed Al Maghribi", "Maison Alhambra", "French Avenue", "Paris Corner", 
      "Fragrance World", "Ard Al Zaafaran", "Al Haramain", "Al Wataniah", "Al Rehab", 
      "Arabiyat Prestige", "Ibrahim Al Qureshi", "Swiss Arabian", "Titan Skinn",
      "Lattafa", "Afnan", "Armaf", "Rasasi", "Rayhaan", "Assaf", "Parisbelle", 
      "Mykonos", "Khadlaj", "Naseem", "Riiffs", "Zimaya", "Dumont", "Bujairami", 
      "Laverne", "Dkhoon", "Arabiyat", "Surrati", "Reef", "Maison Asrar"
    ];

    function extractWcBrandAndName(title) {
      const cleanTitle = title.replace(/\b(partial|tester|decant set)\b/gi, "").trim();
      for (const b of WC_BRANDS) {
        const regex = new RegExp("^" + b.replace(/\s+/g, "\\s+"), "i");
        if (regex.test(cleanTitle)) {
          const rest = cleanTitle.replace(regex, "").trim();
          return { brand: b, name: rest };
        }
      }
      const parts = cleanTitle.split(" ");
      return { brand: parts[0], name: parts.slice(1).join(" ") };
    }

    for (const p of allWcProducts) {
      if (isDesigner(p.title)) continue;
      const { brand, name } = extractWcBrandAndName(p.title);
      if (!name || name.length < 2) continue;

      const matched = findBestMatch(brand, name);
      if (!matched) continue;

      const productUrl = `https://www.whiffculture.com/products/${p.handle}`;
      const decantSizes = {};
      let bottlePrice = null;

      for (const v of p.variants) {
        if (!v.available) continue;
        const vPrice = Math.round(parseFloat(v.price));
        if (isNaN(vPrice) || vPrice <= 0) continue;
        const vTitle = v.title.toLowerCase();

        // Check decants
        if (vTitle.includes("5ml")) {
          if (!decantSizes["5ml"] || vPrice < decantSizes["5ml"]) decantSizes["5ml"] = vPrice;
        } else if (vTitle.includes("8ml")) {
          if (!decantSizes["8ml"] || vPrice < decantSizes["8ml"]) decantSizes["8ml"] = vPrice;
          if (!decantSizes["10ml"] || vPrice < decantSizes["10ml"]) decantSizes["10ml"] = vPrice;
        } else if (vTitle.includes("10ml")) {
          if (!decantSizes["10ml"] || vPrice < decantSizes["10ml"]) decantSizes["10ml"] = vPrice;
        } else if (vTitle.includes("20ml") || vTitle.includes("20 ml")) {
          if (!decantSizes["20ml"] || vPrice < decantSizes["20ml"]) decantSizes["20ml"] = vPrice;
        } else if (vTitle.includes("30ml") || vTitle.includes("30 ml")) {
          if (!decantSizes["30ml"] || vPrice < decantSizes["30ml"]) decantSizes["30ml"] = vPrice;
        }

        // Check Retail Bottle / Tester / Partial
        const isDecantVariant = vTitle.includes("atomiser") || vTitle.includes("atomizer") || vTitle.includes("glass bottle") || (p.handle && p.handle.includes("decant")) || p.title.toLowerCase().includes("decant set") || (vPrice < 500 && !vTitle.includes("oil"));
        const meta = extractBottleMetadata(matched.brand, `${p.title} ${v.title}`, matched.bottle_size);
        if (!isDecantVariant && (meta.volume >= 30 || (meta.isMini && meta.volume >= 14)) && (vTitle.includes("retail pack") || vTitle.includes("tester") || vTitle.includes("partial") || /\b\d+\s*ml\b/i.test(vTitle) || vPrice >= 800)) {
          addBottleQuote(matched, {
            seller_id: "whiffculture",
            seller_name: "Whiff Culture",
            raw_title: p.title,
            price: vPrice,
            size: meta.label,
            volume_ml: meta.volume,
            whatsapp: "9811377357",
            shipping: "Free Pan-India above ₹1,499",
            dispatch: "24-48 hrs",
            product_url: productUrl,
            verified: true
          });
          stats.whiffculture_bottles++;
        }
      }

      // Add Decant Quote if found
      const decantPrices = Object.values(decantSizes);
      if (decantPrices.length > 0) {
        addDecantQuote(matched, {
          seller_id: "whiffculture",
          seller_name: "Whiff Culture",
          website: productUrl,
          whatsapp: "9811377357",
          shipping: "Free Pan-India above ₹1,499",
          dispatch: "24-48 hrs",
          sizes: decantSizes,
          lowest_price: Math.min(...decantPrices),
          in_stock: true,
          verified: true
        });
        stats.whiffculture_decants++;
      }
    }
    console.log(`  ✓ Matched ${stats.whiffculture_decants} decants & ${stats.whiffculture_bottles} bottles for Whiff Culture`);
  } catch (err) {
    console.error("  ❌ Error syncing Whiff Culture:", err.message);
  }

  // ==========================================
  // SOURCE 6: AAR FRAGRANCES (Authentic Middle Eastern Retail Bottles)
  // ==========================================
  console.log("\n--- Syncing AAR Fragrances ---");
  try {
    const aarBottlesPath = path.join(__dirname, "../data/cache_aar_bottles.json");

    if (fs.existsSync(aarBottlesPath)) {
      const aarB = JSON.parse(fs.readFileSync(aarBottlesPath, "utf-8"));
      for (const [fid, data] of Object.entries(aarB)) {
        const target = fragrances.find(f => f.id === fid);
        if (target && data.price > 0) {
          const meta = extractBottleMetadata(target.brand, (data.url || fid).replace(/[-_]/g, " "), target.bottle_size);
          addBottleQuote(target, {
            seller_id: "aar_fragrances",
            seller_name: "AAR Fragrances",
            price: data.price,
            size: meta.label,
            volume_ml: meta.volume,
            whatsapp: "9873520545",
            shipping: "Pan-India Shipping",
            dispatch: "24-48 hrs",
            product_url: data.url,
            verified: true
          });
        }
      }
    }



    console.log("  ✓ Successfully merged verified AAR quotes");
  } catch (err) {
    console.error("  ❌ Error loading AAR cache:", err.message);
  }

  // ==========================================
  // SOURCE 7: AROMATIC RABBIT (BNIB BOTTLES & ME DECANTS)
  // ==========================================
  console.log("\n--- Syncing Aromatic Rabbit (XLSX BNIB & ME Decants) ---");
  try {
    const arData = await scrapeAromaticRabbit();
    const arSeller = sellersList.find(s => s.id === "aromatic_rabbit") || AR_META;
    const unmatchedAR = [];

    for (const b of arData.bottles) {
      const brandNorm = normalizeBrand(b.brand);
      const matched = findBestMatch(brandNorm, b.name, b.inspo, { allowDesigner: true });
      if (matched) {
        const meta = extractBottleMetadata(brandNorm, b.name, matched.bottle_size);
        addBottleQuote(matched, {
          seller_id: "aromatic_rabbit",
          seller_name: "Aromatic Rabbit",
          raw_title: b.rawName,
          price: b.price,
          size: meta.label,
          volume_ml: meta.volume,
          whatsapp: arSeller.whatsapp,
          shipping: AR_META.shipping_bnib,
          dispatch: arSeller.dispatch,
          is_partial: meta.isPartial,
          is_tester: meta.isTester,
          packaging_type: meta.isPartial ? 'Partial' : (meta.isTester ? 'Tester' : 'Retail Bottle'),
          verified: true
        });
        stats.aromatic_rabbit_bottles++;
      } else {
        unmatchedAR.push(`BNIB: ${b.rawBrand} | ${b.rawName}`);
      }
    }

    for (const d of arData.decants) {
      const brandNorm = normalizeBrand(d.brand);
      const matched = findBestMatch(brandNorm, d.name, d.inspo);
      const prices = Object.values(d.sizes);
      if (matched && prices.length > 0) {
        addDecantQuote(matched, {
          seller_id: "aromatic_rabbit",
          seller_name: "Aromatic Rabbit",
          whatsapp: arSeller.whatsapp,
          shipping: AR_META.shipping_decants,
          dispatch: arSeller.dispatch,
          sizes: d.sizes,
          lowest_price: Math.min(...prices),
          in_stock: true,
          verified: true
        });
        stats.aromatic_rabbit_decants++;
      } else {
        unmatchedAR.push(`Decant: ${d.rawBrand} | ${d.rawName}`);
      }
    }

    console.log(`  ✓ Matched ${stats.aromatic_rabbit_bottles} BNIB bottles & ${stats.aromatic_rabbit_decants} ME decants for Aromatic Rabbit (OOS skipped: ${arData.stats.decantRowsOosSkipped} decant rows, ${arData.stats.decantSizeCellsOosSkipped} size cells, ${arData.stats.bnibRowsOosSkipped} BNIB rows)`);
    if (unmatchedAR.length > 0) {
      console.log(`  ⚠ Unmatched Aromatic Rabbit rows (${unmatchedAR.length}): ${unmatchedAR.slice(0, 15).join(' | ')}`);
    }
  } catch (err) {
    console.error("  ❌ Error syncing Aromatic Rabbit:", err.message);
  }

  // ==========================================
  // SOURCE 8: SCENTVERSE (Middle Eastern BNIB, Designer BNIB, Testers & Decants)
  // Directly parsed from Google Sheets with NO alias matching or inferred house resolvers
  // ==========================================
  console.log("\n--- Syncing ScentVerse (Direct from Google Sheets, No Aliases) ---");
  try {
    const svSeller = sellersList.find(s => s.id === "scentverse");
    if (!svSeller) {
      console.warn("  ⚠ ScentVerse configuration not found in sellersList, skipping.");
    } else {
      // 1. Middle Eastern BNIB (direct from sheet, no aliases)
      try {
        console.log("  ↳ Fetching ScentVerse Middle Eastern BNIB sheet...");
        const meCsv = await fetchUrl(svSeller.sheet_url_me_bnib);
        const meRows = parseCSV(meCsv);
        let meCount = 0;
        for (let rIdx = 1; rIdx < meRows.length; rIdx++) {
          const row = meRows[rIdx];
          const rawTitle = row[0]?.trim() || "";
          const priceClean = (row[2] || "").replace(/[^\d]/g, "");
          if (!rawTitle || !priceClean || rawTitle.toLowerCase().includes("perfume name")) continue;
          const price = parseInt(priceClean, 10);
          if (price < 400 || price > 50000) continue;

          const { brand, name } = extractBrandAndName(rawTitle, meBrandList);
          const matched = findBestMatch(brand, name || rawTitle, "", { allowDesigner: false, noAliases: true });
          if (matched) {
            const meta = extractBottleMetadata(matched.brand, name || rawTitle, matched.bottle_size);
            addBottleQuote(matched, {
              seller_id: "scentverse",
              seller_name: "ScentVerse",
              raw_title: rawTitle,
              price: price,
              size: meta.label,
              volume_ml: meta.volume,
              whatsapp: svSeller.whatsapp,
              shipping: svSeller.shipping,
              dispatch: svSeller.dispatch,
              is_partial: meta.isPartial,
              is_tester: meta.isTester,
              packaging_type: meta.isPartial ? 'Partial' : (meta.isTester ? 'Tester' : 'Retail Bottle'),
              verified: true
            });
            stats.scentverse_bottles++;
            meCount++;
          }
        }
        console.log(`    ✓ Merged ${meCount} Middle Eastern BNIB bottles for ScentVerse (Direct Match)`);
      } catch (meErr) {
        console.error("    ❌ Error syncing ScentVerse ME BNIB:", meErr.message);
      }

      // 2. Designer BNIB (direct from sheet, no aliases, no synthetic house mappings)
      try {
        console.log("  ↳ Fetching ScentVerse Designer BNIB sheet...");
        const desCsv = await fetchUrl(svSeller.sheet_url_designer_bnib);
        const desRows = parseCSV(desCsv);
        let desCount = 0;
        for (let rIdx = 1; rIdx < desRows.length; rIdx++) {
          const row = desRows[rIdx];
          const rawTitle = row[0]?.trim() || "";
          const priceClean = (row[1] || "").replace(/[^\d]/g, "");
          if (!rawTitle || !priceClean || rawTitle.toLowerCase().includes("perfume name")) continue;
          const price = parseInt(priceClean, 10);
          if (price < 400 || price > 50000) continue;

          const { brand, name } = extractBrandAndName(rawTitle, designerBrandList);
          const matched = findBestMatch(brand, name || rawTitle, "", { allowDesigner: true, noAliases: true });
          if (matched) {
            const meta = extractBottleMetadata(matched.brand, name || rawTitle, matched.bottle_size);
            addBottleQuote(matched, {
              seller_id: "scentverse",
              seller_name: "ScentVerse",
              raw_title: rawTitle,
              price: price,
              size: meta.label,
              volume_ml: meta.volume,
              whatsapp: svSeller.whatsapp,
              shipping: svSeller.shipping,
              dispatch: svSeller.dispatch,
              is_partial: meta.isPartial,
              is_tester: meta.isTester,
              packaging_type: meta.isPartial ? 'Partial' : (meta.isTester ? 'Tester' : 'Retail Bottle'),
              verified: true
            });
            stats.scentverse_bottles++;
            desCount++;
          }
        }
        console.log(`    ✓ Merged ${desCount} Designer BNIB bottles for ScentVerse (Direct Match)`);
      } catch (desErr) {
        console.error("    ❌ Error syncing ScentVerse Designer BNIB:", desErr.message);
      }

      // 3. Testers (direct from sheet, no aliases, no synthetic house mappings)
      try {
        console.log("  ↳ Fetching ScentVerse Testers sheet...");
        const testCsv = await fetchUrl(svSeller.sheet_url_testers);
        const testRows = parseCSV(testCsv);
        let testCount = 0;
        for (let rIdx = 1; rIdx < testRows.length; rIdx++) {
          const row = testRows[rIdx];
          const rawTitle = row[0]?.trim() || "";
          const priceClean = (row[1] || "").replace(/[^\d]/g, "");
          if (!rawTitle || !priceClean || rawTitle.toLowerCase().includes("perfume name") || rawTitle.toLowerCase() === 'dm') continue;
          const price = parseInt(priceClean, 10);
          if (price < 400 || price > 50000) continue;

          const { brand, name } = extractBrandAndName(rawTitle, [...designerBrandList, ...meBrandList]);
          const matched = findBestMatch(brand, name || rawTitle, "", { allowDesigner: true, noAliases: true });
          if (matched) {
            const meta = extractBottleMetadata(matched.brand, name || rawTitle, matched.bottle_size);
            const testerSize = (row[2] && row[2].trim())
              ? (row[2].trim().toLowerCase().includes('tester') ? row[2].trim() : `${row[2].trim()} Tester`)
              : (meta.volume ? `${meta.volume}ml Tester` : 'Tester Bottle');
            addBottleQuote(matched, {
              seller_id: "scentverse",
              seller_name: "ScentVerse",
              raw_title: rawTitle,
              price: price,
              size: testerSize,
              volume_ml: meta.volume || 100,
              whatsapp: svSeller.whatsapp,
              shipping: svSeller.shipping,
              dispatch: svSeller.dispatch,
              is_partial: false,
              is_tester: true,
              packaging_type: 'Tester',
              verified: true
            });
            stats.scentverse_bottles++;
            testCount++;
          }
        }
        console.log(`    ✓ Merged ${testCount} Testers for ScentVerse (Direct Match)`);
      } catch (testErr) {
        console.error("    ❌ Error syncing ScentVerse Testers:", testErr.message);
      }

      // 4. Decants (directly from sheet Brand & Perfume columns, no aliases)
      try {
        console.log("  ↳ Fetching ScentVerse Decants sheet...");
        const decCsv = await fetchUrl(svSeller.sheet_url_decants);
        const decRows = parseCSV(decCsv);
        let decCount = 0;
        for (let rIdx = 1; rIdx < decRows.length; rIdx++) {
          const row = decRows[rIdx];
          const brandRaw = row[0]?.trim() || "";
          const nameRaw = row[1]?.trim() || "";
          if (!brandRaw || !nameRaw || brandRaw.toLowerCase().includes("brand")) continue;

          const p3 = parseInt((row[3] || "").replace(/[^\d]/g, ""), 10);
          const p5 = parseInt((row[4] || "").replace(/[^\d]/g, ""), 10);
          const p10 = parseInt((row[5] || "").replace(/[^\d]/g, ""), 10);
          const p30 = parseInt((row[6] || "").replace(/[^\d]/g, ""), 10);

          const decantSizes = {};
          const decantPrices = [];
          if (p3 > 0) { decantSizes["3ml"] = p3; decantPrices.push(p3); }
          if (p5 > 0) { decantSizes["5ml"] = p5; decantPrices.push(p5); }
          if (p10 > 0) { decantSizes["10ml"] = p10; decantPrices.push(p10); }
          if (p30 > 0) { decantSizes["30ml"] = p30; decantPrices.push(p30); }

          if (decantPrices.length === 0) continue;

          const matched = findBestMatch(brandRaw, nameRaw, "", { allowDesigner: true, noAliases: true });
          if (matched) {
            addDecantQuote(matched, {
              seller_id: "scentverse",
              seller_name: "ScentVerse",
              whatsapp: svSeller.whatsapp,
              shipping: svSeller.shipping,
              dispatch: svSeller.dispatch,
              sizes: decantSizes,
              lowest_price: Math.min(...decantPrices),
              in_stock: true,
              verified: true
            });
            stats.scentverse_decants++;
            decCount++;
          }
        }
        console.log(`    ✓ Merged ${decCount} Decants for ScentVerse (Direct Match)`);
      } catch (decErr) {
        console.error("    ❌ Error syncing ScentVerse Decants:", decErr.message);
      }

      console.log(`  ✓ ScentVerse total direct synced: ${stats.scentverse_bottles} bottles & ${stats.scentverse_decants} decants`);
    }
  } catch (err) {
    console.error("  ❌ Error in ScentVerse sync pipeline:", err.message);
  }

  // ==========================================
  // APEX AROMA DECANTS
  // ==========================================
  console.log("\n--- Syncing Apex Aroma Decants ---");
  try {
    const apexSeller = sellersList.find(s => s.id === 'apex_aroma');
    if (apexSeller && apexSeller.sheet_url_decants) {
      console.log("  ↳ Fetching Apex Aroma Decants sheet...");
      const apexDecCsv = await fetchUrl(apexSeller.sheet_url_decants);
      const decRows = parseCSV(apexDecCsv);
      console.log(`    Read ${decRows.length} rows from Apex Aroma Decants sheet`);
      let currentBrand = "";
      let decCount = 0;

      for (let rIdx = 0; rIdx < decRows.length; rIdx++) {
        const row = decRows[rIdx];
        const col0 = (row[0] || "").trim();
        const col3 = (row[3] || "").trim();
        const col4 = (row[4] || "").trim();
        const col5 = (row[5] || "").trim();

        if (!col0) continue;
        if (/apex aroma/i.test(col0) || /decants sized/i.test(col0) || col0.toLowerCase() === "decants") continue;

        const p8num = col3.replace(/[^\d]/g, "");
        const p20num = col4.replace(/[^\d]/g, "");

        // Check if it's a brand header
        if (!p8num && !p20num) {
          currentBrand = col0.replace(/[:\s]+$/, "").trim();
          continue;
        }

        const p8Clean = col3.replace(/[^\d]/g, "");
        const p20Clean = col4.replace(/[^\d]/g, "");
        const p8Oos = col3.includes("❌") || col3 === "-" || !p8Clean;
        const p20Oos = col4.includes("❌") || col4 === "-" || !p20Clean;

        const sizes = {};
        if (!p8Oos && p8Clean) sizes["8ml"] = parseInt(p8Clean, 10);
        if (!p20Oos && p20Clean) sizes["20ml"] = parseInt(p20Clean, 10);

        if (Object.keys(sizes).length === 0) continue; // Out of stock

        let brandToUse = currentBrand;
        if (brandToUse.toLowerCase() === 'jean lowe') brandToUse = 'Maison Alhambra';
        if (brandToUse.toLowerCase() === 'ibraq') brandToUse = 'Ibrahim Al Qurashi';

        let matched = findBestMatch(brandToUse, col0, col5, { allowDesigner: true });
        if (!matched) {
          const strippedName = col0.replace(new RegExp(`^${brandToUse}\\s*`, 'i'), '');
          matched = findBestMatch(brandToUse, strippedName, col5, { allowDesigner: true });
        }
        if (!matched && !brandToUse) {
          matched = findBestMatch("", col0, col5, { allowDesigner: true });
        } else if (!matched && brandToUse) {
          // If falling back without brand prefix, strictly ensure the matched item belongs to the same brand
          const fallbackMatch = findBestMatch("", col0, col5, { allowDesigner: true });
          if (fallbackMatch) {
            const fbClean = cleanStr(fallbackMatch.brand);
            const bClean = cleanStr(brandToUse);
            if (fbClean === bClean || (fbClean.length >= 5 && bClean.includes(fbClean)) || (bClean.length >= 5 && fbClean.includes(bClean))) {
              matched = fallbackMatch;
            }
          }
        }

        if (matched) {
          addDecantQuote(matched, {
            seller_id: "apex_aroma",
            seller_name: "Apex Aroma",
            whatsapp: apexSeller.whatsapp,
            shipping: apexSeller.shipping,
            dispatch: apexSeller.dispatch,
            sizes: sizes,
            lowest_price: Math.min(...Object.values(sizes)),
            in_stock: true,
            verified: true
          });
          stats.apex_aroma_decants++;
          decCount++;
        }
      }
      console.log(`    ✓ Merged ${decCount} Decants for Apex Aroma (8ml & 20ml)`);
    }
  } catch (decErr) {
    console.error("  ❌ Error syncing Apex Aroma Decants:", decErr.message);
  }

  // ==========================================
  // SOURCE 9: IRAM PERFUME DECANTS (https://iramperfume.in)
  // ==========================================
  console.log("\n--- Syncing IRAM Perfume Decants (https://iramperfume.in) ---");
  try {
    const iramData = await scrapeIramPerfume();
    const iramSeller = sellersList.find(s => s.id === "iram_perfume") || IRAM_META;
    const unmatchedIram = [];

    for (const d of iramData.decants) {
      const brandNorm = normalizeBrand(d.brand);
      let matched = findBestMatch(brandNorm, d.name, d.inspired, { allowDesigner: true, noAliases: false });
      if (!matched && d.altName) {
        matched = findBestMatch(brandNorm, d.altName, d.inspired, { allowDesigner: true, noAliases: false });
      }
      if (!matched && d.rawName) {
        matched = findBestMatch(brandNorm, d.rawName, d.inspired, { allowDesigner: true, noAliases: false });
      }

      if (matched && Object.keys(d.sizes).length > 0) {
        const prices = Object.values(d.sizes);
        addDecantQuote(matched, {
          seller_id: "iram_perfume",
          seller_name: "IRAM Perfume",
          whatsapp: iramSeller.whatsapp,
          shipping: iramSeller.shipping,
          dispatch: iramSeller.dispatch,
          sizes: d.sizes,
          lowest_price: Math.min(...prices),
          in_stock: true,
          verified: true
        });
        stats.iram_perfume_decants++;
      } else {
        unmatchedIram.push(`${d.rawBrand} | ${d.rawName}`);
      }
    }

    console.log(`  ✓ Matched ${stats.iram_perfume_decants} active decants for IRAM Perfume (${unmatchedIram.length} unmatched / new)`);
    if (unmatchedIram.length > 0) {
      console.log(`  ℹ Unmatched IRAM Perfume items (${unmatchedIram.length}): ${unmatchedIram.slice(0, 10).join(' | ')}`);
    }
  } catch (err) {
    console.error("  ❌ Error syncing IRAM Perfume Decants:", err.message);
  }

  // --- Syncing Well Scented (Google Sheet XLSX, 49ml+ full bottles & testers) ---
  if (process.env.SYNC_WELL_SCENTED === "1" || process.argv.includes("--well-scented")) try {
    console.log("\n--- Syncing Well Scented (49ml+ Bottles & Testers) ---");
    const wsSeller = {
      sheet_url_xlsx: "https://docs.google.com/spreadsheets/d/e/2PACX-1vQqT_Rp8coynBxbWvhfO7EYV0zgS-YQ9-QrabAZ7n4oY3ujgFegI80YI5zRlCzH6jOZ9RJr1FIHXFGh/pub?output=xlsx",
      whatsapp: "919315896961",
      shipping: "Pan-India Shipping",
      dispatch: "24-48 hrs"
    };
    const resp = await fetch(wsSeller.sheet_url_xlsx);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const buf = Buffer.from(await resp.arrayBuffer());
    const { execFileSync } = require("child_process");
    const tmpXlsx = "/tmp/well_scented_sync.xlsx";
    fs.writeFileSync(tmpXlsx, buf);
    const rows = JSON.parse(
      execFileSync("python3", [
        "-c",
        `import openpyxl, json; wb=openpyxl.load_workbook("${tmpXlsx}", read_only=True, data_only=True); ws=wb[wb.sheetnames[0]]; print(json.dumps([[c for c in r[:2]] for r in ws.iter_rows(values_only=True)]))`
      ], { maxBuffer: 20 * 1024 * 1024 }).toString("utf8")
    );
    const excludeRe = /gift\s*set|\bset\b|lotion|shower\s*gel|\bsg\b|after\s*shave|body\s*wash|hand\s*&\s*body|deodorant|\bdeo\b|body\s*mist|cream|balm|candle|damaged|no\s*cap|without\s*cap|vial|miniature|sample|\d+\s*x\s*\d+\s*ml/i;
    let wsMatched = 0;
    for (let i = 1; i < rows.length; i++) {
      const rawName = String(rows[i]?.[0] || "").trim();
      const price = Number(rows[i]?.[1]);
      if (!rawName || !price || isNaN(price) || price <= 0) continue;
      if (excludeRe.test(rawName)) continue;
      const volM = rawName.match(/\b(\d+(?:\.\d+)?)\s*ml\b/i);
      const vol = volM ? Math.round(parseFloat(volM[1])) : 100;
      if (vol < 49) continue;
      const isTester = /\btester\b/i.test(rawName);
      const sizeLabel = `${vol}ml ${isTester ? "Tester" : "Retail Bottle"}`;
      let match = typeof findBestMatch === "function"
        ? findBestMatch("", rawName)
        : fragrances.find(f => `${f.brand} ${f.name}`.toLowerCase() === rawName.toLowerCase());
      if (match) {
        const matchText = `${match.brand || ""} ${match.name || ""}`;
        if ((/\bextrait\b/i.test(rawName) && !/\bextrait\b/i.test(matchText)) ||
            (/\belixir\b/i.test(rawName) && !/\belixir\b/i.test(matchText))) {
          match = null;
        }
      }
      if (match) {
        match.community_sellers = match.community_sellers || [];
        match.community_sellers.push({
          seller_id: "well_scented",
          seller_name: "Well Scented",
          price,
          size: sizeLabel,
          volume_ml: vol,
          packaging_type: isTester ? "Tester" : "Retail Bottle",
          is_tester: isTester,
          is_partial: false,
          whatsapp: wsSeller.whatsapp,
          shipping: wsSeller.shipping,
          dispatch: wsSeller.dispatch,
          raw_title: rawName,
          verified: true
        });
        wsMatched++;
      } else {
        try {
          const newEntry = await enrichAndAddPerfume("", rawName, price, sizeLabel, {
            id: "well_scented",
            seller_name: "Well Scented",
            whatsapp: wsSeller.whatsapp,
            shipping: wsSeller.shipping,
            dispatch: wsSeller.dispatch
          }, fragrances, supabase);
          if (newEntry) {
            if (!fragrances.find(f => f.id === newEntry.id)) fragrances.push(newEntry);
            wsMatched++;
          }
        } catch (aiErr) {
          // Skip on individual AI-Enrich error
        }
      }
    }
    console.log(`  ✓ Matched ${wsMatched} bottles/testers for Well Scented`);
  } catch (err) {
    console.error("  ❌ Error syncing Well Scented:", err.message);
  }

  // Graceful fallback: If any seller has 0 quotes due to network/rate-limits, restore previous quotes
  const trackedSellers = [
    { id: "second_theory", name: "Second Theory" },
    { id: "fragfever", name: "FragFever" },
    { id: "apex_aroma", name: "Apex Aroma" },
    { id: "enigma_perfumes", name: "Enigma Perfumes" },
    { id: "rp_decants", name: "RP Decants" },
    { id: "gryv_scents", name: "GRYV Scents" },
    { id: "bluewings", name: "Blue Wings" },
    { id: "whiffculture", name: "Whiff Culture" },
    { id: "aar_fragrances", name: "AAR Fragrances" },
    { id: "sovereign_scents", name: "Sovereign Scents" },
    { id: "aromatic_rabbit", name: "Aromatic Rabbit" },
    { id: "scentverse", name: "ScentVerse" },
    { id: "iram_perfume", name: "IRAM Perfume" }
  ];

  trackedSellers.forEach(s => {
    let bottleCount = 0;
    let decantCount = 0;
    fragrances.forEach(f => {
      bottleCount += (f.community_sellers || []).filter(item => item.seller_id === s.id).length;
      decantCount += (f.community_decants || []).filter(item => item.seller_id === s.id).length;
    });

    if (bottleCount === 0 && decantCount === 0) {
      console.log(`  🛡 Restoring cached quotes for ${s.name} (${s.id}) to protect against transient network/rate limits...`);
      let restoredBottles = 0;
      let restoredDecants = 0;
      fragrances.forEach(f => {
        const prev = existingQuotes[f.id];
        if (prev) {
          prev.sellers.filter(item => item.seller_id === s.id).forEach(quote => {
            f.community_sellers.push(quote);
            restoredBottles++;
          });
          prev.decants.filter(item => item.seller_id === s.id).forEach(quote => {
            f.community_decants.push(quote);
            restoredDecants++;
          });
        }
      });
      console.log(`    ↳ Restored ${restoredBottles} bottles and ${restoredDecants} decants for ${s.name}`);
    }
  });

  // ==========================================
  // COMPUTE COMPARISONS & AGGREGATE WINNERS
  // ==========================================
  console.log("\n--- Computing Lowest Prices & Size Comparisons ---");
  let inStockBottlesCount = 0;
  let decantsAvailableCount = 0;
  let dualAvailableCount = 0;

  const refreshEvents = {
    run_at: new Date().toISOString(),
    overall_price_drops: [],
    per_seller_price_drops: [],
    per_seller_price_increases: [],
    back_in_stock: [],
    went_out_of_stock: [],
    active_testers: [],
    new_arrivals: [],
  };

  fragrances.forEach(frag => {
    // 1. Sort bottle sellers: full retail/testers first (non-mini, non-partial), then partials, then minis
    if (frag.community_sellers && frag.community_sellers.length > 0) {
      frag.community_sellers.sort((a, b) => {
        const aIsMini = (a.volume_ml && a.volume_ml < 30) || (a.size && a.size.includes('Mini'));
        const bIsMini = (b.volume_ml && b.volume_ml < 30) || (b.size && b.size.includes('Mini'));
        if (aIsMini !== bIsMini) return aIsMini ? 1 : -1;
        if (!!a.is_partial !== !!b.is_partial) return a.is_partial ? 1 : -1;
        return a.price - b.price;
      });

      const best = frag.community_sellers[0];
      frag.in_seller_stock = true;
      frag.community_price = best.price;
      frag.community_bottle_size = best.size || 'Retail Bottle';
      frag.lowest_seller = best.seller_name;
      frag.community_seller_name = best.seller_name;
      frag.community_whatsapp = best.whatsapp;
      frag.is_tester = !!(best.is_tester || (best.size && /tester/i.test(best.size)));
      frag.packaging_type = best.packaging_type || (frag.is_tester ? 'Tester' : 'Retail Bottle');
      inStockBottlesCount++;

      const todayDate = new Date().toISOString().split('T')[0];
      const nowIso = new Date().toISOString();

      // Strict Full Bottle Verification: prefer retail full bottles (not mini, partial, decant, or tester)
      const bestFullBottleQuote = frag.community_sellers.find(s => {
        const vol = s.volume_ml || parseInt(s.size, 10);
        const isTester = Boolean(s.is_tester || (s.size && /tester/i.test(s.size)));
        const isNotFull = s.is_partial || isTester || (s.size && (s.size.includes('Mini') || s.size.includes('Decant') || s.size.includes('Sample') || s.size.includes('Vial') || /partial/i.test(s.size))) || (vol && vol < 30);
        return !isNotFull && s.price > 0;
      }) || frag.community_sellers.find(s => {
        const vol = s.volume_ml || parseInt(s.size, 10);
        const isNotFull = s.is_partial || (s.size && (s.size.includes('Mini') || s.size.includes('Decant') || s.size.includes('Sample') || s.size.includes('Vial') || /partial/i.test(s.size))) || (vol && vol < 30);
        return !isNotFull && s.price > 0;
      });

      const prev = previousSnapshots[frag.id];

      if (prev && !prev.in_seller_stock && prev.price_history && prev.price_history.length > 0) {
        refreshEvents.back_in_stock.push({
          id: frag.id,
          brand: frag.brand,
          name: frag.name,
          price: best.price,
          size: best.size,
          seller: best.seller_name,
        });
      }

      // Per-seller quote-level price drop & hike detection (captures EVERY seller's drops + testers!)
      const prevSellers = (prev && Array.isArray(prev.sellers)) ? prev.sellers : [];
      for (const currQ of frag.community_sellers) {
        if (currQ.is_tester) {
          refreshEvents.active_testers.push({
            id: frag.id,
            brand: frag.brand,
            name: frag.name,
            seller_name: currQ.seller_name,
            size: currQ.size,
            price: currQ.price,
          });
        }
        const prevQ = prevSellers.find(ps =>
          ps.seller_id === currQ.seller_id &&
          !!ps.is_tester === !!currQ.is_tester &&
          !!ps.is_partial === !!currQ.is_partial &&
          ((ps.size || '') === (currQ.size || '') || (ps.volume_ml && currQ.volume_ml && ps.volume_ml === currQ.volume_ml))
        ) || prevSellers.find(ps =>
          ps.seller_id === currQ.seller_id &&
          !!ps.is_tester === !!currQ.is_tester &&
          !!ps.is_partial === !!currQ.is_partial
        );
        if (prevQ && prevQ.price && Number(currQ.price) !== Number(prevQ.price)) {
          const oldP = Number(prevQ.price);
          const newP = Number(currQ.price);
          const diff = newP - oldP;
          const pct = Math.round((Math.abs(diff) / oldP) * 100);
          const evt = {
            id: frag.id,
            brand: frag.brand,
            name: frag.name,
            seller_id: currQ.seller_id,
            seller_name: currQ.seller_name,
            size: currQ.size || 'Retail Bottle',
            is_tester: !!currQ.is_tester,
            packaging_type: currQ.packaging_type || 'Retail Bottle',
            old_price: oldP,
            new_price: newP,
            change_amount: diff,
            change_percentage: pct,
            detected_at: nowIso,
          };
          if (diff < 0) refreshEvents.per_seller_price_drops.push(evt);
          else refreshEvents.per_seller_price_increases.push(evt);
        }
      }

      // Preserve and record overall price history with dates
      frag.price_history = (prev && Array.isArray(prev.price_history)) ? [...prev.price_history] : (Array.isArray(frag.price_history) ? frag.price_history : []);

      if (bestFullBottleQuote) {
        frag.price_date = todayDate;
        frag.price_updated_at = nowIso;

        const currentP = Number(bestFullBottleQuote.price);
        const lastHistory = frag.price_history[frag.price_history.length - 1];
        const prevSnapPrice = prev && prev.community_price ? Number(prev.community_price) : null;

        if (!lastHistory) {
          frag.price_history.push({
            date: todayDate,
            time: nowIso.slice(11, 19),
            timestamp: nowIso,
            price: currentP,
            size: bestFullBottleQuote.size || 'Retail Bottle',
            seller: bestFullBottleQuote.seller_name,
            seller_id: bestFullBottleQuote.seller_id
          });
          if (prevSnapPrice && prevSnapPrice !== currentP) {
            frag.previous_price = prevSnapPrice;
            frag.previous_price_date = (prev && prev.price_date) || todayDate;
            frag.price_change = currentP - prevSnapPrice;
            frag.price_change_date = todayDate;
            frag.price_change_time = nowIso.slice(11, 19);
          } else {
            frag.is_price_drop = false;
            frag.price_change = 0;
          }
        } else if (lastHistory.price !== currentP || lastHistory.size !== bestFullBottleQuote.size) {
          const oldP = Number(lastHistory.price);
          frag.previous_price = oldP;
          frag.previous_price_date = lastHistory.date;
          frag.previous_price_time = lastHistory.time || null;
          frag.price_change = currentP - oldP;
          frag.price_change_date = todayDate;
          frag.price_change_time = nowIso.slice(11, 19);

          frag.price_history.push({
            date: todayDate,
            time: nowIso.slice(11, 19),
            timestamp: nowIso,
            price: currentP,
            size: bestFullBottleQuote.size || 'Retail Bottle',
            seller: bestFullBottleQuote.seller_name,
            seller_id: bestFullBottleQuote.seller_id
          });
        } else if (lastHistory.date === todayDate) {
          lastHistory.seller = bestFullBottleQuote.seller_name;
          lastHistory.seller_id = bestFullBottleQuote.seller_id;
          if (!lastHistory.timestamp) lastHistory.timestamp = nowIso;
          if (!lastHistory.time) lastHistory.time = nowIso.slice(11, 19);
        }

        // Strict 2-Day Rolling Window for Price Drops using consistent full-bottle reference:
        // Exclude testers from ever capturing or triggering price drops
        const isTesterQuote = Boolean(bestFullBottleQuote.is_tester || (bestFullBottleQuote.size && /tester/i.test(bestFullBottleQuote.size)));
        const comparePrice = Number(bestFullBottleQuote.price);
        if (!isTesterQuote && frag.previous_price && comparePrice < Number(frag.previous_price)) {
          const dropDate = frag.price_change_date || frag.price_date;
          const dropTimeMs = new Date(dropDate).getTime();
          const twoDaysMs = 2 * 24 * 60 * 60 * 1000;
          const isWithin2Days = dropTimeMs && (Date.now() - dropTimeMs <= twoDaysMs);

          if (isWithin2Days) {
            frag.is_price_drop = true;
            frag.price_change = comparePrice - Number(frag.previous_price);
            frag.price_change_percentage = Math.round((Math.abs(frag.price_change) / Number(frag.previous_price)) * 100);
            refreshEvents.overall_price_drops.push({
              id: frag.id,
              brand: frag.brand,
              name: frag.name,
              old_price: Number(frag.previous_price),
              new_price: comparePrice,
              drop_amount: Math.abs(frag.price_change),
              drop_percentage: frag.price_change_percentage,
              seller: bestFullBottleQuote.seller_name,
              size: bestFullBottleQuote.size,
              is_tester: false,
              drop_date: frag.price_change_date || todayDate,
            });
          } else {
            frag.is_price_drop = false;
          }
        } else {
          frag.is_price_drop = false;
        }
      }
    } else {
      const prev = previousSnapshots[frag.id];
      if (prev && prev.in_seller_stock) {
        refreshEvents.went_out_of_stock.push({
          id: frag.id,
          brand: frag.brand,
          name: frag.name,
          last_price: prev.community_price,
        });
      }
      frag.in_seller_stock = false;
      frag.community_price = null;
      frag.community_bottle_size = null;
      frag.lowest_seller = null;
      frag.is_price_drop = false;
    }

    // 2. Enforce full-bottle-only New Arrivals & 4-day rolling window expiration
    if (!frag.in_seller_stock || !frag.community_price || frag.community_price <= 0) {
      frag.is_new_arrival = false;
      frag.new_arrival_date = null;
    } else if (frag.is_new_arrival) {
      const arrivalDate = frag.new_arrival_timestamp || frag.new_arrival_date || frag.price_updated_at;
      const arrivalTimeMs = arrivalDate ? new Date(arrivalDate).getTime() : 0;
      const fourDaysMs = 4 * 24 * 60 * 60 * 1000;
      if (arrivalTimeMs && (Date.now() - arrivalTimeMs > fourDaysMs)) {
        frag.is_new_arrival = false;
      }
    }

    // 3. Compute decant comparison per size (2ml, 3ml, 4ml, 5ml, 8ml, 10ml, 20ml, 30ml)
    if (frag.community_decants && frag.community_decants.length > 0) {
      frag.has_decants = true;
      decantsAvailableCount++;

      const comp = {};
      const allPrices = [];

      ['2ml', '3ml', '4ml', '5ml', '8ml', '10ml', '20ml', '30ml'].forEach(sz => {
        const quotes = [];
        frag.community_decants.forEach(d => {
          if (d.sizes && d.sizes[sz]) {
            quotes.push({
              seller_id: d.seller_id,
              seller_name: d.seller_name,
              price: d.sizes[sz],
              whatsapp: d.whatsapp,
              website: d.website
            });
            allPrices.push(d.sizes[sz]);
          }
        });

        if (quotes.length > 0) {
          quotes.sort((a, b) => a.price - b.price);
          comp[sz] = {
            lowest_price: quotes[0].price,
            lowest_seller: quotes[0].seller_name,
            quotes
          };
        }
      });

      // Compute 8ml / 10ml per-ml rate for decant price drops & new arrivals
      const rates8to10 = [];
      if (comp['8ml']?.lowest_price) rates8to10.push(Math.round(comp['8ml'].lowest_price / 8));
      if (comp['10ml']?.lowest_price) rates8to10.push(Math.round(comp['10ml'].lowest_price / 10));
      const best8to10Rate = rates8to10.length > 0 ? Math.min(...rates8to10) : null;
      const prevComp = frag._prevDecantComp || {};
      const prevRate = prevComp.rate_per_ml || null;
      const nowIso = new Date().toISOString();

      if (best8to10Rate !== null) {
        comp.rate_per_ml = best8to10Rate;
        if (prevRate && best8to10Rate < prevRate) {
          comp.is_decant_price_drop = true;
          comp.prev_rate_per_ml = prevRate;
          comp.decant_drop_amount = prevRate - best8to10Rate;
          comp.decant_drop_pct = Math.round(((prevRate - best8to10Rate) / prevRate) * 100);
          comp.decant_drop_date = nowIso;
        } else if (prevComp.is_decant_price_drop && prevComp.decant_drop_date && (Date.now() - new Date(prevComp.decant_drop_date).getTime() < 3 * 86400000)) {
          comp.is_decant_price_drop = true;
          comp.prev_rate_per_ml = prevComp.prev_rate_per_ml;
          comp.decant_drop_amount = prevComp.decant_drop_amount;
          comp.decant_drop_pct = prevComp.decant_drop_pct;
          comp.decant_drop_date = prevComp.decant_drop_date;
        }
      }
      if (!frag._hadDecants) {
        comp.is_decant_new_arrival = true;
        comp.decant_new_arrival_date = nowIso;
      } else if (prevComp.is_decant_new_arrival && prevComp.decant_new_arrival_date && (Date.now() - new Date(prevComp.decant_new_arrival_date).getTime() < 7 * 86400000)) {
        comp.is_decant_new_arrival = true;
        comp.decant_new_arrival_date = prevComp.decant_new_arrival_date;
      }

      frag.decant_comparison = comp;
      frag.lowest_decant_price = allPrices.length > 0 ? Math.min(...allPrices) : null;

      // Find overall lowest decant quote seller
      let overallBestDecant = null;
      let minDecantPrice = Infinity;
      ['2ml', '3ml', '4ml', '5ml', '8ml', '10ml', '20ml', '30ml'].forEach(sz => {
        if (comp[sz] && comp[sz].quotes && comp[sz].quotes[0]) {
          if (comp[sz].lowest_price < minDecantPrice) {
            minDecantPrice = comp[sz].lowest_price;
            overallBestDecant = comp[sz].quotes[0];
          }
        }
      });
      if (overallBestDecant) {
        frag.lowest_decant_seller = overallBestDecant.seller_name;
        if (!frag.in_seller_stock) {
          frag.community_seller_name = overallBestDecant.seller_name;
          frag.community_whatsapp = overallBestDecant.whatsapp;
        }
      }
    } else {
      frag.has_decants = false;
      frag.decant_comparison = null;
      frag.lowest_decant_price = null;
      frag.lowest_decant_seller = null;
    }

    if (!frag.in_seller_stock && !frag.has_decants) {
      frag.community_seller_name = null;
      frag.community_whatsapp = null;
    }

    if (frag.in_seller_stock && frag.has_decants) {
      dualAvailableCount++;
    }
  });

  // Deduplicate catalog by ID to guarantee primary key uniqueness
  const seenCatalogIds = new Set();
  fragrances = fragrances.filter(f => {
    if (seenCatalogIds.has(f.id)) return false;
    seenCatalogIds.add(f.id);
    return true;
  });

  // ==========================================
  // SYNC DIRECTLY TO SUPABASE DATABASE
  // ==========================================
  console.log("\n--- Syncing Live Prices & Decants directly to Supabase ---");

  if (supabase) {
    try {
      const chunkSize = 50;
      let failedChunks = 0;
      for (let i = 0; i < fragrances.length; i += chunkSize) {
        const chunk = fragrances.slice(i, i + chunkSize).map(f => ({
        id: f.id,
        name: f.name,
        brand: f.brand,
        collection: f.collection || '',
        concentration: f.concentration || '',
        aliases: f.aliases || [],
        in_seller_stock: !!f.in_seller_stock,
        community_price: f.community_price || null,
        has_decants: !!f.has_decants,
        lowest_decant_price: f.lowest_decant_price || null,
        community_sellers: f.community_sellers || [],
        community_decants: f.community_decants || [],
        decant_comparison: f.decant_comparison || null,
        best_bottle_seller: f.best_bottle_seller || null,
        best_decant_seller: f.best_decant_seller || null,
        is_price_drop: !!f.is_price_drop,
        previous_price: f.previous_price || null,
        price_change: f.price_change || null,
        price_change_percentage: f.price_change_percentage || null,
        price_change_date: f.price_change_date || null,
        price_change_time: f.price_change_time || null,
        previous_price_date: f.previous_price_date || null,
        price_history: f.price_history || [],
        is_new_arrival: !!f.is_new_arrival,
        new_arrival_date: f.new_arrival_date || null,
        discovered_at: f.discovered_at || (f.new_arrival_date ? new Date(f.new_arrival_date).toISOString() : null),
        price_updated_at: f.price_updated_at || null,
        updated_at: new Date().toISOString()
      }));

      let chunkErr = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const { error } = await supabase.from('fragrances').upsert(chunk, { onConflict: 'id' });
          if (!error) {
            chunkErr = null;
            break;
          }
          chunkErr = error.message || String(error);
        } catch (upErr) {
          chunkErr = upErr.message || String(upErr);
        }
        if (attempt < 3) await new Promise(r => setTimeout(r, attempt * 1500));
      }
      if (chunkErr) {
        failedChunks++;
        console.error(`  Warning: Supabase sync chunk ${Math.floor(i / chunkSize) + 1} error after 3 attempts:`, chunkErr);
      }
    }
    if (failedChunks === 0) {
      console.log("  ✓ Successfully synced all live prices to Supabase!");
    } else {
      console.warn(`  ⚠ Supabase sync finished with ${failedChunks} failed chunk(s)!`);
    }

    // Record price changes into public.price_trends table for historical charting
    try {
      const trendRecords = [];
      for (const f of allEnriched) {
        if (f.in_seller_stock && f.community_price && (f.price_change !== 0 && f.price_change !== null || f.is_price_drop)) {
          trendRecords.push({
            fragrance_id: f.id,
            fragrance_name: f.name,
            brand: f.brand,
            seller_name: f.best_bottle_seller || 'Verified Seller',
            format: 'retail',
            price: Number(f.community_price),
            previous_price: f.previous_price ? Number(f.previous_price) : null,
            price_change: f.price_change ? Number(f.price_change) : null,
            is_best_price: true,
            source: 'seller_sync',
            recorded_at: new Date().toISOString()
          });
        }
      }
      if (trendRecords.length > 0) {
        const { error: trendErr } = await supabase.from('price_trends').insert(trendRecords.slice(0, 250));
        if (!trendErr) {
          console.log(`  ✓ Recorded ${Math.min(trendRecords.length, 250)} live price trends to public.price_trends table.`);
        }
      }
    } catch (trendEx) {
      // Table may not exist yet; gracefully handled
    }
    } catch (err) {
      console.error("  Warning: Supabase sync failed:", err.message);
    }
  }

  // Save sync_meta.json
  const activeDrops = fragrances.filter(f => f.is_price_drop && f.previous_price);
  const activeNewArrivals = fragrances.filter(f => f.is_new_arrival && f.community_price);

  const syncMeta = {
    last_sync: new Date().toISOString(),
    sync_date: new Date().toISOString().split('T')[0],
    catalog_total: fragrances.length,
    in_stock_count: inStockBottlesCount,
    decants_available_count: decantsAvailableCount,
    dual_available_count: dualAvailableCount,
    enriched_new_arrivals_count: enrichedCount,
    price_drops_count: activeDrops.length,
    new_arrivals_count: activeNewArrivals.length,
    active_price_drops: activeDrops.map(d => ({
      id: d.id,
      name: d.name,
      brand: d.brand,
      current_price: d.community_price,
      previous_price: d.previous_price,
      drop_amount: Math.abs(d.price_change || (d.previous_price - d.community_price)),
      drop_percentage: d.price_change_percentage || Math.round((Math.abs(d.previous_price - d.community_price) / d.previous_price) * 100),
      seller: d.lowest_seller,
      drop_date: d.price_change_date || d.price_date,
      drop_time: d.price_change_time || null
    })).sort((a, b) => (b.drop_percentage || 0) - (a.drop_percentage || 0)),
    active_new_arrivals: activeNewArrivals.map(n => ({
      id: n.id,
      name: n.name,
      brand: n.brand,
      price: n.community_price,
      seller: n.lowest_seller,
      size: n.community_bottle_size,
      added_date: n.new_arrival_date || n.price_date,
      added_timestamp: n.new_arrival_timestamp || n.price_updated_at || null
    })),
    sellers_active: 13,
    seller_breakdown: {
      second_theory: { name: "Second Theory", bottles: stats.second_theory, type: "Full Bottles" },
      fragfever: { name: "FragFever", bottles: stats.fragfever, type: "Full Bottles" },
      apex_aroma: { name: "Apex Aroma", bottles: stats.apex_aroma, decants: stats.apex_aroma_decants, type: "Dual" },
      enigma_perfumes: { name: "Enigma Perfumes", bottles: stats.enigma_perfumes, decants: stats.enigma_perfumes_decants, type: "Dual" },
      rp_decants: { name: "RP Decants", decants: stats.rp_decants, type: "Decants (2-10ml)" },
      gryv_scents: { name: "GRYV Scents", bottles: stats.gryv_scents_bottles, decants: stats.gryv_scents_decants, type: "Dual" },
      sovereign_scents: { name: "Sovereign Scents", bottles: stats.sovereign_scents_bottles, decants: stats.sovereign_scents_decants, type: "Dual" },
      aromatic_rabbit: { name: "Aromatic Rabbit", bottles: stats.aromatic_rabbit_bottles, decants: stats.aromatic_rabbit_decants, type: "Dual" },
      bluewings: { name: "Blue Wings Fragrances", bottles: stats.bluewings_bottles, decants: stats.bluewings_decants, type: "Dual" },
      whiffculture: { name: "Whiff Culture", bottles: stats.whiffculture_bottles, decants: stats.whiffculture_decants, type: "Dual" },
      aar_fragrances: { name: "AAR Fragrances", bottles: fragrances.filter(f => (f.community_sellers || []).some(s => s.seller_id === 'aar_fragrances')).length, type: "Full Bottles" },
      scentverse: { name: "ScentVerse", bottles: stats.scentverse_bottles, decants: stats.scentverse_decants, type: "Dual" },
      iram_perfume: { name: "IRAM Perfume", decants: stats.iram_perfume_decants, type: "Decants (3-30ml)" }
    }
  };
  try {
    fs.writeFileSync(syncMetaPath, JSON.stringify(syncMeta, null, 2), "utf-8");
  } catch(e) {}

  // Upsert sync metadata directly to Supabase sync_metadata table
  if (supabase) {
    try {
      const { error: syncMetaErr } = await supabase.from('sync_metadata').upsert([{
      id: 'latest',
      last_sync: syncMeta.last_sync,
      sync_date: syncMeta.sync_date,
      catalog_total: syncMeta.catalog_total,
      in_stock_count: syncMeta.in_stock_count,
      decants_available_count: syncMeta.decants_available_count,
      dual_available_count: syncMeta.dual_available_count,
      enriched_new_arrivals_count: syncMeta.enriched_new_arrivals_count,
      price_drops_count: syncMeta.price_drops_count,
      new_arrivals_count: syncMeta.new_arrivals_count,
      active_price_drops: syncMeta.active_price_drops,
      active_new_arrivals: syncMeta.active_new_arrivals,
      seller_breakdown: syncMeta.seller_breakdown,
      seller_counts: {
        second_theory: stats.second_theory || 0,
        fragfever: stats.fragfever || 0,
        apex_aroma: (stats.apex_aroma || 0) + (stats.apex_aroma_decants || 0),
        enigma_perfumes: (stats.enigma_perfumes || 0) + (stats.enigma_perfumes_decants || 0),
        rp_decants: stats.rp_decants || 0,
        gryv_scents: (stats.gryv_scents_bottles || 0) + (stats.gryv_scents_decants || 0),
        sovereign_scents: (stats.sovereign_scents_bottles || 0) + (stats.sovereign_scents_decants || 0),
        aromatic_rabbit: (stats.aromatic_rabbit_bottles || 0) + (stats.aromatic_rabbit_decants || 0),
        bluewings: (stats.bluewings_bottles || 0) + (stats.bluewings_decants || 0),
        whiffculture: (stats.whiffculture_bottles || 0) + (stats.whiffculture_decants || 0),
        aar_fragrances: fragrances.filter(f => (f.community_sellers || []).some(s => s.seller_id === 'aar_fragrances') || (f.community_decants || []).some(d => d.seller_id === 'aar_fragrances')).length,
        scentverse: (stats.scentverse_bottles || 0) + (stats.scentverse_decants || 0),
        iram_perfume: stats.iram_perfume_decants || 0
      },
      updated_at: new Date().toISOString()
    }], { onConflict: 'id' });
    if (syncMetaErr) {
      console.warn("  Warning: Supabase sync_metadata update error:", syncMetaErr.message);
    } else {
      console.log("  ✓ Successfully updated sync_metadata in Supabase!");
    }
  } catch (metaErr) {
    console.warn("  Warning: Supabase sync_metadata failed:", metaErr.message);
  }
}

  // Save detailed per-run price-drop & stock audit logs
  try {
    const logsDir = path.join(__dirname, "../data/refresh_logs");
    if (!fs.existsSync(logsDir)) fs.mkdirSync(logsDir, { recursive: true });
    refreshEvents.overall_price_drops.sort((a, b) => (b.drop_percentage || 0) - (a.drop_percentage || 0));
    refreshEvents.per_seller_price_drops.sort((a, b) => (b.change_percentage || 0) - (a.change_percentage || 0));
    refreshEvents.new_arrivals = activeNewArrivals.map(n => ({
      id: n.id, brand: n.brand, name: n.name, price: n.community_price, size: n.community_bottle_size, seller: n.lowest_seller
    }));
    const tsSlug = new Date().toISOString().replace(/[:.]/g, "-");
    const runLogPath = path.join(logsDir, `refresh_${tsSlug}.json`);
    const latestLogPath = path.join(logsDir, "latest_refresh_log.json");
    const logPayload = {
      ...refreshEvents,
      summary: {
        catalog_total: fragrances.length,
        in_stock_bottles: inStockBottlesCount,
        overall_price_drops: refreshEvents.overall_price_drops.length,
        per_seller_price_drops: refreshEvents.per_seller_price_drops.length,
        per_seller_price_increases: refreshEvents.per_seller_price_increases.length,
        active_testers: refreshEvents.active_testers.length,
        back_in_stock: refreshEvents.back_in_stock.length,
        went_out_of_stock: refreshEvents.went_out_of_stock.length,
        new_arrivals: refreshEvents.new_arrivals.length,
      },
    };
    fs.writeFileSync(runLogPath, JSON.stringify(logPayload, null, 2), "utf-8");
    fs.writeFileSync(latestLogPath, JSON.stringify(logPayload, null, 2), "utf-8");
    console.log(`  ✓ Saved detailed refresh & price-drop log -> data/refresh_logs/refresh_${tsSlug}.json`);
  } catch (logErr) {
    console.warn("  Warning: failed to write refresh log:", logErr.message);
  }

  console.log("\n=========================================================");
  console.log("✅ MASTER REFRESH COMPLETE!");
  console.log(`• Total catalog: ${fragrances.length} fragrances`);
  console.log(`• In-stock full bottles: ${inStockBottlesCount} (Active Tester listings: ${refreshEvents.active_testers.length})`);
  console.log(`• Fragrances with verified decants: ${decantsAvailableCount}`);
  console.log(`• Fragrances with BOTH bottles & decants: ${dualAvailableCount}`);
  console.log("• Seller Breakdown:");
  console.log(`  - Second Theory: ${stats.second_theory} bottles`);
  console.log(`  - FragFever: ${stats.fragfever} bottles`);
  console.log(`  - Apex Aroma: ${stats.apex_aroma} bottles & ${stats.apex_aroma_decants} decants`);
  console.log(`  - Enigma Perfumes: ${stats.enigma_perfumes} bottles & ${stats.enigma_perfumes_decants} decants`);
  console.log(`  - Sovereign Scents: ${stats.sovereign_scents_bottles} bottles & ${stats.sovereign_scents_decants} decants`);
  console.log(`  - Aromatic Rabbit: ${stats.aromatic_rabbit_bottles} bottles & ${stats.aromatic_rabbit_decants} decants`);
  console.log(`  - Blue Wings: ${stats.bluewings_bottles} bottles & ${stats.bluewings_decants} decants`);
  console.log(`  - Whiff Culture: ${stats.whiffculture_bottles} bottles & ${stats.whiffculture_decants} decants`);
  console.log(`  - ScentVerse: ${stats.scentverse_bottles} bottles & ${stats.scentverse_decants} decants`);
  console.log(`  - IRAM Perfume: ${stats.iram_perfume_decants} decants`);
  console.log("---------------------------------------------------------");
  console.log(`📉 PRICE DROP & CHANGE AUDIT:`);
  console.log(`  • Active Overall Best Drops (48h): ${refreshEvents.overall_price_drops.length}`);
  console.log(`  • Per-Seller Bottle/Tester Drops this run: ${refreshEvents.per_seller_price_drops.length}`);
  refreshEvents.per_seller_price_drops.slice(0, 20).forEach(d => {
    const tag = d.is_tester ? " [TESTER]" : "";
    console.log(`    ↓ [${d.seller_name}] ${d.brand} — ${d.name} (${d.size}${tag}): ₹${d.old_price} → ₹${d.new_price} (-${d.change_percentage}%)`);
  });
  console.log(`  • Per-Seller Price Increases this run: ${refreshEvents.per_seller_price_increases.length}`);
  refreshEvents.per_seller_price_increases.slice(0, 10).forEach(u => {
    console.log(`    ↑ [${u.seller_name}] ${u.brand} — ${u.name} (${u.size}): ₹${u.old_price} → ₹${u.new_price} (+${u.change_percentage}%)`);
  });
  console.log(`  • Back in stock: ${refreshEvents.back_in_stock.length} | Went OOS: ${refreshEvents.went_out_of_stock.length}`);
  console.log("=========================================================");

  if (newlyEnrichedList.length > 0) {
    console.log(`\n✨ NEWLY ENRICHED PERFUMES THIS RUN (${newlyEnrichedList.length}):`);
    newlyEnrichedList.forEach((p, idx) => {
      console.log(`  ${idx + 1}. [${p.brand}] ${p.name}`);
      console.log(`     ↳ Luxury Match: ${p.dna_inspiration} (${p.similarity_percentage || 94}%)`);
      console.log(`     ↳ Top Notes: ${(p.notes?.top || []).join(', ')}`);
      console.log(`     ↳ Middle Notes: ${(p.notes?.middle || []).join(', ')}`);
      console.log(`     ↳ Base Notes: ${(p.notes?.base || []).join(', ')}`);
      console.log(`     ↳ Price: ₹${p.community_price} (${p.community_bottle_size}) by ${p.lowest_seller}`);
    });
  }
}

runMasterRefresh().catch(err => {
  console.error("\n❌ Master Refresh Pipeline encountered an unhandled error:", err);
  process.exit(1);
});
