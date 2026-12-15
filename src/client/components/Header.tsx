import React, { useState, useEffect } from 'react';
import { useAppContext } from '../context/AppContext';
import type { PageType } from '../../App';

declare global {
  interface Window {
    fixorium?: any;
    solana?: any;
    phantom?: any;
    walletWindow?: Window | null;
  }
}

interface WalletInfo {
  publicKey: string;
  provider: any;
  isConnected: boolean;
}

type SigningPrompt = { open: () => void; cancel: () => void };

// ============================================================
// FIXORIUM WALLET CONNECTOR
// ============================================================

const FIXORIUM_WALLET_URL = 'https://wallet.fixorium.com.pk';

class FixoriumWalletConnector {
  private publicKey: string | null = null;
  private isConnected = false;
  private pendingRequests = new Map<
    string,
    { resolve: (value: any) => void; reject: (reason: Error) => void }
  >();
  private popupWindow: Window | null = null;
  private messageHandler: ((event: MessageEvent) => void) | null = null;
  private signingPromptHandler: ((prompt: SigningPrompt | null) => void) | null = null;

  setSigningPromptHandler(handler: ((prompt: SigningPrompt | null) => void) | null) {
    this.signingPromptHandler = handler;
  }

  restoreConnection(publicKey: string) {
    this.publicKey = publicKey;
    this.isConnected = true;
  }

  constructor() {
    this.setupMessageListener();
  }

  private setupMessageListener() {
    if (this.messageHandler) {
      window.removeEventListener('message', this.messageHandler);
    }

    this.messageHandler = (event: MessageEvent) => {
      if (event.origin !== FIXORIUM_WALLET_URL && event.origin !== window.location.origin) {
        return;
      }

      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        console.log('📩 Message from wallet:', data);

        if (data.type === 'CONNECTION_APPROVED' || data.type === 'WALLET_CONNECTED') {
          const pending = this.pendingRequests.get(data.requestId);
          if (!pending) return;

          const publicKey = data.payload?.publicKey || data.publicKey;

          if (publicKey) {
            this.publicKey = publicKey;
            this.isConnected = true;
            pending.resolve({ publicKey });
          } else {
            pending.reject(new Error('No public key received'));
          }

          this.pendingRequests.delete(data.requestId);
          this.closePopup();
          return;
        }

        if (data.type === 'CONNECTION_REJECTED') {
          const pending = this.pendingRequests.get(data.requestId);
          if (!pending) return;

          pending.reject(new Error(data.payload?.error || 'Connection rejected by user'));
          this.pendingRequests.delete(data.requestId);
          this.closePopup();
          return;
        }

        if (data.type === 'TRANSACTION_RESULT') {
          const pending = this.pendingRequests.get(data.requestId);
          if (!pending) return;

          const payload = data.payload || {};

          if (payload.success) {
            pending.resolve({
              signature: payload.signature,
              signedTransaction: payload.signedTransaction,
            });
          } else {
            pending.reject(new Error(payload.error || 'Request rejected by user'));
          }

          this.pendingRequests.delete(data.requestId);
          this.closePopup();
        }
      } catch {
        // Ignore messages that are not valid JSON.
      }
    };

