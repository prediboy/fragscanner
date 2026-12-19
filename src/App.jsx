import React, { useState, useMemo, useEffect, useRef } from 'react';
import PowerFilterSidebar from './components/PowerFilterSidebar';
import MobileFilterDrawer from './components/MobileFilterDrawer';
import MobileBottomDock from './components/MobileBottomDock';
import PowerFragranceCard from './components/PowerFragranceCard';
import MarketPulseBar from './components/MarketPulseBar';
import FragranceDetailModal from './components/FragranceDetailModal';
import ModalErrorBoundary from './components/ModalErrorBoundary';
import SyncStatsModal from './components/SyncStatsModal';
import AiConciergeModal from './components/AiConciergeModal';
import CuratedSpotlightHub from './components/CuratedSpotlightHub';
import PaginationControls from './components/PaginationControls';
import DecantCartDrawer from './components/DecantCartDrawer';
import { fetchInventoryPage, fetchFragranceDetail, fetchCatalogBrands, fetchInventoryCounts, fetchSyncMetadata, fetchMostPreferredFragrances, fetchMostPopularDecants, fetchDailyDiscovery } from './services/inventoryApi.js';
import { logSearchQuery, logSessionVisit, logFragranceCardClick, logFilterApplied, logDecantTrayBuild } from './lib/supabaseTelemetry';
import { Analytics } from '@vercel/analytics/react';
import { Sparkles, Moon, Sun, ShieldCheck, Database, RefreshCw, Loader2, Search, TrendingDown, Flame, ShoppingBag } from 'lucide-react';

const COMMUNITY_SELLERS = [
  { id: 'all', name: 'All 14 Verified Sellers' },
  { id: 'scentverse', name: 'ScentVerse' },
  { id: 'enigma_perfumes', name: 'Enigma Perfumes' },
  { id: 'sovereign_scents', name: 'Sovereign Scents' },
  { id: 'aromatic_rabbit', name: 'Aromatic Rabbit' },
  { id: 'fragfever', name: 'FragFever' },
  { id: 'second_theory', name: 'Second Theory' },
  { id: 'apex_aroma', name: 'Apex Aroma' },
  { id: 'whiffculture', name: 'Whiff Culture' },
  { id: 'rp_decants', name: 'RP Decants' },
  { id: 'gryv_scents', name: 'GRYV Scents' },
  { id: 'bluewings', name: 'Blue Wings' },
  { id: 'aar_fragrances', name: 'AAR Fragrances' },
  { id: 'iram_perfume', name: 'IRAM Perfume' },
  { id: 'well_scented', name: 'Well Scented' }
];

