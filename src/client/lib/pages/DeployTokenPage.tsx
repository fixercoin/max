import React, { useState, useEffect } from 'react';
import { useAppContext } from '../../context/AppContext';
import { MaxDexClient } from '../maxDexClient';
import { Connection } from '@solana/web3.js';

const SOLANA_RPC_ENDPOINTS = {
  devnet: 'https://api.devnet.solana.com',
} as const;

// Set this to your backend upload endpoint. If you want to test quickly
// without a backend, set VITE_ALLOW_DIRECT_PINATA=true and VITE_PINATA_JWT
// (NOT recommended for production — the JWT will be visible in the browser).
const IPFS_UPLOAD_ENDPOINT = '/api/upload-ipfs';
const ALLOW_DIRECT_PINATA = import.meta.env.VITE_ALLOW_DIRECT_PINATA === 'true';
const DIRECT_PINATA_JWT = import.meta.env.VITE_PINATA_JWT as string | undefined;

interface DeploymentResult {
  mint: string;
  tokenInfo: string;
  metadataUri: string;
  name: string;
  symbol: string;
  supply: number;
  decimals: number;
  network: string;
  explorerUrl: string;
}

const DeployTokenPage: React.FC = () => {
  const { wallet, deployedTokens, setDeployedTokens, dexClient, setDexClient } = useAppContext();
  const [tokenName, setTokenName] = useState('MAX TOKEN');
  const [tokenSymbol, setTokenSymbol] = useState('MAX');
  const [tokenDecimals, setTokenDecimals] = useState(6);
  const [tokenSupply, setTokenSupply] = useState(100000000);
  const [tokenDescription, setTokenDescription] = useState('A token deployed via MAX DEX');
  const [tokenLogo, setTokenLogo] = useState<string | null>(null);
  const [tokenLogoFile, setTokenLogoFile] = useState<File | null>(null);
  const [tokenBanner, setTokenBanner] = useState<string | null>(null);
  const [tokenBannerFile, setTokenBannerFile] = useState<File | null>(null);
  const [status, setStatus] = useState('READY SOLANA DEVNET');
  const [lastDeployment, setLastDeployment] = useState<DeploymentResult | null>(null);
  const [isDeploying, setIsDeploying] = useState(false);

  const [selectedPreset, setSelectedPreset] = useState<string>('custom');
  const [selectedNetwork, setSelectedNetwork] = useState<string>('devnet');
  const [selectedTokenStandard, setSelectedTokenStandard] = useState<string>('spl');
  const [selectedMintAuthority, setSelectedMintAuthority] = useState<string>('wallet');
  const [showSettings, setShowSettings] = useState(false);

  // Hydrate deployed tokens from localStorage on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem('MAX_deployed');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > deployedTokens.length) {
          setDeployedTokens(parsed);
        }
      }
    } catch (e) {
      console.error('Failed to hydrate deployed tokens:', e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const presets = {
    custom: { name: 'MAX TOKEN', symbol: 'MAX', supply: 100000000, decimals: 6 },
    meme: { name: 'DOGE MAX', symbol: 'DOGEMAX', supply: 1000000000, decimals: 9 },
    utility: { name: 'UTILITY MAX', symbol: 'UMAX', supply: 50000000, decimals: 6 },
    governance: { name: 'GOVERNANCE MAX', symbol: 'GMAX', supply: 10000000, decimals: 6 },
  };

  const handlePresetChange = (preset: string) => {
    setSelectedPreset(preset);
    if (preset !== 'custom') {
      const config = presets[preset as keyof typeof presets];
      setTokenName(config.name);
      setTokenSymbol(config.symbol);
      setTokenSupply(config.supply);
      setTokenDecimals(config.decimals);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setTokenLogoFile(file);
      const reader = new FileReader();
      reader.onloadend = () => setTokenLogo(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  const handleBannerUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setTokenBannerFile(file);
      const reader = new FileReader();
      reader.onloadend = () => setTokenBanner(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  // ---- IPFS upload helpers ----

  const uploadFileToIPFS = async (file: File): Promise<string> => {
    const formData = new FormData();
    formData.append('file', file);

    // Preferred: your backend proxy (keeps the JWT server-side)
    if (!ALLOW_DIRECT_PINATA) {
      const res = await fetch(IPFS_UPLOAD_ENDPOINT, {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`IPFS upload failed (${res.status}): ${text}`);
      }
      const data = await res.json();
      // Backend should return { ipfsUri: "ipfs://..." } or { url: "https://gateway..." }
      return data.ipfsUri || data.url;
    }

    // Fallback: direct Pinata (dev only, exposes JWT)
    if (!DIRECT_PINATA_JWT) {
      throw new Error('VITE_PINATA_JWT not set but VITE_ALLOW_DIRECT_PINATA=true');
    }
    const res = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
      method: 'POST',
      headers: { Authorization: `Bearer ${DIRECT_PINATA_JWT}` },
      body: formData,
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Pinata upload failed (${res.status}): ${text}`);
    }
    const data = await res.json();
    return `ipfs://${data.IpfsHash}`;
  };

  const uploadJsonToIPFS = async (json: object): Promise<string> => {
    const jsonString = JSON.stringify(json, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json' });
    const file = new File([blob], 'metadata.json', { type: 'application/json' });
    return uploadFileToIPFS(file);
  };

  const ipfsToGateway = (uri: string): string => {
    if (uri.startsWith('ipfs://')) {
      return `https://gateway.pinata.cloud/ipfs/${uri.slice(7)}`;
    }
    return uri;
  };

  // ---- Deploy ----

  const handleDeployToken = async () => {
    if (!wallet) {
      alert('CONNECT WALLET FIRST');
      return;
    }
    if (isDeploying) return;

    setIsDeploying(true);
    setLastDeployment(null);

    try {
      // 1. Upload logo to IPFS (if provided)
      let logoUri: string | null = null;
      if (tokenLogoFile) {
        setStatus('UPLOADING LOGO TO IPFS...');
        logoUri = await uploadFileToIPFS(tokenLogoFile);
      }

      // 2. Upload banner to IPFS (optional, not in Metaplex standard but we keep it)
      let bannerUri: string | null = null;
      if (tokenBannerFile) {
        setStatus('UPLOADING BANNER TO IPFS...');
        bannerUri = await uploadFileToIPFS(tokenBannerFile);
      }

      // 3. Build Metaplex-compliant metadata JSON
      setStatus('UPLOADING METADATA JSON TO IPFS...');
      const metadataJson: Record<string, any> = {
        name: tokenName,
        symbol: tokenSymbol,
        description: tokenDescription || '',
        image: logoUri ? ipfsToGateway(logoUri) : '',
        properties: {
          files: logoUri
            ? [{ uri: ipfsToGateway(logoUri), type: tokenLogoFile?.type || 'image/png' }]
            : [],
          category: 'token',
        },
      };
      if (bannerUri) {
        metadataJson.banner = ipfsToGateway(bannerUri);
      }
      const metadataUri = await uploadJsonToIPFS(metadataJson);

      // 4. Deploy token with metadata URI
      setStatus('PREPARING TOKEN DEPLOYMENT...');
      const rpcEndpoint = SOLANA_RPC_ENDPOINTS[selectedNetwork as keyof typeof SOLANA_RPC_ENDPOINTS];
      let client = dexClient;
      if (!client || client.connection.rpcEndpoint !== rpcEndpoint) {
        const connection = new Connection(rpcEndpoint);
        client = new MaxDexClient(connection, wallet);
        setDexClient(client);
      }

      setStatus('DEPLOYING TOKEN VIA MAX DEX PROGRAM...');
      const initialSupply = tokenSupply * Math.pow(10, tokenDecimals);

      // NOTE: deployToken must accept `uri` as 5th arg to attach metadata.
      // If your current client doesn't, see the note below the code.
      const mintAddress = await (client as any).deployToken(
        tokenName,
        tokenSymbol,
        tokenDecimals,
        initialSupply,
        metadataUri
      );
      const tokenInfoAddress = client.getTokenInfoAddress(mintAddress);
      const mintStr = mintAddress.toString();
      const tokenInfoStr = tokenInfoAddress.toString();
      const explorerUrl = `https://explorer.solana.com/address/${mintStr}?cluster=${selectedNetwork}`;

      const newTokens = [
        ...deployedTokens,
        {
          mint: mintStr,
          name: tokenName,
          symbol: tokenSymbol,
          decimals: tokenDecimals,
          totalSupply: tokenSupply,
          circulatingSupply: initialSupply.toString(),
          metadataAddress: tokenInfoStr,
          metadataUri,
          network: selectedNetwork,
          standard: selectedTokenStandard,
          logo: logoUri ? ipfsToGateway(logoUri) : null,
        },
      ];
      setDeployedTokens(newTokens);
      localStorage.setItem('MAX_deployed', JSON.stringify(newTokens));

      const deployment: DeploymentResult = {
        mint: mintStr,
        tokenInfo: tokenInfoStr,
        metadataUri,
        name: tokenName,
        symbol: tokenSymbol,
        supply: tokenSupply,
        decimals: tokenDecimals,
        network: selectedNetwork,
        explorerUrl,
      };
      setLastDeployment(deployment);

      setStatus(
        `TOKEN DEPLOYED VIA MAX DEX\n` +
        `MINT: ${mintStr}\n` +
        `TOKEN INFO: ${tokenInfoStr}\n` +
        `METADATA URI: ${metadataUri}\n` +
        `SUPPLY: ${tokenSupply.toLocaleString()} ${tokenSymbol}\n` +
        `NETWORK: ${selectedNetwork.toUpperCase()}\n` +
        `VIEW TOKEN ON EXPLORER: ${explorerUrl}`
      );

      // Reset form
      setTokenName('MAX TOKEN');
      setTokenSymbol('MAX');
      setTokenDecimals(6);
      setTokenSupply(10000000);
      setTokenLogo(null);
      setTokenLogoFile(null);
      setTokenBanner(null);
      setTokenBannerFile(null);
      setTokenDescription('A token deployed via MAX DEX');
      setSelectedPreset('custom');
    } catch (e: any) {
      setStatus(`DEPLOYMENT ERROR: ${e?.message || e}`);
      console.error('DEPLOYMENT ERROR:', e);
    } finally {
      setIsDeploying(false);
    }
  };

  const handleQuickFill = (type: string) => {
    switch (type) {
      case 'small': setTokenSupply(10000); break;
      case 'medium': setTokenSupply(1000000); break;
      case 'large': setTokenSupply(1000000000); break;
    }
  };

  return (
    <div className="deploy-token-full-width">
      <div className="main-card">
        <div className="two-columns-container">

          {/* LEFT COLUMN - RECENT DEPLOYMENTS */}
          <div className="left-column">
            {deployedTokens.length > 0 ? (
              <div className="recent-card">
                <div className="recent-header">RECENT DEPLOYMENTS</div>
                <div className="recent-list">
                  {deployedTokens.slice(-5).reverse().map((token, idx) => (
                    <div key={idx} className="recent-item">
                      {token.logo ? (
                        <img src={token.logo} alt={token.symbol} className="recent-logo" />
                      ) : (
                        <div className="recent-logo-placeholder">{token.symbol?.substring(0, 2)}</div>
                      )}
                      <div className="recent-details">
                        <div className="recent-name">{token.name}</div>
                        <div className="recent-supply">{token.totalSupply?.toLocaleString()} SUPPLY</div>
                        <a
                          className="recent-link"
                          href={`https://explorer.solana.com/address/${token.mint}?cluster=${token.network}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {token.mint.slice(0, 4)}...{token.mint.slice(-4)}
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="recent-card">
                <div className="recent-header">RECENT DEPLOYMENTS</div>
                <div className="recent-empty">NO TOKENS DEPLOYED YET</div>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN - TOKEN CONFIGURATION */}
          <div className="right-column">

            <div className="info-section">
              <div className="details-header">
                <div className="info-section-header">TOKEN DETAILS</div>
                <button
                  className="settings-toggle-btn"
                  onClick={() => setShowSettings(!showSettings)}
                  title="Toggle settings"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="3"></circle>
                    <path d="M12 1v6m0 6v6m4.22-15.22l-4.24 4.24m-4.24 4.24l-4.24 4.24m14.9 2.9l-4.24-4.24m-4.24-4.24l-4.24-4.24"></path>
                  </svg>
                </button>
              </div>

              {showSettings && (
                <div className="settings-panel">
                  <div className="form-group">
                    <label className="form-label">TOKEN PRESET</label>
                    <select
                      className="form-select"
                      value={selectedPreset}
                      onChange={(e) => handlePresetChange(e.target.value)}
                    >
                      <option value="custom">CUSTOM TOKEN</option>
                      <option value="meme">MEME TOKEN</option>
                      <option value="utility">UTILITY TOKEN</option>
                      <option value="governance">GOVERNANCE TOKEN</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">NETWORK</label>
                    <select
                      className="form-select"
                      value={selectedNetwork}
                      onChange={(e) => setSelectedNetwork(e.target.value)}
                    >
                      <option value="devnet">DEVNET TEST</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">TOKEN STANDARD</label>
                    <select
                      className="form-select"
                      value={selectedTokenStandard}
                      onChange={(e) => setSelectedTokenStandard(e.target.value)}
                    >
                      <option value="spl">SPL TOKEN</option>
                      <option value="spl2022">SPL TOKEN 2022</option>
                    </select>
                  </div>

                  <div className="form-group">
                    <label className="form-label">MINT AUTHORITY</label>
                    <select
                      className="form-select"
                      value={selectedMintAuthority}
                      onChange={(e) => setSelectedMintAuthority(e.target.value)}
                    >
                      <option value="wallet">CURRENT WALLET</option>
                      <option value="multisig">MULTI-SIG COMING SOON</option>
                      <option value="timelock">TIME-LOCK COMING SOON</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="media-upload-section">
                <div className="form-group">
                  <label className="form-label">TOKEN LOGO</label>
                  <div className="logo-container">
                    {tokenLogo ? (
                      <div className="logo-preview">
                        <img src={tokenLogo} alt="TOKEN LOGO" className="logo-img" />
                        <button className="remove-logo" onClick={() => { setTokenLogo(null); setTokenLogoFile(null); }}>REMOVE</button>
                      </div>
                    ) : (
                      <div className="logo-upload">
                        <label className="upload-label">
                          <input type="file" accept="image/*" onChange={handleImageUpload} className="logo-input" />
                          <div className="upload-placeholder">CLICK TO UPLOAD LOGO</div>
                        </label>
                      </div>
                    )}
                  </div>
                </div>

                <div className="form-group">
                  <label className="form-label">TOKEN BANNER</label>
                  <div className="banner-container">
                    {tokenBanner ? (
                      <div className="banner-preview">
                        <img src={tokenBanner} alt="TOKEN BANNER" className="banner-img" />
                        <button className="remove-banner" onClick={() => { setTokenBanner(null); setTokenBannerFile(null); }}>REMOVE</button>
                      </div>
                    ) : (
                      <div className="banner-upload">
                        <label className="upload-label">
                          <input type="file" accept="image/*" onChange={handleBannerUpload} className="banner-input" />
                          <div className="upload-placeholder">CLICK TO UPLOAD BANNER</div>
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="token-details-grid">
                <div className="form-group">
                  <label className="form-label">TOKEN NAME</label>
                  <input
                    type="text"
                    className="form-input"
                    value={tokenName}
                    onChange={(e) => setTokenName(e.target.value.toUpperCase())}
                    placeholder="Enter token name"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">SYMBOL</label>
                  <input
                    type="text"
                    className="form-input"
                    value={tokenSymbol}
                    onChange={(e) => setTokenSymbol(e.target.value.toUpperCase())}
                    placeholder="Enter symbol"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">DECIMALS</label>
                  <input
                    type="number"
                    className="form-input"
                    value={tokenDecimals}
                    onChange={(e) => setTokenDecimals(parseInt(e.target.value))}
                    min="0"
                    max="9"
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">TOTAL SUPPLY</label>
                  <input
                    type="number"
                    className="form-input"
                    value={tokenSupply}
                    onChange={(e) => setTokenSupply(parseInt(e.target.value))}
                    min="1"
                  />
                </div>
              </div>

              <div className="form-group" style={{ padding: '0 20px' }}>
                <label className="form-label">DESCRIPTION</label>
                <input
                  type="text"
                  className="form-input"
                  value={tokenDescription}
                  onChange={(e) => setTokenDescription(e.target.value)}
                  placeholder="Token description"
                />
              </div>

              <div className="supply-options-section">
                <label className="form-label">QUICK SUPPLY OPTIONS</label>
                <div className="supply-buttons">
                  <button onClick={() => handleQuickFill('small')} className="supply-btn">10K</button>
                  <button onClick={() => handleQuickFill('medium')} className="supply-btn">1M</button>
                  <button onClick={() => handleQuickFill('large')} className="supply-btn">1B</button>
                </div>
              </div>

              <div className="action-buttons-section">
                <button
                  className="action-btn deploy-btn"
                  onClick={handleDeployToken}
                  disabled={isDeploying}
                >
                  {isDeploying ? 'DEPLOYING...' : 'DEPLOY TOKEN ON MAX DEX'}
                </button>
              </div>

              <div className="status-card">
                <div className="status-header">
                  <div className="status-title">DEPLOYMENT STATUS</div>
                </div>
                <div className="status-content">{status}</div>
              </div>

              {lastDeployment && (
                <div className="success-card">
                  <div className="success-header">✓ TOKEN DEPLOYED SUCCESSFULLY</div>
                  <div className="success-body">
                    <div className="info-row">
                      <span className="info-label">NAME</span>
                      <span className="info-value">{lastDeployment.name}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">SYMBOL</span>
                      <span className="info-value">{lastDeployment.symbol}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">SUPPLY</span>
                      <span className="info-value highlight">
                        {lastDeployment.supply.toLocaleString()} {lastDeployment.symbol}
                      </span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">DECIMALS</span>
                      <span className="info-value">{lastDeployment.decimals}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">NETWORK</span>
                      <span className="info-value">{lastDeployment.network.toUpperCase()}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">MINT ADDRESS</span>
                      <span className="info-value mono">{lastDeployment.mint}</span>
                    </div>
                    <div className="info-row">
                      <span className="info-label">METADATA URI</span>
                      <span className="info-value mono">{lastDeployment.metadataUri}</span>
                    </div>
                    <a
                      className="explorer-link"
                      href={lastDeployment.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      VIEW TOKEN ON SOLANA EXPLORER →
                    </a>
                  </div>
                </div>
              )}

              <div className="deployment-info-section">
                <div className="info-text">
                  <strong>DEPLOYMENT INFO</strong><br />
                  NETWORK: SOLANA DEVNET (TEST ONLY) -
                  FEE: 0.05 DEVNET SOL -
                  LOGO & METADATA UPLOADED TO IPFS -
                  VERIFIED BY MAX DEX
                </div>
              </div>
            </div>

            <div className="info-section">
              <div className="info-section-header">TOKEN INFORMATION</div>
              <div className="info-row">
                <span className="info-label">TOKEN NAME</span>
                <span className="info-value">{tokenName}</span>
              </div>
              <div className="info-row">
                <span className="info-label">TOKEN SYMBOL</span>
                <span className="info-value">{tokenSymbol}</span>
              </div>
              <div className="info-row">
                <span className="info-label">DECIMALS</span>
                <span className="info-value">{tokenDecimals}</span>
              </div>
              <div className="info-row">
                <span className="info-label">TOTAL SUPPLY</span>
                <span className="info-value highlight">{tokenSupply.toLocaleString()} {tokenSymbol}</span>
              </div>
              <div className="info-row">
                <span className="info-label">NETWORK</span>
                <span className="info-value">{selectedNetwork.toUpperCase()}</span>
              </div>
              <div className="info-row">
                <span className="info-label">TOKEN STANDARD</span>
                <span className="info-value">{selectedTokenStandard.toUpperCase()}</span>
              </div>
              <div className="info-row">
                <span className="info-label">ESTIMATED COST</span>
                <span className="info-value">0.05 DEVNET SOL</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .deploy-token-full-width {
          width: 100%;
          min-height: 100vh;
          background: linear-gradient(135deg, #0f1419 0%, #151d28 100%);
          padding: 0;
          margin: 0;
        }
        .main-card { width: 100%; background: rgba(12, 17, 26, 0.95); border-radius: 0; border: none; min-height: 100vh; }
        .two-columns-container { display: flex; width: 100%; gap: 0; }
        .left-column { display: block; flex: 0 0 300px; padding: 30px 20px; border-right: 1px solid #232a36; background: rgba(12, 17, 26, 0.8); min-height: 100vh; }
        .right-column { flex: 1; padding: 30px; background: rgba(12, 17, 26, 0.8); overflow-y: auto; min-height: 100vh; }
        .details-header { display: flex; align-items: center; justify-content: space-between; }
        .settings-toggle-btn { width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; background: transparent; border: none; color: #6c9bd2; cursor: pointer; transition: all 0.2s; padding: 0; }
        .settings-toggle-btn:hover { color: #8fb4d6; }
        .settings-toggle-btn svg { width: 18px; height: 18px; }
        .settings-panel { background: rgba(108, 155, 210, 0.05); border: 1px solid #232a36; border-radius: 12px; padding: 20px; margin-bottom: 20px; animation: slideDown 0.2s ease-out; }
        @keyframes slideDown { from { opacity: 0; transform: translateY(-10px); } to { opacity: 1; transform: translateY(0); } }
        .settings-panel .form-group { margin-bottom: 18px; }
        .settings-panel .form-group:last-child { margin-bottom: 0; }
        .status-card { background: #0c111a; border-radius: 10px; border: 1px solid #1e2a3a; margin: 20px; overflow: hidden; }
        .status-header { padding: 12px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #1e2a3a; }
        .status-title { font-size: 12px; font-weight: 700; color: #8e9bae; letter-spacing: 1px; }
        .status-content { padding: 12px; font-size: 12px; color: #e6edf5; line-height: 1.6; white-space: pre-wrap; word-break: break-all; font-family: 'Courier New', monospace; }
        .success-card { background: rgba(111, 207, 151, 0.06); border: 1px solid #2f6f4f; border-radius: 12px; margin: 20px; overflow: hidden; }
        .success-header { padding: 14px 20px; background: linear-gradient(135deg, rgba(111, 207, 151, 0.15) 0%, rgba(111, 207, 151, 0.05) 100%); border-bottom: 1px solid #2f6f4f; font-size: 13px; font-weight: 700; color: #6fcf97; letter-spacing: 1px; }
        .success-body { padding: 8px 0; }
        .mono { font-family: 'Courier New', monospace; font-size: 11px; word-break: break-all; }
        .explorer-link { display: block; margin: 12px 20px 16px; padding: 12px; background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); color: white; text-align: center; text-decoration: none; border-radius: 8px; font-size: 12px; font-weight: 700; letter-spacing: 1px; transition: all 0.2s; }
        .explorer-link:hover { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(108, 155, 210, 0.3); }
        .form-group { margin-bottom: 20px; }
        .form-label { display: block; font-size: 11px; font-weight: 700; color: #8e9bae; margin-bottom: 8px; letter-spacing: 1px; }
        .form-input, .form-select { width: 100%; padding: 12px; background: #0a0e15; border: 1px solid #232a36; border-radius: 8px; color: #e6edf5; font-size: 13px; transition: all 0.2s; }
        .form-input:focus, .form-select:focus { outline: none; border-color: #6c9bd2; box-shadow: 0 0 0 2px rgba(108, 155, 210, 0.1); }
        .supply-options-section { padding: 20px; border-top: 1px solid #1e2a3a; }
        .supply-buttons { display: flex; gap: 10px; }
        .supply-btn { flex: 1; padding: 10px; background: #0a0e15; border: 1px solid #232a36; border-radius: 6px; color: #8e9bae; font-size: 12px; font-weight: 600; cursor: pointer; transition: all 0.2s; }
        .supply-btn:hover { border-color: #6c9bd2; color: #6c9bd2; }
        .info-text { font-size: 11px; color: #8e9bae; line-height: 1.8; }
        .info-text strong { color: #6c9bd2; font-size: 12px; }
        .action-btn { width: 100%; padding: 14px; border: none; border-radius: 8px; font-size: 13px; font-weight: 700; cursor: pointer; transition: all 0.2s; letter-spacing: 1px; margin-bottom: 12px; }
        .deploy-btn { background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); color: white; }
        .deploy-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 4px 12px rgba(108, 155, 210, 0.3); }
        .deploy-btn:disabled { opacity: 0.5; cursor: not-allowed; }
        .info-section { background: #0c111a; border-radius: 12px; border: 1px solid #1e2a3a; margin-bottom: 20px; overflow: hidden; }
        .info-section-header { padding: 14px 20px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #1e2a3a; font-size: 13px; font-weight: 700; color: #6c9bd2; letter-spacing: 1px; }
        .info-row { display: flex; justify-content: space-between; padding: 10px 20px; border-bottom: 1px solid #1e2a3a; gap: 12px; }
        .info-row:last-child { border-bottom: none; }
        .info-label { font-size: 12px; color: #8e9bae; font-weight: 600; white-space: nowrap; }
        .info-value { font-size: 12px; color: #e6edf5; font-weight: 500; text-align: right; word-break: break-all; }
        .info-value.highlight { color: #6fcf97; font-weight: 700; }
        .token-details-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; padding: 20px; }
        .token-details-grid .form-group { margin-bottom: 0; }
        .logo-container, .banner-container { margin-top: 5px; }
        .logo-preview, .banner-preview { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 20px; background: #0a0e15; border: 1px solid #232a36; border-radius: 12px; }
        .logo-img { width: 100px; height: 100px; object-fit: cover; border-radius: 50%; border: 2px solid #6c9bd2; }
        .remove-logo, .remove-banner { padding: 6px 12px; background: rgba(220, 38, 38, 0.2); border: 1px solid #dc2626; border-radius: 6px; color: #dc2626; font-size: 11px; font-weight: 700; cursor: pointer; letter-spacing: 1px; }
        .remove-logo:hover, .remove-banner:hover { background: rgba(220, 38, 38, 0.4); }
        .logo-upload, .banner-upload { padding: 30px; background: #0a0e15; border: 2px dashed #232a36; border-radius: 12px; text-align: center; transition: all 0.2s; }
        .logo-upload:hover, .banner-upload:hover { border-color: #6c9bd2; }
        .upload-label { cursor: pointer; display: block; }
        .logo-input, .banner-input { display: none; }
        .media-upload-section { padding: 20px; border-bottom: 1px solid #1e2a3a; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
        .media-upload-section .form-group { margin-bottom: 0; }
        .banner-img { width: 100%; height: 120px; object-fit: cover; border-radius: 8px; border: 2px solid #6c9bd2; }
        .action-buttons-section { padding: 20px; border-top: 1px solid #1e2a3a; display: flex; flex-direction: column; gap: 10px; }
        .action-buttons-section .action-btn { margin-bottom: 0; }
        .deployment-info-section { padding: 20px; border-top: 1px solid #1e2a3a; background: rgba(108, 155, 210, 0.05); }
        .deployment-info-section .info-text { margin: 0; }
        .upload-placeholder { font-size: 13px; font-weight: 600; color: #8e9bae; letter-spacing: 1px; padding: 20px; }
        .recent-card { background: #0c111a; border-radius: 12px; border: 1px solid #1e2a3a; overflow: hidden; }
        .recent-header { padding: 14px 20px; background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%); border-bottom: 1px solid #1e2a3a; font-size: 13px; font-weight: 700; color: #6c9bd2; text-align: center; letter-spacing: 1px; }
        .recent-empty { padding: 24px 16px; text-align: center; font-size: 11px; color: #5a6a7e; letter-spacing: 1px; }
        .recent-list { padding: 15px; display: flex; flex-direction: column; gap: 10px; }
        .recent-item { display: flex; align-items: center; gap: 12px; padding: 10px; background: #0a0e15; border-radius: 8px; }
        .recent-logo { width: 36px; height: 36px; border-radius: 50%; object-fit: cover; flex-shrink: 0; }
        .recent-logo-placeholder { width: 36px; height: 36px; border-radius: 50%; background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%); display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; color: white; flex-shrink: 0; }
        .recent-details { flex: 1; min-width: 0; }
        .recent-name { font-size: 12px; font-weight: 600; color: #e6edf5; margin-bottom: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .recent-supply { font-size: 10px; color: #8e9bae; margin-bottom: 2px; }
        .recent-link { font-size: 10px; color: #6c9bd2; text-decoration: none; font-family: 'Courier New', monospace; }
        .recent-link:hover { text-decoration: underline; }
        @media (max-width: 1024px) {
          .two-columns-container { flex-direction: column; }
          .left-column { flex: none; min-height: auto; border-right: none; border-bottom: 1px solid #232a36; }
          .right-column { min-height: auto; }
        }
        @media (max-width: 768px) {
          .left-column, .right-column { padding: 20px; }
          .token-details-grid { grid-template-columns: 1fr; gap: 16px; }
          .media-upload-section { grid-template-columns: 1fr; gap: 16px; }
          .info-row { flex-direction: column; gap: 5px; }
          .info-value { text-align: left; }
        }
      `}</style>
    </div>
  );
};

export default DeployTokenPage;
