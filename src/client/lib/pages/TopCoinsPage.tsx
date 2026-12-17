// src/client/lib/pages/TopCoinsPage.tsx
import React, { useState, useEffect, useMemo, useCallback } from 'react';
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
  const [copiedMint, setCopiedMint] = useState<string | null>(null);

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

  // Ranked list sorted by volume then price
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
        return {
          token: t,
          price: p.price,
          change24h: p.change24h,
          volume24h: p.volume24h,
          source: p.source,
          reserveSOL,
          reserveToken,
          solPool,
        };
      })
      .sort((a, b) => {
        if (b.volume24h !== a.volume24h) return b.volume24h - a.volume24h;
        if (b.reserveSOL !== a.reserveSOL) return b.reserveSOL - a.reserveSOL;
        if (b.price !== a.price) return b.price - a.price;
        return (a.token.name || '').localeCompare(b.token.name || '');
      });
  }, [deployedTokens, computePrice, pools]);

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

  const shortAddress = (addr: string): string => {
    if (!addr || addr.length <= 12) return addr;
    return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
  };

  const handleCopy = (mint: string) => {
    navigator.clipboard.writeText(mint);
    setCopiedMint(mint);
    setTimeout(() => setCopiedMint(null), 1500);
  };

  const handleViewDetails = (mint: string) => {
    setSelectedTokenForDetails(mint);
    setCurrentPage('tokens');
  };

  const handleTrade = (mint: string) => {
    setSelectedTokenForDetails(mint);
    setCurrentPage('tokens');
  };

  return (
    <div className="top-coins-page">
      {/* Page header */}
      <div className="top-coins-header">
        <div className="top-coins-title-wrap">
          <h1 className="top-coins-title">TOP COINS</h1>
          <p className="top-coins-subtitle">
            Every token deployed on MAX DEX — full details, live prices, and one-click trading.
          </p>
        </div>
        <div className="top-coins-search-wrap">
          <input
            type="text"
            className="top-coins-search"
            placeholder="Search tokens..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Token cards grid */}
      {filtered.length === 0 ? (
        <div className="top-coins-empty">
          {deployedTokens.length === 0
            ? 'NO TOKENS DEPLOYED YET — CREATE YOUR FIRST TOKEN'
            : 'NO TOKENS MATCH YOUR SEARCH'}
        </div>
      ) : (
        <div className="top-coins-grid">
          {filtered.map((entry, idx) => {
            const {
              token,
              price,
              change24h,
              volume24h,
              source,
              reserveSOL,
              reserveToken,
            } = entry;
            const high24h = price > 0 ? price * (1 + Math.max(change24h, 0) / 100) : 0;
            const low24h = price > 0 ? price * (1 - Math.max(-change24h, 0) / 100) : 0;
            const volUSDT = volume24h > 0 ? volume24h : reserveSOL * solPriceUsd;
            const volToken = reserveToken > 0 ? reserveToken : 0;
            const tokenSymbol = token.symbol || '';
            const tradingPair = `${tokenSymbol}USDT`;

            return (
              <div key={token.mint} className="top-coin-card">
                {/* Banner (top) — with rank badge */}
                <div className="top-coin-banner">
                  {token.banner ? (
                    <img src={token.banner} alt="banner" className="top-coin-banner-img" />
                  ) : (
                    <div className="top-coin-banner-empty" />
                  )}
                  <div className="top-coin-rank">#{idx + 1}</div>
                  <div className="top-coin-verified-badge">✓ VERIFIED</div>
                </div>

                {/* Logo — half overlapping banner */}
                <div className="top-coin-logo-wrap">
                  {token.logo ? (
                    <img src={token.logo} alt={token.symbol} className="top-coin-logo" />
                  ) : (
                    <div className="top-coin-logo-placeholder">
                      {token.symbol?.substring(0, 2) || '?'}
                    </div>
                  )}
                </div>

                {/* Header block */}
                <div className="top-coin-header-info">
                  <div className="top-coin-pair">{tradingPair}</div>
                  <div className="top-coin-name">{token.name || 'Unknown Token'}</div>
                  <div className="top-coin-price-row">
                    <span className="top-coin-price">{formatPrice(price)}</span>
                    <span className="top-coin-change">
                      {source === 'none' ? '—' : change24h === 0 ? '—' : formatChange(change24h)}
                    </span>
                  </div>
                  <div className="top-coin-network-tags">
                    <span className="top-coin-network">{(token.network || 'devnet').toUpperCase()}</span>
                    <span className="top-coin-tag">LAYER 1</span>
                    <span className="top-coin-tag">HIGH PERFORMANCE</span>
                    <span className="top-coin-tag top-coin-tag-hot">HOT</span>
                  </div>
                </div>

                {/* Stats grid */}
                <div className="top-coin-stats">
                  <div className="top-coin-stat">
                    <div className="top-coin-stat-label">24h HIGH</div>
                    <div className="top-coin-stat-value">{formatPrice(high24h)}</div>
                  </div>
                  <div className="top-coin-stat">
                    <div className="top-coin-stat-label">24h LOW</div>
                    <div className="top-coin-stat-value">{formatPrice(low24h)}</div>
                  </div>
                  <div className="top-coin-stat">
                    <div className="top-coin-stat-label">24h VOL(USDT)</div>
                    <div className="top-coin-stat-value">{formatLarge(volUSDT)}</div>
                  </div>
                  <div className="top-coin-stat">
                    <div className="top-coin-stat-label">24h VOL({tokenSymbol || 'TOKEN'})</div>
                    <div className="top-coin-stat-value">{formatLarge(volToken)}</div>
                  </div>
                </div>

                {/* Supply + pool */}
                <div className="top-coin-details">
                  <div className="top-coin-detail-row">
                    <span className="top-coin-detail-label">TOTAL SUPPLY</span>
                    <span className="top-coin-detail-value">
                      {Number(token.totalSupply || 0).toLocaleString()} {tokenSymbol}
                    </span>
                  </div>
                  <div className="top-coin-detail-row">
                    <span className="top-coin-detail-label">DECIMALS</span>
                    <span className="top-coin-detail-value">{token.decimals ?? 6}</span>
                  </div>
                  <div className="top-coin-detail-row">
                    <span className="top-coin-detail-label">POOL RESERVES</span>
                    <span className="top-coin-detail-value">
                      {reserveToken.toLocaleString()} {tokenSymbol} / {reserveSOL.toFixed(2)} SOL
                    </span>
                  </div>
                </div>

                {/* Contract */}
                <div className="top-coin-contract-row">
                  <span className="top-coin-contract-label">CONTRACT</span>
                  <span className="top-coin-contract-addr" title={token.mint}>
                    {shortAddress(token.mint)}
                  </span>
                  <button
                    className="top-coin-copy-btn"
                    onClick={() => handleCopy(token.mint)}
                  >
                    {copiedMint === token.mint ? 'COPIED' : 'COPY'}
                  </button>
                </div>

                {/* Actions */}
                <div className="top-coin-actions">
                  <button
                    className="top-coin-btn top-coin-btn-secondary"
                    onClick={() => handleViewDetails(token.mint)}
                  >
                    VIEW DETAILS
                  </button>
                  <button
                    className="top-coin-btn top-coin-btn-primary"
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
          text-transform: uppercase;
        }
        .top-coins-subtitle {
          margin: 6px 0 0;
          font-size: 12px;
          color: #8e9bae;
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

        /* Grid */
        .top-coins-grid {
          max-width: 1400px;
          margin: 0 auto;
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
          gap: 20px;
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

        /* Token card */
        .top-coin-card {
          background: #0c111a;
          border: 1px solid #1e2a3a;
          border-radius: 14px;
          overflow: visible;
          display: flex;
          flex-direction: column;
          transition: all 0.2s;
        }
        .top-coin-card:hover {
          border-color: #6c9bd2;
          transform: translateY(-3px);
          box-shadow: 0 8px 24px rgba(108, 155, 210, 0.15);
        }

        /* Banner */
        .top-coin-banner {
          position: relative;
          width: 100%;
          height: 90px;
          overflow: hidden;
          border-radius: 14px 14px 0 0;
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
        }
        .top-coin-banner-img { width: 100%; height: 100%; object-fit: cover; }
        .top-coin-banner-empty { width: 100%; height: 100%; }
        .top-coin-rank {
          position: absolute;
          top: 10px;
          left: 10px;
          padding: 4px 10px;
          background: rgba(0, 0, 0, 0.6);
          border: 1px solid #6c9bd2;
          border-radius: 6px;
          color: #e6edf5;
          font-size: 12px;
          font-weight: 800;
          letter-spacing: 0.5px;
          backdrop-filter: blur(6px);
        }
        .top-coin-verified-badge {
          position: absolute;
          top: 10px;
          right: 10px;
          padding: 4px 10px;
          background: rgba(111, 207, 151, 0.15);
          border: 1px solid #6fcf97;
          border-radius: 6px;
          color: #6fcf97;
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.5px;
          backdrop-filter: blur(6px);
        }

        /* Logo — half over banner */
        .top-coin-logo-wrap {
          width: 64px;
          height: 64px;
          border-radius: 50%;
          overflow: hidden;
          border: 3px solid #0c111a;
          background: #0a0e15;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-top: -32px;
          margin-left: 20px;
          position: relative;
          z-index: 2;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
        }
        .top-coin-logo { width: 100%; height: 100%; object-fit: cover; }
        .top-coin-logo-placeholder {
          font-size: 22px;
          font-weight: 800;
          color: #6c9bd2;
          letter-spacing: 1px;
        }

        /* Header block */
        .top-coin-header-info {
          padding: 8px 20px 16px;
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .top-coin-pair {
          font-size: 14px;
          font-weight: 800;
          color: #e6edf5;
          letter-spacing: 1px;
        }
        .top-coin-name {
          font-size: 12px;
          color: #8e9bae;
        }
        .top-coin-price-row {
          display: flex;
          align-items: baseline;
          gap: 10px;
          margin-top: 6px;
        }
        .top-coin-price {
          font-size: 20px;
          font-weight: 800;
          color: #6fcf97;
          font-variant-numeric: tabular-nums;
        }
        .top-coin-change {
          font-size: 12px;
          font-weight: 700;
          color: #e6edf5;
        }
        .top-coin-network-tags {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          margin-top: 8px;
        }
        .top-coin-network {
          padding: 2px 8px;
          background: rgba(108, 155, 210, 0.15);
          border: 1px solid #6c9bd2;
          border-radius: 4px;
          font-size: 10px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 0.5px;
        }
        .top-coin-tag {
          padding: 2px 8px;
          background: transparent;
          border: 1px solid #ffffff;
          border-radius: 4px;
          font-size: 10px;
          font-weight: 600;
          color: #ffffff;
          letter-spacing: 0.5px;
        }
        .top-coin-tag-hot {
          background: #ffffff;
          color: #0f1419;
        }

        /* Stats grid */
        .top-coin-stats {
          padding: 14px 20px;
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 10px;
          border-top: 1px solid #1e2a3a;
          border-bottom: 1px solid #1e2a3a;
          background: #0a0e15;
        }
        .top-coin-stat {
          display: flex;
          flex-direction: column;
          gap: 3px;
        }
        .top-coin-stat-label {
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 0.5px;
        }
        .top-coin-stat-value {
          font-size: 12px;
          font-weight: 700;
          color: #e6edf5;
          font-variant-numeric: tabular-nums;
        }

        /* Details rows */
        .top-coin-details {
          padding: 12px 20px;
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .top-coin-detail-row {
          display: flex;
          justify-content: space-between;
          align-items: baseline;
          gap: 12px;
        }
        .top-coin-detail-label {
          font-size: 11px;
          color: #8e9bae;
          font-weight: 700;
          letter-spacing: 0.5px;
        }
        .top-coin-detail-value {
          font-size: 12px;
          color: #e6edf5;
          font-weight: 600;
          text-align: right;
          font-variant-numeric: tabular-nums;
        }

        /* Contract row */
        .top-coin-contract-row {
          padding: 12px 20px;
          display: flex;
          align-items: center;
          gap: 8px;
          border-top: 1px solid #1e2a3a;
        }
        .top-coin-contract-label {
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 0.5px;
          flex-shrink: 0;
        }
        .top-coin-contract-addr {
          font-family: 'Courier New', monospace;
          font-size: 11px;
          color: #e6edf5;
          flex: 1;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .top-coin-copy-btn {
          padding: 4px 10px;
          background: transparent;
          border: 1px solid #ffffff;
          border-radius: 4px;
          color: #ffffff;
          font-size: 10px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 0.5px;
          flex-shrink: 0;
          transition: opacity 0.2s;
        }
        .top-coin-copy-btn:hover { opacity: 0.7; }

        /* Actions */
        .top-coin-actions {
          padding: 12px 20px 16px;
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 10px;
        }
        .top-coin-btn {
          padding: 10px;
          border-radius: 8px;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 1px;
          transition: all 0.2s;
        }
        .top-coin-btn-secondary {
          background: transparent;
          border: 1px solid #6c9bd2;
          color: #6c9bd2;
        }
        .top-coin-btn-secondary:hover {
          background: rgba(108, 155, 210, 0.1);
        }
        .top-coin-btn-primary {
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          border: none;
          color: white;
        }
        .top-coin-btn-primary:hover {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(108, 155, 210, 0.3);
        }

        /* Mobile */
        @media (max-width: 768px) {
          .top-coins-page { padding: 16px 12px 80px; }
          .top-coins-title { font-size: 22px; letter-spacing: 2px; }
          .top-coins-search-wrap { flex: 1 1 100%; }
          .top-coins-grid {
            grid-template-columns: 1fr;
            gap: 14px;
          }
          .top-coin-actions {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </div>
  );
};

export default TopCoinsPage;
