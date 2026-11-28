import React, { useMemo, useState, useEffect, useRef } from 'react';
import { Star, ChevronDown, ChevronUp, Sparkles, TrendingDown, Flame, MessageCircle, ExternalLink, Check, ShoppingBag, Plus, FlaskConical, Package } from 'lucide-react';
import { logWhatsAppClick, logFragranceCardClick } from '../lib/supabaseTelemetry';

function getWhatsAppUrl(phone, message) {
  if (!phone) return null;
  const cleaned = String(phone).replace(/\D/g, '');
  if (!cleaned) return null;
  const num = cleaned.startsWith('91') ? cleaned : `91${cleaned}`;
  return `https://wa.me/${num}?text=${encodeURIComponent(message)}`;
}

export default function PowerFragranceCard({ 
  fragrance: f, 
  onSelect, 
  isExpanded, 
  onToggleExpand, 
  selectedSeller = 'all',
  selectedFormats = ['retail'],
  selectedDecantSizes = [],
  onAddToCart
}) {
  const isSpecificSeller = selectedSeller && selectedSeller !== 'all';
  const [addedAnimation, setAddedAnimation] = useState(false);

  // 1. Extract quotes for the card
  const { allQuotes, currentSellerQuotes, lowestRetail, lowestTester, lowestPartial, lowestDecant } = useMemo(() => {
    const listAll = [];
    const listCurrent = [];

    if (!f) {
      return {
        allQuotes: listAll,
        currentSellerQuotes: listCurrent,
        lowestRetail: null,
        lowestTester: null,
        lowestPartial: null,
        lowestDecant: null
      };
    }

    // Process bottle quotes
    if (Array.isArray(f.community_sellers)) {
      for (const s of f.community_sellers) {
        const p = Number(s.price);
        if (p && !isNaN(p) && p > 0) {
          const isPartialQuote = !!(s.is_partial || (s.size && /partial/i.test(s.size)));
          const isTesterQuote = !isPartialQuote && !!(s.is_tester || (s.size && /tester/i.test(s.size)));
          const quoteType = isPartialQuote ? 'partial' : (isTesterQuote ? 'tester' : 'retail');
          const quoteObj = {
            seller_id: s.seller_id,
            seller_name: s.seller_name,
            label: s.size || (f.bottle_size ? `${f.bottle_size} Retail Bottle` : 'Retail Bottle'),
            price: p,
            whatsapp: s.whatsapp,
            shipping: s.shipping || 'Pan-India Delivery',
            dispatch: s.dispatch || '24-48 hrs',
            isBottle: true,
            type: quoteType,
            isTester: isTesterQuote,
            isPartial: isPartialQuote
          };
          listAll.push(quoteObj);
          if (isSpecificSeller && s.seller_id === selectedSeller) {
            listCurrent.push(quoteObj);
          }
        }
      }
    }

    // Process decant quotes
    if (Array.isArray(f.community_decants)) {
      for (const d of f.community_decants) {
        if (d.sizes && typeof d.sizes === 'object') {
          for (const [sz, val] of Object.entries(d.sizes)) {
            const p = Number(val);
            if (p && !isNaN(p) && p > 0) {
              const mlMatch = sz.match(/(\d+(?:\.\d+)?)\s*ml/i);
              const ml = mlMatch ? parseFloat(mlMatch[1]) : null;
              const pricePerMl = ml ? Math.round(p / ml) : null;
              const isTargetRange = ml && ml >= 8 && ml <= 12;

              const quoteObj = {
                seller_id: d.seller_id,
                seller_name: d.seller_name,
                label: `${sz} Decant`,
                price: p,
                sizeLabel: sz,
                ml,
                pricePerMl,
                isTargetRange,
                whatsapp: d.whatsapp,
                shipping: d.shipping || 'Pan-India Delivery',
                dispatch: d.dispatch || '24-48 hrs',
                isBottle: false,
                type: 'decant'
              };
              listAll.push(quoteObj);
              if (isSpecificSeller && d.seller_id === selectedSeller) {
                listCurrent.push(quoteObj);
              }
            }
          }
        } else {
          const p = Number(d.lowest_price || d.price_10ml || d.price_5ml || d.price);
          if (p && !isNaN(p) && p > 0) {
            const ml = d.price_10ml ? 10 : (d.price_5ml ? 5 : null);
            const pricePerMl = ml ? Math.round(p / ml) : null;
            const isTargetRange = ml && ml >= 8 && ml <= 12;

            const quoteObj = {
              seller_id: d.seller_id,
              seller_name: d.seller_name,
              label: d.price_10ml ? '10ml Decant' : (d.price_5ml ? '5ml Decant' : 'Decant'),
              price: p,
              sizeLabel: d.price_10ml ? '10ml' : (d.price_5ml ? '5ml' : 'Decant'),
              ml,
              pricePerMl,
              isTargetRange,
              whatsapp: d.whatsapp,
              shipping: d.shipping || 'Pan-India Delivery',
              dispatch: d.dispatch || '24-48 hrs',
              isBottle: false,
              type: 'decant'
            };
            listAll.push(quoteObj);
            if (isSpecificSeller && d.seller_id === selectedSeller) {
              listCurrent.push(quoteObj);
            }
          }
        }
      }
    }

    // Sort by price ascending
    listAll.sort((a, b) => a.price - b.price);
    listCurrent.sort((a, b) => a.price - b.price);

    const activeQuotes = isSpecificSeller ? listCurrent : listAll;
    const bRetail = activeQuotes.find(q => q.type === 'retail');
    const bTester = activeQuotes.find(q => q.type === 'tester');
    const bPartial = activeQuotes.find(q => q.type === 'partial');

    // Decant quote resolution respecting selectedDecantSizes if active in filter
    let eligibleDecants = activeQuotes.filter(q => q.type === 'decant');
    if (Array.isArray(selectedDecantSizes) && selectedDecantSizes.length > 0) {
      const targetSizes = selectedDecantSizes.map(s => s.toLowerCase().trim());
      const filteredBySizes = eligibleDecants.filter(q => {
        const sz = (q.sizeLabel || '').toLowerCase().trim();
        return targetSizes.includes(sz);
      });
      if (filteredBySizes.length > 0) {
        eligibleDecants = filteredBySizes;
      }
    }

    let bDecant = null;
    if (eligibleDecants.length > 0) {
      eligibleDecants.sort((a, b) => a.price - b.price);
      bDecant = eligibleDecants[0];
    }

    return {
      allQuotes: listAll,
      currentSellerQuotes: listCurrent,
      lowestRetail: bRetail,
      lowestTester: bTester,
      lowestPartial: bPartial,
      lowestDecant: bDecant
    };
  }, [f, selectedSeller, isSpecificSeller, selectedDecantSizes]);



  // Determine active quotes based on seller filter
  const relevantQuotes = isSpecificSeller ? currentSellerQuotes : allQuotes;

  // Active formats selected by user in filter rail (defaults to ['retail'])
  const activeFormats = Array.isArray(selectedFormats) && selectedFormats.length > 0
    ? selectedFormats
    : ['retail'];

  // Quote overrides selected by user from the Compare Rates accordion
  const [quoteOverrides, setQuoteOverrides] = useState({});

  const activeRetail = quoteOverrides['retail'] || lowestRetail;
  const activeTester = quoteOverrides['tester'] || lowestTester;
  const activePartial = quoteOverrides['partial'] || lowestPartial;
  const activeDecant = quoteOverrides['decant'] || lowestDecant;

  // Available format options for this fragrance card
  const availableFormatTabs = useMemo(() => {
    const tabs = [];
    if (lowestRetail) tabs.push({ id: 'retail', label: 'Bottle', quote: activeRetail });
    if (lowestTester) tabs.push({ id: 'tester', label: 'Tester', quote: activeTester });
    if (lowestPartial) tabs.push({ id: 'partial', label: 'Partial', quote: activePartial });
    if (lowestDecant) tabs.push({ id: 'decant', label: 'Decant', quote: activeDecant });
    return tabs;
  }, [lowestRetail, lowestTester, lowestPartial, lowestDecant, activeRetail, activeTester, activePartial, activeDecant]);

  const activeFormatsKey = (activeFormats || []).slice().sort().join(',');
  const prevActiveFormatsKeyRef = useRef(activeFormatsKey);

  // Active selected format on the card
  const [cardFormat, setCardFormat] = useState(() => {
    if (activeFormats.length === 1 && availableFormatTabs.some(t => t.id === activeFormats[0])) {
      return activeFormats[0];
    }
    if (lowestRetail) return 'retail';
    return availableFormatTabs[0]?.id || 'retail';
  });

  // Filter quotes strictly matching active card format for display and Compare Rates
  const formatQuotes = useMemo(() => {
    const base = isSpecificSeller ? currentSellerQuotes : allQuotes;
    const targetFormat = cardFormat;
    let matching = base.filter(q => q.type === targetFormat);

    // If decant format and user selected decant sizes in sidebar filter, strictly respect them!
    if (targetFormat === 'decant' && Array.isArray(selectedDecantSizes) && selectedDecantSizes.length > 0) {
      const targetSizes = selectedDecantSizes.map(s => s.toLowerCase().trim());
      const filtered = matching.filter(q => {
        const sz = (q.sizeLabel || '').toLowerCase().trim();
        return targetSizes.includes(sz);
      });
      if (filtered.length > 0) {
        matching = filtered;
      }
    }

    const quotes = (matching.length > 0 ? matching : base).slice();

    if (targetFormat === 'decant') {
      quotes.sort((a, b) => a.price - b.price);
    } else {
      quotes.sort((a, b) => a.price - b.price);
    }
    return quotes;
  }, [allQuotes, currentSellerQuotes, cardFormat, isSpecificSeller, selectedDecantSizes]);

  const activeTab = availableFormatTabs.find(t => t.id === cardFormat) || availableFormatTabs[0];
  const primaryQuote = quoteOverrides[cardFormat] || (cardFormat === 'decant' ? formatQuotes[0] : activeTab?.quote) || formatQuotes[0] || lowestRetail;

  const isDecantMode = cardFormat === 'decant';
  const displayPrice = primaryQuote?.price;
  const displaySeller = primaryQuote?.seller_name;
  const displayLabel = primaryQuote?.label;
  const displayWhatsapp = primaryQuote?.whatsapp;

  const bottleDisplaySize = primaryQuote?.label
    ? primaryQuote.label.replace(' Retail Bottle', ' Bottle')
    : (f?.community_bottle_size ? f.community_bottle_size.replace(' Retail Bottle', ' Bottle') : 'Bottle');

  const displayName = f?.brand && !f?.name?.toLowerCase().includes(f.brand.toLowerCase())
    ? `${f.brand} ${f.name}`
    : (f?.name || '');

  const bottleImg = f?.image_data || f?.notes?.image_data || f?.image_url || f?.notes?.image_url || f?.notes?.image_large || null;

  if (!f || relevantQuotes.length === 0 || !primaryQuote) return null;

  const whatsappMessage = isDecantMode
    ? `Hi ${displaySeller || 'there'}, saw your decant rate for ${displayName} (${displayLabel}) quoted at ₹${(displayPrice || 0).toLocaleString()} on FragSeeker. Is this available?`
    : primaryQuote.type === 'tester'
    ? `Hi ${primaryQuote.seller_name || 'there'}, saw your tester quote for ${displayName} quoted at ₹${primaryQuote.price.toLocaleString()} on FragSeeker. Is this in stock?`
    : primaryQuote.type === 'partial'
    ? `Hi ${primaryQuote.seller_name || 'there'}, saw your partial bottle for ${displayName} quoted at ₹${primaryQuote.price.toLocaleString()} on FragSeeker. Can you share level pictures?`
    : `Hi ${primaryQuote.seller_name || 'there'}, saw your price for ${displayName} (${bottleDisplaySize}) quoted at ₹${primaryQuote.price.toLocaleString()} on FragSeeker. Is this in stock?`;

  const whatsappUrl = getWhatsAppUrl(displayWhatsapp || f.community_whatsapp, whatsappMessage);

  const handleAddToCart = () => {
    if (!onAddToCart || !primaryQuote) return;
    const sameSizeSellers = formatQuotes
      .filter(q => q.sizeLabel === primaryQuote.sizeLabel)
      .map(q => ({
        seller_id: q.seller_id,
        seller_name: q.seller_name,
        price: q.price,
        whatsapp: q.whatsapp
      }));

    onAddToCart({
      id: `${f.id}_${primaryQuote.sizeLabel || 'decant'}`,
      fragranceId: f.id,
      fragranceName: f.name,
      brand: f.brand,
      image: bottleImg,
      size: primaryQuote.label || 'Decant',
      price: primaryQuote.price,
      pricePerMl: primaryQuote.pricePerMl,
      sellerId: primaryQuote.seller_id,
      sellerName: primaryQuote.seller_name,
      whatsapp: primaryQuote.whatsapp,
      availableSellers: sameSizeSellers.length > 0 ? sameSizeSellers : [{
        seller_id: primaryQuote.seller_id,
        seller_name: primaryQuote.seller_name,
        price: primaryQuote.price,
        whatsapp: primaryQuote.whatsapp
      }]
    });
    setAddedAnimation(true);
    setTimeout(() => setAddedAnimation(false), 1400);
  };

  return (
    <div 
      className={`bg-white dark:bg-[#12141C] rounded-2xl border transition-all p-4 flex flex-col justify-between space-y-3.5 relative w-full ${
        isDecantMode
          ? 'border-purple-200/90 dark:border-purple-950/60 hover:border-purple-400 dark:hover:border-purple-600/60 shadow-xs hover:shadow-purple-500/5'
          : 'border-slate-200/90 dark:border-[#232738] hover:border-amber-300 dark:hover:border-amber-500/40 shadow-xs hover:shadow-amber-500/5'
      }`}
    >
      <div className="space-y-3">
        {/* Clickable Header Area: Brand, Rating & Deal Flag */}
        <div 
          onClick={() => onSelect && onSelect(f)} 
          className="cursor-pointer space-y-1.5 group"
          title="Click to view notes, longevity & reviews"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span className="text-[11px] font-mono uppercase tracking-widest text-slate-500 dark:text-zinc-400 font-semibold truncate">
                {f.brand}
              </span>

              {/* IDEA C: DISTINCT VISUAL BADGE FOR BOTTLE VS DECANT */}
              {isDecantMode ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/25">
                  <FlaskConical className="w-3 h-3 text-purple-500" />
                  <span>Decant Spray Vial</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                  <Package className="w-3 h-3 text-amber-500" />
                  <span>{cardFormat === 'tester' ? 'Tester Bottle' : (cardFormat === 'partial' ? 'Partial Bottle' : 'Retail Bottle')}</span>
                </span>
              )}

              {f.trendingRank ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20">
                  <Flame className="w-2.5 h-2.5 text-amber-500 fill-amber-500/30" />
                  <span>#{f.trendingRank}</span>
                </span>
              ) : f.is_price_drop && !isSpecificSeller ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                  <TrendingDown className="w-2.5 h-2.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{f.price_change_percentage ? `-${f.price_change_percentage}%` : 'Drop'}</span>
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-1 font-mono text-xs font-semibold text-slate-700 dark:text-zinc-300 shrink-0">
              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
              <span>{(Number(f.rating_value) || 4.2).toFixed(1)}</span>
            </div>
          </div>

          {/* Fragrance Name, Cloned DNA & Bottle Thumbnail */}
          <div className="flex items-start gap-2.5">
            {bottleImg && (
              <div className="w-11 h-11 rounded-lg bg-slate-50 dark:bg-[#181B26] border border-slate-200/70 dark:border-[#282D3E] p-1 flex items-center justify-center shrink-0 overflow-hidden shadow-2xs">
                <img
                  src={bottleImg}
                  alt={f.name}
                  className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-200"
                  onError={(e) => { e.currentTarget.parentElement.style.display = 'none'; }}
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h3 className={`font-heading font-semibold text-base text-slate-900 dark:text-zinc-100 transition-colors truncate ${
                isDecantMode ? 'group-hover:text-purple-600 dark:group-hover:text-purple-400' : 'group-hover:text-amber-600 dark:group-hover:text-amber-400'
              }`}>
                {f.name}
              </h3>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                {f.dna_inspiration ? (
                  <span>
                    Inspiration: <strong className="font-medium text-slate-700 dark:text-zinc-300">{f.dna_inspiration}</strong>
                  </span>
                ) : (
                  f.dna_type || 'Verified Community Stock'
                )}
              </p>
            </div>
          </div>
        </div>

        {/* Clean Format Selector (Only shown if multiple formats exist) */}
        {availableFormatTabs.length > 1 && (
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-[#181B26] rounded-xl border border-slate-200/80 dark:border-[#262B3D] text-[11px] font-mono">
            {availableFormatTabs.map(tab => {
              const isActive = cardFormat === tab.id;
              const isDec = tab.id === 'decant';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCardFormat(tab.id)}
                  className={`flex-1 py-1 px-2 rounded-lg text-center transition-all cursor-pointer font-medium flex items-center justify-center gap-1.5 ${
                    isActive
                      ? isDec
                        ? 'bg-purple-600 text-white font-bold shadow-2xs'
                        : 'bg-white dark:bg-[#232738] text-slate-900 dark:text-white font-bold shadow-2xs'
                      : 'text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${
                    isDec ? (isActive ? 'bg-white' : 'bg-purple-400') : (isActive ? 'bg-amber-400' : 'bg-slate-400')
                  }`} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* STREAMLINED PRICE & SELLER BLOCK */}
        <div className="pt-1 space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <div className="flex items-baseline gap-2">
                <span className={`font-mono text-xl font-bold tracking-tight ${
                  isDecantMode
                    ? 'text-purple-600 dark:text-purple-400'
                    : (f.is_price_drop && !isSpecificSeller ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-900 dark:text-zinc-100')
                }`}>
                  ₹{Number(displayPrice || 0).toLocaleString()}
                </span>
                {f.is_price_drop && f.previous_price && !isDecantMode && (
                  <span className="text-xs text-slate-400 line-through font-mono">
                    ₹{Number(f.previous_price).toLocaleString()}
                  </span>
                )}
                {isDecantMode && primaryQuote.pricePerMl && (
                  <span className="text-[11px] font-mono text-purple-700/80 dark:text-purple-300/80">
                    (₹{primaryQuote.pricePerMl}/ml)
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                {displayLabel} · <strong className="font-medium text-slate-700 dark:text-zinc-300">{displaySeller}</strong>
              </p>
            </div>
          </div>

        </div>
      </div>

      {/* ACTION CONTROLS */}
      <div className="space-y-2 pt-1">
        {isDecantMode ? (
          <div className="grid grid-cols-2 gap-2">
            {/* WhatsApp Direct */}
            {whatsappUrl && (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                onClick={() => logWhatsAppClick({
                  sellerName: displaySeller,
                  fragranceName: f.name,
                  brand: f.brand,
                  price: displayPrice,
                  format: 'decant',
                  size: primaryQuote.size
                })}
                className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-mono text-xs font-semibold flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer truncate"
                title={`Contact ${displaySeller} on WhatsApp`}
              >
                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">Inquire</span>
                <ExternalLink className="w-3 h-3 opacity-80 shrink-0" />
              </a>
            )}

            {/* Add to Decant Tray */}
            <button
              type="button"
              onClick={handleAddToCart}
              className={`py-2.5 px-3 rounded-xl font-mono text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer border ${
                addedAnimation
                  ? 'bg-purple-600 text-white border-purple-600 font-bold'
                  : 'bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/50 dark:hover:bg-purple-900/50 text-purple-700 dark:text-purple-300 border-purple-500/30'
              }`}
              title="Add this decant to your Discovery Tray"
            >
              {addedAnimation ? (
                <>
                  <Check className="w-3.5 h-3.5 text-white" />
                  <span>Added!</span>
                </>
              ) : (
                <>
                  <ShoppingBag className="w-3.5 h-3.5 text-purple-500" />
                  <span>+ Tray</span>
                </>
              )}
            </button>
          </div>
        ) : (
          whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => logWhatsAppClick({
                sellerName: primaryQuote.seller_name,
                fragranceName: f.name,
                brand: f.brand,
                price: primaryQuote.price,
                format: primaryQuote.type
              })}
              className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] text-white font-mono text-xs font-semibold flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer"
              title={`Contact ${primaryQuote.seller_name} on WhatsApp`}
            >
              <MessageCircle className="w-4 h-4" />
              <span>Inquire on WhatsApp</span>
              <ExternalLink className="w-3 h-3 opacity-80" />
            </a>
          )
        )}

        {/* Compare Quotes & Sub-Toolbar */}
        {isDecantMode ? (
          <div className="space-y-1.5 pt-1">
            <button
              type="button"
              onClick={() => {
                if (!isExpanded && f) {
                  logFragranceCardClick({
                    fragranceName: f.name,
                    brand: f.brand,
                    price: primaryQuote.price,
                    format: primaryQuote.type
                  });
                }
                onToggleExpand && onToggleExpand(f.id);
              }}
              className="w-full py-2 px-3 rounded-xl bg-purple-50 hover:bg-purple-100/90 dark:bg-purple-950/40 dark:hover:bg-purple-900/50 border border-purple-200/90 dark:border-purple-800/60 text-purple-700 dark:text-purple-300 font-mono text-xs font-semibold flex items-center justify-between gap-2 transition-all cursor-pointer shadow-2xs group"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <FlaskConical className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0 group-hover:scale-110 transition-transform" />
                <span className="truncate">Compare {formatQuotes.length} Quotes</span>
                {Array.isArray(selectedDecantSizes) && selectedDecantSizes.length > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-purple-200/80 dark:bg-purple-800/60 text-purple-900 dark:text-purple-100 font-bold shrink-0">
                    {selectedDecantSizes.join(', ')}
                  </span>
                )}
              </span>
              <span className="text-[11px] font-medium flex items-center gap-1 text-purple-600 dark:text-purple-400 shrink-0 ml-auto">
                <span>{isExpanded ? 'Hide' : 'Rates'}</span>
                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </span>
            </button>

            <div className="flex items-center justify-between text-xs px-0.5">
              <span className="text-[10px] text-slate-400 font-mono">
                {formatQuotes.length > 1 ? `${formatQuotes.length} seller options` : 'Best verified rate'}
              </span>
              <button
                type="button"
                onClick={() => onSelect && onSelect(f)}
                className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 transition-colors flex items-center gap-1 cursor-pointer"
              >
                <span>Notes & Review →</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 pt-1 text-xs">
            <button
              type="button"
              onClick={() => {
                if (!isExpanded && f) {
                  logFragranceCardClick({
                    fragranceName: f.name,
                    brand: f.brand,
                    price: primaryQuote.price,
                    format: primaryQuote.type
                  });
                }
                onToggleExpand && onToggleExpand(f.id);
              }}
              className="py-1 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/70 dark:bg-slate-800/60 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-[11px] font-mono text-slate-700 dark:text-zinc-300 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Package className="w-3.5 h-3.5 text-slate-500" />
              <span>Compare {formatQuotes.length} quotes</span>
              {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            <button
              type="button"
              onClick={() => onSelect && onSelect(f)}
              className="text-[11px] font-mono text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-200 transition-colors flex items-center gap-1 cursor-pointer"
            >
              <span>Notes & Review →</span>
            </button>
          </div>
        )}
      </div>

      {/* Expanded Direct Quotes Drawer */}
      {isExpanded && (
        <div className="mt-2 pt-2 border-t border-slate-200 dark:border-[#232738] space-y-1.5 bg-slate-50 dark:bg-[#0E1017] p-2.5 rounded-xl animate-in fade-in duration-150">
          <div className="flex items-center justify-between text-[10px] font-mono uppercase text-slate-400 dark:text-zinc-500 font-semibold">
            <span>
              {isDecantMode ? 'Decant Quotes' : 'Direct Quotes'} ({formatQuotes.length})
            </span>
            <span>Ranked by Price ↑</span>
          </div>

          <div className="space-y-1 max-h-56 overflow-y-auto pr-0.5">
            {formatQuotes.map((q, qIdx) => {
              const isSelected = primaryQuote.seller_id === q.seller_id && primaryQuote.price === q.price && primaryQuote.label === q.label;

              return (
                <div 
                  key={qIdx}
                  onClick={() => setQuoteOverrides(prev => ({ ...prev, [q.type]: q }))}
                  className={`p-2 rounded-xl cursor-pointer transition-all flex items-center justify-between text-xs border ${
                    isSelected
                      ? (isDecantMode
                          ? 'bg-purple-50/90 dark:bg-[#201530] border-purple-300 dark:border-purple-700/70 shadow-2xs'
                          : 'bg-white dark:bg-[#1C202F] border-slate-300 dark:border-[#383E54] shadow-2xs')
                      : 'hover:bg-white/60 dark:hover:bg-[#161822] border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 pr-1">
                    <span className={`w-4 h-4 rounded-full ${
                      isSelected
                        ? (isDecantMode ? 'bg-purple-600 text-white font-bold' : 'bg-slate-900 dark:bg-zinc-100 text-white dark:text-slate-900 font-bold')
                        : 'bg-slate-200 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400'
                    } text-[9px] font-mono flex items-center justify-center shrink-0`}>
                      {isSelected ? <Check className="w-2.5 h-2.5" /> : qIdx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-[11px] text-slate-900 dark:text-zinc-200 truncate">
                        <span>{q.seller_name}</span>
                        {q.sizeLabel && (
                          <span className="text-[9px] font-mono font-bold px-1.5 py-0.2 rounded bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300 shrink-0">
                            {q.sizeLabel}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-zinc-400 truncate">
                        {q.label} • {q.dispatch || '24-48 hrs'}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="font-mono text-xs font-bold text-slate-900 dark:text-zinc-100">
                      ₹{q.price.toLocaleString()}
                    </div>
                    {q.pricePerMl && (
                      <div className="text-[10px] font-mono text-purple-600 dark:text-purple-400">
                        ₹{q.pricePerMl}/ml
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
