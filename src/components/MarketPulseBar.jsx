import React from 'react';
import { Search, X, TrendingDown, Sparkles, FlaskConical } from 'lucide-react';

export default function MarketPulseBar({
  searchQuery,
  setSearchQuery,
  filterState,
  setFilterState,
  onResetFilters,
  totalMatching,
  quickFilterTab,
  setQuickFilterTab,
  counts = {},
  isCuratedActive = false,
  onShowAll
}) {
  const {
    formats = [],
    decantSizes = [],
    maxBudget = 15000,
    selectedSeller = 'all',
    selectedBrand = 'all',
    dealsOnly = null,
    selectedDna = null,
    selectedVibe = null,
    sortBy = 'price_asc'
  } = filterState;

  const isDecantMode = formats.length === 1 && formats.includes('decant');

  // Active filter chips (When search is active, it runs globally across the catalog)
  const activeChips = [];
  const hasSearch = Boolean(searchQuery && searchQuery.trim().length > 0);

  if (hasSearch) {
    activeChips.push({
      id: 'search-query',
      label: `"${searchQuery.trim()}" (Search)`,
      onRemove: () => setSearchQuery('')
    });
  } else {
    if (formats.length > 0 && formats.length < 4) {
      formats.forEach(f => {
        const label = f === 'retail' ? 'Full Bottle' : f === 'tester' ? 'Tester Unit' : f === 'partial' ? 'Partial Bottle' : 'Decants Ready';
        activeChips.push({
          id: `fmt-${f}`,
          label,
          onRemove: () => setFilterState(p => {
            const next = p.formats.filter(x => x !== f);
            return { ...p, formats: next.length > 0 ? next : ['retail', 'tester', 'partial', 'decant'] };
          })
        });
      });
    }
    if (maxBudget < 15000) {
      activeChips.push({
        id: 'budget',
        label: `< ₹${maxBudget.toLocaleString()}`,
        onRemove: () => setFilterState(p => ({ ...p, maxBudget: 15000 }))
      });
    }
    if (selectedSeller !== 'all') {
      activeChips.push({
        id: 'seller',
        label: `Seller: ${selectedSeller}`,
        onRemove: () => setFilterState(p => ({ ...p, selectedSeller: 'all' }))
      });
    }
    if (selectedBrand && selectedBrand !== 'all') {
      activeChips.push({
        id: 'brand',
        label: `Brand: ${selectedBrand}`,
        onRemove: () => setFilterState(p => ({ ...p, selectedBrand: 'all' }))
      });
    }
    if (dealsOnly) {
      activeChips.push({
        id: 'deals',
        label: dealsOnly === 'drops' ? 'Price Drops' : (dealsOnly === 'preferred' ? 'Most Preferred' : 'New Arrivals'),
        onRemove: () => setFilterState(p => ({ ...p, dealsOnly: null }))
      });
    }
    if (selectedDna) {
      activeChips.push({
        id: 'dna',
        label: `Clones: ${selectedDna}`,
        onRemove: () => setFilterState(p => ({ ...p, selectedDna: null }))
      });
    }
    if (selectedVibe) {
      activeChips.push({
        id: 'vibe',
        label: `Vibe: ${selectedVibe}`,
        onRemove: () => setFilterState(p => ({ ...p, selectedVibe: null }))
      });
    }
    if (decantSizes && decantSizes.length > 0) {
      activeChips.push({
        id: 'decant-sizes',
        label: `Sizes: ${decantSizes.join(', ')}`,
        onRemove: () => setFilterState(p => ({ ...p, decantSizes: [] }))
      });
    }
  }

  return (
    <div className="space-y-3 mb-6 w-full max-w-full min-w-0">
      
      {/* Top Search Bar */}
      <div className="bg-white dark:bg-[#12141C] rounded-2xl p-3 sm:p-3.5 border border-slate-200/90 dark:border-[#232738] shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3 w-full max-w-full min-w-0">
        
        {/* Fast Universal Search Input */}
        <div className="relative w-full sm:max-w-md">
          <Search className="w-4 h-4 text-slate-400 dark:text-zinc-500 absolute left-3.5 top-3" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search Hawas, Khamrah, Aventus, Sauvage, notes..."
            className="w-full pl-10 pr-9 py-2 bg-slate-50 dark:bg-[#0B0D13] rounded-xl border border-slate-200 dark:border-[#262B3D] text-sm text-slate-900 dark:text-zinc-100 placeholder-slate-400 dark:placeholder-zinc-500 focus:outline-none focus:border-slate-400 dark:focus:border-zinc-500 transition-colors font-medium"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Right Match Count Status */}
        <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto text-xs font-mono">
          <div className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 whitespace-nowrap">
            {isCuratedActive ? (
              <span className="font-semibold text-slate-700 dark:text-zinc-300">
                {isDecantMode ? 'Curated Decants' : 'Full Bottles & Testers'}
              </span>
            ) : (
              <><strong className="text-slate-900 dark:text-zinc-100 font-bold">{totalMatching}</strong> in-stock</>
            )}
          </div>
        </div>

      </div>

      {/* Unified Minimal Segmented Filter Bar: 2-row responsive on mobile, single-row Pattern 1 on sm+ */}
      <div className="bg-slate-100 dark:bg-[#12141C] p-1.5 sm:p-1 rounded-2xl border border-slate-200/80 dark:border-[#232738] flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-1 sm:overflow-x-auto hide-scrollbar text-xs font-mono shadow-2xs w-full max-w-full">
        
        {/* Segmented Format Switch: 50/50 grid on mobile, inline on sm+ */}
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-1 w-full sm:w-auto shrink-0">
          {/* 1. Show Full Bottles and Testers (DEFAULT SELECTED) */}
          <button
            onClick={() => {
              if (isDecantMode) {
                setSearchQuery('');
                setFilterState(prev => ({
                  ...prev,
                  formats: ['retail', 'tester'],
                  decantSizes: [],
                  dealsOnly: null,
                  selectedSeller: 'all',
                  selectedBrand: 'all',
                  maxBudget: 15000,
                  selectedDna: null,
                  selectedVibe: null
                }));
                setQuickFilterTab('all');
              } else {
                onResetFilters();
              }
            }}
            className={`px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-xl whitespace-nowrap transition-all shrink-0 flex items-center justify-center gap-1.5 font-medium cursor-pointer ${
              isCuratedActive && !isDecantMode
                ? 'bg-emerald-700 text-white font-bold shadow-2xs'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 hover:bg-slate-200/50 dark:hover:bg-[#181B26]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 opacity-90 shrink-0" />
            <span className="sm:hidden">Bottles & Testers</span>
            <span className="hidden sm:inline">Show Full Bottles and Testers</span>
          </button>

          {/* 2. Show Decants Only (MODE SWITCH) */}
          <button
            onClick={() => {
              if (isDecantMode) {
                setFilterState(prev => ({
                  ...prev,
                  formats: ['retail', 'tester'],
                  decantSizes: [],
                  dealsOnly: null
                }));
                setQuickFilterTab('all');
              } else {
                setFilterState(prev => ({
                  ...prev,
                  formats: ['decant'],
                  decantSizes: ['8ml', '10ml'],
                  dealsOnly: null
                }));
                setQuickFilterTab('decants');
              }
            }}
            className={`px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-xl whitespace-nowrap transition-all shrink-0 flex items-center justify-center gap-1.5 font-medium cursor-pointer ${
              isDecantMode
                ? 'bg-sky-700 text-white font-bold shadow-2xs'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 hover:bg-slate-200/50 dark:hover:bg-[#181B26]'
            }`}
            title={isDecantMode ? 'Decants mode is ON. Click to switch to Full Bottles' : 'Click to switch to Decants mode'}
          >
            <FlaskConical className="w-3.5 h-3.5 shrink-0" />
            <span>Decants ({counts.decants || 1783})</span>
            {isDecantMode && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 ml-0.5 animate-pulse" />
            )}
          </button>
        </div>

        <span className="hidden sm:inline-block h-5 w-px bg-slate-200 dark:bg-[#262B3D] mx-0.5 shrink-0" />

        {/* Thin Filter Strip: All | Price Drop | New Arrivals */}
        <div className="flex items-center gap-1.5 sm:gap-1 flex-wrap sm:flex-nowrap w-full sm:w-auto pt-1 sm:pt-0 border-t sm:border-t-0 border-slate-200/70 dark:border-[#232738]">
          <button
            onClick={() => {
              setQuickFilterTab(isDecantMode ? 'decants' : 'all');
              setFilterState(prev => ({ ...prev, dealsOnly: null }));
            }}
            className={`px-3 py-1.5 rounded-full whitespace-nowrap transition-all shrink-0 text-xs font-medium cursor-pointer ${
              !dealsOnly
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950 font-bold shadow-2xs'
                : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 border border-slate-200 dark:border-[#262B3D]'
            }`}
          >
            All
          </button>

          {/* 3. Price Drop (Context-Aware: Bottles or 8/10ml Decants /ml) */}
          <button
            onClick={() => {
              if (dealsOnly === 'drops') {
                setQuickFilterTab('all');
                setFilterState(prev => ({ ...prev, dealsOnly: null }));
              } else {
                setQuickFilterTab('drops');
                setFilterState(prev => ({ ...prev, dealsOnly: 'drops' }));
              }
            }}
            className={`px-3 py-1.5 rounded-full whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 text-xs font-medium cursor-pointer border ${
              dealsOnly === 'drops'
                ? 'bg-emerald-600 text-white border-emerald-600 font-bold shadow-2xs'
                : 'border-slate-200 dark:border-[#262B3D] text-emerald-600 dark:text-emerald-400 hover:border-emerald-500'
            }`}
            title={dealsOnly === 'drops' ? 'Click to clear price drop filter' : 'Filter by verified price drops'}
          >
            <TrendingDown className="w-3.5 h-3.5" />
            <span>{isDecantMode ? 'Decant Drops (/ml)' : `Price Drop (${counts.drops ?? 0})`}</span>
          </button>

          {/* 4. New Arrivals (Context-Aware: Bottles or Decants) */}
          <button
            onClick={() => {
              if (dealsOnly === 'new') {
                setQuickFilterTab('all');
                setFilterState(prev => ({ ...prev, dealsOnly: null }));
              } else {
                setQuickFilterTab('new');
                setFilterState(prev => ({ ...prev, dealsOnly: 'new' }));
              }
            }}
            className={`px-3 py-1.5 rounded-full whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 text-xs font-medium cursor-pointer border ${
              dealsOnly === 'new'
                ? 'bg-amber-500 text-white border-amber-500 font-bold shadow-2xs'
                : 'border-slate-200 dark:border-[#262B3D] text-amber-600 dark:text-amber-400 hover:border-amber-500'
            }`}
            title={dealsOnly === 'new' ? 'Click to clear new arrivals filter' : 'Filter by new arrivals'}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{isDecantMode ? 'New Decants' : `New Arrivals (${counts.newArrivals ?? 0})`}</span>
          </button>
        </div>
      </div>

      {/* Immediate Decant Size Choice Bar (Appears whenever Show Decants Only switch is ON) */}
      {isDecantMode && (
        <div className="bg-sky-50/80 dark:bg-sky-950/20 p-2.5 sm:p-3 rounded-2xl border border-sky-200/80 dark:border-sky-800/40 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 shadow-2xs animate-in fade-in duration-150">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <FlaskConical className="w-3.5 h-3.5" />
            </div>
            <div>
              <div className="text-xs font-heading font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5">
                <span>Select Decant Size</span>
                <span className="text-[10px] font-mono text-sky-600 dark:text-sky-400 font-semibold bg-sky-500/10 px-2 py-0.5 rounded-full border border-sky-500/20">
                  {decantSizes.length > 0 ? `${decantSizes.join(', ')} Selected` : 'All Sizes'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap w-full sm:w-auto">
            <button
              onClick={() => setFilterState(prev => ({ ...prev, decantSizes: [] }))}
              className={`px-3 py-2 sm:py-1 rounded-xl text-xs font-mono font-medium transition-all cursor-pointer border ${
                !decantSizes || decantSizes.length === 0
                  ? 'bg-sky-700 text-white border-sky-700 shadow-2xs font-bold'
                  : 'bg-white dark:bg-[#181B26] text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-[#262B3D] hover:border-sky-400'
              }`}
            >
              All Sizes
            </button>
            {['2ml', '3ml', '5ml', '8ml', '10ml', '20ml', '30ml'].map(sz => {
              const isSelected = Array.isArray(decantSizes) && decantSizes.includes(sz);
              return (
                <button
                  key={sz}
                  onClick={() => {
                    setFilterState(prev => {
                      const current = Array.isArray(prev.decantSizes) ? prev.decantSizes : [];
                      const next = current.includes(sz)
                        ? current.filter(x => x !== sz)
                        : [...current, sz];
                      return { ...prev, decantSizes: next };
                    });
                  }}
                  className={`px-3 sm:px-2.5 py-2 sm:py-1 rounded-xl text-xs font-mono font-medium transition-all cursor-pointer border ${
                    isSelected
                      ? 'bg-sky-700 text-white border-sky-700 shadow-2xs font-bold'
                      : 'bg-white dark:bg-[#181B26] text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-[#262B3D] hover:border-sky-400'
                  }`}
                >
                  {sz}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Dismissible Chips Row */}
      {activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs font-mono">
          <span className="text-[11px] text-slate-400 dark:text-zinc-500 font-medium mr-1">Filtered by:</span>
          {activeChips.map(c => (
            <span
              key={c.id}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#181B26] border border-slate-200 dark:border-[#262B3D] text-slate-700 dark:text-zinc-300 text-[11px]"
            >
              <span>{c.label}</span>
              <button
                onClick={c.onRemove}
                className="hover:text-red-500 dark:hover:text-red-400 ml-0.5 cursor-pointer p-0.5"
                title="Remove filter"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}

          <button
            onClick={onResetFilters}
            className="text-[11px] text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-300 underline ml-2 cursor-pointer"
          >
            Clear all
          </button>
        </div>
      )}

    </div>
  );
}
