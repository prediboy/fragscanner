import React, { useMemo } from 'react';
import { TrendingDown, Sparkles, ArrowRight, FlaskConical } from 'lucide-react';
import PowerFragranceCard from './PowerFragranceCard';

export default function CuratedSpotlightHub({
  catalog = [],
  decants: customDecants = [],
  priceDrops = [],
  newArrivals: customNewArrivals = [],
  totalDecantsCount = 808,
  totalDropsCount,
  totalNewArrivalsCount,
  onSelectFragrance,
  onApplyFilter,
  expandedCardId,
  onToggleExpand,
  sellers = [],
  onShowAll,
  catalogCount = 965,
  selectedFormats = ['retail'],
  selectedDecantSizes = [],
  isDecantMode = false,
  onAddToCart
}) {
  // 1. Show Decants Only (Top curated decants with verified community sellers)
  const topDecants = useMemo(() => {
    if (customDecants && customDecants.length > 0) {
      return customDecants.slice(0, 6);
    }
    return (catalog || [])
      .filter(f => f.has_decants && Array.isArray(f.community_decants) && f.community_decants.length > 0)
      .sort((a, b) => {
        const sellersA = (a.community_decants || []).length;
        const sellersB = (b.community_decants || []).length;
        if (sellersB !== sellersA) return sellersB - sellersA;
        return (a.lowest_decant_price || 9999) - (b.lowest_decant_price || 9999);
      })
      .slice(0, 6);
  }, [catalog, customDecants]);

  // 2. Top Verified Price Drops (sorted by highest percentage drop)
  const topPriceDrops = useMemo(() => {
    const getDropPercentage = (item) => {
      if (item.previous_price && item.community_price && Number(item.previous_price) > 0) {
        return ((Number(item.previous_price) - Number(item.community_price)) / Number(item.previous_price)) * 100;
      }
      if (typeof item.price_change_percentage === 'number' && !isNaN(item.price_change_percentage)) {
        return item.price_change_percentage;
      }
      return 0;
    };

    const isTester = (item) => {
      const best = (item.community_sellers || [])[0];
      return Boolean(item.is_tester || best?.is_tester || (best?.size && /tester/i.test(best.size)));
    };

    if (priceDrops && priceDrops.length > 0) {
      return [...priceDrops]
        .filter(f => Number(f.community_price) > 0 && !isTester(f))
        .sort((a, b) => getDropPercentage(b) - getDropPercentage(a))
        .slice(0, 6);
    }
    return (catalog || [])
      .filter(f => f.is_price_drop && Number(f.community_price) > 0 && !isTester(f))
      .sort((a, b) => getDropPercentage(b) - getDropPercentage(a))
      .slice(0, 6);
  }, [catalog, priceDrops]);

  // 3. New Community Arrivals (strictly sorted by latest arrival timestamp)
  const newArrivals = useMemo(() => {
    const getArrivalTimestamp = (item) => {
      if (item.new_arrival_date) {
        const timeStr = item.new_arrival_time || '00:00:00';
        return new Date(`${item.new_arrival_date}T${timeStr}Z`).getTime();
      }
      if (item.discovered_at) return new Date(item.discovered_at).getTime();
      if (item.price_updated_at) return new Date(item.price_updated_at).getTime();
      return 0;
    };

    if (customNewArrivals && customNewArrivals.length > 0) {
      return [...customNewArrivals]
        .filter(f => Number(f.community_price) > 0)
        .sort((a, b) => getArrivalTimestamp(b) - getArrivalTimestamp(a))
        .slice(0, 6);
    }
    return (catalog || [])
      .filter(f => f.is_new_arrival && Number(f.community_price) > 0)
      .sort((a, b) => getArrivalTimestamp(b) - getArrivalTimestamp(a))
      .slice(0, 6);
  }, [catalog, customNewArrivals]);

  return (
    <div className="space-y-8 animate-in fade-in duration-200 w-full max-w-full min-w-0">
      
      {/* SHELF 1: SHOW DECANTS ONLY */}
      {topDecants.length > 0 && (
        <section className="space-y-3.5 w-full max-w-full min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-purple-50 dark:bg-purple-950/50 border border-purple-200 dark:border-purple-800/60 flex items-center justify-center text-purple-600 dark:text-purple-400 shrink-0 mt-0.5">
                <FlaskConical className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-heading font-bold text-base text-slate-900 dark:text-zinc-100">
                    Show Decants Only
                  </h3>
                  <span className="text-xs font-mono font-semibold text-purple-700 dark:text-purple-300 bg-purple-500/10 px-2 py-0.5 rounded-full border border-purple-500/20">
                    Decant Discoveries
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Trending community decants curated with direct seller rates & sizes
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap self-start sm:self-auto">
              <span className="text-[11px] font-mono text-slate-400 mr-1 hidden md:inline">Quick size:</span>
              {['2ml', '5ml', '8ml', '10ml', '30ml'].map(sz => (
                <button
                  key={sz}
                  onClick={() => onApplyFilter({ formats: ['decant'], decantSizes: [sz], dealsOnly: null })}
                  className="px-2 py-0.5 rounded-lg text-[11px] font-mono bg-purple-500/10 hover:bg-purple-500/20 text-purple-700 dark:text-purple-300 border border-purple-500/20 transition-all cursor-pointer"
                >
                  {sz}
                </button>
              ))}
              <button
                onClick={() => onApplyFilter({ formats: ['decant'], dealsOnly: null })}
                className="text-xs font-mono font-medium text-purple-700 hover:text-purple-900 dark:text-purple-300 dark:hover:text-purple-100 hover:underline flex items-center gap-1 cursor-pointer ml-1"
              >
                <span>View all {totalDecantsCount} decants</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 w-full max-w-full min-w-0">
            {topDecants.map(f => (
              <PowerFragranceCard
                key={`decant-${f.id}`}
                fragrance={f}
                selectedFormats={['decant']}
                selectedDecantSizes={selectedDecantSizes}
                onSelect={onSelectFragrance}
                onAddToCart={onAddToCart}
                isExpanded={expandedCardId === f.id}
                onToggleExpand={onToggleExpand}
                selectedSeller="all"
              />
            ))}
          </div>
        </section>
      )}

      {/* SHELF 2: TODAY'S VERIFIED ARBITRAGE PRICE DROPS */}
      {topPriceDrops.length > 0 && (
        <section className="space-y-3.5 w-full max-w-full min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-[#181B26] border border-slate-200 dark:border-[#262B3D] flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5">
                <TrendingDown className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-heading font-bold text-base text-slate-900 dark:text-zinc-100">
                    Price Drop
                  </h3>
                  <span className="text-xs font-mono font-semibold text-emerald-700 dark:text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-full border border-emerald-500/20">
                    Verified Drops
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {isDecantMode ? 'Decants discounted by community sellers compared to baseline rates' : 'Bottles discounted by community sellers compared to previous price sheets'}
                </p>
              </div>
            </div>

            <button
              onClick={() => onApplyFilter({ dealsOnly: 'drops', formats: isDecantMode ? ['decant'] : ['retail'] })}
              className="text-xs font-mono font-medium text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:underline flex items-center gap-1 cursor-pointer self-start sm:self-auto"
            >
              <span>View all {totalDropsCount ?? (priceDrops.length || topPriceDrops.length)} drops</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 w-full max-w-full min-w-0">
            {topPriceDrops.map(f => (
              <PowerFragranceCard
                key={`drop-${f.id}`}
                fragrance={f}
                selectedFormats={isDecantMode ? ['decant'] : ['retail']}
                selectedDecantSizes={selectedDecantSizes}
                onSelect={onSelectFragrance}
                onAddToCart={onAddToCart}
                isExpanded={expandedCardId === f.id}
                onToggleExpand={onToggleExpand}
                selectedSeller="all"
              />
            ))}
          </div>
        </section>
      )}

      {/* SHELF 3: FRESH COMMUNITY ARRIVALS */}
      {newArrivals.length > 0 && (
        <section className="space-y-3.5 pt-2 border-t border-slate-200 dark:border-[#232738] w-full max-w-full min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-[#181B26] border border-slate-200 dark:border-[#262B3D] flex items-center justify-center text-amber-500 shrink-0 mt-0.5">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-heading font-bold text-base text-slate-900 dark:text-zinc-100">
                    New Arrivals
                  </h3>
                  <span className="text-xs font-mono font-semibold text-slate-700 dark:text-zinc-300 bg-slate-100 dark:bg-[#181B26] px-2 py-0.5 rounded-full border border-slate-200 dark:border-[#262B3D]">
                    Recently Added
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  {isDecantMode ? 'Fresh decants discovered across verified community decanters' : 'Fresh listings scraped from verified seller catalogs'}
                </p>
              </div>
            </div>

            <button
              onClick={() => onApplyFilter({ dealsOnly: 'new', formats: isDecantMode ? ['decant'] : ['retail'] })}
              className="text-xs font-mono font-medium text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:underline flex items-center gap-1 cursor-pointer self-start sm:self-auto"
            >
              <span>View all {totalNewArrivalsCount ?? (customNewArrivals.length || newArrivals.length)} arrivals</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {newArrivals.map(f => (
              <PowerFragranceCard
                key={`new-${f.id}`}
                fragrance={f}
                selectedFormats={isDecantMode ? ['decant'] : ['retail']}
                selectedDecantSizes={selectedDecantSizes}
                onSelect={onSelectFragrance}
                onAddToCart={onAddToCart}
                isExpanded={expandedCardId === f.id}
                onToggleExpand={onToggleExpand}
                selectedSeller="all"
              />
            ))}
          </div>
        </section>
      )}

      {/* BOTTOM ACTION: EXPLICIT BROWSE ALL */}
      <div className="pt-6 border-t border-slate-200 dark:border-slate-800 text-center space-y-2">
        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
          Ready to explore all {catalogCount} in-stock fragrances across {sellers.length || 11} sellers?
        </p>
        <button
          onClick={onShowAll}
          className="px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-mono text-xs font-bold hover:bg-slate-800 dark:hover:bg-white transition-all shadow-sm cursor-pointer"
        >
          View Full Verified Catalog ({catalogCount}) →
        </button>
      </div>

    </div>
  );
}
