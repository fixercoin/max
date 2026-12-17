// src/client/lib/pages/TopCoinsPage.tsx
import React, { useState, useMemo, useCallback } from 'react';
import { useAppContext } from '../../context/AppContext';
import { useDexScreenerPrice } from '../hooks/useDexScreenerPrice';

const SOL_MINT = 'So11111111111111111111111111111111111111112';

interface ComputedPrice {
  price: number;
  change24h: number;
  volume24h: number;
  source: 'dexscreener' | 'pool' | 'none';
}

const TopCoinsPage: React.FC = () => {
  const {
    deployedTokens,
    pools,
    setSelectedTokenForDetails,
    setCurrentPage,
  } = useAppContext();

  const [searchQuery, setSearchQuery] = useState('');

  const tokenMints = useMemo(
    () => [...deployedTokens.map((t) => t.mint), SOL_MINT],
    [deployedTokens]
  );
  const { tokenPrices } = useDexScreenerPrice(tokenMints);
  const solPriceUsd = tokenPrices[SOL_MINT]?.price ?? 0;

  const computePrice = useCallback(
    (token: any): ComputedPrice => {
      const dex = tokenPrices[token.mint];
      if (dex && dex.price > 0) {
        return {
          price: dex.price,
          change24h: dex.change24h ?? 0,
          volume24h: dex.volume24h ?? 0,
          source: 'dexscreener',
        };
      }
      const solPool = (pools || []).find(
        (p: any) =>
          (p.tokenA === token.mint && p.tokenB === SOL_MINT) ||
          (p.tokenB === token.mint && p.tokenA === SOL_MINT)
      );
      if (!solPool || solPriceUsd === 0) {
        return { price: 0, change24h: 0, volume24h: 0, source: 'none' };
      }
      const isTokenA = solPool.tokenA === token.mint;
      const tokenDecimals = token.decimals ?? 6;
      const tokenReserve =
        Number(isTokenA ? solPool.reserveA : solPool.reserveB) /
        Math.pow(10, tokenDecimals);
      const solReserve =
        Number(isTokenA ? solPool.reserveB : solPool.reserveA) / 1e9;
      if (tokenReserve <= 0 || solReserve <= 0) {
        return { price: 0, change24h: 0, volume24h: 0, source: 'none' };
      }
      return {
        price: (solReserve / tokenReserve) * solPriceUsd,
        change24h: 0,
        volume24h: 0,
        source: 'pool',
      };
    },
    [tokenPrices, pools, solPriceUsd]
  );

  const ranked = useMemo(() => {
    return deployedTokens
      .map((t) => {
        const p = computePrice(t);
        const solPool = (pools || []).find(
          (x: any) =>
            (x.tokenA === t.mint && x.tokenB === SOL_MINT) ||
            (x.tokenB === t.mint && x.tokenA === SOL_MINT)
        );
        let reserveSOL = 0;
        let reserveToken = 0;
        if (solPool) {
          const isTokenA = solPool.tokenA === t.mint;
          reserveSOL = Number(isTokenA ? solPool.reserveB : solPool.reserveA) / 1e9;
          reserveToken =
            Number(isTokenA ? solPool.reserveA : solPool.reserveB) /
            Math.pow(10, t.decimals ?? 6);
        }
        const volUSDT = p.volume24h > 0 ? p.volume24h : reserveSOL * solPriceUsd;
        return {
          token: t,
          price: p.price,
          change24h: p.change24h,
          volume24h: volUSDT,
          source: p.source,
          reserveSOL,
          reserveToken,
        };
      })
      .sort((a, b) => {
        if (b.volume24h !== a.volume24h) return b.volume24h - a.volume24h;
        if (b.reserveSOL !== a.reserveSOL) return b.reserveSOL - a.reserveSOL;
        if (b.price !== a.price) return b.price - a.price;
        return (a.token.name || '').localeCompare(b.token.name || '');
      });
  }, [deployedTokens, computePrice, pools, solPriceUsd]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ranked;
    return ranked.filter(({ token }) =>
      token.name?.toLowerCase().includes(q) ||
      token.symbol?.toLowerCase().includes(q) ||
      token.mint?.toLowerCase().includes(q)
    );
  }, [ranked, searchQuery]);

  const formatPrice = (p: number): string => {
    if (p <= 0) return '—';
    if (p < 0.01) return `$${p.toFixed(8)}`;
    if (p < 1) return `$${p.toFixed(4)}`;
    if (p < 1000) return `$${p.toFixed(2)}`;
    return `$${p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const formatChange = (c: number): string => {
    if (c === 0) return '—';
    return `${c >= 0 ? '+' : ''}${c.toFixed(2)}%`;
  };

  const formatLarge = (n: number): string => {
    if (n <= 0) return '—';
    if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(2)}K`;
    return n.toFixed(2);
  };

  const handleTrade = (mint: string) => {
    setSelectedTokenForDetails(mint);
    setCurrentPage('tokens');
  };

  return (
    <div className="top-coins-page">
      {/* Header */}
      <div className="top-coins-header">
        <div className="top-coins-title-wrap">
          <h1 className="top-coins-title">TOP COINS</h1>
          <p className="top-coins-subtitle">
            EVERY TOKEN DEPLOYED ON MAX DEX — LIVE PRICES AND ONE-CLICK TRADING
          </p>
        </div>
        <div className="top-coins-search-wrap">
          <input
            type="text"
            className="top-coins-search"
            placeholder="SEARCH TOKENS..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {/* List */}
      {filtered.length === 0 ? (
        <div className="top-coins-empty">
          {deployedTokens.length === 0
            ? 'NO TOKENS DEPLOYED YET — CREATE YOUR FIRST TOKEN'
            : 'NO TOKENS MATCH YOUR SEARCH'}
        </div>
      ) : (
        <div className="top-coins-list">
          {/* Column header — desktop only */}
          <div className="top-coins-list-header">
            <div className="col col-rank">#</div>
            <div className="col col-token">TOKEN</div>
            <div className="col col-price">LIVE PRICE</div>
            <div className="col col-change">24H CHANGE</div>
            <div className="col col-volume">24H VOLUME</div>
            <div className="col col-action">ACTION</div>
          </div>

          {filtered.map((entry, idx) => {
            const { token, price, change24h, volume24h, source } = entry;
            const tokenSymbol = token.symbol || '';

            return (
              <div key={token.mint} className="top-coin-row">
                {/* Rank */}
                <div className="col col-rank">{idx + 1}</div>

                {/* Token: logo + symbol */}
                <div className="col col-token">
                  {token.logo ? (
                    <img src={token.logo} alt={token.symbol} className="top-coin-logo" />
                  ) : (
                    <div className="top-coin-logo-placeholder">
                      {token.symbol?.substring(0, 2) || '?'}
                    </div>
                  )}
                  <div className="top-coin-token-info">
                    <div className="top-coin-symbol">{tokenSymbol}</div>
                    <div className="top-coin-name">{token.name || 'UNKNOWN TOKEN'}</div>
                  </div>
                </div>

                {/* Live price */}
                <div className="col col-price">{formatPrice(price)}</div>

                {/* 24h change */}
                <div className="col col-change">
                  {source === 'none' ? '—' : change24h === 0 ? '—' : formatChange(change24h)}
                </div>

                {/* 24h volume */}
                <div className="col col-volume">{formatLarge(volume24h)}</div>

                {/* Trade now */}
                <div className="col col-action">
                  <button
                    className="top-coin-trade-btn"
                    onClick={() => handleTrade(token.mint)}
                  >
                    TRADE NOW
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <style>{`
        .top-coins-page {
          width: 100%;
          min-height: 100vh;
          padding: 24px 20px 60px;
          background: linear-gradient(135deg, #0f1419 0%, #151d28 100%);
          color: #e6edf5;
          text-transform: uppercase;
        }

        /* Header */
        .top-coins-header {
          max-width: 1400px;
          margin: 0 auto 24px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 20px;
          flex-wrap: wrap;
        }
        .top-coins-title-wrap { flex: 1; min-width: 200px; }
        .top-coins-title {
          margin: 0;
          font-size: 28px;
          font-weight: 900;
          color: #6c9bd2;
          letter-spacing: 3px;
        }
        .top-coins-subtitle {
          margin: 6px 0 0;
          font-size: 12px;
          color: #8e9bae;
          letter-spacing: 0.5px;
        }
        .top-coins-search-wrap { flex: 0 0 320px; }
        .top-coins-search {
          width: 100%;
          padding: 12px 16px;
          background: #0a0e15;
          border: 1px solid #232a36;
          border-radius: 10px;
          color: #e6edf5;
          font-size: 13px;
        }
        .top-coins-search:focus { outline: none; border-color: #6c9bd2; }
        .top-coins-search::placeholder { color: #5a6e8a; }

        /* List */
        .top-coins-list {
          max-width: 1400px;
          margin: 0 auto;
          background: #0c111a;
          border: 1px solid #1e2a3a;
          border-radius: 12px;
          overflow: hidden;
        }
        .top-coins-empty {
          max-width: 600px;
          margin: 80px auto;
          text-align: center;
          color: #5a6e8a;
          font-size: 14px;
          letter-spacing: 1px;
          padding: 40px;
          border: 1px dashed #232a36;
          border-radius: 12px;
        }

        /* Header row */
        .top-coins-list-header {
          display: grid;
          grid-template-columns: 40px 2fr 1fr 1fr 1fr 140px;
          gap: 16px;
          align-items: center;
          padding: 14px 20px;
          background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%);
          border-bottom: 1px solid #1e2a3a;
          font-size: 11px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
        }

        /* Data row — DESKTOP */
        .top-coin-row {
          display: grid;
          grid-template-columns: 40px 2fr 1fr 1fr 1fr 140px;
          gap: 16px;
          align-items: center;
          padding: 14px 20px;
          border-bottom: 1px solid #1e2a3a;
          transition: background 0.15s;
        }
        .top-coin-row:last-child { border-bottom: none; }
        .top-coin-row:hover {
          background: rgba(108, 155, 210, 0.06);
        }

        .col { min-width: 0; }
        .col-rank {
          font-size: 13px;
          font-weight: 800;
          color: #6c9bd2;
          text-align: center;
        }
        .col-token {
          display: flex;
          align-items: center;
          gap: 12px;
          min-width: 0;
        }
        .col-price {
          font-size: 14px;
          font-weight: 700;
          color: #6fcf97;
          font-variant-numeric: tabular-nums;
          text-align: right;
        }
        .col-change {
          font-size: 13px;
          font-weight: 700;
          color: #e6edf5;
          font-variant-numeric: tabular-nums;
          text-align: right;
        }
        .col-volume {
          font-size: 13px;
          font-weight: 700;
          color: #e6edf5;
          font-variant-numeric: tabular-nums;
          text-align: right;
        }
        .col-action { display: flex; justify-content: flex-end; }

        .top-coin-logo, .top-coin-logo-placeholder {
          width: 36px;
          height: 36px;
          border-radius: 50%;
          object-fit: cover;
          flex-shrink: 0;
        }
        .top-coin-logo-placeholder {
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          color: white;
          font-weight: 700;
          font-size: 12px;
        }
        .top-coin-token-info {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .top-coin-symbol {
          font-size: 13px;
          font-weight: 800;
          color: #e6edf5;
          letter-spacing: 0.5px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .top-coin-name {
          font-size: 11px;
          color: #8e9bae;
          letter-spacing: 0.5px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .top-coin-trade-btn {
          padding: 8px 16px;
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          border: none;
          border-radius: 6px;
          color: white;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 1px;
          transition: all 0.2s;
          white-space: nowrap;
        }
        .top-coin-trade-btn:hover {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(108, 155, 210, 0.3);
        }

        /* ---- MOBILE: single line, all text auto-fits ---- */
        @media (max-width: 1024px) {
          .top-coins-list-header { display: none; }

          .top-coin-row {
            /* Single line: rank | token | price | change | volume | button */
            display: flex;
            flex-wrap: nowrap;
            align-items: center;
            gap: 6px;
            padding: 10px 12px;
            overflow-x: auto;
            overflow-y: hidden;
          }
          .top-coin-row::-webkit-scrollbar { height: 3px; }
          .top-coin-row::-webkit-scrollbar-thumb { background: #232a36; border-radius: 2px; }

          /* Rank: small */
          .col-rank {
            flex: 0 0 auto;
            font-size: 11px;
            width: 20px;
            text-align: left;
          }

          /* Token cell: logo + symbol only, name hidden */
          .col-token {
            flex: 1 1 auto;
            min-width: 0;
            gap: 6px;
          }
          .top-coin-logo, .top-coin-logo-placeholder {
            width: 24px;
            height: 24px;
            font-size: 10px;
          }
          .top-coin-symbol {
            font-size: 12px;
          }
          .top-coin-name {
            display: none;
          }

          /* Price: shrinkable */
          .col-price {
            flex: 0 0 auto;
            font-size: 11px;
            font-variant-numeric: tabular-nums;
            text-align: right;
            white-space: nowrap;
          }

          /* Change: shrinkable */
          .col-change {
            flex: 0 0 auto;
            font-size: 11px;
            font-variant-numeric: tabular-nums;
            text-align: right;
            white-space: nowrap;
          }

          /* Volume: shrinkable */
          .col-volume {
            flex: 0 0 auto;
            font-size: 11px;
            font-variant-numeric: tabular-nums;
            text-align: right;
            white-space: nowrap;
          }

          /* Action button: compact */
          .col-action {
            flex: 0 0 auto;
          }
          .top-coin-trade-btn {
            padding: 5px 8px;
            font-size: 9px;
            letter-spacing: 0.5px;
            white-space: nowrap;
          }
        }

        /* Very narrow mobile (≤ 480px) — further compression */
        @media (max-width: 480px) {
          .top-coins-page { padding: 12px 8px 80px; }
          .top-coins-title { font-size: 18px; letter-spacing: 1px; }
          .top-coins-subtitle { font-size: 10px; }
          .top-coins-search { padding: 10px 12px; font-size: 12px; }

          .top-coin-row {
            gap: 4px;
            padding: 8px 8px;
          }
          .col-rank { font-size: 10px; width: 16px; }
          .top-coin-logo, .top-coin-logo-placeholder {
            width: 20px;
            height: 20px;
            font-size: 9px;
          }
          .top-coin-symbol { font-size: 11px; }
          .col-price { font-size: 10px; }
          .col-change { font-size: 10px; }
          .col-volume { font-size: 10px; }
          .top-coin-trade-btn {
            padding: 4px 6px;
            font-size: 8px;
          }
        }

        /* Hide volume on very narrow to keep single line usable */
        @media (max-width: 380px) {
          .col-volume { display: none; }
        }
      `}</style>
    </div>
  );
};

export default TopCoinsPage;