export default function App() {
  // Theme state
  const [isDark, setIsDark] = useState(() => {
    try {
      return localStorage.getItem('theme') !== 'light';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      if (isDark) {
        document.documentElement.classList.add('dark', 'theme-night');
        document.documentElement.classList.remove('theme-fresh');
        localStorage.setItem('theme', 'dark');
      } else {
        document.documentElement.classList.remove('dark', 'theme-night');
        document.documentElement.classList.add('theme-fresh');
        localStorage.setItem('theme', 'light');
      }
    } catch (e) {}
  }, [isDark]);

  // Session attribution visit logging
  useEffect(() => {
    logSessionVisit();
    try {
      const modalParam = new URLSearchParams(window.location.search).get('modal');
      if (modalParam) {
        fetchFragranceDetail(modalParam).then(f => {
          if (f) setActiveFragrance(f);
        });
      }
    } catch {}
  }, []);

  // Modals state
  const [activeFragrance, setActiveFragrance] = useState(null);
  const [isDetailFromConcierge, setIsDetailFromConcierge] = useState(false);
  const [syncStatsOpen, setSyncStatsOpen] = useState(false);
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [expandedCardId, setExpandedCardId] = useState(null);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('drawer') === 'open';
    } catch {
      return false;
    }
  });

  // Search query
  const [searchQuery, setSearchQuery] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get('q') || '';
    } catch {
      return '';
    }
  });

  // Debounce search queries (400ms) and skip 1-character queries to prevent per-keystroke egress
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState(searchQuery);
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length === 1) return; // wait for 2+ chars or clear
    const t = setTimeout(() => setDebouncedSearchQuery(searchQuery), trimmed.length === 0 ? 0 : 400);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Top quick filter tab: 'all' | 'drops' | 'decants' | 'testers' | 'partials' | 'under2k'
  const [quickFilterTab, setQuickFilterTab] = useState('all');

  // Explicit user override to show all catalog
  const [showFullCatalog, setShowFullCatalog] = useState(false);

  // Pagination state (24 perfumes per page for fast DOM rendering & mobile battery)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(24);

  // Unified Filter State
  const [filterState, setFilterState] = useState(() => {
    try {
      const dealsParam = new URLSearchParams(window.location.search).get('deals');
      const formatParam = new URLSearchParams(window.location.search).get('format');
      return {
        formats: formatParam ? [formatParam] : ['retail', 'tester'],
        decantSizes: [],
        maxBudget: 15000,
        selectedSeller: 'all',
        selectedBrand: 'all',
        dealsOnly: dealsParam === 'drops' ? 'drops' : null,
        selectedDna: null,
        selectedVibe: null,
        sortBy: 'price_asc'
      };
    } catch {
      return {
        formats: ['retail', 'tester'],
        decantSizes: [],
        maxBudget: 15000,
        selectedSeller: 'all',
        selectedBrand: 'all',
        dealsOnly: null,
        selectedDna: null,
        selectedVibe: null,
        sortBy: 'price_asc'
      };
    }
  });

  // Decant Discovery Cart / Tray State with LocalStorage Persistence
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [decantCart, setDecantCart] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('fragseeker_decant_cart') || '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('fragseeker_decant_cart', JSON.stringify(decantCart));
    } catch {}
    if (decantCart.length >= 2) {
      logDecantTrayBuild(decantCart);
    }
  }, [decantCart]);

  const handleAddToCart = (item) => {
    setDecantCart(prev => {
      const existingIdx = prev.findIndex(x => x.id === item.id);
      if (existingIdx !== -1) {
        const next = [...prev];
        next[existingIdx] = item;
        return next;
      }
      return [...prev, item];
    });
  };

  // 1. PAGE-WISE INVENTORY STATE (Loads strictly 24 items per page on-demand)
  const [pageItems, setPageItems] = useState([]);
  const [totalMatching, setTotalMatching] = useState(921);
  const [totalPages, setTotalPages] = useState(Math.ceil(921 / 24));
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [spotlightDecants, setSpotlightDecants] = useState([]);
  const [spotlightDrops, setSpotlightDrops] = useState([]);
  const [spotlightNew, setSpotlightNew] = useState([]);
  const [spotlightPreferred, setSpotlightPreferred] = useState([]);
  const [dailyDiscovery, setDailyDiscovery] = useState(null);

  // Live brand list loaded directly from Supabase DB, pre-sorted A-Z
  const [brandsList, setBrandsList] = useState([]);

  useEffect(() => {
    fetchCatalogBrands().then(list => {
      if (list && list.length > 0) {
        setBrandsList(list);
      }
    }).catch(err => {
      console.warn('Could not refresh brands from DB:', err);
    });
  }, []);

  // Live verified catalog statistics and sync metadata directly from Supabase
  const [syncMetadata, setSyncMetadata] = useState(null);
  const [sellerCounts, setSellerCounts] = useState({});
  const [catalogCounts, setCatalogCounts] = useState(() => ({
    inStock: 965,
    retail: 921,
    decant: 808,
    decants: 808,
    tester: 18,
    testers: 18,
    partial: 1,
    partials: 1,
    drops: 0,
    newArrivals: 0
  }));

  useEffect(() => {
    fetchInventoryCounts().then(counts => {
      if (counts) setCatalogCounts(counts);
    }).catch(err => {
      console.warn('Could not refresh inventory counts from DB:', err);
    });

    fetchSyncMetadata().then(meta => {
      if (meta) {
        setSyncMetadata(meta);
        if (meta.seller_counts) {
          setSellerCounts(meta.seller_counts);
        }
      }
    }).catch(err => {
      console.warn('Could not refresh sync metadata from DB:', err);
    });

    // Load spotlight drops and new arrivals directly from Supabase for the spotlight hub
    fetchInventoryPage({ dealsOnly: 'drops', page: 1, pageSize: 12 })
      .then(res => {
        setSpotlightDrops(res.items || []);
        if (res.totalCount) {
          setCatalogCounts(prev => ({ ...prev, drops: res.totalCount }));
        }
      })
      .catch(e => console.warn('Spotlight drops error:', e));

    fetchInventoryPage({ dealsOnly: 'new', page: 1, pageSize: 12 })
      .then(res => {
        setSpotlightNew(res.items || []);
        if (res.totalCount) {
          setCatalogCounts(prev => ({ ...prev, newArrivals: res.totalCount }));
        }
      })
      .catch(e => console.warn('Spotlight new arrivals error:', e));

    fetchMostPopularDecants(16)
      .then(items => {
        setSpotlightDecants(items || []);
      })
      .catch(e => console.warn('Spotlight decants error:', e));

    fetchMostPreferredFragrances(12)
      .then(res => {
        setSpotlightPreferred(res || []);
      })
      .catch(e => console.warn('Spotlight preferred error:', e));

    fetchDailyDiscovery()
      .then(res => {
        if (res) setDailyDiscovery(res);
      })
      .catch(e => console.warn('Daily discovery error:', e));
  }, []);

  // Compute live seller inventory count list from Supabase sync metadata
  const sellersWithLiveCounts = useMemo(() => {
    return COMMUNITY_SELLERS.map(s => {
      if (s.id === 'all') return s;
      return {
        ...s,
        count: (sellerCounts && sellerCounts[s.id]) || 0
      };
    });
  }, [sellerCounts]);

  // Fetch only the requested 24 items page-wise on demand
  useEffect(() => {
    let isCancelled = false;
    setIsLoadingPage(true);

    fetchInventoryPage({
      page: currentPage,
      pageSize,
      search: debouncedSearchQuery,
      seller: filterState.selectedSeller,
      brand: filterState.selectedBrand,
      formats: filterState.formats,
      decantSizes: filterState.decantSizes || [],
      maxBudget: filterState.maxBudget,
      sortBy: filterState.sortBy,
      dealsOnly: filterState.dealsOnly
    }).then(res => {
      if (!isCancelled) {
        setPageItems(res.items);
        setTotalMatching(res.totalCount);
        setTotalPages(res.totalPages);
        setIsLoadingPage(false);
      }
    }).catch(err => {
      if (!isCancelled) {
        setIsLoadingPage(false);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [currentPage, pageSize, debouncedSearchQuery, filterState]);

  // Reset page to 1 whenever search, filter, or catalog mode changes
  const prevFilterDepsRef = useRef({ searchQuery, filterState, showFullCatalog });
  useEffect(() => {
    const prev = prevFilterDepsRef.current;
    if (prev.searchQuery !== searchQuery || prev.filterState !== filterState || prev.showFullCatalog !== showFullCatalog) {
      prevFilterDepsRef.current = { searchQuery, filterState, showFullCatalog };
      if (currentPage !== 1) {
        setCurrentPage(1);
      }
    }
  }, [searchQuery, filterState, showFullCatalog, currentPage]);

  // Debounced search query telemetry
  useEffect(() => {
    if (searchQuery.trim().length >= 2) {
      const t = setTimeout(() => {
        logSearchQuery(searchQuery.trim(), totalMatching);
      }, 1500);
      return () => clearTimeout(t);
    }
  }, [searchQuery, totalMatching]);

  const resetAllFilters = () => {
    setSearchQuery('');
    setQuickFilterTab('all');
    setShowFullCatalog(false);
    setCurrentPage(1);
    setFilterState({
      formats: ['retail', 'tester'],
      decantSizes: [],
      maxBudget: 15000,
      selectedSeller: 'all',
      selectedBrand: 'all',
      dealsOnly: null,
      selectedDna: null,
      selectedVibe: null,
      sortBy: 'price_asc'
    });
  };

  // Determine whether we are in the curated landing state (Both Bottles Mode and Decants Mode open in Curated Highlights)
  const isUnfiltered = useMemo(() => {
    if (showFullCatalog || searchQuery.trim()) return false;
    if (filterState.selectedSeller !== 'all' || (filterState.selectedBrand && filterState.selectedBrand !== 'all')) return false;
    if (filterState.dealsOnly || filterState.selectedDna || filterState.selectedVibe || filterState.maxBudget < 15000) return false;

    // Both Full Bottles Mode (default) and Show Decants Only Mode open in Curated Highlights
    const isBottleMode = !filterState.formats.includes('decant');
    const isDecantMode = filterState.formats.length === 1 && filterState.formats[0] === 'decant';

    return isBottleMode || isDecantMode;
  }, [showFullCatalog, searchQuery, filterState]);

  // Debounced catalog filter telemetry (captures applied formats, budget, seller, brand, vibe, DNA, sort, tabs)
  useEffect(() => {
    if (!isUnfiltered || quickFilterTab !== 'all') {
      logFilterApplied({
        formats: filterState.formats,
        decantSizes: filterState.decantSizes,
        maxBudget: filterState.maxBudget,
        seller: filterState.selectedSeller,
        brand: filterState.selectedBrand,
        sortBy: filterState.sortBy,
        dealsOnly: filterState.dealsOnly,
        selectedDna: filterState.selectedDna,
        selectedVibe: filterState.selectedVibe,
        quickFilterTab: quickFilterTab,
        resultsCount: totalMatching
      });
    }
  }, [filterState, quickFilterTab, isUnfiltered, totalMatching]);

  // Active filter count for mobile badge
  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (filterState.formats.length > 0 && filterState.formats.length < 4) {
      count += filterState.formats.length;
    }
    if (filterState.maxBudget < 15000) count++;
    if (filterState.selectedSeller !== 'all') count++;
    if (filterState.selectedBrand && filterState.selectedBrand !== 'all') count++;
    if (filterState.dealsOnly) count++;
    if (filterState.selectedDna) count++;
    if (filterState.selectedVibe) count++;
    if (filterState.decantSizes && filterState.decantSizes.length > 0) count += filterState.decantSizes.length;
    return count;
  }, [filterState]);

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-sans transition-colors duration-200">
      
      {/* GLOBAL NAVIGATION HEADER */}
      <header className="sticky top-0 z-40 w-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 shadow-2xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
          
          {/* Logo & Platform Title */}
          <div className="flex items-center gap-1.5 sm:gap-3 cursor-pointer min-w-0 shrink-0" onClick={resetAllFilters}>
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-[#0B1223] shadow-xs border border-slate-200/80 dark:border-zinc-800 flex items-center justify-center overflow-hidden p-0 transition-transform hover:scale-105 shrink-0">
              <img 
                src="/favicon.png" 
                alt="FragSeeker Icon" 
                className="w-full h-full object-cover"
              />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-heading font-bold text-sm sm:text-lg tracking-tight text-slate-900 dark:text-white">
                  FragSeeker
                </span>
                <span className="hidden sm:inline text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-700 font-medium">
                  Live Arbitrage
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono hidden sm:block">
                {syncMetadata?.sellers_active || 13} Community Sellers • Pan-India Verified Rates
              </p>
            </div>
          </div>

          {/* Right Action Controls */}
          <div className="flex items-center gap-1 sm:gap-3 shrink-0">
            
            {/* Decant Tray Cart Button */}
            <button
              onClick={() => setIsCartOpen(true)}
              className="flex items-center gap-1.5 px-2 sm:px-3 py-2 sm:py-1.5 rounded-xl border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 text-xs font-mono font-medium text-sky-700 dark:text-sky-300 transition-all shadow-xs cursor-pointer relative"
              title="Open Decant Discovery Tray"
            >
              <ShoppingBag className="w-3.5 h-3.5 text-sky-500" />
              <span className="hidden sm:inline">Tray</span>
              {decantCart.length > 0 && (
                <span className="w-4 h-4 rounded-full bg-sky-700 text-white text-[10px] font-bold flex items-center justify-center font-mono">
                  {decantCart.length}
                </span>
              )}
            </button>

            {/* Ask Khushboo AI Button */}
            <button
              onClick={() => setIsAiModalOpen(true)}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-slate-50 dark:hover:bg-zinc-800 text-xs font-mono font-medium text-slate-800 dark:text-zinc-200 transition-all shadow-xs"
              title="Ask Khushboo — AI Fragrance Sommelier"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden sm:inline">Ask Khushboo</span>
              <span className="sm:hidden">Khushboo</span>
            </button>

            {/* Sync Meta Stats Button */}
            <button
              onClick={() => setSyncStatsOpen(true)}
              className="flex items-center gap-1.5 px-2 sm:px-3 py-2 sm:py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-cyan-400 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-700 dark:text-slate-300 transition-colors shadow-2xs"
              title="View live catalog sync status"
            >
              <Database className="w-3.5 h-3.5 text-cyan-500" />
              <span className="hidden md:inline">{syncMetadata?.sellers_active || 13} Sellers Synced</span>
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
            </button>

            {/* Dark / Light Mode Toggle */}
            <button
              onClick={() => setIsDark(!isDark)}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
              title="Toggle theme"
            >
              {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
            </button>

          </div>

        </div>
      </header>

      {/* MAIN PAGE WRAPPER */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-5 sm:py-7 pb-24 md:pb-8 w-full max-w-full min-w-0">
        
        {/* Search, Lenses & Sorting Bar */}
        <MarketPulseBar
          searchQuery={searchQuery}
          setSearchQuery={(q) => {
            setSearchQuery(q);
            if (q.trim()) setShowFullCatalog(false);
          }}
          filterState={filterState}
          setFilterState={(updater) => {
            setFilterState(updater);
            setShowFullCatalog(false);
          }}
          onResetFilters={resetAllFilters}
          totalMatching={totalMatching}
          quickFilterTab={quickFilterTab}
          setQuickFilterTab={setQuickFilterTab}
          counts={catalogCounts}
          isCuratedActive={isUnfiltered}
          onShowAll={() => setShowFullCatalog(true)}
        />

        {/* 2-Column Responsive Layout: Power Rail Sidebar + Card Grid */}
        <div className="flex flex-col md:flex-row items-start gap-0 md:gap-6 w-full max-w-full min-w-0">
          
          {/* DESKTOP POWER FILTER RAIL */}
          <PowerFilterSidebar
            filterState={filterState}
            setFilterState={(updater) => {
              setFilterState(updater);
              setShowFullCatalog(false);
            }}
            onResetFilters={resetAllFilters}
            counts={catalogCounts}
            sellers={sellersWithLiveCounts.filter(s => s.id !== 'all')}
            brands={brandsList}
          />

          {/* MAIN FRAGRANCE CONTENT STREAM */}
          <div className="flex-1 min-w-0">
            {isUnfiltered ? (
              <CuratedSpotlightHub
                decants={spotlightDecants}
                totalDecantsCount={catalogCounts.decants || 1783}
                priceDrops={spotlightDrops}
                newArrivals={spotlightNew}
                preferred={spotlightPreferred}
                dailyDiscovery={dailyDiscovery}
                totalDropsCount={catalogCounts.drops || 23}
                totalNewArrivalsCount={catalogCounts.newArrivals || 17}
                catalogCount={catalogCounts.inStock || 965}
                selectedFormats={filterState.formats}
                selectedDecantSizes={filterState.decantSizes}
                isDecantMode={filterState.formats.length === 1 && filterState.formats[0] === 'decant'}
                onAddToCart={handleAddToCart}
                onSelectFragrance={async (selected) => {
                  setActiveFragrance(selected);
                  if (selected) {
                    logFragranceCardClick({
                      fragranceName: selected.name,
                      brand: selected.brand,
                      price: selected.community_price || selected.price,
                      format: selected.format || (selected.has_decants && !selected.in_seller_stock ? 'decant' : 'bottle'),
                      placement: selected._fromDiscovery ? 'daily_discovery' : 'catalog'
                    });
                  }
                  const detail = await fetchFragranceDetail(selected.id);
                  if (detail) setActiveFragrance(detail);
                }}
                onApplyFilter={(newFilter) => {
                  setFilterState(prev => ({ ...prev, ...newFilter }));
                  setShowFullCatalog(true);
                }}
                expandedCardId={expandedCardId}
                onToggleExpand={(id) => setExpandedCardId(prev => prev === id ? null : id)}
                sellers={sellersWithLiveCounts.filter(s => s.id !== 'all')}
                onShowAll={() => setShowFullCatalog(true)}
              />
            ) : !isLoadingPage && pageItems.length === 0 ? (
              <div className="text-center py-16 bg-white dark:bg-slate-900/60 rounded-3xl border border-slate-200 dark:border-slate-800 p-8 space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-zinc-800 text-slate-500 mx-auto flex items-center justify-center font-mono">
                  {filterState.dealsOnly === 'drops' ? (
                    <TrendingDown className="w-6 h-6 text-emerald-500" />
                  ) : filterState.dealsOnly === 'preferred' ? (
                    <Flame className="w-6 h-6 text-amber-500" />
                  ) : filterState.dealsOnly === 'new' ? (
                    <Sparkles className="w-6 h-6 text-amber-500" />
                  ) : (
                    <Search className="w-6 h-6 text-slate-400" />
                  )}
                </div>
                <div>
                  <h3 className="font-heading font-bold text-lg text-slate-800 dark:text-slate-200">
                    {filterState.dealsOnly === 'drops'
                      ? 'No Active Price Drops Right Now'
                      : filterState.dealsOnly === 'new'
                      ? 'No New Arrivals in the Last 4 Days'
                      : 'No matching fragrances found'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm mx-auto">
                    {filterState.dealsOnly === 'drops'
                      ? 'All community seller price sheets are currently at their baseline rates. Active drops are flagged automatically whenever sellers update their sheets!'
                      : filterState.dealsOnly === 'new'
                      ? 'The catalog strictly adheres to the 4-day rolling window for new stock. As soon as sellers release new sheets, fresh arrivals will appear here!'
                      : 'Try relaxing your budget, clearing specific seller filters, or searching for a broader fragrance term.'}
                  </p>
                </div>
                <button
                  onClick={resetAllFilters}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white dark:bg-zinc-100 dark:hover:bg-zinc-200 dark:text-slate-950 font-mono text-xs font-medium transition-all shadow-xs cursor-pointer"
                >
                  {filterState.formats.length === 1 && filterState.formats[0] === 'decant' ? 'Back to Decants' : 'Back to Full Bottles and Testers'}
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Active Filter Bar Header */}
                <div id="fragrance-grid-top" className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800 flex-wrap gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-heading font-bold text-sm text-slate-900 dark:text-white">
                      Filtered Inventory
                    </span>
                    <span className="text-xs font-mono font-medium bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200 px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-zinc-700 flex items-center gap-1">
                      {isLoadingPage ? (
                        <Loader2 className="w-3 h-3 animate-spin text-slate-500" />
                      ) : null}
                      <span>{totalMatching.toLocaleString()} matches</span>
                    </span>
                    {totalPages > 1 && (
                      <span className="text-[11px] font-mono text-slate-400">
                        (Page {currentPage} of {totalPages})
                      </span>
                    )}
                    {searchQuery.trim() ? (
                      <span className="text-xs font-mono font-medium bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200 px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-zinc-700 flex items-center gap-1.5">
                        <Search className="w-3 h-3 text-slate-500" />
                        <span>&ldquo;{searchQuery.trim()}&rdquo;</span>
                      </span>
                    ) : (
                      <>
                        {filterState.selectedSeller !== 'all' && (
                          <span className="text-xs font-mono font-medium bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200 px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-zinc-700">
                            Seller: {sellersWithLiveCounts.find(s => s.id === filterState.selectedSeller)?.name || filterState.selectedSeller}
                          </span>
                        )}
                        {filterState.dealsOnly && (
                          <span className="text-xs font-mono font-medium px-2.5 py-0.5 rounded-full border bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200 border-slate-200 dark:border-zinc-700">
                            {filterState.dealsOnly === 'drops'
                              ? 'Price Drops (Highest % First)'
                              : filterState.dealsOnly === 'preferred'
                              ? 'Most Preferred (Top 12 Trending)'
                              : 'New Stock'}
                          </span>
                        )}
                        {filterState.maxBudget < 15000 && (
                          <span className="text-xs font-mono font-medium bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200 px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-zinc-700">
                            &lt; ₹{filterState.maxBudget.toLocaleString()}
                          </span>
                        )}
                        {filterState.decantSizes && filterState.decantSizes.length > 0 && (
                          <span className="text-xs font-mono font-medium bg-sky-500/10 text-sky-700 dark:text-sky-300 px-2.5 py-0.5 rounded-full border border-sky-500/20">
                            Sizes: {filterState.decantSizes.join(', ')}
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  <button
                    onClick={resetAllFilters}
                    className="text-xs font-mono font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:underline"
                  >
                    ← Back to Highlights
                  </button>
                </div>

                {/* Paginated 24-Card Grid or Loading Shimmer */}
                {isLoadingPage ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 animate-pulse">
                        <div className="flex items-center justify-between">
                          <div className="h-4 w-20 bg-slate-200 dark:bg-slate-800 rounded"></div>
                          <div className="h-4 w-10 bg-slate-200 dark:bg-slate-800 rounded"></div>
                        </div>
                        <div className="h-5 w-3/4 bg-slate-200 dark:bg-slate-800 rounded"></div>
                        <div className="h-12 bg-slate-100 dark:bg-slate-800/60 rounded-xl"></div>
                        <div className="flex items-center justify-between pt-2">
                          <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800 rounded"></div>
                          <div className="h-7 w-20 bg-slate-200 dark:bg-slate-800 rounded-lg"></div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {pageItems.map((f, idx) => (
                      <PowerFragranceCard
                        key={f.id || idx}
                        fragrance={f}
                        selectedFormats={filterState.formats}
                        selectedDecantSizes={filterState.decantSizes}
                        onAddToCart={handleAddToCart}
                        onSelect={async (selected) => {
                          setActiveFragrance(selected);
                          if (selected) {
                            logFragranceCardClick({
                              fragranceName: selected.name,
                              brand: selected.brand,
                              price: selected.community_price || selected.price,
                              format: selected.format || (selected.has_decants && !selected.in_seller_stock ? 'decant' : 'bottle')
                            });
                          }
                          const detail = await fetchFragranceDetail(selected.id);
                          if (detail) setActiveFragrance(detail);
                        }}
                        isExpanded={expandedCardId === f.id}
                        onToggleExpand={(id) => setExpandedCardId(prev => prev === id ? null : id)}
                        selectedSeller={searchQuery.trim() ? 'all' : filterState.selectedSeller}
                      />
                    ))}
                  </div>
                )}

                {/* E-Commerce Standard Pagination Controls */}
                <PaginationControls
                  currentPage={currentPage}
                  totalPages={totalPages}
                  totalItems={totalMatching}
                  pageSize={pageSize}
                  onPageChange={(p) => setCurrentPage(p)}
                  onPageSizeChange={(sz) => {
                    setPageSize(sz);
                    setCurrentPage(1);
                  }}
                />
              </div>
            )}
          </div>

        </div>

      </main>

      {/* MOBILE STICKY BOTTOM THUMB DOCK */}
      <MobileBottomDock
        filterState={filterState}
        setFilterState={(updater) => {
          setFilterState(updater);
          setShowFullCatalog(false);
        }}
        onResetFilters={resetAllFilters}
        onOpenFilters={() => setIsMobileDrawerOpen(true)}
        activeFilterCount={activeFiltersCount}
        resultCount={totalMatching}
        counts={catalogCounts}
        isCuratedActive={isUnfiltered}
      />

      {/* MOBILE BOTTOM SHEET DRAWER */}
      <MobileFilterDrawer
        isOpen={isMobileDrawerOpen}
        onClose={() => setIsMobileDrawerOpen(false)}
        filterState={filterState}
        setFilterState={(updater) => {
          setFilterState(updater);
          setShowFullCatalog(false);
        }}
        onResetFilters={resetAllFilters}
        resultCount={totalMatching}
        activeFilterCount={activeFiltersCount}
        counts={catalogCounts}
        sellers={sellersWithLiveCounts.filter(s => s.id !== 'all')}
        brands={brandsList}
      />

      {/* FRAGRANCE DETAIL MODAL (Opens on Card Click) */}
      {activeFragrance && (
        <ModalErrorBoundary resetKey={activeFragrance.id} onClose={() => {
          setActiveFragrance(null);
          setIsDetailFromConcierge(false);
        }}>
          <FragranceDetailModal
            fragrance={activeFragrance}
            allFragrances={pageItems}
            onClose={() => {
              setActiveFragrance(null);
              setIsDetailFromConcierge(false);
            }}
            onBackToChat={isDetailFromConcierge ? () => {
              setActiveFragrance(null);
              setIsDetailFromConcierge(false);
            } : null}
            onSelectOther={async (other) => {
              setActiveFragrance(other);
              const detail = await fetchFragranceDetail(other.id);
              if (detail) setActiveFragrance(detail);
            }}
            selectedSeller={filterState.selectedSeller}
          />
        </ModalErrorBoundary>
      )}

      {/* SYNC STATS MODAL */}
      {syncStatsOpen && (
        <SyncStatsModal
          onClose={() => setSyncStatsOpen(false)}
          syncMeta={syncMetadata}
          totalCatalog={syncMetadata?.catalog_total || 1188}
          inStockBottles={catalogCounts.inStock}
          availableDecants={catalogCounts.decants}
        />
      )}

      {/* AI FRAGRANCE SOMMELIER MODAL */}
      <AiConciergeModal
        isOpen={isAiModalOpen}
        onClose={() => {
          setIsAiModalOpen(false);
          setIsDetailFromConcierge(false);
        }}
        onSelectFragrance={async (selected) => {
          setIsDetailFromConcierge(true);
          setActiveFragrance(selected);
          const detail = await fetchFragranceDetail(selected.id);
          if (detail) setActiveFragrance(detail);
        }}
      />

      {/* FLOATING DECANT DISCOVERY TRAY BUTTON */}
      {decantCart.length > 0 && (
        <button
          onClick={() => setIsCartOpen(true)}
          className="fixed bottom-20 md:bottom-6 left-5 md:left-6 z-40 py-2.5 px-4 rounded-full bg-sky-700 hover:bg-sky-500 active:scale-95 text-white font-mono text-xs font-bold shadow-lg hover:shadow-sky-500/25 flex items-center gap-2.5 animate-in slide-in-from-bottom-3 duration-200 cursor-pointer"
        >
          <ShoppingBag className="w-4 h-4" />
          <span>Tray ({decantCart.length})</span>
          <span className="w-1 h-3 border-r border-sky-400" />
          <span>₹{decantCart.reduce((s, it) => s + (Number(it.price) || 0), 0).toLocaleString()}</span>
        </button>
      )}

      {/* DECANT CART / DISCOVERY TRAY DRAWER */}
      <DecantCartDrawer
        isOpen={isCartOpen}
        onClose={() => setIsCartOpen(false)}
        cart={decantCart}
        onRemoveItem={(cartItemId) => setDecantCart(prev => prev.filter(x => x.id !== cartItemId))}
        onUpdateItemSeller={(cartItemId, sellerId, newPrice, sellerName, whatsapp) => {
          setDecantCart(prev => prev.map(it => {
            if (it.id === cartItemId) {
              return { ...it, sellerId, price: newPrice, sellerName, whatsapp };
            }
            return it;
          }));
        }}
        onClearCart={() => setDecantCart([])}
      />

      <Analytics />
    </div>
  );
}