    window.addEventListener('message', this.messageHandler);
  }

  private closePopup() {
    if (this.popupWindow && !this.popupWindow.closed) {
      try {
        this.popupWindow.close();
      } catch (error) {
        console.log('Could not close popup:', error);
      }
    }

    this.popupWindow = null;
    window.walletWindow = null;
  }

  async connect(): Promise<{ publicKey: string }> {
    return new Promise((resolve, reject) => {
      const requestId =
        'conn_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);

      this.pendingRequests.set(requestId, { resolve, reject });

      const params = new URLSearchParams();
      params.append('requestId', requestId);
      params.append('action', 'connect');
      params.append('appName', 'Max Fixorium App');
      params.append('appUrl', window.location.origin);
      params.append('callbackUrl', window.location.origin + '/callback');

      const webUrl = `${FIXORIUM_WALLET_URL}/sign?${params.toString()}`;

      console.log('🔗 Opening Fixorium Wallet...');
      console.log('   • Request ID:', requestId);
      console.log('   • Web URL:', webUrl);

      this.popupWindow = window.open(
        webUrl,
        'FixoriumWallet',
        'width=420,height=750,menubar=no,toolbar=no,location=no,resizable=yes,scrollbars=yes'
      );

      if (!this.popupWindow) {
        this.pendingRequests.delete(requestId);
        reject(new Error('Popup blocked'));
        return;
      }

      window.walletWindow = this.popupWindow;
      this.popupWindow.focus();

      const checkInterval = window.setInterval(() => {
        if (this.popupWindow?.closed) {
          window.clearInterval(checkInterval);
          this.popupWindow = null;
          window.walletWindow = null;

          const pending = this.pendingRequests.get(requestId);
          if (pending) {
            this.pendingRequests.delete(requestId);
            pending.reject(new Error('User closed the popup'));
          }
        }
      }, 500);

      window.setTimeout(() => {
        window.clearInterval(checkInterval);

        const pending = this.pendingRequests.get(requestId);
        if (pending) {
          this.pendingRequests.delete(requestId);
          this.closePopup();
          pending.reject(new Error('Connection timeout - wallet did not respond'));
        }
      }, 120000);
    });
  }

  async signTransaction(
    transaction: any
  ): Promise<{ signature?: string; signedTransaction?: string }> {
    if (!this.isConnected || !this.publicKey) {
      throw new Error('Wallet not connected');
    }

    return new Promise((resolve, reject) => {
      const requestId =
        'tx_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);

      let transactionBase64: string;

      if (typeof transaction === 'string') {
        transactionBase64 = transaction;
      } else if (typeof transaction?.serialize === 'function') {
        const bytes: Uint8Array =
          'version' in transaction
            ? transaction.serialize()
            : transaction.serialize({
                requireAllSignatures: false,
                verifySignatures: false,
              });

        let binary = '';
        bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
        transactionBase64 = btoa(binary);
      } else {
        reject(new Error('Unsupported transaction type'));
        return;
      }

      if (!this.signingPromptHandler || this.pendingRequests.size > 0) {
        reject(new Error('Another wallet request is already in progress'));
        return;
      }

      let timeoutId: number | undefined;
      let checkInterval: number | undefined;
      const cleanup = () => {
        window.clearTimeout(timeoutId);
        window.clearInterval(checkInterval);
        this.signingPromptHandler?.(null);
      };
      this.pendingRequests.set(requestId, {
        resolve: (value) => { cleanup(); resolve(value); },
        reject: (error) => { cleanup(); reject(error); },
      });

      const params = new URLSearchParams();
      params.append('requestId', requestId);
      params.append('action', 'signTransaction');
      params.append('transaction', transactionBase64);
      params.append('appName', 'Max Fixorium App');
      params.append('appUrl', window.location.origin);
      params.append('callbackUrl', window.location.origin + '/callback');

      const webUrl = `${FIXORIUM_WALLET_URL}/sign?${params.toString()}`;

      this.signingPromptHandler({
        open: () => {
          this.signingPromptHandler?.(null);
          const popup = window.open(
            webUrl,
            'FixoriumWallet',
            'width=420,height=750,menubar=no,toolbar=no,location=no,resizable=yes,scrollbars=yes'
          );
          if (!popup) {
            this.pendingRequests.delete(requestId);
            cleanup();
            reject(new Error('Popup blocked. Please allow popups for this site and try again.'));
            return;
          }

          this.popupWindow = popup;
          window.walletWindow = popup;
          popup.focus();
          checkInterval = window.setInterval(() => {
            if (popup.closed) {
              const pending = this.pendingRequests.get(requestId);
              if (pending) {
                this.pendingRequests.delete(requestId);
                this.closePopup();
                pending.reject(new Error('Wallet signing window was closed'));
              }
            }
          }, 500);
          timeoutId = window.setTimeout(() => {
            const pending = this.pendingRequests.get(requestId);
            if (pending) {
              this.pendingRequests.delete(requestId);
              this.closePopup();
              pending.reject(new Error('Transaction signing timeout'));
            }
          }, 60000);
        },
        cancel: () => {
          const pending = this.pendingRequests.get(requestId);
          if (pending) {
            this.pendingRequests.delete(requestId);
            pending.reject(new Error('Transaction signing cancelled'));
          }
        },
      });
    });
  }

  async signMessage(message: string): Promise<{ signature: string }> {
    if (!this.isConnected || !this.publicKey) {
      throw new Error('Wallet not connected');
    }

    return new Promise((resolve, reject) => {
      const requestId =
        'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8);

      this.pendingRequests.set(requestId, { resolve, reject });

      const messageBytes = new TextEncoder().encode(message);
      let binary = '';
      messageBytes.forEach((byte) => (binary += String.fromCharCode(byte)));

      const params = new URLSearchParams();
      params.append('requestId', requestId);
      params.append('action', 'signMessage');
      params.append('message', btoa(binary));
      params.append('appName', 'Max Fixorium App');
      params.append('appUrl', window.location.origin);
      params.append('callbackUrl', window.location.origin + '/callback');

      const webUrl = `${FIXORIUM_WALLET_URL}/sign?${params.toString()}`;

      console.log('✍️ Opening Fixorium Wallet for message signing...');
      console.log('   • Request ID:', requestId);

      this.popupWindow = window.open(
        webUrl,
        'FixoriumWallet',
        'width=420,height=750,menubar=no,toolbar=no,location=no,resizable=yes,scrollbars=yes'
      );

      if (!this.popupWindow) {
        this.pendingRequests.delete(requestId);
        reject(new Error('Popup blocked'));
        return;
      }

      window.walletWindow = this.popupWindow;
      this.popupWindow.focus();

      window.setTimeout(() => {
        const pending = this.pendingRequests.get(requestId);
        if (pending) {
          this.pendingRequests.delete(requestId);
          this.closePopup();
          pending.reject(new Error('Message signing timeout'));
        }
      }, 60000);
    });
  }

  disconnect(): void {
    this.publicKey = null;
    this.isConnected = false;

    for (const pending of this.pendingRequests.values()) {
      pending.reject(new Error('Wallet disconnected'));
    }
    this.pendingRequests.clear();

    this.closePopup();
    console.log('🔌 Disconnected from Fixorium Wallet');
  }

  getWalletInfo() {
    return {
      publicKey: this.publicKey,
      isConnected: this.isConnected,
      platform: 'web',
    };
  }
}

