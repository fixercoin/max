import React, { useState, useEffect } from 'react';
import Header from './client/components/Header';
import DeployTokenPage from './client/lib/pages/DeployTokenPage';
import SwapRouterPage from './client/lib/pages/SwapRouterPage';
import TokenInfo from './client/lib/pages/TokenInfo';
import TokenDetailsPage from './client/lib/pages/TokenDetailsPage';
import { AppContext, AppContextType } from './client/context/AppContext';
import { MaxDexClient } from './client/lib/maxDexClient';
import { Connection } from '@solana/web3.js';

export type PageType = 'deploy' | 'swap' | 'tokens' | 'tokenDetail';

const DEVNET_RPC = 'https://devnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2';

const App: React.FC = () => {
  const [currentPage, setCurrentPage] = useState<PageType>('deploy');
  const [wallet, setWallet] = useState<any>(null);
  const [deployedTokens, setDeployedTokens] = useState<any[]>([]);
  const [pools, setPools] = useState<any[]>([]);
  const [selectedTokenForDetails, setSelectedTokenForDetails] = useState<string | null>(null);
  const [dexClient, setDexClient] = useState<MaxDexClient | null>(null);

  useEffect(() => {
    const savedTokens = localStorage.getItem('MAX_deployed');
    if (savedTokens) {
      try { setDeployedTokens(JSON.parse(savedTokens)); } catch (e) { console.error(e); }
    }
    const savedPools = localStorage.getItem('MAX_pools');
    if (savedPools) {
      try { setPools(JSON.parse(savedPools)); } catch (e) { console.error(e); }
    }
  }, []);

  useEffect(() => {
    if (!wallet) { setDexClient(null); return; }
    setDexClient(new MaxDexClient(new Connection(DEVNET_RPC), wallet));
  }, [wallet]);

  useEffect(() => {
    if (deployedTokens.length > 0) localStorage.setItem('MAX_deployed', JSON.stringify(deployedTokens));
  }, [deployedTokens]);

  useEffect(() => {
    if (pools.length > 0) localStorage.setItem('MAX_pools', JSON.stringify(pools));
  }, [pools]);

  const contextValue: AppContextType = {
    wallet,
    setWallet,
    deployedTokens,
    setDeployedTokens,
    pools,
    setPools,
    currentPage,
    setCurrentPage,
    selectedTokenForDetails,
    setSelectedTokenForDetails,
    dexClient,
    setDexClient,
  };

  const renderPageLayout = () => {
    switch (currentPage) {
      case 'deploy':
        return <DeployTokenPage />;
      case 'swap':
        return <SwapRouterPage />;
      case 'tokens':
        return <TokenInfo />;
      case 'tokenDetail':
        return <TokenDetailsPage />;
      default:
        return null;
    }
  };

  return (
    <AppContext.Provider value={contextValue}>
      <div className="app">
        <Header />
        <main className="main-container">
          {renderPageLayout()}
        </main>
      </div>
    </AppContext.Provider>
  );
};

export default App;
