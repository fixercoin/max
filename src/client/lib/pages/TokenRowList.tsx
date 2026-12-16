// src/client/lib/pages/TokenRowList.tsx
// Left column of the tokens page: one row per token
// Columns: # | Logo + Name/Symbol | Price | 24h % | 24h Volume (USDT)

import React, { useMemo, useState } from 'react';
import { useAppContext } from '../../context/AppContext';
import { useDexScreenerPrice } from '../hooks/useDexScreenerPrice';

const TokenRowList: React.FC<{ onSelect?: (mint: string) => void }> = ({ onSelect }) => {
  const { deployedTokens, selectedTokenForDetails, setSelectedTokenForDetails, setCurrentPage } = useAppContext();
  const [searchQuery, setSearchQuery] = useState('');

  const mints = useMemo(() => deployedTokens.map((t) => t.mint), [deployedTokens]);
  const { tokenPrices } = useDexScreenerPrice(mints);

  // Build rows and rank by 24h volume desc
  const ranked = useMemo(() => {
    return [...deployedTokens]
      .map((t) => ({
        token: t,
        price: tokenPrices[t.mint]?.price ?? 0,
        change24h: tokenPrices[t.mint]?.change24h ?? 0,
        volume24h: tokenPrices[t.mint]?.volume24h ?? 0,
      }))
      .sort((a, b) => b.volume24h - a.volume24h);
  }, [deployedTokens, tokenPrices]);

  // Search filter (name / symbol / mint)
  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ranked;
    return ranked.filter(({ token }) =>
      token.name?.toLowerCase().includes(q) ||
      token.symbol?.toLowerCase().includes(q) ||
      token.mint?.toLowerCase().includes(q)
    );
  }, [ranked, searchQuery]);

  const handleSelect = (mint: string) => {
    setSelectedTokenForDetails(mint);
    setCurrentPage('tokens');
    onSelect?.(mint);
  };

  return (
    <div className="token-row-panel">
      <div className="token-row-panel-header">
        <h2>TOKENS</h2>
        <span className="token-row-count">{filtered.length}</span>
      </div>

      <div className="token-row-search-wrap">
        <input
          type="text"
          className="token-row-search"
          placeholder="Search name, symbol, mint…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="token-row-empty">
          {deployedTokens.length === 0 ? 'NO TOKENS DEPLOYED YET' : 'NO TOKENS MATCH YOUR SEARCH'}
        </div>
      ) : (
        <div className="token-row-list">
          {/* Header */}
          <div className="token-row token-row-header">
            <div className="cell cell-rank">#</div>
            <div className="cell cell-name">TOKEN</div>
            <div className="cell cell-price">PRICE</div>
            <div className="cell cell-change">24H %</div>
            <div className="cell cell-volume">24H VOL (USDT)</div>
          </div>

          {/* Rows */}
          {filtered.map(({ token, price, change24h, volume24h }, idx) => {
            const active = selectedTokenForDetails === token.mint;
            return (
              <div
                key={token.mint}
                className={`token-row ${active ? 'active' : ''}`}
                onClick={() => handleSelect(token.mint)}
              >
                <div className="cell cell-rank">{idx + 1}</div>

                <div className="cell cell-name">
                  {token.logo ? (
                    <img src={token.logo} alt={token.symbol} className="token-row-logo" />
                  ) : (
                    <div className="token-row-logo-placeholder">{token.symbol?.substring(0, 2)}</div>
                  )}
                  <div className="token-row-name-wrap">
                    <div className="token-row-name">{token.name || 'Unknown Token'}</div>
                    <div className="token-row-symbol">{token.symbol}</div>
                  </div>
                </div>

                <div className="cell cell-price">
                  {price > 0 ? `$${price < 0.01 ? price.toFixed(6) : price.toFixed(4)}` : '—'}
                </div>

                <div className={`cell cell-change ${change24h >= 0 ? 'positive' : 'negative'}`}>
                  {price > 0 ? `${change24h >= 0 ? '+' : ''}${change24h.toFixed(2)}%` : '—'}
                </div>

                <div className="cell cell-volume">
                  {volume24h > 0 ? `$${volume24h.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : '—'}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <style>{`
        .token-row-panel {
          display: flex;
          flex-direction: column;
          width: 100%;
          height: 100%;
          background: rgba(12, 17, 26, 0.9);
          border: 1px solid #232a36;
          border-radius: 12px;
          overflow: hidden;
        }
        .token-row-panel-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 16px;
          border-bottom: 1px solid #232a36;
          background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%);
        }
        .token-row-panel-header h2 {
          margin: 0;
          font-size: 15px;
          color: #6c9bd2;
          font-weight: 700;
          letter-spacing: 1px;
        }
        .token-row-count {
          background: #6c9bd2;
          color: white;
          padding: 4px 8px;
          border-radius: 4px;
          font-size: 12px;
          font-weight: 700;
        }
        .token-row-search-wrap {
          padding: 12px;
          border-bottom: 1px solid #232a36;
        }
        .token-row-search {
          width: 100%;
          padding: 10px;
          background: #0a0e15;
          border: 1px solid #232a36;
          border-radius: 6px;
          color: #e6edf5;
          font-size: 12px;
        }
        .token-row-search:focus {
          outline: none;
          border-color: #6c9bd2;
        }
        .token-row-list {
          flex: 1;
          overflow-y: auto;
        }
        .token-row {
          display: grid;
          grid-template-columns: 28px 1fr 80px 70px 90px;
          align-items: center;
          gap: 8px;
          padding: 10px 12px;
          border-bottom: 1px solid #1e2a3a;
          cursor: pointer;
          transition: background 0.15s;
        }
        .token-row:hover:not(.token-row-header) {
          background: rgba(108, 155, 210, 0.08);
        }
        .token-row.active {
          background: rgba(108, 155, 210, 0.15);
          border-left: 3px solid #6c9bd2;
          padding-left: 9px;
        }
        .token-row-header {
          background: #0f1419;
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
          text-transform: uppercase;
          cursor: default;
          position: sticky;
          top: 0;
          z-index: 1;
        }
        .cell { min-width: 0; }
        .cell-rank {
          font-weight: 700;
          color: #6c9bd2;
          text-align: center;
          font-size: 12px;
        }
        .cell-name {
          display: flex;
          align-items: center;
          gap: 10px;
          min-width: 0;
        }
        .token-row-logo {
          width: 30px;
          height: 30px;
          border-radius: 50%;
          object-fit: cover;
          flex-shrink: 0;
          border: 1px solid #232a36;
        }
        .token-row-logo-placeholder {
          width: 30px;
          height: 30px;
          border-radius: 50%;
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 11px;
          font-weight: 700;
          color: white;
          flex-shrink: 0;
        }
        .token-row-name-wrap {
          display: flex;
          flex-direction: column;
          min-width: 0;
        }
        .token-row-name {
          font-size: 12px;
          font-weight: 600;
          color: #e6edf5;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .token-row-symbol {
          font-size: 10px;
          color: #8e9bae;
        }
        .cell-price {
          font-size: 12px;
          font-weight: 600;
          color: #e6edf5;
          text-align: right;
          font-variant-numeric: tabular-nums;
        }
        .cell-change {
          font-size: 12px;
          font-weight: 600;
          text-align: right;
          font-variant-numeric: tabular-nums;
        }
        .cell-change.positive { color: #2ecc71; }
        .cell-change.negative { color: #e74c3c; }
        .cell-volume {
          font-size: 12px;
          font-weight: 500;
          color: #c9d4e3;
          text-align: right;
          font-variant-numeric: tabular-nums;
        }
        .token-row-empty {
          text-align: center;
          padding: 40px 16px;
          color: #5a6e8a;
          font-size: 12px;
          letter-spacing: 1px;
        }
        .token-row-list::-webkit-scrollbar { width: 6px; }
        .token-row-list::-webkit-scrollbar-track { background: #0c111a; border-radius: 3px; }
        .token-row-list::-webkit-scrollbar-thumb { background: #232a36; border-radius: 3px; }
        .token-row-list::-webkit-scrollbar-thumb:hover { background: #6c9bd2; }

        @media (max-width: 900px) {
          .token-row { grid-template-columns: 24px 1fr 70px 60px 80px; gap: 6px; padding: 8px 10px; }
          .token-row-logo, .token-row-logo-placeholder { width: 26px; height: 26px; }
          .token-row-name { font-size: 11px; }
          .cell-price, .cell-change, .cell-volume { font-size: 11px; }
        }
      `}</style>
    </div>
  );
};

export default TokenRowList;
