// src/client/lib/pages/TokenDetailsPage.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { useAppContext } from '../../context/AppContext';
import { PublicKey, Connection } from '@solana/web3.js';

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');

const RPC_BY_NETWORK: Record<string, string> = {
  devnet: 'https://devnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
  mainnet: 'https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
  'mainnet-beta': 'https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
};

const TokenDetailsPage: React.FC = () => {
  const { deployedTokens, selectedTokenForDetails, dexClient, setCurrentPage } = useAppContext();
  const [holdersCount, setHoldersCount] = useState<number | null>(null);
  const [programMetadata, setProgramMetadata] = useState<any>(null);

  const tokenData = deployedTokens.find((t) => t.mint === selectedTokenForDetails);
  const network = tokenData?.network || 'devnet';
  const rpcEndpoint = RPC_BY_NETWORK[network] || RPC_BY_NETWORK.devnet;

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

  if (!selectedTokenForDetails) {
    return (
      <div className="token-details-page">
        <div className="topbar">
          <button className="back-btn" onClick={() => setCurrentPage('tokens')}>
            ← BACK
          </button>
        </div>
        <div className="empty-state">Select a token to view details</div>
      </div>
    );
  }

  const humanSupply = tokenData?.totalSupply ?? 0;
  const decimals = tokenData?.decimals ?? 6;

  return (
    <div className="token-details-page">
      {/* Top bar with back button */}
      <div className="topbar">
        <button className="back-btn" onClick={() => setCurrentPage('tokens')}>
          ← BACK
        </button>
      </div>

      {/* Header: token name + live info */}
      <div className="details-header">
        <div className="header-left">
          {tokenData?.logo ? (
            <img src={tokenData.logo} alt={tokenData.symbol} className="header-logo" />
          ) : (
            <div className="header-logo-placeholder">
              {tokenData?.symbol?.substring(0, 2) || '?'}
            </div>
          )}
          <div className="header-text">
            <div className="header-name">{tokenData?.name || 'Unknown Token'}</div>
            <div className="header-symbol">{tokenData?.symbol}</div>
          </div>
        </div>
        <div className="header-network">
          {(tokenData?.network || 'devnet').toUpperCase()}
        </div>
      </div>

      {/* Two equal-height columns: LEFT info, RIGHT chart */}
      <div className="details-two-col">
        {/* LEFT: info */}
        <div className="info-col">
          <div className="col-header">TOKEN INFO</div>
          <div className="info-list">
            <div className="info-row">
              <span className="info-label">Name</span>
              <span className="info-value">{tokenData?.name || '—'}</span>
            </div>
            <div className="info-row">
              <span className="info-label">Symbol</span>
              <span className="info-value">{tokenData?.symbol || '—'}</span>
            </div>
            <div className="info-row">
              <span className="info-label">Decimals</span>
              <span className="info-value">{decimals}</span>
            </div>
            <div className="info-row">
              <span className="info-label">Total Supply</span>
              <span className="info-value">
                {humanSupply.toLocaleString()} {tokenData?.symbol}
              </span>
            </div>
            <div className="info-row">
              <span className="info-label">Holders</span>
              <span className="info-value">
                {holdersCount === null ? '—' : holdersCount.toLocaleString()}
              </span>
            </div>
            <div className="info-row">
              <span className="info-label">Mint</span>
              <span className="info-value mono">{selectedTokenForDetails}</span>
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
            {tokenData && <span className="chart-pair">{tokenData.symbol}/USDT</span>}
          </div>
          <div className="chart-wrapper">
            <iframe
              src={`https://birdeye.so/token/${selectedTokenForDetails}?chain=solana`}
              className="chart-iframe"
              title="Token Chart"
              allow="clipboard-write"
            />
          </div>
        </div>
      </div>

      <style>{`
        .token-details-page {
          display: flex;
          flex-direction: column;
          width: 100%;
          min-height: 100vh;
          padding: 16px;
          gap: 16px;
          background: linear-gradient(135deg, #0f1419 0%, #151d28 100%);
          color: #e6edf5;
        }

        .topbar {
          display: flex;
          align-items: center;
        }
        .back-btn {
          padding: 8px 16px;
          background: transparent;
          border: 1px solid #6c9bd2;
          border-radius: 6px;
          color: #6c9bd2;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 1px;
          transition: all 0.2s;
        }
        .back-btn:hover {
          background: rgba(108, 155, 210, 0.1);
          transform: translateX(-2px);
        }

        /* Header (transparent) */
        .details-header {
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
        .header-network {
          padding: 4px 10px;
          background: transparent;
          border: 1px solid rgba(108, 155, 210, 0.5);
          border-radius: 4px;
          font-size: 11px;
          font-weight: 600;
          color: #6c9bd2;
          letter-spacing: 1px;
          flex-shrink: 0;
        }

        /* Two equal-height columns */
        .details-two-col {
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

        /* Empty */
        .empty-state {
          display: flex;
          align-items: center;
          justify-content: center;
          flex: 1;
          color: #5a6e8a;
          font-size: 14px;
          padding: 60px 20px;
        }

        /* Scrollbars */
        .info-list::-webkit-scrollbar { width: 5px; }
        .info-list::-webkit-scrollbar-thumb { background: #232a36; border-radius: 3px; }

        /* Mobile: single column */
        @media (max-width: 900px) {
          .token-details-page { padding: 12px; gap: 12px; }
          .details-header { flex-direction: column; align-items: flex-start; gap: 8px; }
          .details-two-col { grid-template-columns: 1fr; }
          .info-col, .chart-col { min-height: auto; height: auto; }
          .chart-iframe { min-height: 280px; }
        }
      `}</style>
    </div>
  );
};

export default TokenDetailsPage;
