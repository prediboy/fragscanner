import React, { useMemo, useState } from 'react';
import { X, Trash2, ShoppingBag, MessageCircle, ExternalLink, Sparkles, Truck, Check, ArrowRight, ShieldCheck, Flame, Layers } from 'lucide-react';
import { logWhatsAppClick } from '../lib/supabaseTelemetry';

function getWhatsAppUrl(phone, message) {
  if (!phone) return null;
  const cleaned = String(phone).replace(/\D/g, '');
  if (!cleaned) return null;
  const num = cleaned.startsWith('91') ? cleaned : `91${cleaned}`;
  return `https://wa.me/${num}?text=${encodeURIComponent(message)}`;
}

export default function DecantCartDrawer({
  isOpen,
  onClose,
  cart = [],
  onRemoveItem,
  onUpdateItemSeller,
  onClearCart
}) {
  const [activeTab, setActiveTab] = useState('optimizer'); // 'optimizer' | 'items'

  // Total cart amount
  const totalPrice = useMemo(() => {
    return cart.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
  }, [cart]);

  // Group items by current seller
  const itemsBySeller = useMemo(() => {
    const map = {};
    cart.forEach(item => {
      const sId = item.sellerId || 'unassigned';
      if (!map[sId]) {
        map[sId] = {
          sellerId: sId,
          sellerName: item.sellerName || 'Verified Community Seller',
          whatsapp: item.whatsapp,
          shipping: item.shipping || 'Pan-India Delivery',
          items: [],
          total: 0
        };
      }
      map[sId].items.push(item);
      map[sId].total += Number(item.price) || 0;
    });
    return Object.values(map);
  }, [cart]);

  // MULTI-SELLER OPTIMIZER:
  // Analyze which sellers can fulfill all or the majority of items in the cart
  const sellerOptimization = useMemo(() => {
    if (cart.length === 0) return { fullSellers: [], partialSellers: [] };

    // Map each seller to the items they can fulfill
    const sellerCoverage = {};

    cart.forEach(item => {
      const quotes = Array.isArray(item.availableSellers) && item.availableSellers.length > 0
        ? item.availableSellers
        : [{ seller_id: item.sellerId, seller_name: item.sellerName, price: item.price, whatsapp: item.whatsapp }];

      quotes.forEach(q => {
        if (!sellerCoverage[q.seller_id]) {
          sellerCoverage[q.seller_id] = {
            sellerId: q.seller_id,
            sellerName: q.seller_name,
            whatsapp: q.whatsapp,
            shipping: q.shipping || 'Pan-India Delivery',
            matchedItems: [],
            totalPrice: 0
          };
        }
        sellerCoverage[q.seller_id].matchedItems.push({
          cartItemId: item.id,
          price: q.price,
          fragranceName: item.fragranceName,
          size: item.size
        });
        sellerCoverage[q.seller_id].totalPrice += Number(q.price) || 0;
      });
    });

    const list = Object.values(sellerCoverage);
    const full = list.filter(s => s.matchedItems.length === cart.length);
    full.sort((a, b) => a.totalPrice - b.totalPrice);

    const partial = list.filter(s => s.matchedItems.length < cart.length);
    partial.sort((a, b) => b.matchedItems.length - a.matchedItems.length || a.totalPrice - b.totalPrice);

    return { fullSellers: full, partialSellers: partial };
  }, [cart]);

  // Apply single-seller bundle: switch all cart items to this seller where available
  const handleSwitchAllToSeller = (targetSeller) => {
    cart.forEach(item => {
      const q = (item.availableSellers || []).find(s => s.seller_id === targetSeller.sellerId);
      if (q && onUpdateItemSeller) {
        onUpdateItemSeller(item.id, q.seller_id, q.price, q.seller_name, q.whatsapp);
      }
    });
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-slate-900/60 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
      <div 
        className="w-full max-w-md bg-white dark:bg-[#12141C] h-full shadow-2xl flex flex-col justify-between border-l border-slate-200 dark:border-slate-800 animate-in slide-in-from-right duration-250 relative"
      >
        {/* HEADER */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-purple-600 dark:text-purple-400">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-heading font-bold text-base text-slate-900 dark:text-white flex items-center gap-2">
                <span>Decant Discovery Tray</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-600 dark:text-purple-300 border border-purple-500/20 font-bold">
                  {cart.length} {cart.length === 1 ? 'Decant' : 'Decants'}
                </span>
              </h3>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Compare multi-seller rates & optimize shipping
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {cart.length > 0 && (
              <button
                type="button"
                onClick={onClearCart}
                className="text-xs font-mono text-slate-400 hover:text-rose-500 transition-colors px-2 py-1"
                title="Empty tray"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* BODY */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {cart.length === 0 ? (
            <div className="text-center py-16 space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center mx-auto text-slate-400">
                <ShoppingBag className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-800 dark:text-slate-200">Your Decant Tray is Empty</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto">
                  Browse perfumes, choose your decant size (2ml, 5ml, 10ml, etc.), and tap &ldquo;+ Add to Tray&rdquo; to compare combined rates across sellers!
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* SMART SHIPPING & BUNDLE OPTIMIZER BANNER */}
              {cart.length >= 2 && sellerOptimization.fullSellers.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-gradient-to-br from-purple-500/10 via-indigo-500/10 to-transparent border border-purple-500/25 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-purple-700 dark:text-purple-300">
                    <Sparkles className="w-4 h-4 text-purple-500" />
                    <span>Single-Seller Shipping Optimizer</span>
                  </div>
                  
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    <strong>{sellerOptimization.fullSellers[0].sellerName}</strong> has all {cart.length} of your decants in stock! Ordering from one seller avoids paying multiple shipping fees.
                  </p>

                  <div className="space-y-1.5 pt-1">
                    {sellerOptimization.fullSellers.slice(0, 3).map(seller => {
                      const isCurrent = itemsBySeller.length === 1 && itemsBySeller[0].sellerId === seller.sellerId;
                      return (
                        <div
                          key={seller.sellerId}
                          className={`p-2.5 rounded-xl border flex items-center justify-between text-xs transition-all ${
                            isCurrent
                              ? 'bg-purple-600 text-white border-purple-600 font-medium'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-purple-400 text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          <div>
                            <div className="font-bold flex items-center gap-1.5">
                              <span>{seller.sellerName}</span>
                              {isCurrent && <Check className="w-3.5 h-3.5 text-white" />}
                            </div>
                            <div className={`text-[10px] ${isCurrent ? 'text-purple-100' : 'text-slate-400'}`}>
                              All {cart.length} items • 1 package
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-sm">
                              ₹{seller.totalPrice.toLocaleString()}
                            </span>
                            {!isCurrent && (
                              <button
                                type="button"
                                onClick={() => handleSwitchAllToSeller(seller)}
                                className="px-2.5 py-1 rounded-lg bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 text-[11px] font-mono font-bold hover:bg-purple-200 cursor-pointer transition-colors"
                              >
                                Place Order
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TRAY ITEMS LIST */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-mono uppercase text-slate-400 font-bold px-1">
                  <span>Selected Decants ({cart.length})</span>
                  <span>Price / Seller</span>
                </div>

                {cart.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 flex items-start justify-between gap-3 relative group"
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      {item.image && (
                        <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-1 flex items-center justify-center shrink-0 overflow-hidden">
                          <img src={item.image} alt={item.fragranceName} className="w-full h-full object-contain" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-[10px] font-mono uppercase text-slate-400 font-semibold truncate">
                          {item.brand}
                        </div>
                        <h4 className="font-heading font-bold text-xs text-slate-900 dark:text-white truncate">
                          {item.fragranceName}
                        </h4>
                        
                        <div className="flex items-center gap-2 flex-wrap pt-0.5">
                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-700 dark:text-purple-300 border border-purple-500/20">
                            {item.size}
                          </span>
                          
                          {/* Alternative seller switcher if more than 1 seller stocks this size */}
                          {item.availableSellers && item.availableSellers.length > 1 ? (
                            <select
                              value={item.sellerId}
                              onChange={(e) => {
                                const chosen = item.availableSellers.find(s => s.seller_id === e.target.value);
                                if (chosen && onUpdateItemSeller) {
                                  onUpdateItemSeller(item.id, chosen.seller_id, chosen.price, chosen.seller_name, chosen.whatsapp);
                                }
                              }}
                              className="text-[10px] font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-1.5 py-0.5 text-slate-700 dark:text-slate-300 cursor-pointer"
                            >
                              {item.availableSellers.map(s => (
                                <option key={s.seller_id} value={s.seller_id}>
                                  {s.seller_name} (₹{s.price})
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              by {item.sellerName}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end justify-between self-stretch shrink-0">
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                        ₹{Number(item.price).toLocaleString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.id)}
                        className="text-slate-400 hover:text-rose-500 p-1 transition-colors"
                        title="Remove decant"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* FOOTER & CHECKOUT / WHATSAPP ORDER ACTIONS */}
        {cart.length > 0 && (
          <div className="p-4 sm:p-5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-mono">
                Total Tray Value ({cart.length} decants)
              </span>
              <span className="font-mono text-base font-bold text-slate-900 dark:text-white">
                ₹{totalPrice.toLocaleString()}
              </span>
            </div>

            {/* If all items belong to 1 single seller: Direct WhatsApp order button */}
            {itemsBySeller.length === 1 ? (
              <div>
                {(() => {
                  const s = itemsBySeller[0];
                  const orderListText = s.items.map((it, idx) => `${idx + 1}. ${it.fragranceName} (${it.size}) - ₹${it.price}`).join('\n');
                  const message = `Hi ${s.sellerName}, I found these decants on FragSeeker:\n\n${orderListText}\n\nTotal: ₹${s.total.toLocaleString()}\n\nAre these available for shipping to my address?`;
                  const waUrl = getWhatsAppUrl(s.whatsapp, message);

                  return waUrl ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => logWhatsAppClick({
                        sellerName: s.sellerName,
                        fragranceName: `Bundle (${s.items.length} decants)`,
                        price: s.total,
                        format: 'decant_bundle',
                        items: s.items
                      })}
                      className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-xs font-bold flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Place Order with {s.sellerName} (₹{s.total.toLocaleString()})</span>
                      <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                    </a>
                  ) : null;
                })()}
              </div>
            ) : (
              /* If items are split across multiple sellers: Grouped WhatsApp buttons */
              <div className="space-y-2">
                <div className="text-[10px] font-mono uppercase text-slate-400 font-bold">
                  Place Order by Seller ({itemsBySeller.length} Shipments)
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                  {itemsBySeller.map(s => {
                    const orderListText = s.items.map((it, idx) => `${idx + 1}. ${it.fragranceName} (${it.size}) - ₹${it.price}`).join('\n');
                    const message = `Hi ${s.sellerName}, I found these decants on FragSeeker:\n\n${orderListText}\n\nSubtotal: ₹${s.total.toLocaleString()}\n\nAre these available for shipping?`;
                    const waUrl = getWhatsAppUrl(s.whatsapp, message);

                    return waUrl ? (
                      <a
                        key={s.sellerId}
                        href={waUrl}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => logWhatsAppClick({
                          sellerName: s.sellerName,
                          fragranceName: `Decants (${s.items.length})`,
                          price: s.total,
                          format: 'decant_bundle',
                          items: s.items
                        })}
                        className="p-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 font-mono text-xs flex items-center justify-between transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="font-bold truncate">{s.sellerName}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {s.items.length} {s.items.length === 1 ? 'item' : 'items'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="font-bold">₹{s.total.toLocaleString()}</span>
                          <MessageCircle className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        </div>
                      </a>
                    ) : null;
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
