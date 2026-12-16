// src/client/lib/pages/TokenInfo.tsx
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAppContext } from '../../context/AppContext';
import { Connection, PublicKey } from '@solana/web3.js';
import { useDexScreenerPrice } from '../hooks/useDexScreenerPrice';

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const DEX_PROGRAM_ID = new PublicKey('G1A5GRXGzLNnfRB7M3XggYdUoFJqFQ81c1tanwqW5zRU');

const RPC_BY_NETWORK: Record<string, string> = {
  devnet: 'https://devnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
  mainnet: 'https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
  'mainnet-beta': 'https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
};

const TokenInfo: React.FC = () => {
  const {
    deployedTokens,
    selectedTokenForDetails,
    setSelectedTokenForDetails,
    setCurrentPage,
    dexClient,
  } = useAppContext();

  const [holdersCount, setHoldersCount] = useState<number | null>(null);
  const [programMetadata, setProgramMetadata] = useState<any>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const tokenMints = useMemo(() => deployedTokens.map((t) => t.mint), [deployedTokens]);
  const { tokenPrices } = useDexScreenerPrice(tokenMints);

  const selectedToken = useMemo(
    () => deployedTokens.find((t) => t.mint === selectedTokenForDetails) || null,
    [deployedTokens, selectedTokenForDetails]
  );

  const network = selectedToken?.network || 'devnet';
  const rpcEndpoint = RPC_BY_NETWORK[network] || RPC_BY_NETWORK.devnet;
  const priceData = selectedToken ? tokenPrices[selectedToken.mint] : undefined;

  useEffect(() => {
    if (!selectedTokenForDetails && deployedTokens.length > 0) {
      setSelectedTokenForDetails(deployedTokens[0].mint);
    }
  }, [deployedTokens, selectedTokenForDetails, setSelectedTokenForDetails]);

  // Holders count
  const loadHoldersCount = useCallback(async () => {
    if (!selectedTokenForDetails) { setHoldersCount(null); return; }
    try {
      const connection = new Connection(rpcEndpoint, 'confirmed');
      const mintPubkey = new PublicKey(selectedTokenForDetails);
      const accounts = await connection.getParsedProgramAccounts(TOKEN_PROGRAM_ID, {
        filters: [
          { dataSize: 165 },
          { memcmp: { offset: 0, bytes: mintPubkey.toBase58() } },
        ],
      });
      setHoldersCount(accounts.length);
    } catch (e) {
      setHoldersCount(null);
    }
  }, [selectedTokenForDetails, rpcEndpoint]);

  // MAX DEX program metadata
  const loadProgramMetadata = useCallback(async () => {
    if (!dexClient || !selectedTokenForDetails) { setProgramMetadata(null); return; }
    try {
      const metadata = await dexClient.getTokenInfo(new PublicKey(selectedTokenForDetails));
      setProgramMetadata(metadata);
    } catch (e) {
      setProgramMetadata(null);
    }
  }, [dexClient, selectedTokenForDetails]);

  useEffect(() => {
    loadHoldersCount();
    loadProgramMetadata();
  }, [loadHoldersCount, loadProgramMetadata]);

  const handleTokenClick = (mint: string) => {
    setSelectedTokenForDetails(mint);
    setCurrentPage('tokenDetail');
  };

  // Token list for the left side of the header area
  const filteredTokens = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deployedTokens
      .map((t) => ({
        token: t,
        price: tokenPrices[t.mint]?.price ?? 0,
        change24h: tokenPrices[t.mint]?.change24h ?? 0,
        volume24h: tokenPrices[t.mint]?.volume24h ?? 0,
      }))
      .filter(({ token }) =>
        !q ||
        token.name?.toLowerCase().includes(q) ||
        token.symbol?.toLowerCase().includes(q) ||
        token.mint?.toLowerCase().includes(q)
      )
      .sort((a, b) => b.volume24h - a.volume24h);
  }, [deployedTokens, tokenPrices, searchQuery]);

  const humanSupply = selectedToken?.totalSupply ?? 0;
  const decimals = selectedToken?.decimals ?? 6;

  return (
    <div className="token-info-page">
      {/* Header: token name + live price + 24h change */}
      <div className="token-info-header">
        <div className="header-left">
          {selectedToken?.logo ? (
            <img src={selectedToken.logo} alt={selectedToken.symbol} className="header-logo" />
          ) : (
            <div className="header-logo-placeholder">
              {selectedToken?.symbol?.substring(0, 2) || '?'}
            </div>
          )}
          <div className="header-text">
            <div className="header-name">{selectedToken?.name || 'Select token'}</div>
            <div className="header-symbol">{selectedToken?.symbol}</div>
          </div>
        </div>
        <div className="header-price-wrap">
          <div className="header-price">
            {priceData ? `$${priceData.price < 0.01 ? priceData.price.toFixed(6) : priceData.price.toFixed(4)}` : '—'}
          </div>
          <div className={`header-change ${(priceData?.change24h ?? 0) >= 0 ? 'positive' : 'negative'}`}>
            {priceData
              ? `${(priceData.change24h ?? 0) >= 0 ? '+' : ''}${(priceData.change24h ?? 0).toFixed(2)}% 24h`
              : '—'}
          </div>
        </div>
      </div>

      {/* Body: token picker + two-column info card */}
      <div className="token-info-body">
        {/* Token picker */}
        <div className="token-picker">
          <input
            type="text"
            className="picker-search"
            placeholder="Search tokens..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <div className="picker-list">
            {filteredTokens.length === 0 ? (
              <div className="picker-empty">NO TOKENS</div>
            ) : (
              filteredTokens.map(({ token, price, change24h }, idx) => (
                <div
                  key={token.mint}
                  className={`picker-row ${selectedTokenForDetails === token.mint ? 'active' : ''}`}
                  onClick={() => handleTokenClick(token.mint)}
                >
                  <span className="picker-rank">{idx + 1}</span>
                  {token.logo ? (
                    <img src={token.logo} alt={token.symbol} className="picker-logo" />
                  ) : (
                    <div className="picker-logo-placeholder">{token.symbol?.substring(0, 2)}</div>
                  )}
                  <div className="picker-text">
                    <div className="picker-name">{token.name}</div>
                    <div className="picker-symbol">{token.symbol}</div>
                  </div>
                  <div className="picker-right">
                    <div className="picker-price">
                      {price > 0 ? `$${price < 0.01 ? price.toFixed(6) : price.toFixed(4)}` : '—'}
                    </div>
                    <div className={`picker-change ${change24h >= 0 ? 'positive' : 'negative'}`}>
                      {price > 0 ? `${change24h >= 0 ? '+' : ''}${change24h.toFixed(2)}%` : '—'}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Two-column info card: LEFT info | RIGHT chart */}
        <div className="info-two-col">
          {/* LEFT: info */}
          <div className="info-col">
            <div className="col-header">TOKEN INFO</div>
            <div className="info-list">
              <div className="info-row">
                <span className="info-label">Name</span>
                <span className="info-value">{selectedToken?.name || '—'}</span>
              </div>
              <div className="info-row">
                <span className="info-label">Symbol</span>
                <span className="info-value">{selectedToken?.symbol || '—'}</span>
              </div>
              <div className="info-row">
                <span className="info-label">Network</span>
                <span className="info-value">{(selectedToken?.network || 'devnet').toUpperCase()}</span>
              </div>
              <div className="info-row">
                <span className="info-label">Decimals</span>
                <span className="info-value">{decimals}</span>
              </div>
              <div className="info-row">
                <span className="info-label">Total Supply</span>
                <span className="info-value">{humanSupply.toLocaleString()} {selectedToken?.symbol}</span>
              </div>
              <div className="info-row">
                <span className="info-label">Holders</span>
                <span className="info-value">{holdersCount === null ? '—' : holdersCount.toLocaleString()}</span>
              </div>
              <div className="info-row">
                <span className="info-label">Mint</span>
                <span className="info-value mono">{selectedToken?.mint || '—'}</span>
              </div>
              {programMetadata && (
                <div className="info-row">
                  <span className="info-label">MAX DEX</span>
                  <span className="info-value verified">✓ Verified</span>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: chart */}
          <div className="chart-col">
            <div className="col-header">
              <span>CHART</span>
              {selectedToken && <span className="chart-pair">{selectedToken.symbol}/USDT</span>}
            </div>
            <div className="chart-wrapper">
              {selectedTokenForDetails ? (
                <iframe
                  src={`https://birdeye.so/token/${selectedTokenForDetails}?chain=solana`}
                  className="chart-iframe"
                  title="Token Chart"
                  allow="clipboard-write"
                />
              ) : (
                <div className="chart-empty">Select a token to view chart</div>
              )}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .token-info-page {
          display: flex;
          flex-direction: column;
          width: 100%;
          min-height: 100vh;
          padding: 16px;
          gap: 16px;
          background: linear-gradient(135deg, #0f1419 0%, #151d28 100%);
          color: #e6edf5;
        }

        /* ---- HEADER (transparent) ---- */
        .token-info-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 14px 18px;
          background: transparent;
          border: 1px solid rgba(35, 42, 54, 0.6);
          border-radius: 12px;
          gap: 16px;
        }
        .header-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
        .header-logo, .header-logo-placeholder {
          width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex-shrink: 0;
        }
        .header-logo-placeholder {
          background: transparent;
          border: 1px solid #6c9bd2;
          display: flex; align-items: center; justify-content: center;
          color: #6c9bd2; font-weight: 700; font-size: 14px;
        }
        .header-text { min-width: 0; }
        .header-name {
          font-size: 15px; font-weight: 700; color: #e6edf5;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .header-symbol { font-size: 11px; color: #8e9bae; }
        .header-price-wrap { text-align: right; flex-shrink: 0; }
        .header-price { font-size: 20px; font-weight: 700; color: #6fcf97; font-variant-numeric: tabular-nums; }
        .header-change { font-size: 12px; font-weight: 600; margin-top: 2px; font-variant-numeric: tabular-nums; }
        .header-change.positive { color: #2ecc71; }
        .header-change.negative { color: #e74c3c; }

        /* ---- BODY ---- */
        .token-info-body {
          display: flex;
          flex-direction: column;
          gap: 16px;
          flex: 1;
          min-height: 0;
        }

        /* ---- TOKEN PICKER (transparent) ---- */
        .token-picker {
          background: transparent;
          border: 1px solid rgba(35, 42, 54, 0.6);
          border-radius: 12px;
          overflow: hidden;
        }
        .picker-search {
          width: 100%;
          padding: 10px 14px;
          background: transparent;
          border: none;
          border-bottom: 1px solid rgba(35, 42, 54, 0.6);
          color: #e6edf5;
          font-size: 12px;
        }
        .picker-search:focus { outline: none; }
        .picker-list { max-height: 140px; overflow-y: auto; }
        .picker-row {
          display: grid;
          grid-template-columns: 20px 26px 1fr auto;
          gap: 10px;
          align-items: center;
          padding: 8px 14px;
          border-bottom: 1px solid rgba(30, 42, 58, 0.4);
          cursor: pointer;
          transition: background 0.15s;
        }
        .picker-row:last-child { border-bottom: none; }
        .picker-row:hover { background: rgba(108, 155, 210, 0.06); }
        .picker-row.active { background: rgba(108, 155, 210, 0.1); border-left: 3px solid #6c9bd2; padding-left: 11px; }
        .picker-rank { font-size: 11px; font-weight: 700; color: #6c9bd2; text-align: center; }
        .picker-logo, .picker-logo-placeholder {
          width: 24px; height: 24px; border-radius: 50%; object-fit: cover; flex-shrink: 0;
        }
        .picker-logo-placeholder {
          background: transparent; border: 1px solid #6c9bd2;
          display: flex; align-items: center; justify-content: center;
          color: #6c9bd2; font-weight: 700; font-size: 9px;
        }
        .picker-text { min-width: 0; }
        .picker-name { font-size: 12px; font-weight: 600; color: #e6edf5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .picker-symbol { font-size: 10px; color: #8e9bae; }
        .picker-right { text-align: right; }
        .picker-price { font-size: 11px; font-weight: 600; color: #e6edf5; font-variant-numeric: tabular-nums; }
        .picker-change { font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums; }
        .picker-change.positive { color: #2ecc71; }
        .picker-change.negative { color: #e74c3c; }
        .picker-empty { text-align: center; padding: 30px; color: #5a6e8a; font-size: 12px; }

        /* ---- TWO-COLUMN INFO CARD (equal height, transparent) ---- */
        .info-two-col {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 16px;
          flex: 1;
          min-height: 0;
          align-items: stretch;
        }
        .info-col, .chart-col {
          display: flex;
          flex-direction: column;
          background: transparent;
          border: 1px solid rgba(35, 42, 54, 0.6);
          border-radius: 12px;
          overflow: hidden;
          min-height: 0;
          height: 100%;
        }
        .col-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 12px 16px;
          background: transparent;
          border-bottom: 1px solid rgba(35, 42, 54, 0.6);
          font-size: 12px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 1px;
          text-transform: uppercase;
        }
        .chart-pair { font-size: 12px; color: #6fcf97; }

        /* LEFT: info list */
        .info-list {
          flex: 1;
          overflow-y: auto;
          padding: 8px 16px;
          display: flex;
          flex-direction: column;
        }
        .info-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 10px 0;
          border-bottom: 1px solid rgba(30, 42, 58, 0.4);
          gap: 12px;
        }
        .info-row:last-child { border-bottom: none; }
        .info-label { font-size: 12px; color: #8e9bae; font-weight: 500; white-space: nowrap; }
        .info-value { font-size: 13px; color: #e6edf5; font-weight: 600; text-align: right; word-break: break-all; }
        .info-value.mono { font-family: 'Courier New', monospace; font-size: 11px; }
        .info-value.verified { color: #6fcf97; }

        /* RIGHT: chart */
        .chart-wrapper {
          flex: 1;
          min-height: 0;
          background: transparent;
        }
        .chart-iframe { width: 100%; height: 100%; min-height: 320px; border: none; }
        .chart-empty { display: flex; align-items: center; justify-content: center; height: 100%; color: #5a6e8a; font-size: 13px; }

        /* Scrollbars */
        .picker-list::-webkit-scrollbar, .info-list::-webkit-scrollbar { width: 5px; }
        .picker-list::-webkit-scrollbar-thumb, .info-list::-webkit-scrollbar-thumb { background: #232a36; border-radius: 3px; }

        /* ---- MOBILE: single column ---- */
        @media (max-width: 900px) {
          .token-info-page { padding: 12px; gap: 12px; }
          .token-info-header { flex-direction: column; align-items: flex-start; gap: 8px; }
          .header-price-wrap { text-align: left; }
          .header-price { font-size: 18px; }
          .info-two-col { grid-template-columns: 1fr; }
          .info-col, .chart-col { min-height: auto; height: auto; }
          .chart-iframe { min-height: 280px; }
        }
      `}</style>
    </div>
  );
};

export default TokenInfo;
