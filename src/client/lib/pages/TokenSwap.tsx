import React, { useEffect, useState } from 'react';
import { Connection, PublicKey } from '@solana/web3.js';

type Tab = 'chart' | 'swap' | 'holder' | 'trades' | 'info';

type Props = {
  token: any;
  rpcEndpoint: string;
  price: string;
  change: string;
  high: string;
  low: string;
  volume: string;
  onBack: () => void;
  swapPanel: React.ReactNode;
  bondingPanel: React.ReactNode;
  tradesPanel: React.ReactNode;
};

const TokenSwap: React.FC<Props> = ({ token, rpcEndpoint, price, change, high, low, volume, onBack, swapPanel, bondingPanel, tradesPanel }) => {
  const [tab, setTab] = useState<Tab>('chart');
  const [holders, setHolders] = useState<{ owner: string; balance: number }[]>([]);
  const [holdersStatus, setHoldersStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (tab !== 'holder') return;
    let cancelled = false;
    setHoldersStatus('loading');
    const connection = new Connection(rpcEndpoint, 'confirmed');
    connection.getParsedProgramAccounts(new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'), {
      filters: [{ dataSize: 165 }, { memcmp: { offset: 0, bytes: token.mint } }],
    }).then((accounts) => {
      if (cancelled) return;
      const balances = new Map<string, number>();
      accounts.forEach(({ account }) => {
        if (!('parsed' in account.data)) return;
        const info = account.data.parsed.info;
        const amount = Number(info.tokenAmount.uiAmountString);
        if (amount > 0) balances.set(info.owner, (balances.get(info.owner) || 0) + amount);
      });
      setHolders(Array.from(balances, ([owner, balance]) => ({ owner, balance })).sort((a, b) => b.balance - a.balance));
      setHoldersStatus('ready');
    }).catch(() => { if (!cancelled) setHoldersStatus('error'); });
    return () => { cancelled = true; };
  }, [tab, token.mint, rpcEndpoint]);

  return (
    <div className="mobile-swap-page">
      <button type="button" className="mobile-back" onClick={onBack}>← Back to tokens</button>
      <div className="mobile-detail">
        <div className="mobile-detail-head">
          {token.logo ? <img src={token.logo} alt="" className="mobile-detail-logo" /> : <div className="mobile-detail-logo-placeholder">{token.symbol?.substring(0, 2)}</div>}
          <div className="mobile-detail-title">
            <div className="mobile-detail-name">{token.name}</div>
            <div className="mobile-detail-symbol">{token.symbol} / USDT</div>
          </div>
          <div className="mobile-detail-price">
            <div className="mobile-detail-price-val">{price}</div>
            <div className="mobile-detail-price-chg">{change}</div>
          </div>
        </div>
        <div className="mobile-tabs" role="tablist" aria-label="Token details">
          {(['chart', 'swap', 'holder', 'trades', 'info'] as const).map((item) => (
            <button key={item} type="button" role="tab" aria-selected={tab === item} className={`mobile-tab ${tab === item ? 'active' : ''}`} onClick={() => setTab(item)}>{item.toUpperCase()}</button>
          ))}
        </div>
        <div className="mobile-tab-panel" role="tabpanel">
          {tab === 'chart' && (token.network === 'mainnet' || token.network === 'mainnet-beta' ? (
            <iframe src={`https://birdeye.so/token/${token.mint}?chain=solana`} className="chart-iframe" title="Token Chart" allow="clipboard-write" />
          ) : (
            <div className="mobile-chart-unavailable">Birdeye charts are unavailable for Solana {token.network || 'devnet'} tokens.</div>
          ))}
          {tab === 'swap' && swapPanel}
          {tab === 'holder' && (
            <div className="mobile-holders">
              <div className="mobile-panel-title">TOKEN HOLDERS {holdersStatus === 'ready' && `(${holders.length})`}</div>
              {holdersStatus === 'loading' ? <div className="orderbook-empty">Loading holders…</div> : holdersStatus === 'error' ? <div className="orderbook-empty">Unable to load holders</div> : holders.length === 0 ? <div className="orderbook-empty">No holders found</div> : holders.map(({ owner, balance }) => (
                <div className="mobile-holder-row" key={owner}><span title={owner}>{owner.slice(0, 6)}...{owner.slice(-6)}</span><span>{balance.toLocaleString(undefined, { maximumFractionDigits: 6 })} {token.symbol}</span></div>
              ))}
            </div>
          )}
          {tab === 'trades' && tradesPanel}
          {tab === 'info' && (
            <div className="mobile-info-grid">
              <div><span>PRICE</span><span>{price}</span></div>
              <div><span>24h CHANGE</span><span>{change}</span></div>
              <div><span>24h HIGH</span><span>{high}</span></div>
              <div><span>24h LOW</span><span>{low}</span></div>
              <div><span>24h VOL(USDT)</span><span>{volume}</span></div>
              <div><span>NETWORK</span><span>{(token.network || 'devnet').toUpperCase()}</span></div>
              <div><span>MINT</span><button type="button" className="mobile-copy" onClick={() => { navigator.clipboard.writeText(token.mint).then(() => setCopied(true)).catch(() => setCopied(false)); }}>{token.mint.slice(0, 4)}...{token.mint.slice(-4)} {copied ? '✓' : 'Copy'}</button></div>
            </div>
          )}
        </div>
      </div>
      {bondingPanel}
    </div>
  );
};

export default TokenSwap;
