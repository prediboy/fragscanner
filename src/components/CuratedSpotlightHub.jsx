import React, { useMemo } from 'react';
import { TrendingDown, Sparkles, ArrowRight, FlaskConical, Flame, Star } from 'lucide-react';
import PowerFragranceCard from './PowerFragranceCard';

export default function CuratedSpotlightHub({
  catalog = [],
  decants: customDecants = [],
  priceDrops = [],
  newArrivals: customNewArrivals = [],
  preferred: customPreferred = [],
  dailyDiscovery = null,
  totalDecantsCount = 1783,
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
  // 1. Most Popular Decants (rendered when isDecantMode is active)
  const mostPopularDecants = useMemo(() => {
    if (customDecants && customDecants.length > 0) {
      return customDecants.slice(0, 12);
    }
    return (catalog || [])
      .filter(f => f.has_decants && Array.isArray(f.community_decants) && f.community_decants.length > 0)
      .sort((a, b) => {
        const sellersA = (a.community_decants || []).length;
        const sellersB = (b.community_decants || []).length;
        if (sellersB !== sellersA) return sellersB - sellersA;
        return (a.lowest_decant_price || 9999) - (b.lowest_decant_price || 9999);
      })
      .slice(0, 12);
  }, [catalog, customDecants]);

  // 2. Top Verified Price Drops on Full Bottles (sorted by highest percentage drop)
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
        .filter(f => Number(f.community_price) > 0)
        .sort((a, b) => getDropPercentage(b) - getDropPercentage(a))
        .slice(0, 6);
    }
    return (catalog || [])
      .filter(f => f.is_price_drop && Number(f.community_price) > 0)
      .sort((a, b) => getDropPercentage(b) - getDropPercentage(a))
      .slice(0, 6);
  }, [catalog, priceDrops]);

  // 3. New Community Arrivals on Full Bottles (strictly sorted by latest arrival timestamp)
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

  // 4. Most Popular Full Bottles
  const mostPopularBottles = useMemo(() => {
    if (customPreferred && customPreferred.length > 0) {
      return customPreferred.slice(0, 6);
    }
    return (catalog || [])
      .filter(f => f.in_seller_stock && Number(f.community_price) > 0)
      .sort((a, b) => (Number(b.rating_value) || 0) - (Number(a.rating_value) || 0))
      .slice(0, 6);
  }, [catalog, customPreferred]);

  return (
    <div className="space-y-8 animate-in fade-in duration-200 w-full max-w-full min-w-0">

      {/* SCENT DISCOVERY OF THE DAY */}
      {dailyDiscovery?.fragrance && (
        <section className="rounded-2xl border border-amber-300/70 dark:border-amber-700/40 bg-gradient-to-br from-amber-50/90 via-white to-orange-50/50 dark:from-amber-950/25 dark:via-[#12141C] dark:to-[#12141C] p-3.5 sm:p-4 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              {dailyDiscovery.fragrance.image_url && (
                <img
                  src={dailyDiscovery.fragrance.image_url}
                  alt={dailyDiscovery.fragrance.name}
                  className="w-14 h-16 sm:w-16 sm:h-20 object-contain rounded-xl bg-white p-1 border border-amber-200/70 dark:border-zinc-800 shrink-0"
                />
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider font-bold px-2 py-0.5 rounded-full bg-amber-500 text-white">
                    <Sparkles className="w-3 h-3" />
                    Scent Discovery of the Day
                  </span>
                  {dailyDiscovery.fragrance.rating_value && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono font-bold text-amber-700 dark:text-amber-400">
                      <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                      {Number(dailyDiscovery.fragrance.rating_value).toFixed(2)}
                    </span>
                  )}
                </div>
                <div className="font-heading font-bold text-sm sm:text-base text-slate-900 dark:text-white truncate">
                  {dailyDiscovery.fragrance.name}
                  {dailyDiscovery.fragrance.brand && (
                    <span className="text-xs font-normal text-slate-500 dark:text-zinc-400 ml-1.5">
                      by {dailyDiscovery.fragrance.brand}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-700 dark:text-zinc-300 leading-relaxed">
                  “{dailyDiscovery.pitch}”
                  {dailyDiscovery.sellerName && (
                    <span className="text-[11px] font-mono text-amber-700 dark:text-amber-400 ml-1.5 font-semibold">
                      — {dailyDiscovery.sellerName}
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-amber-200/60 dark:border-zinc-800">
              {Number(dailyDiscovery.fragrance.community_price) > 0 && (
                <div className="text-left sm:text-right">
                  <div className="text-[10px] font-mono text-slate-500 dark:text-zinc-400">Best Price</div>
                  <div className="text-base font-mono font-bold text-emerald-700 dark:text-emerald-400">
                    ₹{Number(dailyDiscovery.fragrance.community_price).toLocaleString()}
                  </div>
                </div>
              )}
              <button
                onClick={() => onSelectFragrance && onSelectFragrance(dailyDiscovery.fragrance)}
                className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-amber-500 dark:hover:bg-amber-600 text-white dark:text-slate-950 text-xs font-mono font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>Explore Gem</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>
      )}
      
      {/* CASE 1: ONLY DECANT IS SELECTED -> MOST POPULAR DECANTS */}
      {isDecantMode ? (
        mostPopularDecants.length > 0 && (
          <section className="space-y-3.5 w-full max-w-full min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800/60 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0 mt-0.5">
                  <Flame className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-heading font-bold text-base text-slate-900 dark:text-zinc-100">
                      Most Popular
                    </h3>
                    <span className="text-xs font-mono font-semibold text-sky-700 dark:text-sky-300 bg-sky-500/10 px-2 py-0.5 rounded-full border border-sky-500/20">
                      Trending Decants
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Most requested decants trending across verified community sellers (8ml & 10ml sweet-spot)
                  </p>
                </div>
              </div>

              <button
                onClick={() => onApplyFilter({ formats: ['decant'], dealsOnly: null })}
                className="text-xs font-mono font-medium text-sky-700 hover:text-sky-900 dark:text-sky-300 dark:hover:text-sky-100 hover:underline flex items-center gap-1 cursor-pointer self-start sm:self-auto"
              >
                <span>View all {totalDecantsCount} decants</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 w-full max-w-full min-w-0">
              {mostPopularDecants.map(f => (
                <PowerFragranceCard
                  key={`popular-decant-${f.id}`}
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
        )
      ) : (
        /* CASE 2: FULL BOTTLE IS SELECTED -> PRICE DROP, NEW ARRIVALS, MOST POPULAR */
        <>
          {/* SHELF 1: PRICE DROP */}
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
                      Full bottles discounted by community sellers compared to previous price sheets
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => onApplyFilter({ dealsOnly: 'drops', formats: ['retail', 'tester'] })}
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
                    selectedFormats={['retail', 'tester']}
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

          {/* SHELF 2: NEW ARRIVALS */}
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
                      Fresh bottle stock discovered across community sellers within the last 4 days
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => onApplyFilter({ dealsOnly: 'new', formats: ['retail', 'tester'] })}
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
                    selectedFormats={['retail', 'tester']}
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

          {/* SHELF 3: MOST POPULAR */}
          {mostPopularBottles.length > 0 && (
            <section className="space-y-3.5 pt-2 border-t border-slate-200 dark:border-[#232738] w-full max-w-full min-w-0">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-[#181B26] border border-slate-200 dark:border-[#262B3D] flex items-center justify-center text-orange-500 shrink-0 mt-0.5">
                    <Flame className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-heading font-bold text-base text-slate-900 dark:text-zinc-100">
                        Most Popular
                      </h3>
                      <span className="text-xs font-mono font-semibold text-orange-700 dark:text-orange-400 bg-orange-500/10 px-2 py-0.5 rounded-full border border-orange-500/20">
                        Trending This Week
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                      Most preferred full bottles with verified pan-India community pricing
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => onApplyFilter({ dealsOnly: 'preferred', formats: ['retail', 'tester'] })}
                  className="text-xs font-mono font-medium text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:underline flex items-center gap-1 cursor-pointer self-start sm:self-auto"
                >
                  <span>View all trending bottles</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {mostPopularBottles.map(f => (
                  <PowerFragranceCard
                    key={`popular-${f.id}`}
                    fragrance={f}
                    selectedFormats={['retail', 'tester']}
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
        </>
      )}

      {/* BOTTOM ACTION: EXPLICIT BROWSE ALL */}
      <div className="pt-6 border-t border-slate-200 dark:border-slate-800 text-center space-y-2">
        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
          Ready to explore all {isDecantMode ? totalDecantsCount : catalogCount} in-stock fragrances across {sellers.length || 11} sellers?
        </p>
        <button
          onClick={onShowAll}
          className="px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-mono text-xs font-bold hover:bg-slate-800 dark:hover:bg-white transition-all shadow-sm cursor-pointer"
        >
          View Full Verified {isDecantMode ? 'Decants' : 'Bottles'} Catalog ({isDecantMode ? totalDecantsCount : catalogCount}) →
        </button>
      </div>

    </div>
  );
}
