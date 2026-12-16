// src/client/lib/pages/TokenDetailsPage.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { useAppContext } from '../../context/AppContext';
import { PublicKey, Connection } from '@solana/web3.js';

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const DEX_PROGRAM_ID = new PublicKey('G1A5GRXGzLNnfRB7M3XggYdUoFJqFQ81c1tanwqW5zRU');

const RPC_BY_NETWORK: Record<string, string> = {
  devnet: 'https://devnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
  mainnet: 'https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
  'mainnet-beta': 'https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
};

const TokenDetailsPage: React.FC = () => {
  const { deployedTokens, selectedTokenForDetails, dexClient, pools, setCurrentPage } = useAppContext();
  const [holders, setHolders] = useState<any[]>([]);
  const [programMetadata, setProgramMetadata] = useState<any>(null);
  const [poolsWithToken, setPoolsWithToken] = useState<any[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);

  const tokenData = deployedTokens.find((t) => t.mint === selectedTokenForDetails);
  const network = tokenData?.network || 'devnet';
  const rpcEndpoint = RPC_BY_NETWORK[network] || RPC_BY_NETWORK.devnet;

  const loadTokenDetails = useCallback(async () => {
    if (!selectedTokenForDetails) return;
    try {
      const connection = new Connection(rpcEndpoint, 'confirmed');
      const mintPubkey = new PublicKey(selectedTokenForDetails);
      const accounts = await connection.getParsedProgramAccounts(TOKEN_PROGRAM_ID, {
        filters: [
          { dataSize: 165 },
          { memcmp: { offset: 0, bytes: mintPubkey.toBase58() } },
        ],
      });
      setHolders(accounts as any[]);
    } catch (e) {
      console.error('Failed to load holders:', e);
      setHolders([]);
    }
  }, [selectedTokenForDetails, rpcEndpoint]);

  const loadProgramMetadata = useCallback(async () => {
    if (!dexClient || !selectedTokenForDetails) return;
    try {
      const mintPubkey = new PublicKey(selectedTokenForDetails);
      const metadata = await dexClient.getTokenInfo(mintPubkey);
      setProgramMetadata(metadata);
    } catch (e) {
      setProgramMetadata(null);
    }
  }, [dexClient, selectedTokenForDetails]);

  const findPoolsWithToken = useCallback(() => {
    const tokenPools = (pools || []).filter(
      (p: any) => p.tokenA === selectedTokenForDetails || p.tokenB === selectedTokenForDetails
    );
    setPoolsWithToken(tokenPools);
  }, [pools, selectedTokenForDetails]);

  const loadTransactionHistory = useCallback(async () => {
    if (!selectedTokenForDetails) return;
    try {
      const connection = new Connection(rpcEndpoint, 'confirmed');
      const mintPubkey = new PublicKey(selectedTokenForDetails);

      const tokenAccounts = await connection.getParsedProgramAccounts(TOKEN_PROGRAM_ID, {
        filters: [
          { dataSize: 165 },
          { memcmp: { offset: 0, bytes: mintPubkey.toBase58() } },
        ],
      });

      const allSignatures: any[] = [];
      for (const account of tokenAccounts.slice(0, 10)) {
        try {
          const sigs = await connection.getSignaturesForAddress(account.pubkey, { limit: 20 });
          allSignatures.push(...sigs);
        } catch (e) { /* skip */ }
      }

      const uniqueSigs = Array.from(new Map(allSignatures.map((s) => [s.signature, s])).values());
      const txData = uniqueSigs
        .sort((a: any, b: any) => (b.blockTime || 0) - (a.blockTime || 0))
        .slice(0, 50)
        .map((sig: any) => ({
          signature: sig.signature,
          timestamp: sig.blockTime || 0,
          status: sig.err ? 'failed' : 'success',
        }));

      setTransactions(txData);
    } catch (error) {
      console.error('Failed to load transaction history:', error);
      setTransactions([]);
    }
  }, [selectedTokenForDetails, rpcEndpoint]);

  useEffect(() => {
    loadTokenDetails();
    loadProgramMetadata();
    findPoolsWithToken();
    loadTransactionHistory();
  }, [loadTokenDetails, loadProgramMetadata, findPoolsWithToken, loadTransactionHistory]);

  if (!selectedTokenForDetails) {
    return (
      <div className="token-details-full-layout">
        <div className="token-details-topbar">
          <button className="back-btn" onClick={() => setCurrentPage('tokens')}>
            ← BACK TO TOKENS
          </button>
        </div>
        <div className="empty-detail">Select a token to view details</div>
      </div>
    );
  }

  const humanSupply = tokenData?.totalSupply ?? 0;
  const decimals = tokenData?.decimals ?? 6;

  const totalLiquidity = poolsWithToken.reduce((sum: number, p: any) => {
    const isTokenA = p.tokenA === selectedTokenForDetails;
    const raw = isTokenA ? p.reserveA : p.reserveB;
    return sum + Number(raw || 0) / Math.pow(10, decimals);
  }, 0);

  const getHolderAmount = (h: any): number => {
    const parsed = h?.account?.data?.parsed?.info?.tokenAmount;
    if (parsed) return Number(parsed.uiAmount || 0);
    if (typeof h?.amount === 'number') return h.amount;
    return 0;
  };

  const sortedHolders = [...holders].sort((a, b) => getHolderAmount(b) - getHolderAmount(a));

  return (
    <div className="token-details-full-layout">
      {/* Top bar with back button */}
      <div className="token-details-topbar">
        <button className="back-btn" onClick={() => setCurrentPage('tokens')}>
          ← BACK TO TOKENS
        </button>
      </div>

      {/* Header */}
      <div className="token-header-banner">
        <div className="token-header-content">
          <div className="token-header-info">
            {tokenData?.logo && (
              <img src={tokenData.logo} alt={tokenData.symbol} className="token-header-logo" />
            )}
            <div className="token-header-text">
              <h2 className="token-header-symbol">{tokenData?.symbol}</h2>
              <span className="token-header-name">{tokenData?.name}</span>
              <span className="token-network-badge">{(tokenData?.network || 'devnet').toUpperCase()}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Birdeye chart */}
      <div className="birdeye-section">
        <h3 className="section-chart-title">Token Chart (Powered by Birdeye)</h3>
        <div className="birdeye-chart-wrapper">
          <iframe
            src={`https://birdeye.so/token/${selectedTokenForDetails}?chain=solana`}
            frameBorder="0"
            allow="clipboard-write"
            className="birdeye-iframe"
            title="Birdeye Token Chart"
          ></iframe>
        </div>
      </div>

      {/* Cards grid */}
      <div className="cards-grid">
        {tokenData && (
          <div className="info-card">
            <h3 className="card-title">Information</h3>
            <div className="card-content">
              <div className="info-row"><span className="info-label">Symbol</span><span className="info-value">{tokenData.symbol}</span></div>
              <div className="info-row"><span className="info-label">Name</span><span className="info-value">{tokenData.name || 'Unknown Token'}</span></div>
              <div className="info-row"><span className="info-label">Decimals</span><span className="info-value">{tokenData.decimals}</span></div>
              <div className="info-row"><span className="info-label">Total Supply</span><span className="info-value">{humanSupply.toLocaleString()}</span></div>
              <div className="info-row"><span className="info-label">Network</span><span className="info-value">{(tokenData.network || 'devnet').toUpperCase()}</span></div>
              <div className="info-row"><span className="info-label">Mint Address</span><span className="info-value mono">{selectedTokenForDetails}</span></div>
              {tokenData.metadataUri && (
                <div className="info-row"><span className="info-label">Metadata URI</span><span className="info-value mono">{tokenData.metadataUri}</span></div>
              )}

              {/* MAX DEX Program */}
              <div className="info-row" style={{ marginTop: 8, borderTop: '1px solid #232a36' }}>
                <span className="info-label">MAX DEX Program:</span>
                <span className="info-value mono">{DEX_PROGRAM_ID.toBase58()}</span>
              </div>
              {programMetadata ? (
                <>
                  <div className="info-row">
                    <span className="info-label">MAX DEX Verification:</span>
                    <span className="info-value verified">✓ Verified</span>
                  </div>
                  <div className="info-row">
                    <span className="info-label">Program Total Supply:</span>
                    <span className="info-value">{(Number(programMetadata.totalSupply || 0) / Math.pow(10, decimals)).toLocaleString()}</span>
                  </div>
                  <div className="info-row">
                    <span className="info-label">Program Circulating:</span>
                    <span className="info-value">{(Number(programMetadata.circulatingSupply || 0) / Math.pow(10, decimals)).toLocaleString()}</span>
                  </div>
                  <div className="info-row">
                    <span className="info-label">Creator:</span>
                    <span className="info-value mono">{programMetadata.creator?.toString?.() || '-'}</span>
                  </div>
                </>
              ) : (
                <div className="info-row">
                  <span className="info-label">MAX DEX Verification:</span>
                  <span className="info-value">Not deployed via MAX DEX</span>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="info-card">
          <h3 className="card-title">Statistics</h3>
          <div className="card-content">
            <div className="info-row"><span className="info-label">Total Liquidity</span><span className="info-value">${totalLiquidity.toFixed(2)}</span></div>
            <div className="info-row"><span className="info-label">Holders Count</span><span className="info-value">{holders.length}</span></div>
            <div className="info-row"><span className="info-label">Total Transactions</span><span className="info-value">{transactions.length}</span></div>
            <div className="info-row"><span className="info-label">Status</span><span className="info-value">{transactions.length > 0 ? 'Active' : 'Inactive'}</span></div>
          </div>
        </div>

        <div className="info-card">
          <h3 className="card-title">Trade Execution History</h3>
          <div className="card-content">
            {transactions.length > 0 ? (
              <div className="transactions-list">
                {transactions.slice(0, 10).map((tx, idx) => (
                  <div key={idx} className="transaction-item">
                    <div className="tx-header">
                      <span className="tx-signature">{tx.signature.slice(0, 16)}...{tx.signature.slice(-8)}</span>
                      <span className="tx-status" data-status={tx.status}>{tx.status.toUpperCase()}</span>
                    </div>
                    <div className="tx-time">{new Date(tx.timestamp * 1000).toLocaleString()}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-state">No transactions yet</p>
            )}
          </div>
        </div>

        <div className="info-card">
          <h3 className="card-title">Liquidity Pools ({poolsWithToken.length})</h3>
          <div className="card-content">
            {poolsWithToken.length > 0 ? (
              <div className="pools-list">
                {poolsWithToken.map((pool: any, idx: number) => (
                  <div key={idx} className="pool-item">
                    <div className="pool-name">{pool.symbolA}/{pool.symbolB}</div>
                    <div className="pool-details">
                      <span>Fee: {(pool.fee || 0) / 100}%</span>
                      <span>TVL: ${(((pool.reserveA || 0) + (pool.reserveB || 0)) / Math.pow(10, decimals)).toFixed(2)}</span>
                      <span>Reserve A: {((pool.reserveA || 0) / Math.pow(10, decimals)).toFixed(2)}</span>
                      <span>Reserve B: {((pool.reserveB || 0) / Math.pow(10, decimals)).toFixed(2)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-state">No liquidity pools found</p>
            )}
          </div>
        </div>

        <div className="info-card">
          <h3 className="card-title">Top Holders</h3>
          <div className="card-content">
            {sortedHolders.length > 0 ? (
              <div className="holders-list">
                {sortedHolders.slice(0, 10).map((h: any, i: number) => {
                  const amount = getHolderAmount(h);
                  const percentage = humanSupply > 0 ? (amount / humanSupply) * 100 : 0;
                  const pubkey = h.pubkey?.toString?.() || h.address || '-';
                  return (
                    <div key={i} className="holder-item">
                      <div className="holder-rank">#{i + 1}</div>
                      <div className="holder-address mono">{pubkey.slice(0, 8)}...{pubkey.slice(-6)}</div>
                      <div className="holder-amount">{amount.toLocaleString()} {tokenData?.symbol}</div>
                      <div className="holder-percentage">({percentage.toFixed(2)}%)</div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="empty-state">No holders found</p>
            )}
          </div>
        </div>
      </div>

      <style>{`
        .token-details-full-layout { display: flex; flex-direction: column; gap: 20px; width: 100%; padding: 0 20px 20px; background: linear-gradient(135deg, #0f1419 0%, #151d28 100%); border-radius: 16px; overflow-y: auto; min-height: 100vh; }
        .token-details-topbar { display: flex; align-items: center; padding: 16px 0 12px; margin-bottom: 4px; }
        .back-btn { padding: 8px 16px; background: rgba(108, 155, 210, 0.1); border: 1px solid #6c9bd2; border-radius: 6px; color: #6c9bd2; font-size: 12px; font-weight: 700; cursor: pointer; letter-spacing: 1px; transition: all 0.2s; }
        .back-btn:hover { background: rgba(108, 155, 210, 0.2); transform: translateX(-2px); }
        .token-header-banner { background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); border-radius: 12px; padding: 20px; display: flex; align-items: center; }
        .token-header-content { display: flex; align-items: center; gap: 16px; width: 100%; }
        .token-header-info { display: flex; align-items: center; gap: 16px; }
        .token-header-logo { width: 64px; height: 64px; border-radius: 50%; border: 3px solid white; object-fit: cover; }
        .token-header-text { display: flex; flex-direction: column; gap: 6px; }
        .token-header-symbol { font-size: 32px; font-weight: 700; color: white; margin: 0; text-transform: uppercase; letter-spacing: 2px; }
        .token-header-name { font-size: 14px; color: rgba(255, 255, 255, 0.9); }
        .token-network-badge { display: inline-block; padding: 4px 10px; background: rgba(255, 255, 255, 0.2); border-radius: 4px; font-size: 11px; font-weight: 600; color: white; width: fit-content; text-transform: uppercase; letter-spacing: 1px; }
        .birdeye-section { background: rgba(12, 17, 26, 0.8); border: 1px solid #232a36; border-radius: 12px; padding: 20px; }
        .section-chart-title { font-size: 16px; font-weight: 600; color: #6c9bd2; margin: 0 0 16px 0; text-transform: uppercase; letter-spacing: 1px; }
        .birdeye-chart-wrapper { width: 100%; height: 450px; border-radius: 8px; overflow: hidden; background: #0c111a; border: 1px solid #1e2a3a; }
        .birdeye-iframe { width: 100%; height: 100%; border: none; }
        .cards-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 20px; }
        .info-card { background: #0c111a; border-radius: 12px; border: 1px solid #1e2a3a; overflow: hidden; transition: transform 0.2s, box-shadow 0.2s; }
        .info-card:hover { transform: translateY(-2px); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3); border-color: #6c9bd2; }
        .card-title { font-size: 14px; font-weight: 600; color: #6c9bd2; margin: 0; padding: 16px 20px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #1e2a3a; }
        .card-content { padding: 16px 20px; }
        .info-row { display: flex; justify-content: space-between; align-items: center; padding: 8px 0; border-bottom: 1px solid #1e2a3a; gap: 12px; }
        .info-row:last-child { border-bottom: none; }
        .info-label { font-size: 12px; color: #8e9bae; font-weight: 500; white-space: nowrap; }
        .info-value { font-size: 13px; color: #e6edf5; font-weight: 600; text-align: right; word-break: break-all; }
        .info-value.verified { color: #6fcf97; }
        .mono { font-family: 'Courier New', monospace; font-size: 11px; word-break: break-all; }
        .transactions-list { display: flex; flex-direction: column; gap: 12px; }
        .transaction-item { padding: 12px; background: #0a0e15; border-radius: 8px; border-left: 3px solid #6c9bd2; }
        .tx-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; gap: 8px; }
        .tx-signature { font-size: 11px; font-weight: 600; color: #6c9bd2; font-family: 'Courier New', monospace; flex: 1; word-break: break-all; }
        .tx-status { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; }
        .tx-status[data-status="success"] { background: rgba(111, 207, 151, 0.2); color: #6fcf97; border: 1px solid #6fcf97; }
        .tx-status[data-status="failed"] { background: rgba(220, 38, 38, 0.2); color: #dc2626; border: 1px solid #dc2626; }
        .tx-time { font-size: 10px; color: #8e9bae; }
        .pools-list { display: flex; flex-direction: column; gap: 12px; }
        .pool-item { padding: 12px; background: #0a0e15; border-radius: 8px; border-left: 3px solid #6c9bd2; }
        .pool-name { font-size: 13px; font-weight: 600; color: #e6edf5; margin-bottom: 8px; }
        .pool-details { display: flex; flex-wrap: wrap; gap: 12px; font-size: 11px; color: #8e9bae; }
        .holders-list { display: flex; flex-direction: column; gap: 8px; }
        .holder-item { display: grid; grid-template-columns: 40px 1fr auto auto; gap: 12px; align-items: center; padding: 10px; background: #0a0e15; border-radius: 8px; font-size: 11px; }
        .holder-rank { font-weight: 700; color: #6c9bd2; }
        .holder-address { font-family: 'Courier New', monospace; color: #8e9bae; }
        .holder-amount { color: #6fcf97; font-weight: 500; }
        .holder-percentage { color: #8e9bae; font-size: 10px; }
        .empty-state { text-align: center; color: #8e9bae; font-size: 13px; padding: 20px; }
        .empty-detail { display: flex; align-items: center; justify-content: center; flex: 1; color: #5a6e8a; font-size: 14px; padding: 60px 20px; }
        @media (max-width: 1024px) {
          .cards-grid { grid-template-columns: 1fr; }
        }
        @media (max-width: 768px) {
          .token-details-full-layout { padding: 0 12px 12px; gap: 12px; }
          .token-header-symbol { font-size: 24px; }
          .birdeye-chart-wrapper { height: 300px; }
          .holder-item { grid-template-columns: 1fr; gap: 6px; }
        }
      `}</style>
    </div>
  );
};

export default TokenDetailsPage;