// Create singleton instance
const fixoriumWallet = new FixoriumWalletConnector();

// ============================================================
// HEADER COMPONENT
// ============================================================

const Header: React.FC = () => {
  const { wallet, setWallet, currentPage, setCurrentPage } = useAppContext();
  const [walletStatus, setWalletStatus] = useState<string>('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [selectedWallet, setSelectedWallet] = useState<string>('fixorium');
  const [showWalletDialog, setShowWalletDialog] = useState(false);
  const [signingPrompt, setSigningPrompt] = useState<SigningPrompt | null>(null);

  useEffect(() => {
    fixoriumWallet.setSigningPromptHandler(setSigningPrompt);
    return () => fixoriumWallet.setSigningPromptHandler(null);
  }, []);

  // Check stored connection on mount
  useEffect(() => {
    const stored = localStorage.getItem('fixorium_connection');
    if (stored) {
      try {
        const data = JSON.parse(stored);
        if (data.publicKey) {
          fixoriumWallet.restoreConnection(data.publicKey);
          const walletInfo: WalletInfo = {
            publicKey: data.publicKey,
            provider: fixoriumWallet,
            isConnected: true
          };
          setWallet(walletInfo);
          setWalletStatus(`${data.publicKey.slice(0, 28)}...`);
        }
      } catch (e) {
        console.error('Error loading stored connection:', e);
      }
    }

    // Listen for messages from wallet popup
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== FIXORIUM_WALLET_URL && event.origin !== window.location.origin) {
        return;
      }
      
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        console.log('📩 Wallet message received in Header:', data);
        
        if (data.type === 'CONNECTION_APPROVED' || data.type === 'WALLET_CONNECTED') {
          const publicKey = data.payload?.publicKey || data.publicKey;
          console.log('✅ Connection approved! Public Key:', publicKey);
          
          if (publicKey) {
            const walletInfo: WalletInfo = {
              publicKey: publicKey,
              provider: fixoriumWallet,
              isConnected: true
            };
            setWallet(walletInfo);
            setWalletStatus(`${publicKey.slice(0, 28)}...`);
            setIsConnecting(false);
            
            localStorage.setItem('fixorium_connection', JSON.stringify({
              publicKey: publicKey,
              connectedAt: Date.now()
            }));
            
            console.log('✅ Connected to Fixorium Wallet:', publicKey);
          }
        }
        
        if (data.type === 'CONNECTION_REJECTED') {
          console.log('❌ Connection rejected');
          setWalletStatus('Connection rejected');
          setIsConnecting(false);
        }
      } catch (e) {
        // Not JSON - ignore
      }
    };

    window.addEventListener('message', handleMessage);
    
    // Also check for URL callback params (fallback)
    const params = new URLSearchParams(window.location.search);
    const requestId = params.get('requestId');
    const signature = params.get('signature');
    const success = params.get('success') === 'true';
    const connected = params.get('connected') === 'true';
    const publicKey = params.get('publicKey');
    
    if (requestId && (success || connected) && publicKey) {
      console.log('📥 URL callback detected!', { requestId, publicKey });
      localStorage.setItem('fixorium_connection', JSON.stringify({
        publicKey: publicKey,
        signature: signature,
        connectedAt: Date.now()
      }));
      
      const walletInfo: WalletInfo = {
        publicKey: publicKey,
        provider: fixoriumWallet,
        isConnected: true
      };
      setWallet(walletInfo);
      setWalletStatus(`${publicKey.slice(0, 28)}...`);
      setIsConnecting(false);
      
      // Clean URL
      window.history.replaceState({}, '', window.location.pathname);
    }
    
    return () => window.removeEventListener('message', handleMessage);
  }, [setWallet]);

  const getProvider = (walletName?: string): any => {
    const name = walletName || selectedWallet;
    if (name === 'fixorium') return fixoriumWallet;
    return window.solana;
  };

  const handleWalletSelect = (walletName: string) => {
    setSelectedWallet(walletName);
    setShowWalletDialog(false);
    handleConnectWallet(walletName);
  };

  const handleConnectWallet = async (walletName?: string) => {
    const name = walletName || selectedWallet;
    const walletDisplayName = name === 'fixorium'
      ? 'Fixorium'
      : name.charAt(0).toUpperCase() + name.slice(1);

    setIsConnecting(true);
    setWalletStatus(`Connecting to ${walletDisplayName}...`);

    try {
      if (name === 'fixorium') {
        const connection = await fixoriumWallet.connect();
        
        const walletInfo: WalletInfo = {
          publicKey: connection.publicKey,
          provider: fixoriumWallet,
          isConnected: true
        };
        
        setWallet(walletInfo);
        setWalletStatus(`${connection.publicKey.slice(0, 28)}...`);
        setIsConnecting(false);
        
        localStorage.setItem('fixorium_connection', JSON.stringify({
          publicKey: connection.publicKey,
          connectedAt: Date.now()
        }));
        
        console.log('✅ Connected to Fixorium Wallet:', connection.publicKey);
        return;
      }

      // Other wallets (Phantom, Solflare, etc.)
      const provider = getProvider(name);
      if (!provider) {
        throw new Error(`${walletDisplayName} wallet not installed`);
      }

      const result = await Promise.race([
        provider.connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Connection timeout')), 60000)
        )
      ]);

      let publicKey = '';
      if (result.publicKey) {
        publicKey = typeof result.publicKey === 'object'
          ? result.publicKey.toBase58?.() || result.publicKey.toString()
          : result.publicKey;
      } else if (result.address) {
        publicKey = result.address;
      } else if (provider.publicKey) {
        publicKey = typeof provider.publicKey === 'object'
          ? provider.publicKey.toBase58?.() || provider.publicKey.toString()
          : provider.publicKey;
      }

      if (!publicKey) {
        throw new Error('No public key received');
      }

      const walletInfo: WalletInfo = {
        publicKey: publicKey,
        provider: provider,
        isConnected: true
      };

      setWallet(walletInfo);
      setWalletStatus(`${publicKey.slice(0, 28)}...`);
      setIsConnecting(false);
      console.log(`Connected to ${walletDisplayName}:`, publicKey);
    } catch (error: any) {
      console.error('Connection error:', error);
      setWalletStatus(error.message || 'Connection failed');
      setIsConnecting(false);
    }
  };

  const walletOptions = [
    { name: 'fixorium', label: 'Fixorium Wallet' },
    { name: 'phantom', label: 'Phantom' },
    { name: 'solflare', label: 'Solflare' },
    { name: 'standard', label: 'Standard Wallet' }
  ];

  const handleDisconnectWallet = () => {
    if (selectedWallet === 'fixorium') {
      fixoriumWallet.disconnect();
      localStorage.removeItem('fixorium_connection');
    }

    const provider = getProvider();
    if (provider?.disconnect) {
      provider.disconnect();
    }

    setWallet(null);
    setWalletStatus('');
    setIsConnecting(false);
    
    if (window.walletWindow && !window.walletWindow.closed) {
      window.walletWindow.close();
      window.walletWindow = null;
    }
    
    console.log('🔌 Disconnected');
  };

  const formatAddress = (address: string): string => {
    if (!address) return '';
    if (address.length <= 40) return address;
    return `${address.slice(0, 28)}...`;
  };

  const navItems = [
    { id: 'deploy', label: 'Deploy Pool', icon: 'deploy' },
    { id: 'pools', label: 'Liquidity', icon: 'pools' },
    { id: 'swap', label: 'Swap Tokens', icon: 'swap' },
    { id: 'tokens', label: 'My Tokens', icon: 'tokens' }
  ];

  const renderNavIcon = (iconType: string) => {
    switch(iconType) {
      case 'deploy':
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect></svg>;
      case 'pools':
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 2v20M2 12h20M7 7h10M7 17h10"></path></svg>;
      case 'swap':
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="19 12 12 19 5 12"></polyline></svg>;
      case 'tokens':
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4M12 8h.01"></path></svg>;
      default:
        return null;
    }
  };

  return (
    <>
      {signingPrompt && (
        <>
          <div className="wallet-dialog-overlay" />
          <div className="wallet-dialog signing-dialog" role="dialog" aria-modal="true" aria-labelledby="signing-dialog-title">
            <div className="wallet-dialog-header">
              <h3 id="signing-dialog-title">Sign transaction</h3>
            </div>
            <div className="wallet-dialog-content">
              <p>Open Fixorium Wallet to review and sign this transaction. You may need to sign more than once.</p>
              <button className="wallet-option" onClick={signingPrompt.open}>Open Fixorium Wallet</button>
              <button className="wallet-option" onClick={signingPrompt.cancel}>Cancel</button>
            </div>
          </div>
        </>
      )}
      <header className="fixed-header">
        <div className="brand">
          <h1>MAX</h1>
        </div>
        <nav className="nav-menu">
          <button
            className={`nav-btn ${currentPage === 'deploy' ? 'active' : ''}`}
            onClick={() => setCurrentPage('deploy')}
          >
            Deploy
          </button>
          <button
            className={`nav-btn ${currentPage === 'pools' ? 'active' : ''}`}
            onClick={() => setCurrentPage('pools')}
          >
            Pools
          </button>
          <button
            className={`nav-btn ${currentPage === 'swap' ? 'active' : ''}`}
            onClick={() => setCurrentPage('swap')}
          >
            Swap
          </button>
          <button
            className={`nav-btn ${currentPage === 'tokens' ? 'active' : ''}`}
            onClick={() => setCurrentPage('tokens')}
          >
            Tokens
          </button>
        </nav>
        <div className="wallet-section">
          {wallet ? (
            <>
              <div className="wallet-info">
                <span className="wallet-address">
                  {formatAddress(wallet.publicKey)}
                </span>
                <button
                  className="disconnect-wallet"
                  onClick={handleDisconnectWallet}
                >
                  DISCONNECT
                </button>
              </div>
              {/* ✓ Wallet Connected - REMOVED */}
            </>
          ) : (
            <>
              <button
                className="connect-wallet"
                onClick={() => setShowWalletDialog(true)}
                disabled={isConnecting}
              >
                {isConnecting ? 'CONNECTING...' : 'CONNECT WALLET'}
              </button>

              {showWalletDialog && (
                <>
                  <div className="wallet-dialog-overlay" onClick={() => setShowWalletDialog(false)}></div>
                  <div className="wallet-dialog">
                    <div className="wallet-dialog-header">
                      <h3>Select Wallet</h3>
                      <button
                        className="wallet-dialog-close"
                        onClick={() => setShowWalletDialog(false)}
                      >
                        ✕
                      </button>
                    </div>
                    <div className="wallet-dialog-content">
                      {walletOptions.map((option) => (
                        <button
                          key={option.name}
                          className="wallet-option"
                          onClick={() => handleWalletSelect(option.name)}
                          disabled={isConnecting}
                        >
                          <span className="wallet-option-label">{option.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {walletStatus && (
                <div className={`wallet-status ${walletStatus.includes('failed') || walletStatus.includes('rejected') ? 'wallet-error' : ''}`}>
                  {walletStatus}
                </div>
              )}
            </>
          )}
        </div>
      </header>

      <nav className="mobile-bottom-nav">
        {navItems.map((item) => (
          <button
            key={item.id}
            className={`mobile-nav-item ${currentPage === item.id ? 'active' : ''}`}
            onClick={() => setCurrentPage(item.id as PageType)}
          >
            <div className="mobile-nav-icon">{renderNavIcon(item.icon)}</div>
            <div className="mobile-nav-label">{item.label}</div>
          </button>
        ))}
      </nav>
    </>
  );
};

export default Header;
