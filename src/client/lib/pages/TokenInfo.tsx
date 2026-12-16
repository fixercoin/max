// src/client/lib/pages/TokenInfo.tsx
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAppContext } from '../../context/AppContext';
import { Connection, PublicKey } from '@solana/web3.js';
import { useDexScreenerPrice } from '../hooks/useDexScreenerPrice';

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const SOL_MINT = 'So11111111111111111111111111111111111111112';

const RPC_BY_NETWORK: Record<string, string> = {
  devnet: 'https://devnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
  mainnet: 'https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
  'mainnet-beta': 'https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
};

interface TradeRow {
  signature: string;
  timestamp: number;
  status: 'success' | 'failed';
}

interface ComputedPrice {
  price: number;
  change24h: number;
  volume24h: number;
  source: 'dexscreener' | 'pool' | 'none';
}

const TokenInfo: React.FC = () => {
  const {
    deployedTokens,
    selectedTokenForDetails,
    setSelectedTokenForDetails,
    setCurrentPage,
    dexClient,
    pools,
    wallet,
  } = useAppContext();

  const [searchQuery, setSearchQuery] = useState('');
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [loadingTrades, setLoadingTrades] = useState(false);
  const [swapAmount, setSwapAmount] = useState('');
  const [swapStatus, setSwapStatus] = useState('');
  const [swapDirection, setSwapDirection] = useState<'buy' | 'sell'>('buy');
  const [isSwapping, setIsSwapping] = useState(false);

  // Fetch DexScreener prices for all tokens + SOL (SOL is mainnet, indexed)
  const tokenMints = useMemo(
    () => [...deployedTokens.map((t) => t.mint), SOL_MINT],
    [deployedTokens]
  );
  const { tokenPrices } = useDexScreenerPrice(tokenMints);

  const solPriceUsd = tokenPrices[SOL_MINT]?.price ?? 0;

  // Price fallback: DexScreener → pool reserves × SOL price → none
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

      const priceInSol = solReserve / tokenReserve;
      return {
        price: priceInSol * solPriceUsd,
        change24h: 0,
        volume24h: 0,
        source: 'pool',
      };
    },
    [tokenPrices, pools, solPriceUsd]
  );

  const selectedToken = useMemo(
    () => deployedTokens.find((t) => t.mint === selectedTokenForDetails) || null,
    [deployedTokens, selectedTokenForDetails]
  );

  const network = selectedToken?.network || 'devnet';
  const rpcEndpoint = RPC_BY_NETWORK[network] || RPC_BY_NETWORK.devnet;

  useEffect(() => {
    if (!selectedTokenForDetails && deployedTokens.length > 0) {
      setSelectedTokenForDetails(deployedTokens[0].mint);
    }
  }, [deployedTokens, selectedTokenForDetails, setSelectedTokenForDetails]);

  // Ranked list with computed prices
  const ranked = useMemo(() => {
    return deployedTokens
      .map((t) => {
        const p = computePrice(t);
        return {
          token: t,
          price: p.price,
          change24h: p.change24h,
          volume24h: p.volume24h,
          source: p.source,
        };
      })
      .sort((a, b) => {
        // Sort by volume first, then by price (higher first), then by name
        if (b.volume24h !== a.volume24h) return b.volume24h - a.volume24h;
        if (b.price !== a.price) return b.price - a.price;
        return (a.token.name || '').localeCompare(b.token.name || '');
      });
  }, [deployedTokens, computePrice]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ranked;
    return ranked.filter(({ token }) =>
      token.name?.toLowerCase().includes(q) ||
      token.symbol?.toLowerCase().includes(q) ||
      token.mint?.toLowerCase().includes(q)
    );
  }, [ranked, searchQuery]);

  const poolsWithToken = useMemo(
    () =>
      (pools || []).filter(
        (p: any) =>
          p.tokenA === selectedTokenForDetails || p.tokenB === selectedTokenForDetails
      ),
    [pools, selectedTokenForDetails]
  );

  const solPool = useMemo(
    () =>
      poolsWithToken.find(
        (p: any) => p.tokenA === SOL_MINT || p.tokenB === SOL_MINT
      ) || null,
    [poolsWithToken]
  );

  const loadTrades = useCallback(async () => {
    if (!selectedTokenForDetails) return;
    setLoadingTrades(true);
    try {
      const connection = new Connection(rpcEndpoint, 'confirmed');
      const mintPubkey = new PublicKey(selectedTokenForDetails);

      const accounts = await connection.getParsedProgramAccounts(TOKEN_PROGRAM_ID, {
        filters: [
          { dataSize: 165 },
          { memcmp: { offset: 0, bytes: mintPubkey.toBase58() } },
        ],
      });

      const allSigs: any[] = [];
      for (const acc of accounts.slice(0, 5)) {
        try {
          const sigs = await connection.getSignaturesForAddress(acc.pubkey, { limit: 20 });
          allSigs.push(...sigs);
        } catch (e) { /* skip */ }
      }

      const unique = Array.from(new Map(allSigs.map((s) => [s.signature, s])).values());
      const rows: TradeRow[] = unique
        .sort((a: any, b: any) => (b.blockTime || 0) - (a.blockTime || 0))
        .slice(0, 20)
        .map((s: any) => ({
          signature: s.signature,
          timestamp: (s.blockTime || 0) * 1000,
          status: s.err ? 'failed' : 'success',
        }));

      setTrades(rows);
    } catch (e) {
      console.error('Failed to load trades:', e);
      setTrades([]);
    } finally {
      setLoadingTrades(false);
    }
  }, [selectedTokenForDetails, rpcEndpoint]);

  useEffect(() => {
    loadTrades();
  }, [loadTrades]);

  const handleSwap = async () => {
    if (!wallet || !dexClient || !selectedToken) {
      setSwapStatus('Connect wallet first');
      return;
    }
    const amt = parseFloat(swapAmount);
    if (isNaN(amt) || amt <= 0) {
      setSwapStatus('Enter a valid amount');
      return;
    }
    if (!solPool) {
      setSwapStatus('No SOL pool for this token — create a pool first');
      return;
    }

    const poolPubkey = new PublicKey(solPool.poolAddress);
    const solPubkey = new PublicKey(SOL_MINT);
    const userPubkey = new PublicKey(wallet.publicKey);

    const isSell = swapDirection === 'sell';
    const tokenDecimals = selectedToken.decimals ?? 6;
    const amountInRaw = isSell
      ? Math.floor(amt * Math.pow(10, tokenDecimals))
      : Math.floor(amt * 1e9);

    const tokenIn = isSell ? new PublicKey(selectedToken.mint) : solPubkey;
    const tokenOut = isSell ? solPubkey : new PublicKey(selectedToken.mint);

    setIsSwapping(true);
    try {
      if (!isSell) {
        setSwapStatus('Wrapping SOL to wSOL...');
        await dexClient.wrapSol(amountInRaw);
      }

      const balanceIn = await dexClient.getTokenBalance(tokenIn, userPubkey);
      if (balanceIn < amountInRaw) {
        const d = isSell ? tokenDecimals : 9;
        setSwapStatus(
          `Insufficient ${isSell ? selectedToken.symbol : 'SOL'} balance. ` +
          `Have: ${(balanceIn / Math.pow(10, d)).toFixed(6)}, Need: ${(amountInRaw / Math.pow(10, d)).toFixed(6)}`
        );
        return;
      }

      const validation = await dexClient.validateSwapPossibility(
        poolPubkey,
        tokenIn,
        tokenOut,
        amountInRaw,
        userPubkey
      );
      if (!validation.valid) {
        setSwapStatus(`Swap not possible: ${validation.error || 'unknown'}`);
        return;
      }

      setSwapStatus('Signing swap...');
      const sig = await dexClient.swap(poolPubkey, tokenIn, tokenOut, amountInRaw, 0);
      setSwapStatus(`✓ Swap confirmed: ${sig.slice(0, 16)}...`);
      setSwapAmount('');
      loadTrades();
    } catch (e: any) {
      setSwapStatus(`Swap failed: ${e?.message || e}`);
    } finally {
      setIsSwapping(false);
    }
  };

  const handleTokenClick = (mint: string) => {
    setSelectedTokenForDetails(mint);
    setCurrentPage('tokenDetail');
  };

  const tokenDecimals = selectedToken?.decimals ?? 6;
  const selectedPrice = selectedToken
    ? computePrice(selectedToken)
    : { price: 0, change24h: 0, volume24h: 0, source: 'none' as const };

  const formatPrice = (p: number): string => {
    if (p <= 0) return '—';
    if (p < 0.0001) return `$${p.toExponential(4)}`;
    if (p < 0.01) return `$${p.toFixed(6)}`;
    if (p < 1) return `$${p.toFixed(4)}`;
    if (p < 1000) return `$${p.toFixed(2)}`;
    return `$${p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const formatChange = (c: number): string => {
    if (c === 0) return '0.00%';
    return `${c >= 0 ? '+' : ''}${c.toFixed(2)}%`;
  };

  return (
    <div className="token-info-page">
      {/* Header: token name + live price + 24h change */}
      <div className="token-info-header">
        <div className="header-token-left">
          {selectedToken?.logo ? (
            <img src={selectedToken.logo} alt={selectedToken.symbol} className="header-logo" />
          ) : (
            <div className="header-logo-placeholder">
              {selectedToken?.symbol?.substring(0, 2) || '?'}
            </div>
          )}
          <div className="header-token-text">
            <div className="header-token-name">{selectedToken?.name || 'Select token'}</div>
            <div className="header-token-symbol">{selectedToken?.symbol}</div>
          </div>
        </div>

        <div className="header-price-wrap">
          <div className="header-price">
            {formatPrice(selectedPrice.price)}
          </div>
          <div className={`header-change ${selectedPrice.change24h >= 0 ? 'positive' : 'negative'}`}>
            {selectedPrice.source === 'pool'
              ? 'AMM SPOT'
              : selectedPrice.source === 'dexscreener'
                ? `${formatChange(selectedPrice.change24h)} 24h`
                : 'NO PRICE DATA'}
          </div>
        </div>
      </div>

      <div className="token-info-body">
        {/* LEFT: token list */}
        <div className="col-left">
          <div className="col-header">
            <span>TOKENS</span>
            <span className="col-count">{filtered.length}</span>
          </div>
          <div className="search-wrap">
            <input
              type="text"
              className="search-input"
              placeholder="Search tokens..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <div className="token-list">
            {filtered.length === 0 ? (
              <div className="list-empty">NO TOKENS</div>
            ) : (
              filtered.map(({ token, price, change24h, source }, idx) => (
                <div
                  key={token.mint}
                  className={`token-row ${selectedTokenForDetails === token.mint ? 'active' : ''}`}
                  onClick={() => handleTokenClick(token.mint)}
                >
                  <div className="token-row-rank">{idx + 1}</div>
                  <div className="token-row-main">
                    {token.logo ? (
                      <img src={token.logo} alt={token.symbol} className="token-row-logo" />
                    ) : (
                      <div className="token-row-logo-placeholder">
                        {token.symbol?.substring(0, 2)}
                      </div>
                    )}
                    <div className="token-row-text">
                      <div className="token-row-name">{token.name}</div>
                      <div className="token-row-symbol">{token.symbol}</div>
                    </div>
                  </div>
                  <div className="token-row-right">
                    <div className="token-row-price">
                      {formatPrice(price)}
                    </div>
                    <div className={`token-row-change ${change24h >= 0 ? 'positive' : 'negative'}`}>
                      {source === 'dexscreener'
                        ? formatChange(change24h)
                        : source === 'pool'
                          ? 'AMM'
                          : '—'}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* CENTER: chart */}
        <div className="col-center">
          <div className="chart-header">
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

        {/* RIGHT: swap + order book */}
        <div className="col-right">
          <div className="swap-panel">
            <div className="panel-header">SWAP</div>
            <div className="swap-body">
              <div className="swap-direction-tabs">
                <button
                  className={`swap-tab ${swapDirection === 'buy' ? 'active' : ''}`}
                  onClick={() => { setSwapDirection('buy'); setSwapStatus(''); }}
                >
                  BUY
                </button>
                <button
                  className={`swap-tab ${swapDirection === 'sell' ? 'active' : ''}`}
                  onClick={() => { setSwapDirection('sell'); setSwapStatus(''); }}
                >
                  SELL
                </button>
              </div>
              <input
                type="number"
                className="swap-input"
                placeholder={swapDirection === 'buy' ? 'SOL amount' : `${selectedToken?.symbol} amount`}
                value={swapAmount}
                onChange={(e) => setSwapAmount(e.target.value)}
              />
              <button
                className="swap-btn"
                onClick={handleSwap}
                disabled={!selectedToken || !wallet || isSwapping}
              >
                {isSwapping
                  ? 'PROCESSING...'
                  : swapDirection === 'buy'
                    ? `BUY ${selectedToken?.symbol || ''}`
                    : `SELL ${selectedToken?.symbol || ''}`}
              </button>
              {swapStatus && <div className="swap-status">{swapStatus}</div>}
              {!solPool && selectedToken && (
                <div className="swap-warning">No SOL pool — create a pool for this token first</div>
              )}
            </div>
          </div>

          <div className="orderbook-panel">
            <div className="panel-header">ORDER BOOK</div>
            <div className="orderbook-body">
              {poolsWithToken.length > 0 && (
                <div className="orderbook-section">
                  <div className="orderbook-section-title">POOL RESERVES</div>
                  {poolsWithToken.map((pool: any, idx: number) => {
                    const isTokenA = pool.tokenA === selectedTokenForDetails;
                    const decA = isTokenA ? tokenDecimals : 9;
                    const decB = isTokenA ? 9 : tokenDecimals;
                    const reserveA = Number(pool.reserveA || 0) / Math.pow(10, decA);
                    const reserveB = Number(pool.reserveB || 0) / Math.pow(10, decB);
                    return (
                      <div key={idx} className="pool-reserve-row">
                        <div className="pool-reserve-pair">{pool.symbolA}/{pool.symbolB}</div>
                        <div className="pool-reserve-values">
                          <span>{reserveA.toLocaleString()} {pool.symbolA}</span>
                          <span>{reserveB.toLocaleString()} {pool.symbolB}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="orderbook-section">
                <div className="orderbook-section-title">RECENT TRADES</div>
                {loadingTrades ? (
                  <div className="orderbook-empty">Loading…</div>
                ) : trades.length === 0 ? (
                  <div className="orderbook-empty">No trades yet</div>
                ) : (
                  <div className="trades-list">
                    {trades.map((t) => (
                      <div key={t.signature} className="trade-row">
                        <span className={`trade-status ${t.status}`}>{t.status === 'success' ? '✓' : '✗'}</span>
                        <span className="trade-sig">
                          {t.signature.slice(0, 10)}...{t.signature.slice(-6)}
                        </span>
                        <span className="trade-time">
                          {new Date(t.timestamp).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .token-info-page { display: flex; flex-direction: column; width: 100%; min-height: 100vh; background: linear-gradient(135deg, #0f1419 0%, #151d28 100%); color: #e6edf5; }
        .token-info-header { display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; background: rgba(12, 17, 26, 0.95); border-bottom: 1px solid #232a36; gap: 16px; }
        .header-token-left { display: flex; align-items: center; gap: 12px; min-width: 0; }
        .header-logo, .header-logo-placeholder { width: 44px; height: 44px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
        .header-logo-placeholder { background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); display: flex; align-items: center; justify-content: center; color: white; font-weight: 700; font-size: 15px; }
        .header-token-text { min-width: 0; }
        .header-token-name { font-size: 16px; font-weight: 700; color: #e6edf5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .header-token-symbol { font-size: 12px; color: #8e9bae; }
        .header-price-wrap { text-align: right; flex-shrink: 0; }
        .header-price { font-size: 22px; font-weight: 700; color: #6fcf97; font-variant-numeric: tabular-nums; }
        .header-change { font-size: 12px; font-weight: 600; margin-top: 2px; letter-spacing: 0.5px; }
        .header-change.positive { color: #2ecc71; }
        .header-change.negative { color: #e74c3c; }
        .token-info-body { display: grid; grid-template-columns: 300px 1fr 340px; gap: 12px; padding: 12px; flex: 1; min-height: 0; }
        .col-left { display: flex; flex-direction: column; background: rgba(12, 17, 26, 0.9); border: 1px solid #232a36; border-radius: 12px; overflow: hidden; min-height: 0; }
        .col-header { display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #232a36; font-size: 12px; font-weight: 700; color: #6c9bd2; letter-spacing: 1px; }
        .col-count { background: #6c9bd2; color: white; padding: 2px 8px; border-radius: 4px; font-size: 11px; }
        .search-wrap { padding: 10px; border-bottom: 1px solid #232a36; }
        .search-input { width: 100%; padding: 8px 10px; background: #0a0e15; border: 1px solid #232a36; border-radius: 6px; color: #e6edf5; font-size: 12px; }
        .search-input:focus { outline: none; border-color: #6c9bd2; }
        .token-list { flex: 1; overflow-y: auto; }
        .token-row { display: grid; grid-template-columns: 22px 1fr auto; gap: 8px; align-items: center; padding: 10px 12px; border-bottom: 1px solid #1e2a3a; cursor: pointer; transition: background 0.15s; }
        .token-row:hover { background: rgba(108, 155, 210, 0.08); }
        .token-row.active { background: rgba(108, 155, 210, 0.15); border-left: 3px solid #6c9bd2; padding-left: 9px; }
        .token-row-rank { font-size: 11px; font-weight: 700; color: #6c9bd2; text-align: center; }
        .token-row-main { display: flex; align-items: center; gap: 8px; min-width: 0; }
        .token-row-logo, .token-row-logo-placeholder { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
        .token-row-logo-placeholder { background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); display: flex; align-items: center; justify-content: center; color: white; font-weight: 700; font-size: 10px; }
        .token-row-text { min-width: 0; }
        .token-row-name { font-size: 12px; font-weight: 600; color: #e6edf5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .token-row-symbol { font-size: 10px; color: #8e9bae; }
        .token-row-right { text-align: right; flex-shrink: 0; }
        .token-row-price { font-size: 11px; font-weight: 600; color: #e6edf5; font-variant-numeric: tabular-nums; }
        .token-row-change { font-size: 10px; font-weight: 600; font-variant-numeric: tabular-nums; }
        .token-row-change.positive { color: #2ecc71; }
        .token-row-change.negative { color: #e74c3c; }
        .list-empty { text-align: center; padding: 40px 16px; color: #5a6e8a; font-size: 12px; }
        .col-center { display: flex; flex-direction: column; background: rgba(12, 17, 26, 0.9); border: 1px solid #232a36; border-radius: 12px; overflow: hidden; min-height: 0; }
        .chart-header { display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #232a36; font-size: 12px; font-weight: 700; color: #6c9bd2; letter-spacing: 1px; }
        .chart-pair { font-size: 12px; color: #6fcf97; }
        .chart-wrapper { flex: 1; min-height: 0; background: #0c111a; }
        .chart-iframe { width: 100%; height: 100%; min-height: 400px; border: none; }
        .chart-empty { display: flex; align-items: center; justify-content: center; height: 100%; color: #5a6e8a; font-size: 14px; }
        .col-right { display: flex; flex-direction: column; gap: 12px; min-height: 0; overflow-y: auto; }
        .swap-panel, .orderbook-panel { background: rgba(12, 17, 26, 0.9); border: 1px solid #232a36; border-radius: 12px; overflow: hidden; flex-shrink: 0; }
        .panel-header { padding: 12px 14px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #232a36; font-size: 12px; font-weight: 700; color: #6c9bd2; letter-spacing: 1px; }
        .swap-body { padding: 14px; display: flex; flex-direction: column; gap: 10px; }
        .swap-direction-tabs { display: flex; gap: 6px; }
        .swap-tab { flex: 1; padding: 8px; background: #0a0e15; border: 1px solid #232a36; border-radius: 6px; color: #8e9bae; font-size: 11px; font-weight: 700; cursor: pointer; letter-spacing: 1px; }
        .swap-tab.active { background: rgba(108, 155, 210, 0.2); border-color: #6c9bd2; color: #6c9bd2; }
        .swap-tab:first-child.active { background: rgba(46, 204, 113, 0.15); border-color: #2ecc71; color: #2ecc71; }
        .swap-tab:last-child.active { background: rgba(231, 76, 60, 0.15); border-color: #e74c3c; color: #e74c3c; }
        .swap-input { width: 100%; padding: 10px 12px; background: #0a0e15; border: 1px solid #232a36; border-radius: 6px; color: #e6edf5; font-size: 13px; }
        .swap-input:focus { outline: none; border-color: #6c9bd2; }
        .swap-btn { padding: 11px; background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); border: none; border-radius: 6px; color: white; font-size: 12px; font-weight: 700; cursor: pointer; letter-spacing: 1px; }
        .swap-btn:disabled { opacity: 0.5; cursor: not-allowed; }
        .swap-status { font-size: 11px; color: #8e9bae; text-align: center; word-break: break-all; }
        .swap-warning { font-size: 11px; color: #f39c12; text-align: center; padding: 8px; background: rgba(243, 156, 18, 0.1); border-radius: 6px; border-left: 3px solid #f39c12; }
        .orderbook-body { padding: 12px 14px; }
        .orderbook-section { margin-bottom: 16px; }
        .orderbook-section:last-child { margin-bottom: 0; }
        .orderbook-section-title { font-size: 10px; font-weight: 700; color: #8e9bae; letter-spacing: 1px; margin-bottom: 8px; }
        .pool-reserve-row { padding: 8px; background: #0a0e15; border-radius: 6px; margin-bottom: 6px; }
        .pool-reserve-pair { font-size: 11px; font-weight: 600; color: #6c9bd2; margin-bottom: 4px; }
        .pool-reserve-values { display: flex; flex-direction: column; gap: 2px; font-size: 10px; color: #c9d4e3; }
        .trades-list { display: flex; flex-direction: column; gap: 4px; max-height: 200px; overflow-y: auto; }
        .trade-row { display: grid; grid-template-columns: 14px 1fr 64px; align-items: center; gap: 6px; padding: 5px 6px; background: #0a0e15; border-radius: 4px; font-size: 10px; }
        .trade-status.success { color: #2ecc71; }
        .trade-status.failed { color: #e74c3c; }
        .trade-sig { font-family: 'Courier New', monospace; color: #8e9bae; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .trade-time { color: #5a6e8a; text-align: right; }
        .orderbook-empty { text-align: center; color: #5a6e8a; font-size: 11px; padding: 20px 0; }
        .token-list::-webkit-scrollbar, .trades-list::-webkit-scrollbar, .col-right::-webkit-scrollbar { width: 5px; }
        .token-list::-webkit-scrollbar-thumb, .trades-list::-webkit-scrollbar-thumb, .col-right::-webkit-scrollbar-thumb { background: #232a36; border-radius: 3px; }
        @media (max-width: 1024px) {
          .token-info-body { grid-template-columns: 1fr; gap: 12px; }
          .col-left { max-height: 300px; }
          .chart-iframe { min-height: 350px; }
          .col-right { overflow-y: visible; }
        }
        @media (max-width: 600px) {
          .token-info-header { flex-direction: column; align-items: flex-start; gap: 8px; }
          .header-price-wrap { text-align: left; }
          .header-price { font-size: 18px; }
        }
      `}</style>
    </div>
  );
};

export default TokenInfo;
