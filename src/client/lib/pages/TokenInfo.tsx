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

type MobileTab = 'chart' | 'swap' | 'holder' | 'info';

const TokenInfo: React.FC = () => {
  const {
    deployedTokens,
    selectedTokenForDetails,
    setSelectedTokenForDetails,
    dexClient,
    pools,
    wallet,
  } = useAppContext();

  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearch, setMobileSearch] = useState('');
  const [mobileSelectedMint, setMobileSelectedMint] = useState<string | null>(null);
  const [trades, setTrades] = useState<TradeRow[]>([]);
  const [loadingTrades, setLoadingTrades] = useState(false);
  const [swapAmount, setSwapAmount] = useState('');
  const [swapStatus, setSwapStatus] = useState('');
  const [swapDirection, setSwapDirection] = useState<'buy' | 'sell'>('buy');
  const [isSwapping, setIsSwapping] = useState(false);
  const [solBalance, setSolBalance] = useState<number | null>(null);
  const [tokenBalance, setTokenBalance] = useState<number | null>(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>('chart');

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

  const selectedToken = useMemo(
    () => deployedTokens.find((t) => t.mint === selectedTokenForDetails) || null,
    [deployedTokens, selectedTokenForDetails]
  );

  const mobileSelectedToken = useMemo(
    () => deployedTokens.find((t) => t.mint === mobileSelectedMint) || null,
    [deployedTokens, mobileSelectedMint]
  );

  const network = selectedToken?.network || 'devnet';
  const rpcEndpoint = RPC_BY_NETWORK[network] || RPC_BY_NETWORK.devnet;

  useEffect(() => {
    if (!selectedTokenForDetails && deployedTokens.length > 0) {
      setSelectedTokenForDetails(deployedTokens[0].mint);
    }
  }, [deployedTokens, selectedTokenForDetails, setSelectedTokenForDetails]);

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

  // Mobile: if search is empty, show all deployed tokens; if typed, filter
  const mobileFiltered = useMemo(() => {
    const q = mobileSearch.trim().toLowerCase();
    if (!q) return ranked;
    return ranked.filter(({ token }) =>
      token.name?.toLowerCase().includes(q) ||
      token.symbol?.toLowerCase().includes(q) ||
      token.mint?.toLowerCase().includes(q)
    );
  }, [ranked, mobileSearch]);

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

  const selectedPrice = selectedToken
    ? computePrice(selectedToken)
    : { price: 0, change24h: 0, volume24h: 0, source: 'none' as const };

  const priceNow = selectedPrice.price;
  const change = selectedPrice.change24h;
  const high24h = priceNow > 0 ? priceNow * (1 + Math.max(change, 0) / 100) : 0;
  const low24h = priceNow > 0 ? priceNow * (1 - Math.max(-change, 0) / 100) : 0;

  const tokenDecimals = selectedToken?.decimals ?? 6;

  const volSOL = useMemo(() => {
    if (!solPool) return 0;
    const isTokenA = solPool.tokenA === selectedTokenForDetails;
    const solReserve = Number(isTokenA ? solPool.reserveB : solPool.reserveA) / 1e9;
    return solReserve;
  }, [solPool, selectedTokenForDetails]);

  const volToken = useMemo(() => {
    if (!solPool) return 0;
    const isTokenA = solPool.tokenA === selectedTokenForDetails;
    const tokenReserve =
      Number(isTokenA ? solPool.reserveA : solPool.reserveB) /
      Math.pow(10, tokenDecimals);
    return tokenReserve;
  }, [solPool, selectedTokenForDetails, tokenDecimals]);

  const volUSDT = selectedPrice.volume24h > 0
    ? selectedPrice.volume24h
    : volSOL * solPriceUsd;

  const BONDING_CURVE_MIN_SOL = 1;
  const BONDING_CURVE_MAX_SOL = 85;
  const currentSolReserve = volSOL;
  const curveProgress = useMemo(() => {
    if (currentSolReserve <= 0) return 0;
    const range = BONDING_CURVE_MAX_SOL - BONDING_CURVE_MIN_SOL;
    if (range <= 0) return 100;
    const progress = ((currentSolReserve - BONDING_CURVE_MIN_SOL) / range) * 100;
    return Math.max(0, Math.min(100, progress));
  }, [currentSolReserve]);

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

  useEffect(() => { loadTrades(); }, [loadTrades]);

  const loadBalances = useCallback(async () => {
    if (!wallet || !dexClient || !selectedTokenForDetails) {
      setSolBalance(null);
      setTokenBalance(null);
      return;
    }
    setLoadingBalance(true);
    try {
      const userPubkey = new PublicKey(wallet.publicKey);

      // Native SOL balance from RPC (not wSOL ATA)
      const connection = new Connection(rpcEndpoint, 'confirmed');
      const lamports = await connection.getBalance(userPubkey);
      setSolBalance(lamports / 1e9);

      // SPL token balance
      const tokenPubkey = new PublicKey(selectedTokenForDetails);
      const tokBal = await dexClient.getTokenBalance(tokenPubkey, userPubkey);
      setTokenBalance(Number(tokBal) / Math.pow(10, tokenDecimals));
    } catch (e) {
      console.error('Failed to load balances:', e);
    } finally {
      setLoadingBalance(false);
    }
  }, [wallet, dexClient, selectedTokenForDetails, tokenDecimals, rpcEndpoint]);

  useEffect(() => { loadBalances(); }, [loadBalances]);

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
    const amountInRaw = isSell
      ? Math.floor(amt * Math.pow(10, tokenDecimals))
      : Math.floor(amt * 1e9);

    const tokenIn = isSell ? new PublicKey(selectedToken.mint) : solPubkey;
    const tokenOut = isSell ? solPubkey : new PublicKey(selectedToken.mint);

    setIsSwapping(true);
    try {
      if (!isSell) {
        const connection = new Connection(rpcEndpoint, 'confirmed');
        const native = await connection.getBalance(userPubkey);
        if (native < amountInRaw) {
          setSwapStatus(
            `Insufficient SOL balance. Have: ${(native / 1e9).toFixed(6)}, Need: ${(amountInRaw / 1e9).toFixed(6)}`
          );
          return;
        }
        setSwapStatus('Wrapping SOL to wSOL...');
        await dexClient.wrapSol(amountInRaw);
      } else {
        const balanceIn = await dexClient.getTokenBalance(tokenIn, userPubkey);
        if (balanceIn < amountInRaw) {
          setSwapStatus(
            `Insufficient ${selectedToken.symbol} balance. ` +
            `Have: ${(balanceIn / Math.pow(10, tokenDecimals)).toFixed(6)}, Need: ${(amountInRaw / Math.pow(10, tokenDecimals)).toFixed(6)}`
          );
          return;
        }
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
      loadBalances();
    } catch (e: any) {
      setSwapStatus(`Swap failed: ${e?.message || e}`);
    } finally {
      setIsSwapping(false);
    }
  };

  const handleTokenSelect = (mint: string) => {
    setSelectedTokenForDetails(mint);
  };

  const handleMobileTokenSelect = (mint: string) => {
    setMobileSelectedMint(mint);
    setSelectedTokenForDetails(mint);
    setMobileTab('chart');
    setTimeout(() => {
      document.querySelector('.mobile-detail')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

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
    return `${addr.slice(0, 4)}...${addr.slice(-4)}`;
  };

  const handleCopyAddress = () => {
    if (!selectedToken) return;
    navigator.clipboard.writeText(selectedToken.mint);
    setCopiedAddress(true);
    setTimeout(() => setCopiedAddress(false), 1500);
  };

  const maxAmount = swapDirection === 'buy' ? solBalance ?? 0 : tokenBalance ?? 0;

  const tokenSymbol = selectedToken?.symbol || '';
  const quoteSymbol = 'USDT';
  const tradingPair = `${tokenSymbol}${quoteSymbol}`;

  const changeDisplay = selectedPrice.source === 'none'
    ? '—'
    : selectedPrice.change24h === 0
      ? '—'
      : formatChange(selectedPrice.change24h);

  const marqueeItems = ranked.map(({ token, price, change24h, source }) => (
    <span key={token.mint} className="marquee-item">
      <span className="marquee-symbol">{token.symbol}</span>
      <span className="marquee-price">{formatPrice(price)}</span>
      <span className="marquee-change">
        {source === 'none' ? '—' : change24h === 0 ? '—' : formatChange(change24h)}
      </span>
    </span>
  ));

  const renderSwapPanel = () => (
    <div className="swap-panel">
      <div className="panel-header">SWAP</div>
      <div className="swap-body">
        <div className="swap-direction-tabs">
          <button
            className={`swap-tab ${swapDirection === 'buy' ? 'active' : ''}`}
            onClick={() => { setSwapDirection('buy'); setSwapStatus(''); setSwapAmount(''); }}
          >
            BUY
          </button>
          <button
            className={`swap-tab ${swapDirection === 'sell' ? 'active' : ''}`}
            onClick={() => { setSwapDirection('sell'); setSwapStatus(''); setSwapAmount(''); }}
          >
            SELL
          </button>
        </div>

        <div className="amount-label-row">
          <span className="amount-label">
            {swapDirection === 'buy' ? 'SOL AMOUNT' : `${tokenSymbol || 'TOKEN'} AMOUNT`}
          </span>
        </div>

        <div className="amount-input-line">
          <input
            type="number"
            className="amount-input-flat"
            placeholder={swapDirection === 'buy' ? 'Enter SOL amount' : `Enter ${tokenSymbol} amount`}
            value={swapAmount}
            onChange={(e) => setSwapAmount(e.target.value)}
            min="0"
            step="any"
          />
          <span className="input-currency-inline">
            {swapDirection === 'buy' ? 'SOL' : tokenSymbol}
          </span>
        </div>

        {wallet && (
          <div className="balance-under-input">
            <span className="balance-text">
              {loadingBalance
                ? 'Balance: loading...'
                : `Balance: ${
                    swapDirection === 'buy'
                      ? (solBalance ?? 0).toFixed(2)
                      : (tokenBalance ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })
                  } ${swapDirection === 'buy' ? 'SOL' : tokenSymbol}`}
            </span>
            <button
              type="button"
              className="max-btn"
              onClick={() => {
                if (maxAmount > 0) {
                  const val = swapDirection === 'buy' ? Math.max(0, maxAmount - 0.01) : maxAmount;
                  setSwapAmount(val.toString());
                }
              }}
              disabled={maxAmount <= 0}
            >
              MAX
            </button>
          </div>
        )}

        <button
          className="swap-btn"
          onClick={handleSwap}
          disabled={!selectedToken || !wallet || isSwapping}
        >
          {isSwapping
            ? 'PROCESSING...'
            : swapDirection === 'buy'
              ? `BUY ${tokenSymbol}`
              : `SELL ${tokenSymbol}`}
        </button>
        {swapStatus && <div className="swap-status">{swapStatus}</div>}
        {!solPool && selectedToken && (
          <div className="swap-warning">No SOL pool — create a pool for this token first</div>
        )}
      </div>
    </div>
  );

  const renderBondingPanel = () => (
    <div className="bonding-panel">
      <div className="panel-header">BONDING CURVE</div>
      <div className="bonding-body">
        <div className="bonding-stats">
          <div className="bonding-stat">
            <span className="bonding-stat-label">MIN</span>
            <span className="bonding-stat-value">{BONDING_CURVE_MIN_SOL} SOL</span>
          </div>
          <div className="bonding-stat">
            <span className="bonding-stat-label">CURRENT</span>
            <span className="bonding-stat-value">{currentSolReserve.toFixed(2)} SOL</span>
          </div>
          <div className="bonding-stat">
            <span className="bonding-stat-label">MAX</span>
            <span className="bonding-stat-value">{BONDING_CURVE_MAX_SOL} SOL</span>
          </div>
        </div>

        <div className="bonding-bar-track">
          <div
            className="bonding-bar-fill"
            style={{ width: `${curveProgress}%` }}
          />
        </div>

        <div className="bonding-progress-row">
          <span className="bonding-progress-text">
            {curveProgress.toFixed(1)}% COMPLETED
          </span>
          <span className="bonding-remaining-text">
            {(BONDING_CURVE_MAX_SOL - currentSolReserve > 0
              ? BONDING_CURVE_MAX_SOL - currentSolReserve
              : 0
            ).toFixed(2)}{' '}
            SOL TO GRADUATE
          </span>
        </div>
      </div>
    </div>
  );

  const renderOrderbookPanel = () => (
    <div className="orderbook-panel">
      <div className="panel-header">ORDER BOOK</div>
      <div className="orderbook-body">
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
  );

  const mobilePrice = mobileSelectedToken ? computePrice(mobileSelectedToken) : null;
  const mobilePriceNow = mobilePrice?.price ?? 0;
  const mobileChange = mobilePrice?.change24h ?? 0;
  const mobileHigh24h = mobilePriceNow > 0 ? mobilePriceNow * (1 + Math.max(mobileChange, 0) / 100) : 0;
  const mobileLow24h = mobilePriceNow > 0 ? mobilePriceNow * (1 - Math.max(-mobileChange, 0) / 100) : 0;
  const mobileChangeDisplay = !mobilePrice || mobilePrice.source === 'none'
    ? '—'
    : mobileChange === 0
      ? '—'
      : formatChange(mobileChange);

  return (
    <div className="token-info-page">
      {/* MOBILE */}
      <div className="mobile-header">
        <div className="mobile-search-wrap">
          <input
            type="text"
            className="mobile-search-input"
            placeholder="Search tokens by name, symbol, or mint..."
            value={mobileSearch}
            onChange={(e) => {
              setMobileSearch(e.target.value);
              if (mobileSelectedMint) setMobileSelectedMint(null);
            }}
          />
        </div>

        {/* ALL deployed token cards (or search-filtered) always shown under the search field */}
        <div className="mobile-token-list">
          {mobileFiltered.length === 0 ? (
            <div className="mobile-list-empty">
              {deployedTokens.length === 0
                ? 'NO TOKENS DEPLOYED YET'
                : 'NO TOKENS MATCH YOUR SEARCH'}
            </div>
          ) : (
            mobileFiltered.map(({ token, price, change24h, source }, idx) => (
              <div
                key={token.mint}
                className={`mobile-token-row ${mobileSelectedMint === token.mint ? 'active' : ''}`}
                onClick={() => handleMobileTokenSelect(token.mint)}
              >
                <div className="mobile-token-rank">{idx + 1}</div>
                {token.logo ? (
                  <img src={token.logo} alt={token.symbol} className="mobile-token-logo" />
                ) : (
                  <div className="mobile-token-logo-placeholder">
                    {token.symbol?.substring(0, 2)}
                  </div>
                )}
                <div className="mobile-token-text">
                  <div className="mobile-token-name">{token.name}</div>
                  <div className="mobile-token-symbol">{token.symbol}</div>
                </div>
                <div className="mobile-token-right">
                  <div className="mobile-token-price">{formatPrice(price)}</div>
                  <div className="mobile-token-change">
                    {source === 'none' ? '—' : change24h === 0 ? '—' : formatChange(change24h)}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Selected token detail card — shown after user clicks a token card or search result */}
        {mobileSelectedToken && mobilePrice && (
          <div className="mobile-detail">
            <div className="mobile-detail-head">
              {mobileSelectedToken.logo ? (
                <img src={mobileSelectedToken.logo} alt={mobileSelectedToken.symbol} className="mobile-detail-logo" />
              ) : (
                <div className="mobile-detail-logo-placeholder">
                  {mobileSelectedToken.symbol?.substring(0, 2)}
                </div>
              )}
              <div className="mobile-detail-title">
                <div className="mobile-detail-name">{mobileSelectedToken.name}</div>
                <div className="mobile-detail-symbol">{mobileSelectedToken.symbol} / USDT</div>
              </div>
              <div className="mobile-detail-price">
                <div className="mobile-detail-price-val">{formatPrice(mobilePriceNow)}</div>
                <div className="mobile-detail-price-chg">{mobileChangeDisplay}</div>
              </div>
            </div>

            <div className="mobile-tabs">
              {(['chart', 'swap', 'holder', 'info'] as const).map((tab) => (
                <button
                  key={tab}
                  className={`mobile-tab ${mobileTab === tab ? 'active' : ''}`}
                  onClick={() => setMobileTab(tab)}
                >
                  {tab.toUpperCase()}
                </button>
              ))}
            </div>

            {mobileTab === 'chart' && (
              <div className="mobile-tab-panel">
                <iframe
                  src={`https://birdeye.so/token/${mobileSelectedMint}?chain=solana`}
                  className="chart-iframe"
                  title="Token Chart"
                  allow="clipboard-write"
                />
              </div>
            )}

            {mobileTab === 'swap' && (
              <div className="mobile-tab-panel">
                {renderSwapPanel()}
                {renderBondingPanel()}
              </div>
            )}

            {mobileTab === 'holder' && (
              <div className="mobile-tab-panel">
                {renderOrderbookPanel()}
              </div>
            )}

            {mobileTab === 'info' && (
              <div className="mobile-tab-panel">
                <div className="mobile-info-grid">
                  <div><span>PRICE</span><span>{formatPrice(mobilePriceNow)}</span></div>
                  <div><span>24h CHANGE</span><span>{mobileChangeDisplay}</span></div>
                  <div><span>24h HIGH</span><span>{formatPrice(mobileHigh24h)}</span></div>
                  <div><span>24h LOW</span><span>{formatPrice(mobileLow24h)}</span></div>
                  <div><span>24h VOL(USDT)</span><span>{formatLarge(mobilePrice.volume24h)}</span></div>
                  <div><span>24h VOL({mobileSelectedToken.symbol || 'TOKEN'})</span><span>{formatLarge(volToken)}</span></div>
                  <div><span>NETWORK</span><span>SOLANA</span></div>
                  <div>
                    <span>MINT</span>
                    <span className="mobile-mint-row" onClick={handleCopyAddress}>
                      {shortAddress(mobileSelectedToken.mint)}
                      {copiedAddress ? ' ✓' : ''}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* DESKTOP */}
      <div className="desktop-layout">
        <div className="desktop-marquee">
          <div className="desktop-marquee-track">
            {marqueeItems}
            {marqueeItems}
          </div>
        </div>

        <div className="token-info-header">
          <div className="header-single-line">
            {selectedToken?.logo ? (
              <img src={selectedToken.logo} alt={selectedToken.symbol} className="header-logo" />
            ) : (
              <div className="header-logo-placeholder">
                {selectedToken?.symbol?.substring(0, 2) || '?'}
              </div>
            )}

            <span className="hdr-pair">{tradingPair}</span>

            <span className="hdr-sep" />

            <div className="hdr-block">
              <div className="hdr-line-top">{formatPrice(selectedPrice.price)}</div>
              <div className="hdr-line-bottom">{changeDisplay}</div>
            </div>

            <span className="hdr-sep" />

            <div className="hdr-block">
              <div className="hdr-line-top">24h HIGH</div>
              <div className="hdr-line-bottom">{formatPrice(high24h)}</div>
            </div>

            <div className="hdr-block">
              <div className="hdr-line-top">24h LOW</div>
              <div className="hdr-line-bottom">{formatPrice(low24h)}</div>
            </div>

            <div className="hdr-block">
              <div className="hdr-line-top">24h VOL(USDT)</div>
              <div className="hdr-line-bottom">{formatLarge(volUSDT)}</div>
            </div>

            <div className="hdr-block">
              <div className="hdr-line-top">24h VOL({tokenSymbol || 'TOKEN'})</div>
              <div className="hdr-line-bottom">{formatLarge(volToken)}</div>
            </div>

            <div className="hdr-spacer" />

            <div className="hdr-inline-group">
              <span className="hdr-inline-label">NETWORKS</span>
              <span className="hdr-inline-value">SOLANA</span>
            </div>

            <span className="hdr-sep" />

            <div className="hdr-inline-group">
              <span className="hdr-inline-label">TOKEN TAGS</span>
              <span className="hdr-tag">LAYER 1</span>
              <span className="hdr-tag">HIGH PERFORMANCE</span>
              <span className="hdr-tag hdr-tag-hot">HOT</span>
            </div>
          </div>
        </div>

        <div className="token-info-body">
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
                    onClick={() => handleTokenSelect(token.mint)}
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
                      <div className="token-row-price">{formatPrice(price)}</div>
                      <div className="token-row-change">
                        {source === 'none' ? '—' : change24h === 0 ? '—' : formatChange(change24h)}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="col-center">
            <div className="chart-header">
              <span>CHART</span>
              {selectedToken && <span className="chart-pair">{tradingPair}</span>}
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

          <div className="col-right">
            {renderSwapPanel()}
            {renderBondingPanel()}
            {renderOrderbookPanel()}
          </div>
        </div>
      </div>

      <style>{`
        .token-info-page { display: flex; flex-direction: column; width: 100%; min-height: 100vh; background: linear-gradient(135deg, #0f1419 0%, #151d28 100%); color: #e6edf5; }

        .mobile-header { display: none; }
        .desktop-layout { display: flex; flex-direction: column; width: 100%; }

        .desktop-marquee {
          width: 100%;
          overflow: hidden;
          background: linear-gradient(90deg, rgba(108, 155, 210, 0.15), rgba(108, 155, 210, 0.05), rgba(108, 155, 210, 0.15));
          border-bottom: 1px solid #232a36;
          padding: 8px 0;
        }
        .desktop-marquee-track {
          display: inline-flex;
          white-space: nowrap;
          animation: marquee 30s linear infinite;
          font-size: 12px;
          font-weight: 700;
          letter-spacing: 1px;
        }
        @keyframes marquee {
          0% { transform: translateX(0); }
          100% { transform: translateX(-50%); }
        }
        .marquee-item {
          display: inline-flex;
          align-items: baseline;
          gap: 8px;
          padding: 0 24px;
          border-right: 1px solid #232a36;
        }
        .marquee-symbol { color: #ffffff; font-weight: 800; }
        .marquee-price { color: #ffffff; font-variant-numeric: tabular-nums; }
        .marquee-change { color: #ffffff; }

        .token-info-header {
          padding: 10px 20px;
          background: rgba(12, 17, 26, 0.95);
          border-bottom: 1px solid #232a36;
        }
        .header-single-line {
          display: flex;
          flex-wrap: nowrap;
          align-items: center;
          gap: 12px;
          overflow-x: auto;
          white-space: nowrap;
          padding-bottom: 2px;
        }
        .header-single-line::-webkit-scrollbar { height: 3px; }
        .header-single-line::-webkit-scrollbar-thumb { background: #232a36; border-radius: 2px; }

        .header-logo, .header-logo-placeholder {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          object-fit: cover;
          flex-shrink: 0;
        }
        .header-logo-placeholder {
          background: #ffffff;
          color: #0f1419;
          display: flex;
          align-items: center;
          justify-content: center;
          font-weight: 700;
          font-size: 12px;
        }

        .hdr-sep {
          display: inline-block;
          width: 1px;
          height: 28px;
          background: #ffffff;
          flex-shrink: 0;
          opacity: 0.6;
        }

        .hdr-spacer { flex: 1; min-width: 12px; }

        .hdr-pair {
          font-size: 12px;
          font-weight: 800;
          color: #ffffff;
          letter-spacing: 0.5px;
          flex-shrink: 0;
        }

        .hdr-block {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
          flex-shrink: 0;
        }
        .hdr-line-top {
          font-size: 12px;
          font-weight: 700;
          color: #ffffff;
          letter-spacing: 0.5px;
          font-variant-numeric: tabular-nums;
        }
        .hdr-line-bottom {
          font-size: 12px;
          font-weight: 600;
          color: #ffffff;
          letter-spacing: 0.5px;
          font-variant-numeric: tabular-nums;
        }

        .hdr-inline-group {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-shrink: 0;
        }
        .hdr-inline-label {
          font-size: 12px;
          font-weight: 700;
          color: #ffffff;
          letter-spacing: 0.5px;
          text-transform: uppercase;
        }
        .hdr-inline-value {
          font-size: 12px;
          font-weight: 600;
          color: #ffffff;
          text-transform: uppercase;
        }
        .hdr-tag {
          padding: 1px 6px;
          background: transparent;
          border: 1px solid #ffffff;
          border-radius: 3px;
          font-size: 12px;
          font-weight: 600;
          color: #ffffff;
          letter-spacing: 0.5px;
          text-transform: uppercase;
        }
        .hdr-tag-hot {
          background: #ffffff;
          color: #0f1419;
        }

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
        .token-row-change { font-size: 10px; font-weight: 600; color: #e6edf5; font-variant-numeric: tabular-nums; }
        .list-empty { text-align: center; padding: 40px 16px; color: #5a6e8a; font-size: 12px; }

        .col-center { display: flex; flex-direction: column; background: rgba(12, 17, 26, 0.9); border: 1px solid #232a36; border-radius: 12px; overflow: hidden; min-height: 0; }
        .chart-header { display: flex; justify-content: space-between; align-items: center; padding: 12px 14px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #232a36; font-size: 12px; font-weight: 700; color: #6c9bd2; letter-spacing: 1px; }
        .chart-pair { font-size: 12px; color: #6fcf97; }
        .chart-wrapper { flex: 1; min-height: 0; background: #0c111a; }
        .chart-iframe { width: 100%; height: 100%; min-height: 400px; border: none; }
        .chart-empty { display: flex; align-items: center; justify-content: center; height: 100%; color: #5a6e8a; font-size: 14px; }

        .col-right { display: flex; flex-direction: column; gap: 12px; min-height: 0; overflow-y: auto; }
        .swap-panel, .bonding-panel, .orderbook-panel { background: rgba(12, 17, 26, 0.9); border: 1px solid #232a36; border-radius: 12px; overflow: hidden; flex-shrink: 0; }
        .panel-header { padding: 12px 14px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #232a36; font-size: 12px; font-weight: 700; color: #6c9bd2; letter-spacing: 1px; }
        .swap-body { padding: 14px; display: flex; flex-direction: column; gap: 10px; }
        .swap-direction-tabs { display: flex; gap: 6px; }
        .swap-tab { flex: 1; padding: 8px; background: #0a0e15; border: 1px solid #232a36; border-radius: 6px; color: #8e9bae; font-size: 11px; font-weight: 700; cursor: pointer; letter-spacing: 1px; }
        .swap-tab.active { background: rgba(108, 155, 210, 0.2); border-color: #6c9bd2; color: #6c9bd2; }
        .swap-tab:first-child.active { background: rgba(46, 204, 113, 0.15); border-color: #2ecc71; color: #2ecc71; }
        .swap-tab:last-child.active { background: rgba(231, 76, 60, 0.15); border-color: #e74c3c; color: #e74c3c; }

        .amount-label-row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
        .amount-label { font-size: 11px; font-weight: 700; color: #8e9bae; letter-spacing: 1px; }

        .amount-input-line {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 2px 0;
          border-bottom: 1px solid #232a36;
        }
        .amount-input-flat {
          flex: 1;
          border: none;
          background: transparent;
          color: #e6edf5;
          font-size: 14px;
          font-weight: 600;
          padding: 8px 0;
          font-variant-numeric: tabular-nums;
        }
        .amount-input-flat:focus { outline: none; }
        .amount-input-flat::placeholder { color: #5a6e8a; font-weight: 400; }
        .input-currency-inline {
          font-size: 11px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 1px;
          flex-shrink: 0;
        }

        .balance-under-input { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
        .balance-text { font-size: 11px; color: #8e9bae; font-variant-numeric: tabular-nums; }
        .max-btn { padding: 3px 8px; background: rgba(108, 155, 210, 0.15); border: 1px solid #6c9bd2; border-radius: 4px; color: #6c9bd2; font-size: 10px; font-weight: 700; cursor: pointer; letter-spacing: 0.5px; }
        .max-btn:hover:not(:disabled) { background: rgba(108, 155, 210, 0.3); }
        .max-btn:disabled { opacity: 0.4; cursor: not-allowed; }

        .swap-btn { padding: 11px; background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); border: none; border-radius: 6px; color: white; font-size: 12px; font-weight: 700; cursor: pointer; letter-spacing: 1px; }
        .swap-btn:disabled { opacity: 0.5; cursor: not-allowed; }
        .swap-status { font-size: 11px; color: #8e9bae; text-align: center; word-break: break-all; }
        .swap-warning { font-size: 11px; color: #f39c12; text-align: center; padding: 8px; background: rgba(243, 156, 18, 0.1); border-radius: 6px; border-left: 3px solid #f39c12; }

        .bonding-body { padding: 14px; display: flex; flex-direction: column; gap: 12px; }
        .bonding-stats { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; }
        .bonding-stat { background: #0a0e15; border: 1px solid #1e2a3a; border-radius: 6px; padding: 8px; text-align: center; }
        .bonding-stat-label { display: block; font-size: 9px; font-weight: 700; color: #8e9bae; letter-spacing: 1px; margin-bottom: 4px; }
        .bonding-stat-value { display: block; font-size: 12px; font-weight: 700; color: #e6edf5; font-variant-numeric: tabular-nums; }

        .bonding-bar-track { width: 100%; height: 12px; background: #0a0e15; border: 1px solid #232a36; border-radius: 6px; overflow: hidden; position: relative; }
        .bonding-bar-fill { height: 100%; background: linear-gradient(90deg, #6c9bd2 0%, #6fcf97 100%); border-radius: 6px; transition: width 0.3s ease-out; box-shadow: 0 0 10px rgba(111, 207, 151, 0.5); }
        .bonding-progress-row { display: flex; justify-content: space-between; gap: 8px; font-size: 10px; font-weight: 700; }
        .bonding-progress-text { color: #6fcf97; }
        .bonding-remaining-text { color: #8e9bae; }

        .orderbook-body { padding: 12px 14px; }
        .orderbook-section { margin-bottom: 16px; }
        .orderbook-section:last-child { margin-bottom: 0; }
        .orderbook-section-title { font-size: 10px; font-weight: 700; color: #8e9bae; letter-spacing: 1px; margin-bottom: 8px; }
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
          .desktop-layout { display: none !important; }

          .mobile-header {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 12px;
            padding: 12px;
            background: rgba(12, 17, 26, 0.95);
            min-height: 100vh;
          }

          .mobile-search-wrap { width: 100%; padding: 0 4px; }
          .mobile-search-input {
            width: 100%;
            padding: 14px 16px;
            background: #0a0e15;
            border: 1px solid #232a36;
            border-radius: 10px;
            color: #e6edf5;
            font-size: 14px;
          }
          .mobile-search-input:focus { outline: none; border-color: #6c9bd2; box-shadow: 0 0 0 2px rgba(108, 155, 210, 0.15); }

          .mobile-token-list {
            width: 100%;
            display: flex;
            flex-direction: column;
            gap: 8px;
            max-height: 45vh;
            overflow-y: auto;
            padding: 0 4px;
          }
          .mobile-list-empty { text-align: center; padding: 40px 16px; color: #5a6e8a; font-size: 13px; letter-spacing: 1px; }
          .mobile-token-row {
            display: grid;
            grid-template-columns: 22px 32px 1fr auto;
            gap: 10px;
            align-items: center;
            padding: 12px;
            background: rgba(12, 17, 26, 0.9);
            border: 1px solid #232a36;
            border-radius: 10px;
            cursor: pointer;
            transition: all 0.2s;
          }
          .mobile-token-row:hover { border-color: #6c9bd2; }
          .mobile-token-row.active { background: rgba(108, 155, 210, 0.15); border-color: #6c9bd2; }
          .mobile-token-rank { font-size: 12px; font-weight: 700; color: #6c9bd2; text-align: center; }
          .mobile-token-logo, .mobile-token-logo-placeholder { width: 32px; height: 32px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
          .mobile-token-logo-placeholder { background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); display: flex; align-items: center; justify-content: center; color: white; font-weight: 700; font-size: 11px; }
          .mobile-token-text { min-width: 0; }
          .mobile-token-name { font-size: 13px; font-weight: 600; color: #e6edf5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .mobile-token-symbol { font-size: 11px; color: #8e9bae; }
          .mobile-token-right { text-align: right; flex-shrink: 0; }
          .mobile-token-price { font-size: 12px; font-weight: 600; color: #e6edf5; font-variant-numeric: tabular-nums; }
          .mobile-token-change { font-size: 10px; font-weight: 600; color: #e6edf5; font-variant-numeric: tabular-nums; }

          .mobile-detail {
            width: 100%;
            background: rgba(12, 17, 26, 0.95);
            border: 1px solid #232a36;
            border-radius: 12px;
            padding: 12px;
            display: flex;
            flex-direction: column;
            gap: 10px;
          }
          .mobile-detail-head {
            display: flex;
            align-items: center;
            gap: 10px;
            padding-bottom: 10px;
            border-bottom: 1px solid #232a36;
          }
          .mobile-detail-logo, .mobile-detail-logo-placeholder {
            width: 40px;
            height: 40px;
            border-radius: 50%;
            object-fit: cover;
            flex-shrink: 0;
          }
          .mobile-detail-logo-placeholder {
            background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
            display: flex;
            align-items: center;
            justify-content: center;
            color: white;
            font-weight: 700;
            font-size: 13px;
          }
          .mobile-detail-title { flex: 1; min-width: 0; }
          .mobile-detail-name { font-size: 14px; font-weight: 700; color: #e6edf5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .mobile-detail-symbol { font-size: 11px; color: #8e9bae; }
          .mobile-detail-price { text-align: right; flex-shrink: 0; }
          .mobile-detail-price-val { font-size: 14px; font-weight: 700; color: #e6edf5; font-variant-numeric: tabular-nums; }
          .mobile-detail-price-chg { font-size: 11px; font-weight: 600; color: #6fcf97; font-variant-numeric: tabular-nums; }

          .mobile-tabs { display: flex; gap: 6px; }
          .mobile-tab {
            flex: 1;
            padding: 9px 4px;
            background: #0a0e15;
            border: 1px solid #232a36;
            border-radius: 8px;
            color: #8e9bae;
            font-size: 10px;
            font-weight: 700;
            letter-spacing: 0.5px;
            cursor: pointer;
          }
          .mobile-tab.active {
            background: rgba(108, 155, 210, 0.2);
            border-color: #6c9bd2;
            color: #6c9bd2;
          }
          .mobile-tab-panel {
            display: flex;
            flex-direction: column;
            gap: 10px;
            min-height: 320px;
          }
          .mobile-tab-panel .chart-iframe { min-height: 360px; border-radius: 8px; }
          .mobile-tab-panel .swap-panel,
          .mobile-tab-panel .bonding-panel,
          .mobile-tab-panel .orderbook-panel {
            background: #0a0e15;
            border-color: #1e2a3a;
          }

          .mobile-info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
          .mobile-info-grid > div {
            display: flex;
            flex-direction: column;
            gap: 4px;
            background: #0a0e15;
            border: 1px solid #1e2a3a;
            border-radius: 8px;
            padding: 10px;
          }
          .mobile-info-grid span:first-child {
            font-size: 9px;
            font-weight: 700;
            color: #8e9bae;
            letter-spacing: 1px;
            text-transform: uppercase;
          }
          .mobile-info-grid span:last-child {
            font-size: 12px;
            font-weight: 700;
            color: #e6edf5;
            font-variant-numeric: tabular-nums;
          }
          .mobile-mint-row { cursor: pointer; color: #6c9bd2 !important; }
        }
      `}</style>
    </div>
  );
};

export default TokenInfo;
