import React, { useState, useEffect } from 'react';
import { useAppContext } from '../../context/AppContext';
import { MaxDexClient, WSOL_MINT } from '../maxDexClient';
import { Connection } from '@solana/web3.js';

const SOLANA_RPC_ENDPOINTS = {
  devnet: 'https://devnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2',
} as const;

const IPFS_UPLOAD_ENDPOINT = '/api/upload-ipfs';
const ALLOW_DIRECT_PINATA = process.env.REACT_APP_ALLOW_DIRECT_PINATA === 'true';
const DIRECT_PINATA_JWT = process.env.REACT_APP_PINATA_JWT;

const DEFAULT_POOL_FEE_BPS = 25;

interface DeploymentResult {
  mint: string;
  tokenInfo: string;
  metadataUri: string;
  metadataSignature: string;
  poolAddress: string;
  poolSignature: string;
  name: string;
  symbol: string;
  supply: number;
  decimals: number;
  network: string;
  explorerUrl: string;
  poolExplorerUrl: string;
}

const DeployTokenPage: React.FC = () => {
  const { wallet, deployedTokens, setDeployedTokens, dexClient, setDexClient, pools, setPools } = useAppContext();
  const [tokenName, setTokenName] = useState('');
  const [tokenSymbol, setTokenSymbol] = useState('');
  const [tokenDecimals, setTokenDecimals] = useState<number | ''>('');
  const [tokenSupply, setTokenSupply] = useState<number | ''>('');
  const [tokenDescription, setTokenDescription] = useState('');
  const [tokenLogo, setTokenLogo] = useState<string | null>(null);
  const [tokenLogoFile, setTokenLogoFile] = useState<File | null>(null);
  const [tokenBanner, setTokenBanner] = useState<string | null>(null);
  const [tokenBannerFile, setTokenBannerFile] = useState<File | null>(null);

  const [initialTokenLiquidity, setInitialTokenLiquidity] = useState('');
  const [initialSolLiquidity, setInitialSolLiquidity] = useState('');

  const [status, setStatus] = useState('READY SOLANA DEVNET');
  const [lastDeployment, setLastDeployment] = useState<DeploymentResult | null>(null);
  const [isDeploying, setIsDeploying] = useState(false);

  const [selectedPreset, setSelectedPreset] = useState<string>('custom');
  const [selectedNetwork, setSelectedNetwork] = useState<string>('devnet');
  const [selectedTokenStandard, setSelectedTokenStandard] = useState<string>('spl');
  const [selectedMintAuthority, setSelectedMintAuthority] = useState<string>('wallet');
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    try {
      const stored = localStorage.getItem('MAX_deployed');
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > deployedTokens.length) setDeployedTokens(parsed);
      }
    } catch (e) { console.error('Failed to hydrate deployed tokens:', e); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const presets = {
    custom: { name: '', symbol: '', supply: 0, decimals: 0 },
    meme: { name: 'DOGE MAX', symbol: 'DOGEMAX', supply: 1000000000, decimals: 9 },
    utility: { name: 'UTILITY MAX', symbol: 'UMAX', supply: 50000000, decimals: 6 },
    governance: { name: 'GOVERNANCE MAX', symbol: 'GMAX', supply: 10000000, decimals: 6 },
  };

  const handlePresetChange = (preset: string) => {
    setSelectedPreset(preset);
    if (preset !== 'custom') {
      const config = presets[preset as keyof typeof presets];
      setTokenName(config.name); setTokenSymbol(config.symbol);
      setTokenSupply(config.supply); setTokenDecimals(config.decimals);
    } else {
      setTokenName(''); setTokenSymbol('');
      setTokenSupply(''); setTokenDecimals('');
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

  const uploadFileToIPFS = async (file: File): Promise<string> => {
    const formData = new FormData();
    formData.append('file', file);
    if (!ALLOW_DIRECT_PINATA) {
      const res = await fetch(IPFS_UPLOAD_ENDPOINT, { method: 'POST', body: formData });
      if (!res.ok) throw new Error(`IPFS upload failed (${res.status}): ${await res.text()}`);
      const data = await res.json();
      return data.ipfsUri || data.url;
    }
    if (!DIRECT_PINATA_JWT) throw new Error('REACT_APP_PINATA_JWT not set');
    const res = await fetch('https://api.pinata.cloud/pinning/pinFileToIPFS', {
      method: 'POST', headers: { Authorization: `Bearer ${DIRECT_PINATA_JWT}` }, body: formData,
    });
    if (!res.ok) throw new Error(`Pinata upload failed (${res.status}): ${await res.text()}`);
    const data = await res.json();
    return `ipfs://${data.IpfsHash}`;
  };

  const uploadJsonToIPFS = async (json: object): Promise<string> => {
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
    return uploadFileToIPFS(new File([blob], 'metadata.json', { type: 'application/json' }));
  };

  const ipfsToGateway = (uri: string): string => uri.startsWith('ipfs://')
    ? `https://gateway.pinata.cloud/ipfs/${uri.slice(7)}`
    : uri;

  const handleDeployToken = async () => {
    if (!wallet) { alert('CONNECT WALLET FIRST'); return; }
    if (isDeploying) return;

    if (!tokenName.trim()) { alert('ENTER TOKEN NAME'); return; }
    if (!tokenSymbol.trim()) { alert('ENTER TOKEN SYMBOL'); return; }
    if (!tokenDecimals && tokenDecimals !== 0) { alert('ENTER DECIMALS'); return; }
    if (!tokenSupply) { alert('ENTER TOKEN SUPPLY'); return; }

    const initTokenAmt = parseFloat(initialTokenLiquidity);
    const initSolAmt = parseFloat(initialSolLiquidity);
    if (isNaN(initTokenAmt) || initTokenAmt <= 0) {
      alert('ENTER VALID INITIAL TOKEN LIQUIDITY');
      return;
    }
    if (isNaN(initSolAmt) || initSolAmt <= 0) {
      alert('ENTER VALID INITIAL SOL LIQUIDITY');
      return;
    }
    if (initTokenAmt > Number(tokenSupply)) {
      alert('INITIAL TOKEN LIQUIDITY CANNOT EXCEED TOTAL SUPPLY');
      return;
    }

    const decimalsNum = Number(tokenDecimals);
    const supplyNum = Number(tokenSupply);

    setIsDeploying(true);
    setLastDeployment(null);

    try {
      let logoUri: string | null = null;
      if (tokenLogoFile) { setStatus('UPLOADING LOGO TO IPFS...'); logoUri = await uploadFileToIPFS(tokenLogoFile); }
      let bannerUri: string | null = null;
      if (tokenBannerFile) { setStatus('UPLOADING BANNER TO IPFS...'); bannerUri = await uploadFileToIPFS(tokenBannerFile); }

      setStatus('UPLOADING METADATA JSON TO IPFS...');
      const metadataJson: Record<string, any> = {
        name: tokenName, symbol: tokenSymbol, description: tokenDescription || '',
        image: logoUri ? ipfsToGateway(logoUri) : '',
        properties: {
          files: logoUri ? [{ uri: ipfsToGateway(logoUri), type: tokenLogoFile?.type || 'image/png' }] : [],
          category: 'token',
        },
      };
      if (bannerUri) metadataJson.banner = ipfsToGateway(bannerUri);
      const metadataUri = await uploadJsonToIPFS(metadataJson);

      setStatus('PREPARING TRANSACTION...');
      const rpcEndpoint = SOLANA_RPC_ENDPOINTS[selectedNetwork as keyof typeof SOLANA_RPC_ENDPOINTS];
      let client = dexClient;
      if (!client || client.connection.rpcEndpoint !== rpcEndpoint) {
        const connection = new Connection(rpcEndpoint);
        client = new MaxDexClient(connection, wallet);
        setDexClient(client);
      }

      setStatus('DEPLOYING TOKEN VIA MAX DEX PROGRAM...');
      const initialSupply = Math.floor(supplyNum * Math.pow(10, decimalsNum));
      setStatus('WAITING FOR WALLET SIGNATURE (MINT)...');
      const mintAddress = await client.deployToken(tokenName, tokenSymbol, decimalsNum, initialSupply);
      const mintStr = mintAddress.toString();
      const tokenInfoStr = client.getTokenInfoAddress(mintAddress).toString();

      setStatus('ATTACHING METADATA...');
      const metadataSig = await client.attachMetadata(
        mintAddress,
        tokenName,
        tokenSymbol,
        metadataUri,
        selectedNetwork
      );

      setStatus('CREATING POOL WITH INITIAL LIQUIDITY...');
      const rawTokenLiquidity = Math.floor(initTokenAmt * Math.pow(10, decimalsNum));
      const rawSolLiquidity = Math.floor(initSolAmt * 1e9);

      const { pool, signature: poolSig } = await client.createPoolWithLiquidity(
        mintAddress,
        WSOL_MINT,
        DEFAULT_POOL_FEE_BPS,
        rawTokenLiquidity,
        rawSolLiquidity,
        0
      );
      const poolAddress = pool.toString();

      const newPool = {
        tokenA: mintStr,
        tokenB: WSOL_MINT.toBase58(),
        symbolA: tokenSymbol,
        symbolB: 'SOL',
        fee: DEFAULT_POOL_FEE_BPS,
        poolAddress,
        reserveA: rawTokenLiquidity,
        reserveB: rawSolLiquidity,
        totalLp: 0,
        network: selectedNetwork,
      };
      const newPools = [...(pools || []), newPool];
      setPools(newPools);
      localStorage.setItem('MAX_pools', JSON.stringify(newPools));

      const explorerUrl = `https://explorer.solana.com/address/${mintStr}?cluster=${selectedNetwork}`;
      const poolExplorerUrl = `https://explorer.solana.com/address/${poolAddress}?cluster=${selectedNetwork}`;

      const newTokens = [...deployedTokens, {
        mint: mintStr, name: tokenName, symbol: tokenSymbol, decimals: decimalsNum,
        totalSupply: supplyNum, circulatingSupply: initialSupply.toString(),
        metadataAddress: tokenInfoStr, metadataUri,
        metadataSignature: metadataSig,
        poolAddress,
        network: selectedNetwork, standard: selectedTokenStandard,
        logo: logoUri ? ipfsToGateway(logoUri) : null,
      }];
      setDeployedTokens(newTokens);
      localStorage.setItem('MAX_deployed', JSON.stringify(newTokens));

      const deployment: DeploymentResult = {
        mint: mintStr, tokenInfo: tokenInfoStr, metadataUri,
        metadataSignature: metadataSig,
        poolAddress, poolSignature: poolSig,
        name: tokenName, symbol: tokenSymbol, supply: supplyNum,
        decimals: decimalsNum, network: selectedNetwork,
        explorerUrl, poolExplorerUrl,
      };
      setLastDeployment(deployment);

      setStatus(
        `✓ TOKEN DEPLOYED SUCCESSFULLY\n\n` +
        `MINT: ${mintStr}\n` +
        `TOKEN INFO: ${tokenInfoStr}\n` +
        `METADATA URI: ${metadataUri}\n` +
        `METADATA TX: ${metadataSig}\n` +
        `POOL: ${poolAddress}\n` +
        `POOL TX: ${poolSig}\n` +
        `INITIAL LIQUIDITY: ${initTokenAmt.toLocaleString()} ${tokenSymbol} + ${initSolAmt} SOL\n` +
        `SUPPLY: ${supplyNum.toLocaleString()} ${tokenSymbol}\n` +
        `NETWORK: ${selectedNetwork.toUpperCase()}\n` +
        `VIEW TOKEN: ${explorerUrl}\n` +
        `VIEW POOL: ${poolExplorerUrl}`
      );

      setTokenName(''); setTokenSymbol(''); setTokenDecimals(''); setTokenSupply('');
      setTokenLogo(null); setTokenLogoFile(null);
      setTokenBanner(null); setTokenBannerFile(null);
      setTokenDescription(''); setSelectedPreset('custom');
      setInitialTokenLiquidity(''); setInitialSolLiquidity('');
    } catch (e: any) {
      setStatus(`DEPLOYMENT ERROR: ${e?.message || e}`);
      console.error('DEPLOYMENT ERROR:', e);
    } finally {
      setIsDeploying(false);
    }
  };

  const handleQuickFill = (type: string) => {
    switch (type) { case 'small': setTokenSupply(10000); break; case 'medium': setTokenSupply(1000000); break; case 'large': setTokenSupply(1000000000); break; }
  };

  const supplyNum = Number(tokenSupply) || 0;
  const decimalsNum = Number(tokenDecimals) || 0;

  return (
    <div className="deploy-token-full-width">
      <div className="main-card">
        <div className="two-columns-container">

          {/* LEFT COLUMN (40%) — PREVIEW ONLY */}
          <div className="left-info-column desktop-only">
            <div className="preview-card">
              {/* Banner at top — half height */}
              <div className="preview-banner-slot">
                {tokenBanner ? (
                  <img src={tokenBanner} alt="banner" className="preview-banner-img" />
                ) : (
                  <div className="preview-banner-empty">NO BANNER</div>
                )}
              </div>

              {/* Logo — half overlapping the banner bottom, left side */}
              <div className="preview-logo-wrap">
                {tokenLogo ? (
                  <img src={tokenLogo} alt="logo" className="preview-logo" />
                ) : (
                  <div className="preview-logo-placeholder">
                    {tokenSymbol?.substring(0, 2) || '?'}
                  </div>
                )}
              </div>

              {/* Token name / symbol / supply */}
              <div className="preview-info">
                <div className="preview-name">{tokenName || 'Token Name'}</div>
                <div className="preview-symbol">{tokenSymbol || 'SYMBOL'}</div>
                <div className="preview-supply">
                  {supplyNum.toLocaleString()} {tokenSymbol || 'TOKENS'}
                </div>
                <div className="preview-decimals">DECIMALS: {decimalsNum}</div>
                <div className="preview-network">NETWORK: {selectedNetwork.toUpperCase()}</div>
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN (60%) — FORM ONLY */}
          <div className="right-form-column">
            <div className="info-section">
              <div className="details-header">
                <div className="info-section-header">TOKEN DETAILS</div>
                <button className="settings-toggle-btn" onClick={() => setShowSettings(!showSettings)} title="Toggle settings">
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
                    <select className="form-select" value={selectedPreset} onChange={(e) => handlePresetChange(e.target.value)}>
                      <option value="custom">CUSTOM TOKEN</option>
                      <option value="meme">MEME TOKEN</option>
                      <option value="utility">UTILITY TOKEN</option>
                      <option value="governance">GOVERNANCE TOKEN</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">NETWORK</label>
                    <select className="form-select" value={selectedNetwork} onChange={(e) => setSelectedNetwork(e.target.value)}>
                      <option value="devnet">DEVNET TEST</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">TOKEN STANDARD</label>
                    <select className="form-select" value={selectedTokenStandard} onChange={(e) => setSelectedTokenStandard(e.target.value)}>
                      <option value="spl">SPL TOKEN</option>
                      <option value="spl2022">SPL TOKEN 2022</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label className="form-label">MINT AUTHORITY</label>
                    <select className="form-select" value={selectedMintAuthority} onChange={(e) => setSelectedMintAuthority(e.target.value)}>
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
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">SYMBOL</label>
                  <input
                    type="text"
                    className="form-input"
                    value={tokenSymbol}
                    onChange={(e) => setTokenSymbol(e.target.value.toUpperCase())}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label">DECIMALS</label>
                  <input
                    type="number"
                    className="form-input"
                    value={tokenDecimals}
                    onChange={(e) => setTokenDecimals(e.target.value === '' ? '' : parseInt(e.target.value))}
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
                    onChange={(e) => setTokenSupply(e.target.value === '' ? '' : parseInt(e.target.value))}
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

              <div className="liquidity-section">
                <label className="form-label">INITIAL LIQUIDITY (POOL AUTO-CREATED)</label>
                <div className="token-details-grid">
                  <div className="form-group">
                    <label className="form-label">INITIAL {tokenSymbol || 'TOKEN'} AMOUNT</label>
                    <input
                      type="number"
                      className="form-input"
                      value={initialTokenLiquidity}
                      onChange={(e) => setInitialTokenLiquidity(e.target.value)}
                      min="1"
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">INITIAL SOL AMOUNT</label>
                    <input
                      type="number"
                      className="form-input"
                      value={initialSolLiquidity}
                      onChange={(e) => setInitialSolLiquidity(e.target.value)}
                      min="0.01"
                      step="0.1"
                    />
                  </div>
                </div>
                <div className="liquidity-hint">
                  Pool will be created automatically with {tokenSymbol || 'TOKEN'}/SOL pair at {DEFAULT_POOL_FEE_BPS / 100}% fee.
                </div>
              </div>

              <div className="action-buttons-section">
                <button className="action-btn deploy-btn" onClick={handleDeployToken} disabled={isDeploying}>
                  {isDeploying ? 'DEPLOYING...' : 'DEPLOY TOKEN + CREATE POOL'}
                </button>
              </div>

              <div className="status-card">
                <div className="status-header"><div className="status-title">DEPLOYMENT STATUS</div></div>
                <div className="status-content">{status}</div>
              </div>

              {lastDeployment && (
                <div className="success-card">
                  <div className="success-header">
                    ✓ TOKEN + METADATA + POOL DEPLOYED SUCCESSFULLY
                  </div>
                  <div className="success-body">
                    <div className="info-row"><span className="info-label">NAME</span><span className="info-value">{lastDeployment.name}</span></div>
                    <div className="info-row"><span className="info-label">SYMBOL</span><span className="info-value">{lastDeployment.symbol}</span></div>
                    <div className="info-row"><span className="info-label">SUPPLY</span><span className="info-value highlight">{lastDeployment.supply.toLocaleString()} {lastDeployment.symbol}</span></div>
                    <div className="info-row"><span className="info-label">DECIMALS</span><span className="info-value">{lastDeployment.decimals}</span></div>
                    <div className="info-row"><span className="info-label">NETWORK</span><span className="info-value">{lastDeployment.network.toUpperCase()}</span></div>
                    <div className="info-row"><span className="info-label">MINT ADDRESS</span><span className="info-value mono">{lastDeployment.mint}</span></div>
                    <div className="info-row"><span className="info-label">METADATA URI</span><span className="info-value mono">{lastDeployment.metadataUri}</span></div>
                    <div className="info-row"><span className="info-label">METADATA TX</span><span className="info-value mono">{lastDeployment.metadataSignature}</span></div>
                    <div className="info-row"><span className="info-label">POOL ADDRESS</span><span className="info-value mono">{lastDeployment.poolAddress}</span></div>
                    <div className="info-row"><span className="info-label">POOL TX</span><span className="info-value mono">{lastDeployment.poolSignature}</span></div>
                    <a className="explorer-link" href={lastDeployment.explorerUrl} target="_blank" rel="noreferrer">VIEW TOKEN ON SOLANA EXPLORER →</a>
                    <a className="explorer-link" href={lastDeployment.poolExplorerUrl} target="_blank" rel="noreferrer">VIEW POOL ON SOLANA EXPLORER →</a>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .deploy-token-full-width { width: 100%; min-height: 100vh; background: linear-gradient(135deg, #0f1419 0%, #151d28 100%); padding: 0; margin: 0; }
        .main-card { width: 100%; background: rgba(12, 17, 26, 0.95); border-radius: 0; border: none; min-height: 100vh; }

        /* ---- DESKTOP: 40/60 two-column, equal height ---- */
        .two-columns-container {
          display: grid;
          grid-template-columns: 40% 60%;
          gap: 0;
          width: 100%;
          align-items: stretch;
          min-height: 100vh;
        }

        /* LEFT 40% — preview only */
        .left-info-column {
          display: flex;
          flex-direction: column;
          padding: 30px 20px;
          background: rgba(12, 17, 26, 0.8);
          border-right: 1px solid #232a36;
          min-height: 100vh;
          height: 100%;
          overflow-y: auto;
        }

        /* ---- PREVIEW CARD ---- */
        .preview-card {
          background: #0c111a;
          border: 1px solid #1e2a3a;
          border-radius: 12px;
          overflow: visible;
          margin-bottom: 20px;
        }

        /* Banner — top, half height */
        .preview-banner-slot {
          width: 100%;
          height: 100px;
          overflow: hidden;
          border-radius: 12px 12px 0 0;
          background: #0a0e15;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .preview-banner-img {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }
        .preview-banner-empty {
          font-size: 11px;
          font-weight: 700;
          color: #5a6e8a;
          letter-spacing: 1px;
        }

        /* Logo — half over banner bottom, left side */
        .preview-logo-wrap {
          width: 96px;
          height: 96px;
          border-radius: 50%;
          overflow: hidden;
          border: 3px solid #0c111a;
          background: #0a0e15;
          display: flex;
          align-items: center;
          justify-content: center;
          /* half over the banner: pulls up 48px */
          margin-top: -48px;
          margin-left: 20px;
          position: relative;
          z-index: 2;
          box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
        }
        .preview-logo {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }
        .preview-logo-placeholder {
          font-size: 28px;
          font-weight: 800;
          color: #6c9bd2;
          letter-spacing: 2px;
        }

        /* Info — below banner+logo */
        .preview-info {
          padding: 12px 20px 20px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .preview-name {
          font-size: 16px;
          font-weight: 700;
          color: #e6edf5;
          letter-spacing: 1px;
        }
        .preview-symbol {
          font-size: 13px;
          font-weight: 600;
          color: #6c9bd2;
          letter-spacing: 1px;
        }
        .preview-supply {
          font-size: 12px;
          color: #6fcf97;
          font-weight: 600;
          margin-top: 4px;
        }
        .preview-decimals, .preview-network {
          font-size: 11px;
          color: #8e9bae;
          letter-spacing: 0.5px;
        }

        /* RIGHT 60% — form only */
        .right-form-column {
          display: flex;
          flex-direction: column;
          padding: 30px;
          background: rgba(12, 17, 26, 0.8);
          min-height: 100vh;
          height: 100%;
          overflow-y: auto;
        }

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
        .liquidity-section { padding: 20px; border-top: 1px solid #1e2a3a; background: rgba(111, 207, 151, 0.04); }
        .liquidity-hint { font-size: 11px; color: #6fcf97; margin-top: 8px; padding: 8px 12px; background: rgba(111, 207, 151, 0.08); border-radius: 6px; border-left: 3px solid #6fcf97; }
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
        .liquidity-section .token-details-grid { padding: 0; }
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
        .upload-placeholder { font-size: 13px; font-weight: 600; color: #8e9bae; letter-spacing: 1px; padding: 20px; }

        /* ---- MOBILE (≤ 1024px): single column, preview column hidden ---- */
        @media (max-width: 1024px) {
          .two-columns-container { display: block; min-height: auto; }
          .left-info-column { display: none; }
          .right-form-column { min-height: 100vh; padding: 20px; }
        }

        @media (max-width: 768px) {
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
