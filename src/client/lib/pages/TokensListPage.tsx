import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useAppContext } from '../../context/AppContext';
import { useDexScreenerPrice } from '../hooks/useDexScreenerPrice';
import { Connection, PublicKey } from '@solana/web3.js';

// SPL Token Program — holds all token accounts (holders, signatures live here)
const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');

// MAX DEX Program — your program. Stores TokenInfo PDA per mint + pools.
const DEX_PROGRAM_ID = new PublicKey('G1A5GRXGzLNnfRB7M3XggYdUoFJqFQ81c1tanwqW5zRU');
const SEED_TOKEN_INFO = Buffer.from('token_info');

const RPC_BY_NETWORK: Record<string, string> = {
  devnet: 'https://api.devnet.solana.com',
  mainnet: 'https://api.mainnet-beta.solana.com',
  'mainnet-beta': 'https://api.mainnet-beta.solana.com',
};

interface TradeHistory {
  signature: string;
  timestamp: number;
  status: 'success' | 'failed';
}

interface TokenHolder {
  address: string;
  amount: number;
  percentage: number;
}

interface ProgramTokenInfo {
  totalSupply: number;
  circulatingSupply: number;
  creator: string;
}

const TokensListPage: React.FC = () => {
  const { deployedTokens, dexClient } = useAppContext();
  const [selectedTokenMint, setSelectedTokenMint] = useState<string | null>(
    deployedTokens[0]?.mint ?? null
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [tabActive, setTabActive] = useState<'info' | 'chart' | 'history' | 'holders'>('info');
  const [tradeHistory, setTradeHistory] = useState<TradeHistory[]>([]);
  const [tokenHolders, setTokenHolders] = useState<TokenHolder[]>([]);
  const [programTokenInfo, setProgramTokenInfo] = useState<ProgramTokenInfo | null>(null);
  const [loadingHolders, setLoadingHolders] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingProgramInfo, setLoadingProgramInfo] = useState(false);

  const tokenMints = useMemo(() => deployedTokens.map((t) => t.mint), [deployedTokens]);
  const { tokenPrices } = useDexScreenerPrice(tokenMints);

  const selectedToken = useMemo(
    () => deployedTokens.find((t) => t.mint === selectedTokenMint) || null,
    [deployedTokens, selectedTokenMint]
  );

  const rpcEndpoint = RPC_BY_NETWORK[selectedToken?.network || 'devnet'] || RPC_BY_NETWORK.devnet;
  const decimals = selectedToken?.decimals ?? 6;
  const humanSupply = Number(selectedToken?.totalSupply ?? 0);

  // ---- MAX DEX TokenInfo lookup (via dexClient.getTokenInfo) ----

  const fetchProgramTokenInfo = useCallback(async () => {
    if (!selectedTokenMint || !dexClient) {
      setProgramTokenInfo(null);
      return;
    }
    setLoadingProgramInfo(true);
    try {
      const mintPubkey = new PublicKey(selectedTokenMint);
      const info: any = await dexClient.getTokenInfo(mintPubkey);
      setProgramTokenInfo({
        totalSupply: Number(info.totalSupply?.toString?.() ?? info.totalSupply ?? 0),
        circulatingSupply: Number(info.circulatingSupply?.toString?.() ?? info.circulatingSupply ?? 0),
        creator: info.creator?.toString?.() ?? String(info.creator ?? ''),
      });
    } catch (e) {
      // Token not deployed through MAX DEX program — that's fine
      setProgramTokenInfo(null);
    } finally {
      setLoadingProgramInfo(false);
    }
  }, [selectedTokenMint, dexClient]);

  // ---- Trade history (SPL Token Program) ----

  const fetchTradeHistory = useCallback(async () => {
    if (!selectedTokenMint) return;
    setLoadingHistory(true);
    try {
      const connection = new Connection(rpcEndpoint, 'confirmed');
      const mintPubkey = new PublicKey(selectedTokenMint);

      const tokenAccounts = await connection.getParsedProgramAccounts(TOKEN_PROGRAM_ID, {
        filters: [
          { dataSize: 165 },
          { memcmp: { offset: 0, bytes: mintPubkey.toBase58() } },
        ],
      });

      const allSigs: any[] = [];
      for (const acc of tokenAccounts.slice(0, 5)) {
        try {
          const sigs = await connection.getSignaturesForAddress(acc.pubkey, { limit: 20 });
          allSigs.push(...sigs);
        } catch (e) {
          // skip
        }
      }

      const unique = Array.from(new Map(allSigs.map((s) => [s.signature, s])).values());
      const history: TradeHistory[] = unique
        .sort((a: any, b: any) => (b.blockTime || 0) - (a.blockTime || 0))
        .slice(0, 25)
        .map((s: any) => ({
          signature: s.signature,
          timestamp: (s.blockTime || 0) * 1000,
          status: s.err ? 'failed' : 'success',
        }));

      setTradeHistory(history);
    } catch (e) {
      console.error('Failed to fetch trade history:', e);
      setTradeHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  }, [selectedTokenMint, rpcEndpoint]);

  // ---- Holders (SPL Token Program) ----

  const fetchHolders = useCallback(async () => {
    if (!selectedTokenMint) return;
    setLoadingHolders(true);
    try {
      const connection = new Connection(rpcEndpoint, 'confirmed');
      const mintPubkey = new PublicKey(selectedTokenMint);

      const accounts = await connection.getParsedProgramAccounts(TOKEN_PROGRAM_ID, {
        filters: [
          { dataSize: 165 },
          { memcmp: { offset: 0, bytes: mintPubkey.toBase58() } },
        ],
      });

      const holders: TokenHolder[] = accounts
        .map((acc: any) => {
          const info = acc.account?.data?.parsed?.info;
          const owner = info?.owner?.toString?.() || acc.pubkey.toString();
          const amount = Number(info?.tokenAmount?.uiAmount || 0);
          return { address: owner, amount };
        })
        .filter((h) => h.amount > 0)
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 20)
        .map((h) => ({
          ...h,
          percentage: humanSupply > 0 ? (h.amount / humanSupply) * 100 : 0,
        }));

      setTokenHolders(holders);
    } catch (e) {
      console.error('Failed to fetch holders:', e);
      setTokenHolders([]);
    } finally {
      setLoadingHolders(false);
    }
  }, [selectedTokenMint, rpcEndpoint, humanSupply]);

  useEffect(() => {
    fetchTradeHistory();
    fetchHolders();
    fetchProgramTokenInfo();
  }, [fetchTradeHistory, fetchHolders, fetchProgramTokenInfo]);

  const filteredTokens = deployedTokens.filter((token) =>
    token.symbol?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    token.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    token.mint?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const sortedTokens = [...filteredTokens].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));

  const getTokenPrice = (mint: string) => tokenPrices[mint]?.price || 'N/A';
  const getChange24h = (mint: string) => tokenPrices[mint]?.change24h || 0;

  return (
    <div className="tokens-list-page">
      <div className="tokens-container">
        {/* LEFT COLUMN - DEPLOYED TOKENS */}
        <div className="tokens-left-column">
          <div className="tokens-header">
            <h2>DEPLOYED TOKENS</h2>
            <span className="token-count">{sortedTokens.length}</span>
          </div>

          <div className="tokens-controls">
            <input
              type="text"
              className="tokens-search"
              placeholder="Search tokens..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="tokens-list">
            {sortedTokens.length === 0 ? (
              <div className="empty-tokens">
                <p>No tokens deployed yet</p>
              </div>
            ) : (
              sortedTokens.map((token) => (
                <div
                  key={token.mint}
                  className={`token-list-item ${selectedTokenMint === token.mint ? 'active' : ''}`}
                  onClick={() => setSelectedTokenMint(token.mint)}
                >
                  <div className="token-list-header">
                    {token.logo ? (
                      <img src={token.logo} alt={token.symbol} className="token-symbol-badge-img" />
                    ) : (
                      <div className="token-symbol-badge">{token.symbol?.substring(0, 2)}</div>
                    )}
                    <div className="token-list-info">
                      <div className="token-list-name">{token.symbol}</div>
                      <div className="token-list-supply">
                        Supply: {Number(token.totalSupply || 0).toLocaleString()}
                      </div>
                    </div>
                  </div>
                  <div className="token-list-price">
                    <div className="price-value">
                      ${(() => {
                        const price = getTokenPrice(token.mint);
                        return typeof price === 'number' ? price.toFixed(4) : price;
                      })()}
                    </div>
                    <div className={`price-change ${getChange24h(token.mint) >= 0 ? 'positive' : 'negative'}`}>
                      {getChange24h(token.mint) >= 0 ? '+' : ''}
                      {getChange24h(token.mint).toFixed(2)}%
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* RIGHT COLUMN - TOKEN DETAILS */}
        <div className="tokens-right-column">
          {selectedToken ? (
            <>
              <div className="token-detail-header">
                <div className="token-header-info">
                  {selectedToken.logo ? (
                    <img src={selectedToken.logo} alt={selectedToken.symbol} className="token-header-logo-img" />
                  ) : (
                    <div className="token-header-logo">{selectedToken.symbol?.substring(0, 2)}</div>
                  )}
                  <div className="token-header-text">
                    <h2>{selectedToken.name}</h2>
                    <p>{selectedToken.symbol}</p>
                  </div>
                </div>
                <div className="token-header-price">
                  <div className="token-price-large">
                    ${(() => {
                      const price = getTokenPrice(selectedToken.mint);
                      return typeof price === 'number' ? price.toFixed(4) : price;
                    })()}
                  </div>
                  <div className={`token-change-large ${getChange24h(selectedToken.mint) >= 0 ? 'positive' : 'negative'}`}>
                    {getChange24h(selectedToken.mint) >= 0 ? '+' : ''}
                    {getChange24h(selectedToken.mint).toFixed(2)}% (24h)
                  </div>
                </div>
              </div>

              <div className="token-tabs">
                <button className={`tab-btn ${tabActive === 'info' ? 'active' : ''}`} onClick={() => setTabActive('info')}>📋 Info</button>
                <button className={`tab-btn ${tabActive === 'chart' ? 'active' : ''}`} onClick={() => setTabActive('chart')}>📊 Chart</button>
                <button className={`tab-btn ${tabActive === 'history' ? 'active' : ''}`} onClick={() => setTabActive('history')}>📈 History</button>
                <button className={`tab-btn ${tabActive === 'holders' ? 'active' : ''}`} onClick={() => setTabActive('holders')}>👥 Holders</button>
              </div>

              <div className="token-tab-content">
                {tabActive === 'info' && (
                  <div className="info-section">
                    <div className="info-row">
                      <span className="info-label">Mint Address:</span>
                      <span className="info-value mono">{selectedToken.mint}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">Token Name:</span>
                      <span className="info-value">{selectedToken.name}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">Symbol:</span>
                      <span className="info-value">{selectedToken.symbol}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">Decimals:</span>
                      <span className="info-value">{selectedToken.decimals}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">Total Supply:</span>
                      <span className="info-value">{humanSupply.toLocaleString()} {selectedToken.symbol}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">Network:</span>
                      <span className="info-value">{(selectedToken.network || 'devnet').toUpperCase()}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">Standard:</span>
                      <span className="info-value">{(selectedToken.standard || 'SPL').toUpperCase()}</span>
                    </div>
                    {selectedToken.metadataUri && (
                      <div className="info-row">
                        <span className="info-label">Metadata URI:</span>
                        <span className="info-value mono">{selectedToken.metadataUri}</span>
                      </div>
                    )}
                    {selectedToken.metadataAddress && (
                      <div className="info-row">
                        <span className="info-label">Metadata Address:</span>
                        <span className="info-value mono">{selectedToken.metadataAddress}</span>
                      </div>
                    )}

                    {/* MAX DEX Program verification section */}
                    <div className="info-row" style={{ marginTop: 8, borderTop: '1px solid #232a36' }}>
                      <span className="info-label">MAX DEX Program:</span>
                      <span className="info-value mono">{DEX_PROGRAM_ID.toBase58()}</span>
                    </div>
                    {loadingProgramInfo ? (
                      <div className="info-row">
                        <span className="info-label">MAX DEX Verification:</span>
                        <span className="info-value">Checking…</span>
                      </div>
                    ) : programTokenInfo ? (
                      <>
                        <div className="info-row">
                          <span className="info-label">MAX DEX Verification:</span>
                          <span className="info-value verified">✓ Verified</span>
                        </div>
                        <div className="info-row">
                          <span className="info-label">Program Total Supply:</span>
                          <span className="info-value">{(programTokenInfo.totalSupply / Math.pow(10, decimals)).toLocaleString()}</span>
                        </div>
                        <div className="info-row">
                          <span className="info-label">Program Circulating:</span>
                          <span className="info-value">{(programTokenInfo.circulatingSupply / Math.pow(10, decimals)).toLocaleString()}</span>
                        </div>
                        <div className="info-row">
                          <span className="info-label">Creator:</span>
                          <span className="info-value mono">{programTokenInfo.creator.slice(0, 8)}...{programTokenInfo.creator.slice(-6)}</span>
                        </div>
                      </>
                    ) : (
                      <div className="info-row">
                        <span className="info-label">MAX DEX Verification:</span>
                        <span className="info-value">Not deployed via MAX DEX</span>
                      </div>
                    )}
                  </div>
                )}

                {tabActive === 'chart' && (
                  <div className="chart-section">
                    <iframe
                      src={`https://birdeye.so/token/${selectedToken.mint}?chain=solana`}
                      className="birdeye-iframe"
                      title="Birdeye Token Chart"
                    />
                  </div>
                )}

                {tabActive === 'history' && (
                  <div className="history-section">
                    <div className="history-header">
                      <h3>Trade Execution History</h3>
                      {loadingHistory && <span className="loading-text">Loading...</span>}
                    </div>
                    <div className="history-list">
                      {tradeHistory.length === 0 ? (
                        <div className="empty-history">
                          {loadingHistory ? 'Loading...' : 'No trades yet'}
                        </div>
                      ) : (
                        tradeHistory.map((trade) => (
                          <div key={trade.signature} className="history-item">
                            <div className={`history-type-badge ${trade.status}`}>
                              {trade.status.toUpperCase()}
                            </div>
                            <div className="history-info">
                              <div className="history-amount mono">{trade.signature.slice(0, 16)}...{trade.signature.slice(-8)}</div>
                            </div>
                            <div className="history-time">
                              {new Date(trade.timestamp).toLocaleString()}
                            </div>
                            <div className="history-hash">
                              <a
                                href={`https://explorer.solana.com/tx/${trade.signature}?cluster=${selectedToken.network || 'devnet'}`}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                View →
                              </a>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {tabActive === 'holders' && (
                  <div className="holders-section">
                    <div className="holders-header">
                      <h3>Top Token Holders</h3>
                      {loadingHolders && <span className="loading-text">Loading...</span>}
                    </div>
                    <div className="holders-list">
                      {tokenHolders.length === 0 ? (
                        <div className="empty-holders">
                          {loadingHolders ? 'Loading...' : 'No holders found'}
                        </div>
                      ) : (
                        tokenHolders.map((holder, idx) => (
                          <div key={holder.address + idx} className="holder-item">
                            <div className="holder-rank">#{idx + 1}</div>
                            <div className="holder-address mono">{holder.address.slice(0, 6)}...{holder.address.slice(-4)}</div>
                            <div className="holder-bar">
                              <div className="holder-bar-fill" style={{ width: `${Math.min(holder.percentage, 100)}%` }}></div>
                            </div>
                            <div className="holder-percentage">{holder.percentage.toFixed(2)}%</div>
                            <div className="holder-amount">{holder.amount.toLocaleString()}</div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="no-token-selected">
              <p>Select a token from the list to view details</p>
            </div>
          )}
        </div>
      </div>

      <style>{`
        .tokens-list-page { width: 100%; height: 100%; background: linear-gradient(135deg, #0f1419 0%, #151d28 100%); padding: 20px; display: flex; flex-direction: column; }
        .tokens-container { display: flex; gap: 20px; height: 100%; flex: 1; }
        .tokens-left-column { flex: 0 0 300px; background: rgba(12, 17, 26, 0.8); border-radius: 12px; border: 1px solid #232a36; display: flex; flex-direction: column; overflow: hidden; }
        .tokens-header { display: flex; justify-content: space-between; align-items: center; padding: 16px; border-bottom: 1px solid #232a36; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); }
        .tokens-header h2 { margin: 0; font-size: 16px; color: #6c9bd2; font-weight: 700; letter-spacing: 1px; }
        .token-count { background: #6c9bd2; color: white; padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: 700; }
        .tokens-controls { padding: 12px; border-bottom: 1px solid #232a36; }
        .tokens-search { width: 100%; padding: 10px; background: #0a0e15; border: 1px solid #232a36; border-radius: 6px; color: #e6edf5; font-size: 12px; }
        .tokens-search:focus { outline: none; border-color: #6c9bd2; }
        .tokens-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding: 12px; }
        .token-list-item { display: flex; justify-content: space-between; align-items: center; padding: 12px; background: #0c111a; border: 1px solid #232a36; border-radius: 8px; cursor: pointer; transition: all 0.2s; }
        .token-list-item:hover { border-color: #6c9bd2; background: #0f1419; }
        .token-list-item.active { background: rgba(108, 155, 210, 0.15); border-color: #6c9bd2; }
        .token-list-header { display: flex; gap: 12px; align-items: center; flex: 1; min-width: 0; }
        .token-symbol-badge { width: 40px; height: 40px; background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); border-radius: 8px; display: flex; align-items: center; justify-content: center; color: white; font-weight: 700; font-size: 12px; flex-shrink: 0; }
        .token-symbol-badge-img { width: 40px; height: 40px; border-radius: 8px; object-fit: cover; flex-shrink: 0; }
        .token-list-info { display: flex; flex-direction: column; min-width: 0; }
        .token-list-name { font-size: 13px; font-weight: 700; color: #e6edf5; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .token-list-supply { font-size: 10px; color: #888; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .token-list-price { text-align: right; flex-shrink: 0; margin-left: 8px; }
        .price-value { font-size: 12px; font-weight: 700; color: #e6edf5; }
        .price-change { font-size: 11px; font-weight: 600; }
        .price-change.positive { color: #2ecc71; }
        .price-change.negative { color: #e74c3c; }
        .empty-tokens { display: flex; align-items: center; justify-content: center; height: 200px; color: #666; text-align: center; }
        .tokens-right-column { flex: 1; background: rgba(12, 17, 26, 0.8); border-radius: 12px; border: 1px solid #232a36; display: flex; flex-direction: column; overflow: hidden; min-width: 0; }
        .token-detail-header { display: flex; justify-content: space-between; align-items: center; padding: 20px; border-bottom: 1px solid #232a36; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); }
        .token-header-info { display: flex; gap: 12px; align-items: center; min-width: 0; }
        .token-header-logo { width: 60px; height: 60px; background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); border-radius: 12px; display: flex; align-items: center; justify-content: center; color: white; font-weight: 700; font-size: 18px; flex-shrink: 0; }
        .token-header-logo-img { width: 60px; height: 60px; border-radius: 12px; object-fit: cover; flex-shrink: 0; }
        .token-header-text h2 { margin: 0; color: #e6edf5; font-size: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .token-header-text p { margin: 4px 0 0 0; color: #888; font-size: 12px; }
        .token-header-price { text-align: right; flex-shrink: 0; margin-left: 12px; }
        .token-price-large { font-size: 28px; font-weight: 700; color: #6fcf97; }
        .token-change-large { font-size: 14px; font-weight: 600; margin-top: 4px; }
        .token-change-large.positive { color: #2ecc71; }
        .token-change-large.negative { color: #e74c3c; }
        .token-tabs { display: flex; border-bottom: 1px solid #232a36; background: #0c111a; }
        .tab-btn { flex: 1; padding: 14px 12px; background: transparent; border: none; border-bottom: 2px solid transparent; color: #888; cursor: pointer; font-size: 12px; font-weight: 600; transition: all 0.2s; }
        .tab-btn:hover { color: #6c9bd2; }
        .tab-btn.active { color: #6c9bd2; border-bottom-color: #6c9bd2; }
        .token-tab-content { flex: 1; overflow-y: auto; padding: 16px; }
        .info-section { display: flex; flex-direction: column; gap: 12px; }
        .info-row { display: flex; justify-content: space-between; padding: 10px; background: #0a0e15; border-radius: 6px; border: 1px solid #232a36; gap: 12px; }
        .info-label { font-size: 12px; color: #888; font-weight: 600; white-space: nowrap; }
        .info-value { font-size: 12px; color: #e6edf5; font-weight: 500; word-break: break-all; text-align: right; }
        .info-value.mono { font-family: monospace; font-size: 10px; }
        .info-value.verified { color: #6fcf97; font-weight: 700; }
        .chart-section { height: 100%; display: flex; }
        .birdeye-iframe { width: 100%; height: 600px; border: none; border-radius: 8px; }
        .history-section { display: flex; flex-direction: column; gap: 12px; }
        .history-header { display: flex; justify-content: space-between; align-items: center; }
        .history-header h3 { margin: 0; font-size: 14px; color: #6c9bd2; font-weight: 700; }
        .loading-text { font-size: 11px; color: #888; }
        .history-list { display: flex; flex-direction: column; gap: 8px; }
        .history-item { display: grid; grid-template-columns: 80px 1fr 160px 70px; gap: 12px; padding: 12px; background: #0a0e15; border-radius: 6px; border: 1px solid #232a36; align-items: center; }
        .history-type-badge { padding: 6px; border-radius: 4px; color: white; font-size: 10px; font-weight: 700; text-align: center; }
        .history-type-badge.success { background: #2ecc71; }
        .history-type-badge.failed { background: #e74c3c; }
        .history-info { display: flex; flex-direction: column; min-width: 0; }
        .history-amount { font-size: 11px; color: #e6edf5; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .history-time { font-size: 10px; color: #888; }
        .history-hash a { font-size: 11px; color: #6c9bd2; text-decoration: none; }
        .history-hash a:hover { text-decoration: underline; }
        .empty-history { text-align: center; color: #666; padding: 40px 20px; }
        .holders-section { display: flex; flex-direction: column; gap: 12px; }
        .holders-header { display: flex; justify-content: space-between; align-items: center; }
        .holders-header h3 { margin: 0; font-size: 14px; color: #6c9bd2; font-weight: 700; }
        .holders-list { display: flex; flex-direction: column; gap: 8px; }
        .holder-item { display: grid; grid-template-columns: 40px 100px 1fr 70px 100px; gap: 10px; align-items: center; padding: 12px; background: #0a0e15; border-radius: 6px; border: 1px solid #232a36; }
        .holder-rank { font-size: 12px; font-weight: 700; color: #6c9bd2; text-align: center; }
        .holder-address { font-size: 10px; color: #888; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .holder-bar { height: 6px; background: #232a36; border-radius: 3px; overflow: hidden; }
        .holder-bar-fill { height: 100%; background: linear-gradient(90deg, #6c9bd2 0%, #2ecc71 100%); border-radius: 3px; }
        .holder-percentage { font-size: 11px; font-weight: 600; color: #e6edf5; text-align: right; }
        .holder-amount { font-size: 10px; color: #888; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .empty-holders { text-align: center; color: #666; padding: 40px 20px; }
        .no-token-selected { display: flex; align-items: center; justify-content: center; height: 100%; color: #666; }
        @media (max-width: 1024px) {
          .tokens-container { flex-direction: column; }
          .tokens-left-column { flex: 0 0 auto; max-height: 300px; }
          .history-item, .holder-item { grid-template-columns: 1fr; }
        }
      `}</style>
    </div>
  );
};

export default TokensListPage;
