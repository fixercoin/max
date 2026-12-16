import React, { useState, useEffect } from 'react';
import Header from './client/components/Header';
import DeployTokenPage from './client/lib/pages/DeployTokenPage';
import SwapRouterPage from './client/lib/pages/SwapRouterPage';
import TokenRowList from './client/lib/pages/TokenRowList';
import TokenDetailsPage from './client/lib/pages/TokenDetailsPage';
import { AppContext, AppContextType } from './client/context/AppContext';
import { MaxDexClient } from './client/lib/maxDexClient';
import { Connection } from '@solana/web3.js';

export type PageType = 'deploy' | 'swap' | 'tokens';

const DEVNET_RPC = 'https://devnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2';

const App: React.FC = () => {
  const [currentPage, setCurrentPage] = useState<PageType>('deploy');
  const [wallet, setWallet] = useState<any>(null);
  const [deployedTokens, setDeployedTokens] = useState<any[]>([]);
  const [pools, setPools] = useState<any[]>([]);
  const [selectedTokenForDetails, setSelectedTokenForDetails] = useState<string | null>(null);
  const [dexClient, setDexClient] = useState<MaxDexClient | null>(null);

  // Load saved data from localStorage
  useEffect(() => {
    const savedTokens = localStorage.getItem('MAX_deployed');
    if (savedTokens) {
      try {
        setDeployedTokens(JSON.parse(savedTokens));
      } catch (e) {
        console.error('Failed to parse saved tokens:', e);
      }
    }

    const savedPools = localStorage.getItem('MAX_pools');
    if (savedPools) {
      try {
        setPools(JSON.parse(savedPools));
      } catch (e) {
        console.error('Failed to parse saved pools:', e);
      }
    }
  }, []);

  useEffect(() => {
    if (!wallet) {
      setDexClient(null);
      return;
    }
    setDexClient(new MaxDexClient(new Connection(DEVNET_RPC), wallet));
  }, [wallet]);

  // Persist to localStorage
  useEffect(() => {
    if (deployedTokens.length > 0) {
      localStorage.setItem('MAX_deployed', JSON.stringify(deployedTokens));
    }
  }, [deployedTokens]);

  useEffect(() => {
    if (pools.length > 0) {
      localStorage.setItem('MAX_pools', JSON.stringify(pools));
    }
  }, [pools]);

  // Auto-select first token when entering the tokens page
  useEffect(() => {
    if (currentPage === 'tokens' && !selectedTokenForDetails && deployedTokens.length > 0) {
      setSelectedTokenForDetails(deployedTokens[0].mint);
    }
  }, [currentPage, selectedTokenForDetails, deployedTokens]);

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
        return (
          <div className="page-layout">
            <div className="page-left">
              <TokenRowList />
            </div>
            <div className="page-right">
              {selectedTokenForDetails ? (
                <TokenDetailsPage />
              ) : (
                <div className="empty-detail">Select a token to view details</div>
              )}
            </div>
          </div>
        );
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
