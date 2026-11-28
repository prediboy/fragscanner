/**
 * scrape_iram_perfume.cjs
 * 
 * Direct scraper for IRAM Perfume (https://iramperfume.in)
 * Ingests 263 perfumes across 43 brands (1,450+ active decant options).
 */

const IRAM_META = {
  id: "iram_perfume",
  seller_name: "IRAM Perfume",
  type: "decant",
  url: "https://iramperfume.in",
  whatsapp: "9355533509",
  whatsapp_group: "https://chat.whatsapp.com/JSWEIoCsFd96wzlRAeaewe",
  shipping: "Free Pan-India Delivery on orders above ₹999 (2+ decants) | ₹100 Flat",
  dispatch: "24-48 hrs",
  decant_sizes: ["3ml", "5ml", "7.5ml", "10ml", "20ml", "30ml"]
};

async function scrapeIramPerfume() {
  const res = await fetch("https://iramperfume.in/", {
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch iramperfume.in: HTTP ${res.status}`);
  }

  const html = await res.text();
  const match = html.match(/window\.__PRODUCTS\s*=\s*(\[[\s\S]*?\]);/);
  if (!match) {
    throw new Error("Could not find window.__PRODUCTS in iramperfume.in HTML");
  }

  const products = JSON.parse(match[1]);
  const decants = [];

  for (const p of products) {
    // If completely sold out, skip
    if (p.status === "soldout") continue;

    const brand = (p.brand || "").trim();
    const rawName = (p.name || "").trim();
    if (!brand || !rawName) continue;

    // Clean name: extract primary and alternate if in parentheses
    let cleanName = rawName;
    let altName = "";
    const parenMatch = rawName.match(/^(.*?)\s*\((.*?)\)$/);
    if (parenMatch) {
      cleanName = parenMatch[1].trim();
      altName = parenMatch[2].trim();
    }

    const sizes = {};
    const pricesList = [];

    if (p.prices && typeof p.prices === "object") {
      for (const [sz, priceVal] of Object.entries(p.prices)) {
        // Check if size is marked as struck out (OOS)
        const isStruck = p.statusPerSize && p.statusPerSize[sz] === "struck";
        if (isStruck) continue;

        const priceNum = parseInt(priceVal, 10);
        if (priceNum >= 40 && priceNum <= 20000) {
          const szLabel = `${sz}ml`;
          sizes[szLabel] = priceNum;
          pricesList.push(priceNum);
        }
      }
    }

    if (pricesList.length === 0) continue;

    let fragranticaUrl = null;
    if (p.links) {
      const fMatch = p.links.match(/href=['"](https:\/\/www\.fragrantica\.com\/perfume\/[^'"]+)['"]/);
      if (fMatch) fragranticaUrl = fMatch[1];
    }

    decants.push({
      rawBrand: brand,
      rawName: rawName,
      brand,
      name: cleanName,
      altName,
      inspired: p.inspired || "",
      fragranticaUrl,
      sizes,
      lowestPrice: Math.min(...pricesList)
    });
  }

  return {
    meta: IRAM_META,
    decants,
    stats: {
      totalListed: products.length,
      activeDecantPerfumes: decants.length,
      totalActiveSizes: decants.reduce((sum, d) => sum + Object.keys(d.sizes).length, 0)
    }
  };
}

module.exports = {
  IRAM_META,
  scrapeIramPerfume
};
