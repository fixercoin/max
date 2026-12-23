// src/client/lib/pages/SwapRouterPage.tsx
import React, { useState, useMemo } from 'react';
import { useAppContext } from '../../context/AppContext';
import { PublicKey } from '@solana/web3.js';

const SOL_MINT = 'So11111111111111111111111111111111111111112';

const SwapRouterPage: React.FC = () => {
  const { wallet, dexClient, pools, deployedTokens } = useAppContext();

  const [selectedPoolAddress, setSelectedPoolAddress] = useState<string>('');
  const [direction, setDirection] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [status, setStatus] = useState('');
  const [isSwapping, setIsSwapping] = useState(false);

  const solPools = useMemo(
    () =>
      (pools || []).filter(
        (p: any) => p.tokenA === SOL_MINT || p.tokenB === SOL_MINT
      ),
    [pools]
  );

  const selectedPool = useMemo(
    () =>
      solPools.find((p: any) => p.poolAddress === selectedPoolAddress) ||
      solPools[0] ||
      null,
    [solPools, selectedPoolAddress]
  );

  const tokenMint = selectedPool
    ? selectedPool.tokenA === SOL_MINT
      ? selectedPool.tokenB
      : selectedPool.tokenA
    : null;

  const tokenMeta = useMemo(
    () => deployedTokens.find((t) => t.mint === tokenMint) || null,
    [deployedTokens, tokenMint]
  );

  const tokenDecimals = tokenMeta?.decimals ?? 6;

  const handleSwap = async () => {
    if (!wallet || !dexClient) {
      setStatus('Connect wallet first');
      return;
    }
    if (!selectedPool || !tokenMint) {
      setStatus('Select a pool first');
      return;
    }

    const amt = parseFloat(amount);
    if (isNaN(amt) || amt <= 0) {
      setStatus('Enter a valid amount');
      return;
    }

    const poolPubkey = new PublicKey(selectedPool.poolAddress);
    const solPubkey = new PublicKey(SOL_MINT);
    const tokenPubkey = new PublicKey(tokenMint);
    const userPubkey = new PublicKey(wallet.publicKey);

    const isSell = direction === 'sell';
    const amountInRaw = isSell
      ? Math.floor(amt * Math.pow(10, tokenDecimals))
      : Math.floor(amt * 1e9);

    const tokenIn = isSell ? tokenPubkey : solPubkey;
    const tokenOut = isSell ? solPubkey : tokenPubkey;

    setIsSwapping(true);
    setStatus('');

    try {
      // swap() wraps SOL in the same transaction; check native lamports for buys.
      const balanceIn = isSell
        ? await dexClient.getTokenBalance(tokenIn, userPubkey)
        : await dexClient.getConnection().getBalance(userPubkey, 'confirmed');
      if (balanceIn < amountInRaw) {
        const d = isSell ? tokenDecimals : 9;
        setStatus(
          `Insufficient ${isSell ? tokenMeta?.symbol || 'TOKEN' : 'SOL'} balance. ` +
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
        setStatus(`Swap not possible: ${validation.error || 'unknown'}`);
        return;
      }

      setStatus('Signing swap...');
      const sig = await dexClient.swap(poolPubkey, tokenIn, tokenOut, amountInRaw, 0);
      setStatus(`✓ Swap confirmed: ${sig}`);
      setAmount('');
    } catch (e: any) {
      setStatus(`Swap failed: ${e?.message || e}`);
    } finally {
      setIsSwapping(false);
    }
  };

  const reserveA = selectedPool ? Number(selectedPool.reserveA || 0) : 0;
  const reserveB = selectedPool ? Number(selectedPool.reserveB || 0) : 0;
  const isTokenA = selectedPool ? selectedPool.tokenA === tokenMint : false;
  const displayReserveA = (reserveA / Math.pow(10, isTokenA ? tokenDecimals : 9));
  const displayReserveB = (reserveB / Math.pow(10, isTokenA ? 9 : tokenDecimals));

  return (
    <div className="swap-router-page">
      <div className="swap-card">
        <h2 className="swap-title">SWAP</h2>

        {solPools.length === 0 ? (
          <div className="swap-empty">
            NO SOL POOLS AVAILABLE — DEPLOY A TOKEN FIRST
          </div>
        ) : (
          <>
            <div className="form-group">
              <label className="form-label">POOL</label>
              <select
                className="form-select"
                value={selectedPool?.poolAddress || ''}
                onChange={(e) => setSelectedPoolAddress(e.target.value)}
              >
                {solPools.map((p: any) => (
                  <option key={p.poolAddress} value={p.poolAddress}>
                    {p.symbolA}/{p.symbolB} — {(p.fee || 0) / 100}% fee
                  </option>
                ))}
              </select>
            </div>

            {selectedPool && (
              <div className="pool-info">
                <div className="pool-info-row">
                  <span>Reserve A</span>
                  <span>{displayReserveA.toLocaleString()} {selectedPool.symbolA}</span>
                </div>
                <div className="pool-info-row">
                  <span>Reserve B</span>
                  <span>{displayReserveB.toLocaleString()} {selectedPool.symbolB}</span>
                </div>
              </div>
            )}

            <div className="direction-tabs">
              <button
                className={`direction-tab ${direction === 'buy' ? 'active' : ''}`}
                onClick={() => { setDirection('buy'); setStatus(''); }}
              >
                BUY {tokenMeta?.symbol || ''}
              </button>
              <button
                className={`direction-tab ${direction === 'sell' ? 'active' : ''}`}
                onClick={() => { setDirection('sell'); setStatus(''); }}
              >
                SELL {tokenMeta?.symbol || ''}
              </button>
            </div>

            <div className="form-group">
              <label className="form-label">
                {direction === 'buy' ? 'SOL AMOUNT' : `${tokenMeta?.symbol || 'TOKEN'} AMOUNT`}
              </label>
              <input
                type="number"
                className="form-input"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={direction === 'buy' ? 'Enter SOL amount' : `Enter ${tokenMeta?.symbol || 'token'} amount`}
                min="0"
                step="any"
              />
              {direction === 'sell' && <span className="sell-limit-note">10% of holdings per 24-hour window. The available amount is checked before submission.</span>}
            </div>

            <button
              className="swap-action-btn"
              onClick={handleSwap}
              disabled={!selectedPool || !wallet || isSwapping}
            >
              {isSwapping
                ? 'PROCESSING...'
                : direction === 'buy'
                  ? `BUY ${tokenMeta?.symbol || ''}`
                  : `SELL ${tokenMeta?.symbol || ''}`}
            </button>

            {status && (
              <div className="swap-status">
                <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', margin: 0 }}>{status}</pre>
              </div>
            )}

            {!wallet && (
              <div className="swap-warning">Connect your wallet to swap</div>
            )}
          </>
        )}
      </div>

      <style>{`
        .swap-router-page {
          display: flex;
          justify-content: center;
          align-items: flex-start;
          width: 100%;
          min-height: 100vh;
          padding: 40px 20px;
          background: linear-gradient(135deg, #0f1419 0%, #151d28 100%);
        }
        .swap-card {
          width: 100%;
          max-width: 480px;
          background: rgba(12, 17, 26, 0.9);
          border: 1px solid #232a36;
          border-radius: 12px;
          padding: 24px;
          display: flex;
          flex-direction: column;
          gap: 16px;
        }
        .swap-title {
          margin: 0 0 8px 0;
          font-size: 18px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 1px;
          text-align: center;
        }
        .swap-empty {
          text-align: center;
          padding: 40px 20px;
          color: #5a6e8a;
          font-size: 13px;
          letter-spacing: 1px;
        }
        .form-group { display: flex; flex-direction: column; gap: 8px; }
        .sell-limit-note { color: #e6b85c; font-size: 11px; line-height: 1.45; }
        .form-label {
          font-size: 11px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
        }
        .form-select, .form-input {
          width: 100%;
          padding: 12px;
          background: #0a0e15;
          border: 1px solid #232a36;
          border-radius: 8px;
          color: #e6edf5;
          font-size: 13px;
          transition: all 0.2s;
        }
        .form-select:focus, .form-input:focus {
          outline: none;
          border-color: #6c9bd2;
          box-shadow: 0 0 0 2px rgba(108, 155, 210, 0.1);
        }
        .pool-info {
          background: #0a0e15;
          border: 1px solid #1e2a3a;
          border-radius: 8px;
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .pool-info-row {
          display: flex;
          justify-content: space-between;
          font-size: 12px;
          color: #c9d4e3;
        }
        .pool-info-row span:first-child {
          color: #8e9bae;
        }
        .direction-tabs {
          display: flex;
          gap: 8px;
        }
        .direction-tab {
          flex: 1;
          padding: 10px;
          background: #0a0e15;
          border: 1px solid #232a36;
          border-radius: 8px;
          color: #8e9bae;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 1px;
          transition: all 0.2s;
        }
        .direction-tab:first-child.active {
          background: rgba(46, 204, 113, 0.15);
          border-color: #2ecc71;
          color: #2ecc71;
        }
        .direction-tab:last-child.active {
          background: rgba(231, 76, 60, 0.15);
          border-color: #e74c3c;
          color: #e74c3c;
        }
        .direction-tab:hover:not(.active) {
          border-color: #6c9bd2;
          color: #6c9bd2;
        }
        .swap-action-btn {
          width: 100%;
          padding: 14px;
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          border: none;
          border-radius: 8px;
          color: white;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 1px;
          transition: all 0.2s;
        }
        .swap-action-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(108, 155, 210, 0.3);
        }
        .swap-action-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }
        .swap-status {
          padding: 12px;
          background: #0c111a;
          border: 1px solid #1e2a3a;
          border-radius: 8px;
          font-size: 11px;
          color: #e6edf5;
          line-height: 1.5;
          word-break: break-all;
        }
        .swap-warning {
          padding: 10px;
          background: rgba(243, 156, 18, 0.1);
          border: 1px solid #f39c12;
          border-radius: 8px;
          color: #f39c12;
          font-size: 11px;
          text-align: center;
        }
      `}</style>
    </div>
  );
};

export default SwapRouterPage;
