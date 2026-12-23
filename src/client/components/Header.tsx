import React, { useState, useEffect, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { useAppContext } from '../context/AppContext';
import type { PageType } from '../../App';
import { PublicKey } from '@solana/web3.js';

declare global {
  interface Window {
    fixorium?: any;
    solana?: any;
    phantom?: any;
    solflare?: any;
    walletWindow?: Window | null;
  }
}

const IS_DEV = process.env.NODE_ENV !== 'production';
const devLog = (...args: any[]) => {
  if (IS_DEV) console.log(...args);
};
const devWarn = (...args: any[]) => {
  if (IS_DEV) console.warn(...args);
};
const devError = (...args: any[]) => {
  if (IS_DEV) console.error(...args);
};

interface WalletInfo {
  publicKey: string;
  provider: any;
  isConnected: boolean;
}

interface TokenBalance {
  mint: string;
  symbol: string;
  name: string;
  logo?: string | null;
  decimals: number;
  balance: number;
}

type SigningPrompt = { open: () => void; cancel: () => void };

const FIXORIUM_WALLET_URL = 'https://wallet.fixorium.com.pk';
const FIXORIUM_NETWORK = 'devnet';
const FIXORIUM_PENDING_REQUEST_KEY = 'fixorium_pending_request';
const FIXORIUM_CONNECTION_KEY = 'fixorium_connection';
const WALLET_PROVIDER_KEY = 'wallet_provider';

// ============================================================
// FIXORIUM CONNECTOR
// ============================================================

class FixoriumConnector {
  private publicKey: string | null = null;
  private isConnected = false;
  private pendingRequests = new Map<
    string,
    {
      resolve: (value: any) => void;
      reject: (reason: Error) => void;
      cleanup?: () => void;
    }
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
        devLog('📩 Message from Fixorium:', data);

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
        devWarn('Could not close popup:', error);
      }
    }

    this.popupWindow = null;
    window.walletWindow = null;
  }

  private makeRequestId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
  }

  private openPopup(url: string, requestId: string): Window | null {
    const name = `Fixorium_${requestId}`;
    return window.open(
      url,
      name,
      'width=420,height=750,menubar=no,toolbar=no,location=no,resizable=yes,scrollbars=yes'
    );
  }

  async connect(): Promise<{ publicKey: string }> {
    if (this.pendingRequests.size > 0) {
      throw new Error('Another Fixorium request is already in progress');
    }

    return new Promise((resolve, reject) => {
      const requestId = this.makeRequestId('conn');

      const params = new URLSearchParams();
      params.append('requestId', requestId);
      params.append('action', 'connect');
      params.append('network', FIXORIUM_NETWORK);
      params.append('appName', 'Max Fixorium App');
      params.append('appUrl', window.location.origin);
      params.append('callbackUrl', window.location.origin + '/callback');

      const webUrl = `${FIXORIUM_WALLET_URL}/sign?${params.toString()}`;

      devLog('🔗 Opening Fixorium...');
      devLog('   • Request ID:', requestId);
      devLog('   • Network:', FIXORIUM_NETWORK);

      let popup: Window | null = null;
      try {
        popup = this.openPopup(webUrl, requestId);
      } catch (e: any) {
        reject(new Error(`Popup blocked: ${e?.message || e}`));
        return;
      }

      if (!popup) {
        reject(new Error('Popup blocked. Please allow popups for this site and try again.'));
        return;
      }

      this.popupWindow = popup;
      window.walletWindow = popup;
      popup.focus();

      try {
        sessionStorage.setItem(FIXORIUM_PENDING_REQUEST_KEY, requestId);
      } catch {
        /* ignore */
      }

      let timeoutId: number | undefined;
      let checkInterval: number | undefined;

      const cleanup = () => {
        if (timeoutId) window.clearTimeout(timeoutId);
        if (checkInterval) window.clearInterval(checkInterval);
      };

      this.pendingRequests.set(requestId, {
        resolve: (value) => {
          cleanup();
          try {
            sessionStorage.removeItem(FIXORIUM_PENDING_REQUEST_KEY);
          } catch {
            /* ignore */
          }
          resolve(value);
        },
        reject: (error) => {
          cleanup();
          try {
            sessionStorage.removeItem(FIXORIUM_PENDING_REQUEST_KEY);
          } catch {
            /* ignore */
          }
          reject(error);
        },
      });

      checkInterval = window.setInterval(() => {
        if (popup?.closed) {
          const pending = this.pendingRequests.get(requestId);
          if (pending) {
            this.pendingRequests.delete(requestId);
            this.popupWindow = null;
            window.walletWindow = null;
            pending.reject(new Error('User closed the popup'));
          }
        }
      }, 500);

      timeoutId = window.setTimeout(() => {
        const pending = this.pendingRequests.get(requestId);
        if (pending) {
          this.pendingRequests.delete(requestId);
          this.closePopup();
          pending.reject(new Error('Connection timeout - Fixorium did not respond'));
        }
      }, 120000);
    });
  }

  async signTransaction(
    transaction: any
  ): Promise<{ signature?: string; signedTransaction?: string }> {
    if (!this.isConnected || !this.publicKey) {
      throw new Error('Fixorium not connected');
    }

    return new Promise((resolve, reject) => {
      const requestId = this.makeRequestId('tx');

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

      if (!this.signingPromptHandler) {
        reject(new Error('Fixorium signing prompt is not available — Header may not be mounted'));
        return;
      }
      if (this.pendingRequests.size > 0) {
        reject(new Error('Another Fixorium request is already in progress'));
        return;
      }

      let timeoutId: number | undefined;
      let checkInterval: number | undefined;
      const cleanup = () => {
        if (timeoutId) window.clearTimeout(timeoutId);
        if (checkInterval) window.clearInterval(checkInterval);
        this.signingPromptHandler?.(null);
      };

      this.pendingRequests.set(requestId, {
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      });

      const params = new URLSearchParams();
      params.append('requestId', requestId);
      params.append('action', 'signTransaction');
      params.append('transaction', transactionBase64);
      params.append('network', FIXORIUM_NETWORK);
      params.append('appName', 'Max Fixorium App');
      params.append('appUrl', window.location.origin);
      params.append('callbackUrl', window.location.origin + '/callback');

      const webUrl = `${FIXORIUM_WALLET_URL}/sign?${params.toString()}`;

      devLog('✍️ Requesting Fixorium signature...');
      devLog('   • Request ID:', requestId);

      // Show the prompt immediately — do not auto-open the popup (popup
      // blockers require a user gesture). The user clicks "Open Fixorium".
      this.signingPromptHandler({
        open: () => {
          this.signingPromptHandler?.(null);

          let popup: Window | null = null;
          try {
            popup = this.openPopup(webUrl, requestId);
          } catch (e: any) {
            this.pendingRequests.delete(requestId);
            cleanup();
            reject(new Error(`Popup blocked: ${e?.message || e}`));
            return;
          }

          if (!popup) {
            this.pendingRequests.delete(requestId);
            cleanup();
            reject(
              new Error('Popup blocked. Please allow popups for this site and try again.')
            );
            return;
          }

          this.popupWindow = popup;
          window.walletWindow = popup;
          popup.focus();

          checkInterval = window.setInterval(() => {
            if (popup?.closed) {
              const pending = this.pendingRequests.get(requestId);
              if (pending) {
                this.pendingRequests.delete(requestId);
                this.closePopup();
                pending.reject(new Error('Fixorium signing window was closed'));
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
            cleanup();
            pending.reject(new Error('Transaction signing cancelled'));
          }
        },
      });
    });
  }

  async signMessage(message: string): Promise<{ signature: string }> {
    if (!this.isConnected || !this.publicKey) {
      throw new Error('Fixorium not connected');
    }

    return new Promise((resolve, reject) => {
      const requestId = this.makeRequestId('msg');

      const messageBytes = new TextEncoder().encode(message);
      let binary = '';
      messageBytes.forEach((byte) => (binary += String.fromCharCode(byte)));

      const params = new URLSearchParams();
      params.append('requestId', requestId);
      params.append('action', 'signMessage');
      params.append('message', btoa(binary));
      params.append('network', FIXORIUM_NETWORK);
      params.append('appName', 'Max Fixorium App');
      params.append('appUrl', window.location.origin);
      params.append('callbackUrl', window.location.origin + '/callback');

      const webUrl = `${FIXORIUM_WALLET_URL}/sign?${params.toString()}`;

      if (!this.signingPromptHandler) {
        reject(new Error('Fixorium signing prompt is not available — Header may not be mounted'));
        return;
      }
      if (this.pendingRequests.size > 0) {
        reject(new Error('Another Fixorium request is already in progress'));
        return;
      }

      let timeoutId: number | undefined;
      let checkInterval: number | undefined;
      const cleanup = () => {
        if (timeoutId) window.clearTimeout(timeoutId);
        if (checkInterval) window.clearInterval(checkInterval);
        this.signingPromptHandler?.(null);
      };

      this.pendingRequests.set(requestId, {
        resolve: (value) => {
          cleanup();
          resolve(value);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      });

      this.signingPromptHandler({
        open: () => {
          this.signingPromptHandler?.(null);

          let popup: Window | null = null;
          try {
            popup = this.openPopup(webUrl, requestId);
          } catch (e: any) {
            this.pendingRequests.delete(requestId);
            cleanup();
            reject(new Error(`Popup blocked: ${e?.message || e}`));
            return;
          }

          if (!popup) {
            this.pendingRequests.delete(requestId);
            cleanup();
            reject(
              new Error('Popup blocked. Please allow popups for this site and try again.')
            );
            return;
          }

          this.popupWindow = popup;
          window.walletWindow = popup;
          popup.focus();

          checkInterval = window.setInterval(() => {
            if (popup?.closed) {
              const pending = this.pendingRequests.get(requestId);
              if (pending) {
                this.pendingRequests.delete(requestId);
                this.closePopup();
                pending.reject(new Error('Fixorium signing window was closed'));
              }
            }
          }, 500);

          timeoutId = window.setTimeout(() => {
            const pending = this.pendingRequests.get(requestId);
            if (pending) {
              this.pendingRequests.delete(requestId);
              this.closePopup();
              pending.reject(new Error('Message signing timeout'));
            }
          }, 60000);
        },
        cancel: () => {
          const pending = this.pendingRequests.get(requestId);
          if (pending) {
            this.pendingRequests.delete(requestId);
            cleanup();
            pending.reject(new Error('Message signing cancelled'));
          }
        },
      });
    });
  }

  disconnect(): void {
    this.publicKey = null;
    this.isConnected = false;

    for (const pending of this.pendingRequests.values()) {
      pending.reject(new Error('Fixorium disconnected'));
    }
    this.pendingRequests.clear();

    this.closePopup();
    try {
      sessionStorage.removeItem(FIXORIUM_PENDING_REQUEST_KEY);
    } catch {
      /* ignore */
    }
    devLog('🔌 Disconnected from Fixorium');
  }

  getWalletInfo() {
    return {
      publicKey: this.publicKey,
      isConnected: this.isConnected,
      platform: 'web',
    };
  }
}

const fixorium = new FixoriumConnector();

// ============================================================
// HEADER COMPONENT
// ============================================================

const Header: React.FC = () => {
  const {
    wallet,
    setWallet,
    currentPage,
    setCurrentPage,
    deployedTokens,
    dexClient,
    setSelectedTokenForDetails,
  } = useAppContext();

  const [walletStatus, setWalletStatus] = useState<string>('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [selectedWallet, setSelectedWallet] = useState<string>('fixorium');
  const [showProfileDialog, setShowProfileDialog] = useState(false);
  const [signingPrompt, setSigningPrompt] = useState<SigningPrompt | null>(null);
  const [tokenBalances, setTokenBalances] = useState<TokenBalance[]>([]);
  const [loadingBalances, setLoadingBalances] = useState(false);

  useEffect(() => {
    fixorium.setSigningPromptHandler(setSigningPrompt);
    return () => fixorium.setSigningPromptHandler(null);
  }, []);

  useEffect(() => {
    const storedProvider = localStorage.getItem(WALLET_PROVIDER_KEY);
    if (storedProvider) {
      setSelectedWallet(storedProvider);
    } else {
      setSelectedWallet('fixorium');
    }

    const stored = localStorage.getItem(FIXORIUM_CONNECTION_KEY);
    if (stored) {
      try {
        const data = JSON.parse(stored);
        if (data.publicKey) {
          fixorium.restoreConnection(data.publicKey);
          const walletInfo: WalletInfo = {
            publicKey: data.publicKey,
            provider: fixorium,
            isConnected: true,
          };
          setWallet(walletInfo);
          setWalletStatus(`${data.publicKey.slice(0, 28)}...`);
        }
      } catch (e) {
        devError('Error loading stored connection:', e);
      }
    }

    const params = new URLSearchParams(window.location.search);
    const requestId = params.get('requestId');
    const signature = params.get('signature');
    const success = params.get('success') === 'true';
    const connected = params.get('connected') === 'true';
    const publicKey = params.get('publicKey');

    if (requestId && (success || connected) && publicKey) {
      let expectedRequestId: string | null = null;
      try {
        expectedRequestId = sessionStorage.getItem(FIXORIUM_PENDING_REQUEST_KEY);
      } catch {
        /* ignore */
      }

      if (!expectedRequestId || expectedRequestId !== requestId) {
        devWarn('Ignoring Fixorium URL callback with unexpected requestId.');
        window.history.replaceState({}, '', window.location.pathname);
        return;
      }

      try {
        new PublicKey(publicKey);
      } catch {
        devWarn('Ignoring Fixorium URL callback with invalid publicKey.');
        window.history.replaceState({}, '', window.location.pathname);
        return;
      }

      devLog('📥 Fixorium URL callback accepted:', { requestId, publicKey });
      localStorage.setItem(
        FIXORIUM_CONNECTION_KEY,
        JSON.stringify({
          publicKey,
          signature,
          connectedAt: Date.now(),
        })
      );
      localStorage.setItem(WALLET_PROVIDER_KEY, 'fixorium');

      fixorium.restoreConnection(publicKey);
      setWallet({
        publicKey,
        provider: fixorium,
        isConnected: true,
      });
      setWalletStatus(`${publicKey.slice(0, 28)}...`);
      setIsConnecting(false);

      try {
        sessionStorage.removeItem(FIXORIUM_PENDING_REQUEST_KEY);
      } catch {
        /* ignore */
      }
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [setWallet]);

  const loadTokenBalances = useCallback(async () => {
    if (!wallet || !dexClient || !deployedTokens || deployedTokens.length === 0) {
      setTokenBalances([]);
      return;
    }
    setLoadingBalances(true);
    try {
      const owner = new PublicKey(wallet.publicKey);
      const results = await Promise.allSettled(
        deployedTokens.map(async (token) => {
          const raw = await dexClient.getTokenBalance(new PublicKey(token.mint), owner);
          const amount = Number(raw) / Math.pow(10, token.decimals ?? 6);
          return {
            mint: token.mint,
            symbol: token.symbol || '?',
            name: token.name || 'Unknown',
            logo: token.logo || null,
            decimals: token.decimals ?? 6,
            balance: amount,
          } as TokenBalance;
        })
      );

      const balances = results
        .filter((r): r is PromiseFulfilledResult<TokenBalance> => r.status === 'fulfilled')
        .map((r) => r.value);
      setTokenBalances(balances);
    } catch (e) {
      devError('Failed to load token balances:', e);
    } finally {
      setLoadingBalances(false);
    }
  }, [wallet, dexClient, deployedTokens]);

  useEffect(() => {
    if (showProfileDialog && wallet) {
      loadTokenBalances();
    }
  }, [showProfileDialog, wallet, loadTokenBalances]);

  const getProvider = (walletName?: string): any => {
    const name = walletName || selectedWallet;
    if (name === 'fixorium') return fixorium;

    if (name === 'phantom') {
      const phantom = window.phantom?.solana ?? (window.solana?.isPhantom ? window.solana : null);
      return phantom;
    }

    if (name === 'solflare') {
      const solflare =
        window.solflare ?? (window.solana?.isSolflare ? window.solana : null);
      return solflare;
    }

    if (name === 'standard') {
      return window.solana ?? null;
    }

    return window.solana ?? null;
  };

  const handleWalletSelect = (walletName: string) => {
    setSelectedWallet(walletName);
    localStorage.setItem(WALLET_PROVIDER_KEY, walletName);
    handleConnectWallet(walletName);
  };

  const handleConnectWallet = async (walletName?: string) => {
    const name = walletName || selectedWallet;
    const walletDisplayName =
      name === 'fixorium'
        ? 'Fixorium'
        : name.charAt(0).toUpperCase() + name.slice(1);

    setIsConnecting(true);
    setWalletStatus(`Connecting to ${walletDisplayName}...`);

    try {
      if (name === 'fixorium') {
        const connection = await fixorium.connect();

        const walletInfo: WalletInfo = {
          publicKey: connection.publicKey,
          provider: fixorium,
          isConnected: true,
        };

        setWallet(walletInfo);
        setWalletStatus(`${connection.publicKey.slice(0, 28)}...`);
        setIsConnecting(false);

        localStorage.setItem(
          FIXORIUM_CONNECTION_KEY,
          JSON.stringify({
            publicKey: connection.publicKey,
            connectedAt: Date.now(),
          })
        );
        localStorage.setItem(WALLET_PROVIDER_KEY, 'fixorium');

        devLog('✅ Connected to Fixorium:', connection.publicKey);
        return;
      }

      const provider = getProvider(name);
      if (!provider) {
        throw new Error(`${walletDisplayName} not installed`);
      }

      const result = await Promise.race([
        provider.connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Connection timeout')), 60000)
        ),
      ]);

      let publicKey = '';
      if (result?.publicKey) {
        publicKey =
          typeof result.publicKey === 'object'
            ? result.publicKey.toBase58?.() || result.publicKey.toString()
            : result.publicKey;
      } else if (result?.address) {
        publicKey = result.address;
      } else if (provider.publicKey) {
        publicKey =
          typeof provider.publicKey === 'object'
            ? provider.publicKey.toBase58?.() || provider.publicKey.toString()
            : provider.publicKey;
      }

      if (!publicKey) {
        throw new Error('No public key received');
      }

      const walletInfo: WalletInfo = {
        publicKey,
        provider,
        isConnected: true,
      };

      setWallet(walletInfo);
      setWalletStatus(`${publicKey.slice(0, 28)}...`);
      setIsConnecting(false);
      localStorage.setItem(WALLET_PROVIDER_KEY, name);

      if (typeof provider.on === 'function') {
        try {
          provider.on('disconnect', () => {
            devLog(`${walletDisplayName} disconnected from extension`);
            setWallet(null);
            setWalletStatus('');
            localStorage.removeItem(WALLET_PROVIDER_KEY);
            localStorage.removeItem(FIXORIUM_CONNECTION_KEY);
          });
          provider.on('accountChanged', (newKey: any) => {
            if (!newKey) {
              setWallet(null);
              setWalletStatus('');
              return;
            }
            const key =
              typeof newKey === 'object'
                ? newKey.toBase58?.() || newKey.toString()
                : String(newKey);
            setWallet({ publicKey: key, provider, isConnected: true });
            setWalletStatus(`${key.slice(0, 28)}...`);
          });
        } catch {
          /* some providers don't implement on() */
        }
      }

      devLog(`Connected to ${walletDisplayName}:`, publicKey);
    } catch (error: any) {
      devError('Connection error:', error);
      setWalletStatus(error?.message || 'Connection failed');
      setIsConnecting(false);
    }
  };

  const walletOptions = [
    { name: 'fixorium', label: 'Fixorium' },
    { name: 'phantom', label: 'Phantom' },
    { name: 'solflare', label: 'Solflare' },
    { name: 'standard', label: 'Standard' },
  ];

  const handleDisconnectWallet = () => {
    fixorium.disconnect();
    localStorage.removeItem(FIXORIUM_CONNECTION_KEY);
    localStorage.removeItem(WALLET_PROVIDER_KEY);

    const provider = getProvider();
    if (provider && provider !== fixorium && typeof provider.disconnect === 'function') {
      try {
        provider.disconnect();
      } catch {
        /* ignore */
      }
    }

    setWallet(null);
    setWalletStatus('');
    setIsConnecting(false);
    setShowProfileDialog(false);
    setTokenBalances([]);

    if (window.walletWindow && !window.walletWindow.closed) {
      window.walletWindow.close();
      window.walletWindow = null;
    }

    devLog('🔌 Disconnected');
  };

  const formatAddress = (address: string): string => {
    if (!address) return '';
    if (address.length <= 10) return address;
    return `${address.slice(0, 4)}...${address.slice(-4)}`;
  };

  const handleTokenClick = (mint: string) => {
    setSelectedTokenForDetails(mint);
    setCurrentPage('tokens');
    setShowProfileDialog(false);
  };

  const navItems: { id: PageType; label: string; icon: 'deploy' | 'tokens' | 'topcoins' | 'reminder' }[] = [
    { id: 'deploy', label: 'Create Token', icon: 'deploy' },
    { id: 'tokens', label: 'Market', icon: 'tokens' },
    { id: 'topcoins', label: 'Top Coins', icon: 'topcoins' },
    { id: 'reminder', label: 'Reminder', icon: 'reminder' },
  ];

  const renderNavIcon = (iconType: 'deploy' | 'tokens' | 'topcoins' | 'reminder') => {
    switch (iconType) {
      case 'deploy':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <rect x="3" y="3" width="7" height="7"></rect>
            <rect x="14" y="3" width="7" height="7"></rect>
            <rect x="14" y="14" width="7" height="7"></rect>
            <rect x="3" y="14" width="7" height="7"></rect>
          </svg>
        );
      case 'tokens':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10"></circle>
            <path d="M12 16v-4M12 8h.01"></path>
          </svg>
        );
      case 'topcoins':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
          </svg>
        );
      case 'reminder':
        return (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
            <path d="M10 21h4" />
          </svg>
        );
      default:
        return null;
    }
  };

  // ---- SIGNING DIALOG (rendered in a portal, z-index 100000) ----

  const signingDialog =
    signingPrompt && typeof document !== 'undefined'
      ? ReactDOM.createPortal(
          <>
            <div
              onClick={signingPrompt.cancel}
              style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(0, 0, 0, 0.65)',
                zIndex: 99999,
              }}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="fixorium-signing-title"
              style={{
                position: 'fixed',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -50%)',
                zIndex: 100000,
                background: '#0c111a',
                border: '1px solid #6c9bd2',
                borderRadius: 14,
                padding: 24,
                minWidth: 300,
                maxWidth: 420,
                width: 'calc(100vw - 32px)',
                boxShadow: '0 12px 48px rgba(0, 0, 0, 0.75)',
                fontFamily: 'inherit',
              }}
            >
              <div
                id="fixorium-signing-title"
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: '#6c9bd2',
                  letterSpacing: 1,
                  textTransform: 'uppercase',
                  marginBottom: 12,
                }}
              >
                Sign with Fixorium
              </div>
              <p
                style={{
                  fontSize: 13,
                  color: '#e6edf5',
                  lineHeight: 1.5,
                  margin: '0 0 16px',
                }}
              >
                Click <strong>Open Fixorium</strong> to review and approve this transaction
                in your Fixorium wallet.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <button
                  onClick={signingPrompt.open}
                  style={{
                    padding: '12px 16px',
                    background: 'linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%)',
                    border: 'none',
                    borderRadius: 8,
                    color: '#fff',
                    fontSize: 13,
                    fontWeight: 700,
                    letterSpacing: 1,
                    cursor: 'pointer',
                  }}
                >
                  Open Fixorium
                </button>
                <button
                  onClick={signingPrompt.cancel}
                  style={{
                    padding: '12px 16px',
                    background: 'transparent',
                    border: '1px solid #232a36',
                    borderRadius: 8,
                    color: '#8e9bae',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          </>,
          document.body
        )
      : null;

  return (
    <>
      {signingDialog}

      <header className="fixed-header">
        <button className="brand" onClick={() => setCurrentPage('home')}>
          <h1>MAX</h1>
        </button>

        <nav className="nav-menu">
          <button
            className={`nav-btn ${currentPage === 'deploy' ? 'active' : ''}`}
            onClick={() => setCurrentPage('deploy')}
          >
            Create Token
          </button>
          <button
            className={`nav-btn ${currentPage === 'tokens' ? 'active' : ''}`}
            onClick={() => setCurrentPage('tokens')}
          >
            Market
          </button>
          <button
            className={`nav-btn ${currentPage === 'topcoins' ? 'active' : ''}`}
            onClick={() => setCurrentPage('topcoins')}
          >
            Top Coins
          </button>
          <button
            className={`nav-btn ${currentPage === 'reminder' ? 'active' : ''}`}
            onClick={() => setCurrentPage('reminder')}
          >
            Reminder
          </button>
        </nav>

        <div className="profile-section">
          <button
            className={`profile-btn ${wallet ? 'connected' : ''}`}
            onClick={() => setShowProfileDialog(!showProfileDialog)}
            title={wallet ? formatAddress(wallet.publicKey) : 'Connect Wallet'}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="profile-icon"
            >
              <circle cx="12" cy="8" r="4"></circle>
              <path d="M4 21v-1a8 8 0 0 1 8-8 8 8 0 0 1 8 8v1"></path>
            </svg>
            {wallet && <span className="profile-dot" />}
          </button>

          {showProfileDialog && (
            <>
              <div
                className="profile-overlay"
                onClick={() => setShowProfileDialog(false)}
              />
              <div className="profile-dialog">
                <div className="profile-dialog-header">
                  <h3>{wallet ? 'Wallet' : 'Connect Wallet'}</h3>
                  <button
                    className="profile-dialog-close"
                    onClick={() => setShowProfileDialog(false)}
                  >
                    ✕
                  </button>
                </div>

                {!wallet && (
                  <div className="profile-dialog-content">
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

                    {walletStatus && (
                      <div
                        className={`wallet-status ${
                          walletStatus.includes('failed') ||
                          walletStatus.includes('rejected')
                            ? 'wallet-error'
                            : ''
                        }`}
                      >
                        {walletStatus}
                      </div>
                    )}
                  </div>
                )}

                {wallet && (
                  <div className="profile-dialog-content connected">
                    <div className="profile-wallet-card">
                      <div className="profile-wallet-label">CONNECTED WALLET</div>
                      <div className="profile-wallet-address">
                        {formatAddress(wallet.publicKey)}
                      </div>
                      <button
                        className="profile-copy-btn"
                        onClick={() => navigator.clipboard.writeText(wallet.publicKey)}
                        title={wallet.publicKey}
                      >
                        COPY
                      </button>
                    </div>

                    <div className="profile-tokens-section">
                      <div className="profile-tokens-title">YOUR TOKENS</div>
                      {loadingBalances ? (
                        <div className="profile-empty">Loading balances...</div>
                      ) : tokenBalances.length === 0 ? (
                        <div className="profile-empty">No tokens found</div>
                      ) : (
                        <div className="profile-token-list">
                          {tokenBalances.map((tb) => (
                            <div
                              key={tb.mint}
                              className="profile-token-row"
                              onClick={() => handleTokenClick(tb.mint)}
                              role="button"
                              tabIndex={0}
                            >
                              {tb.logo ? (
                                <img
                                  src={tb.logo}
                                  alt={tb.symbol}
                                  className="profile-token-logo"
                                />
                              ) : (
                                <div className="profile-token-logo-placeholder">
                                  {tb.symbol.substring(0, 2)}
                                </div>
                              )}
                              <div className="profile-token-info">
                                <div className="profile-token-symbol">{tb.symbol}</div>
                                <div className="profile-token-name">{tb.name}</div>
                              </div>
                              <div className="profile-token-balance">
                                {tb.balance.toLocaleString(undefined, {
                                  maximumFractionDigits: 4,
                                })}
                              </div>
                              <div className="profile-token-arrow">→</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      className="profile-logout-btn"
                      onClick={handleDisconnectWallet}
                    >
                      LOGOUT / DISCONNECT
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      <nav className="mobile-bottom-nav">
        {navItems.map((item) => (
          <button
            key={item.id}
            className={`mobile-nav-item ${currentPage === item.id ? 'active' : ''}`}
            onClick={() => setCurrentPage(item.id)}
          >
            <div className="mobile-nav-icon">{renderNavIcon(item.icon)}</div>
            <div className="mobile-nav-label">{item.label}</div>
          </button>
        ))}
      </nav>

      <style>{`
        .brand {
          background: transparent;
          border: none;
          cursor: pointer;
          padding: 0;
        }
        .brand h1 {
          margin: 0;
          font-size: 24px;
          font-weight: 900;
          color: #6c9bd2;
          letter-spacing: 4px;
          transition: color 0.2s;
        }
        .brand:hover h1 { color: #8fb4d6; }

        .profile-section { position: relative; }

        .profile-btn {
          position: relative;
          width: 40px;
          height: 40px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(108, 155, 210, 0.1);
          border: 1px solid #232a36;
          border-radius: 50%;
          color: #8e9bae;
          cursor: pointer;
          transition: all 0.2s;
        }
        .profile-btn:hover { border-color: #6c9bd2; color: #6c9bd2; }
        .profile-btn.connected { border-color: #6fcf97; color: #6fcf97; }
        .profile-icon { width: 20px; height: 20px; }
        .profile-dot {
          position: absolute;
          top: 4px;
          right: 4px;
          width: 8px;
          height: 8px;
          background: #6fcf97;
          border-radius: 50%;
          border: 2px solid #0f1419;
          animation: profileDotPulse 2s ease-in-out infinite;
        }
        @keyframes profileDotPulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(111, 207, 151, 0.7); }
          50% { box-shadow: 0 0 0 4px rgba(111, 207, 151, 0); }
        }

        .profile-overlay {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0, 0, 0, 0.5);
          z-index: 999;
        }

        .profile-dialog {
          position: absolute;
          top: 48px;
          right: 0;
          width: 360px;
          max-height: 80vh;
          background: #0c111a;
          border: 1px solid #232a36;
          border-radius: 12px;
          box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
          z-index: 1000;
          overflow: hidden;
          display: flex;
          flex-direction: column;
        }

        .profile-dialog-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 14px 16px;
          background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%);
          border-bottom: 1px solid #232a36;
        }
        .profile-dialog-header h3 {
          margin: 0;
          font-size: 13px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 1px;
          text-transform: uppercase;
        }
        .profile-dialog-close {
          width: 24px;
          height: 24px;
          background: transparent;
          border: none;
          color: #8e9bae;
          font-size: 16px;
          cursor: pointer;
          border-radius: 4px;
          transition: all 0.2s;
        }
        .profile-dialog-close:hover {
          background: rgba(108, 155, 210, 0.1);
          color: #e6edf5;
        }

        .profile-dialog-content {
          padding: 12px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          overflow-y: auto;
        }
        .profile-dialog-content.connected { gap: 12px; }

        .wallet-option {
          padding: 12px 16px;
          background: #0a0e15;
          border: 1px solid #232a36;
          border-radius: 8px;
          color: #e6edf5;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          text-align: left;
          transition: all 0.2s;
        }
        .wallet-option:hover:not(:disabled) {
          border-color: #6c9bd2;
          background: rgba(108, 155, 210, 0.08);
        }
        .wallet-option:disabled { opacity: 0.5; cursor: not-allowed; }

        .wallet-status {
          padding: 8px 12px;
          font-size: 11px;
          color: #8e9bae;
          text-align: center;
        }
        .wallet-status.wallet-error { color: #e74c3c; }

        .profile-wallet-card {
          background: #0a0e15;
          border: 1px solid #1e2a3a;
          border-radius: 8px;
          padding: 12px;
          position: relative;
        }
        .profile-wallet-label {
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
          margin-bottom: 6px;
        }
        .profile-wallet-address {
          font-family: 'Courier New', monospace;
          font-size: 16px;
          font-weight: 700;
          color: #e6edf5;
          letter-spacing: 1px;
          padding-right: 50px;
        }
        .profile-copy-btn {
          position: absolute;
          top: 12px;
          right: 12px;
          padding: 4px 8px;
          background: rgba(108, 155, 210, 0.15);
          border: 1px solid #6c9bd2;
          border-radius: 4px;
          color: #6c9bd2;
          font-size: 9px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 0.5px;
        }
        .profile-copy-btn:hover { background: rgba(108, 155, 210, 0.3); }

        .profile-tokens-section { display: flex; flex-direction: column; gap: 8px; }
        .profile-tokens-title {
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
        }
        .profile-empty {
          text-align: center;
          padding: 20px;
          color: #5a6e8a;
          font-size: 12px;
        }
        .profile-token-list {
          display: flex;
          flex-direction: column;
          gap: 4px;
          max-height: 240px;
          overflow-y: auto;
        }
        .profile-token-row {
          display: grid;
          grid-template-columns: 28px 1fr auto 14px;
          gap: 8px;
          align-items: center;
          padding: 8px;
          background: #0a0e15;
          border: 1px solid transparent;
          border-radius: 6px;
          cursor: pointer;
          transition: all 0.2s;
        }
        .profile-token-row:hover {
          background: rgba(108, 155, 210, 0.1);
          border-color: #6c9bd2;
        }
        .profile-token-logo, .profile-token-logo-placeholder {
          width: 28px;
          height: 28px;
          border-radius: 50%;
          object-fit: cover;
        }
        .profile-token-logo-placeholder {
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          display: flex;
          align-items: center;
          justify-content: center;
          color: white;
          font-weight: 700;
          font-size: 10px;
        }
        .profile-token-info {
          display: flex;
          flex-direction: column;
          min-width: 0;
        }
        .profile-token-symbol {
          font-size: 12px;
          font-weight: 600;
          color: #e6edf5;
        }
        .profile-token-name {
          font-size: 10px;
          color: #8e9bae;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .profile-token-balance {
          font-size: 12px;
          font-weight: 700;
          color: #6fcf97;
          font-variant-numeric: tabular-nums;
          text-align: right;
        }
        .profile-token-arrow {
          font-size: 12px;
          color: #6c9bd2;
          text-align: center;
        }

        .profile-logout-btn {
          padding: 12px;
          background: rgba(231, 76, 60, 0.15);
          border: 1px solid #e74c3c;
          border-radius: 8px;
          color: #e74c3c;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 1px;
          transition: all 0.2s;
        }
        .profile-logout-btn:hover { background: rgba(231, 76, 60, 0.3); }

        .profile-token-list::-webkit-scrollbar,
        .profile-dialog-content::-webkit-scrollbar { width: 5px; }
        .profile-token-list::-webkit-scrollbar-thumb,
        .profile-dialog-content::-webkit-scrollbar-thumb {
          background: #232a36;
          border-radius: 3px;
        }

        @media (max-width: 600px) {
          .profile-dialog {
            position: fixed;
            top: 60px;
            left: 12px;
            right: 12px;
            width: auto;
            max-height: calc(100vh - 80px);
          }
        }
      `}</style>
    </>
  );
};

export default Header;
