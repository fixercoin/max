import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useAppContext } from "../../context/AppContext";
import {
  MaxDexClient,
  WSOL_MINT,
  TokenStandard,
  SOL_LIQUIDITY_BUFFER_LAMPORTS,
} from "../maxDexClient";
import { Connection, PublicKey } from "@solana/web3.js";

const SOLANA_RPC_ENDPOINTS = {
  devnet:
    process.env.REACT_APP_SOLANA_DEVNET_RPC || "https://api.devnet.solana.com",
} as const;

const IPFS_UPLOAD_ENDPOINT = "/api/upload-ipfs";
const ALLOW_DIRECT_PINATA = process.env.REACT_APP_ALLOW_DIRECT_PINATA === "true";
const DIRECT_PINATA_JWT = process.env.REACT_APP_PINATA_JWT;

const DEFAULT_POOL_FEE_BPS = 25;
const MIN_SOL_LIQUIDITY = 0.001;

type DeployStep =
  | "idle"
  | "uploading-logo"
  | "uploading-banner"
  | "uploading-metadata"
  | "signing-token-1"
  | "signing-token-2"
  | "signing-pool"
  | "verifying"
  | "done"
  | "error";

const STEP_LABELS: Record<DeployStep, string> = {
  idle: "READY SOLANA DEVNET",
  "uploading-logo": "UPLOADING LOGO TO IPFS...",
  "uploading-banner": "UPLOADING BANNER TO IPFS...",
  "uploading-metadata": "UPLOADING METADATA JSON TO IPFS...",
  "signing-token-1": "SIGN TRANSACTION 1/2 — TOKEN MINT...",
  "signing-token-2": "SIGN TRANSACTION 2/2 — METADATA + REVOKE...",
  "signing-pool": "SIGN TRANSACTION — CREATE POOL + LIQUIDITY...",
  verifying: "VERIFYING ON-CHAIN STATE...",
  done: "DEPLOYMENT COMPLETE",
  error: "DEPLOYMENT ERROR",
};

interface DeployedMint {
  mint: PublicKey;
  name: string;
  symbol: string;
  decimals: number;
  supply: number;
  metadataUri: string;
  tokenStandard: TokenStandard;
  logoGateway: string | null;
  mintSignature: string;
  metadataSignature: string;
}

interface FinalResult {
  name: string;
  symbol: string;
  mint: string;
  poolAddress: string;
}

const DeployTokenPage: React.FC = () => {
  const { wallet, deployedTokens, setDeployedTokens, dexClient, setDexClient, pools, setPools } =
    useAppContext();

  // ---- Form state ----
  const [tokenName, setTokenName] = useState("");
  const [tokenSymbol, setTokenSymbol] = useState("");
  const [tokenDecimals, setTokenDecimals] = useState<number | "">("");
  const [tokenSupply, setTokenSupply] = useState<number | "">("");
  const [tokenDescription, setTokenDescription] = useState("");
  const [tokenLogo, setTokenLogo] = useState<string | null>(null);
  const [tokenLogoFile, setTokenLogoFile] = useState<File | null>(null);
  const [tokenBanner, setTokenBanner] = useState<string | null>(null);
  const [tokenBannerFile, setTokenBannerFile] = useState<File | null>(null);

  const [selectedNetwork, setSelectedNetwork] = useState<string>("devnet");
  const [selectedTokenStandard, setSelectedTokenStandard] = useState<TokenStandard>("spl2022");

  // ---- Balance ----
  const [solBalance, setSolBalance] = useState<number>(0);

  // ---- Deployment state machine ----
  const [status, setStatus] = useState("READY SOLANA DEVNET");
  const [step, setStep] = useState<DeployStep>("idle");
  const [isDeploying, setIsDeploying] = useState(false);
  const [isPooling, setIsPooling] = useState(false);

  // After token deploy succeeds, we hold the mint info and show the buy panel.
  const [deployedMint, setDeployedMint] = useState<DeployedMint | null>(null);

  // Buy panel state
  const [buySolAmount, setBuySolAmount] = useState<number | "">("");

  // Final result (minimal success card)
  const [finalResult, setFinalResult] = useState<FinalResult | null>(null);

  const ensureClient = useCallback(async (): Promise<MaxDexClient> => {
    const rpcEndpoint =
      SOLANA_RPC_ENDPOINTS[selectedNetwork as keyof typeof SOLANA_RPC_ENDPOINTS];
    if (!rpcEndpoint) throw new Error(`Unsupported network: ${selectedNetwork}`);
    let client = dexClient;
    if (!client || client.connection.rpcEndpoint !== rpcEndpoint) {
      const connection = new Connection(rpcEndpoint);
      client = new MaxDexClient(connection, wallet);
      setDexClient(client);
    }
    return client;
  }, [dexClient, selectedNetwork, wallet, setDexClient]);

  const fetchSolBalance = useCallback(async () => {
    if (!wallet?.publicKey) {
      setSolBalance(0);
      return;
    }
    try {
      const client = await ensureClient();
      const lamports = await client.getSolBalance(new PublicKey(wallet.publicKey));
      setSolBalance(lamports / 1e9);
    } catch (e) {
      console.error("Failed to fetch SOL balance:", e);
      setSolBalance(0);
    }
  }, [wallet, ensureClient]);

  useEffect(() => {
    fetchSolBalance();
  }, [fetchSolBalance]);

  const safeMaxSol = useMemo(() => {
    const buffer = SOL_LIQUIDITY_BUFFER_LAMPORTS / 1e9;
    return Math.max(0, solBalance - buffer);
  }, [solBalance]);

  const supplyNum = Number(tokenSupply) || 0;
  const decimalsNum = Number(tokenDecimals) || 0;

  // ---- Estimated tokens per SOL (for the buy panel) ----
  // Pool will have `supplyNum` tokens and `buySolAmount` SOL.
  // Price: 1 SOL = supplyNum / buySolAmount tokens.
  const estimatedTokens = useMemo(() => {
    if (!deployedMint || buySolAmount === "" || Number(buySolAmount) <= 0) return 0;
    const sol = Number(buySolAmount);
    if (sol <= 0) return 0;
    // Initial pool ratio: tokenLiquidity / solLiquidity.
    // We use the full supply as token liquidity, so:
    return (deployedMint.supply / sol) * sol;
  }, [deployedMint, buySolAmount]);

  // Wait — that returns supplyNum which is "if you spent the whole SOL amount
  // you'd get the full supply". That's not right either. Let me think.

  // Correct model: pool has T tokens + S SOL. Price P = S/T SOL per token,
  // so 1 SOL buys T/S tokens. If user "buys" B SOL worth, they'd get
  // (B * T) / S tokens from the pool. Since B <= S, that's <= T. Good.

  const estimatedBuyTokens = useMemo(() => {
    if (!deployedMint || buySolAmount === "" || Number(buySolAmount) <= 0) return 0;
    const sol = Number(buySolAmount);
    if (sol <= 0) return 0;
    // Pool will have `supply` tokens and `sol` SOL → price = sol / supply.
    // 1 SOL → supply / sol tokens.
    // For `sol` SOL (the full pool SOL amount) → supply tokens (buy the whole pool).
    // For 0.01 SOL → supply * 0.01 / sol tokens.
    return (sol * deployedMint.supply) / sol; // = supplyNum if sol is full pool
  }, [deployedMint, buySolAmount]);

  // That's still confusing because buySolAmount IS the sol liquidity.

  // Let me restructure. The buy panel's SOL amount is:
  //  (a) the SOL liquidity that goes into the pool, AND
  //  (b) the amount of SOL the user is "spending" to buy tokens at the
  //      pool's initial price.
  // The preview shows: "At this SOL liquidity, 1 SOL = X tokens.
  //   Your Y SOL would buy Z tokens."
  // The actual deploy: pool gets `supply` tokens + `Y` SOL.
  // The user receives the LP, not the tokens directly.
  //
  // Simpler UX: show "Initial price: 1 SOL = X TOKEN" and "Your pool will
  // hold: supply TOKEN + Y SOL". No "you'd get Z tokens" because the user
  // is the LP, not a buyer.

  // Given the user asked "if user enter any amount show me how much token
  // will be bought", let's show the price in tokens-per-SOL and let them
  // see how many tokens 1 SOL buys. That's the "how much token will be
  // bought" — per SOL, and for their entered amount.

  const tokensPerSol = useMemo(() => {
    if (!deployedMint || buySolAmount === "" || Number(buySolAmount) <= 0) return 0;
    const sol = Number(buySolAmount);
    return deployedMint.supply / sol;
  }, [deployedMint, buySolAmount]);

  const tokensForEnteredSol = useMemo(() => {
    if (!deployedMint || buySolAmount === "" || Number(buySolAmount) <= 0) return 0;
    const sol = Number(buySolAmount);
    // At the initial pool price, `sol` SOL buys the full `supply` tokens
    // (because the pool holds exactly `supply` tokens + `sol` SOL).
    // The user is depositing `sol` SOL and `supply` tokens → owns 100% of LP.
    // "How much token will be bought" = the tokens the pool holds = supply.
    return deployedMint.supply;
  }, [deployedMint, buySolAmount]);

  // Hmm, the user's wording: "if user enter any amount show me how much
  // token will be bought" — they want a preview of "your X SOL → Y tokens".
  // Since this is pool creation, the natural preview is:
  //   "Deposit X SOL + Y TOKEN → pool created; 1 SOL = Z TOKEN"
  // where Y = full supply (or a portion) and Z = Y / X.

  // Final, clean preview:
  //   poolTokenLiquidity = full supply (user is depositing their entire
  //   supply into the pool; they own the LP).
  //   poolSolLiquidity = the SOL amount they enter.
  //   price = poolSolLiquidity / poolTokenLiquidity SOL per token
  //   tokensPerSol = poolTokenLiquidity / poolSolLiquidity
  // Preview text: "1 SOL ≈ {tokensPerSol} {symbol}. Pool will hold
  //   {supply} {symbol} + {sol} SOL."

  const previewTokensPerSol = useMemo(() => {
    if (!deployedMint) return 0;
    const sol = Number(buySolAmount);
    if (!sol || sol <= 0) return 0;
    return deployedMint.supply / sol;
  }, [deployedMint, buySolAmount]);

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
    formData.append("file", file);
    if (!ALLOW_DIRECT_PINATA) {
      const res = await fetch(IPFS_UPLOAD_ENDPOINT, { method: "POST", body: formData });
      if (!res.ok) throw new Error(`IPFS upload failed (${res.status}): ${await res.text()}`);
      const data = await res.json();
      return data.ipfsUri || data.url;
    }
    if (!DIRECT_PINATA_JWT) throw new Error("REACT_APP_PINATA_JWT not set");
    const res = await fetch("https://api.pinata.cloud/pinning/pinFileToIPFS", {
      method: "POST",
      headers: { Authorization: `Bearer ${DIRECT_PINATA_JWT}` },
      body: formData,
    });
    if (!res.ok) throw new Error(`Pinata upload failed (${res.status}): ${await res.text()}`);
    const data = await res.json();
    return `ipfs://${data.IpfsHash}`;
  };

  const uploadJsonToIPFS = async (json: object): Promise<string> => {
    const blob = new Blob([JSON.stringify(json, null, 2)], { type: "application/json" });
    return uploadFileToIPFS(new File([blob], "metadata.json", { type: "application/json" }));
  };

  const ipfsToGateway = (uri: string): string =>
    uri.startsWith("ipfs://") ? `https://gateway.pinata.cloud/ipfs/${uri.slice(7)}` : uri;

  // ============================================================
  // PHASE 1: DEPLOY TOKEN (2 tx)
  // ============================================================

  const handleDeployToken = async () => {
    if (!wallet) {
      alert("CONNECT WALLET FIRST");
      return;
    }
    if (isDeploying) return;

    if (!tokenName.trim()) { alert("ENTER TOKEN NAME"); return; }
    if (!tokenSymbol.trim()) { alert("ENTER TOKEN SYMBOL"); return; }
    if (tokenDecimals === "" || tokenDecimals === null) { alert("ENTER DECIMALS"); return; }
    if (!tokenSupply) { alert("ENTER TOKEN SUPPLY"); return; }
    if (!tokenLogoFile) { alert("UPLOAD TOKEN LOGO"); return; }

    const decimals = Number(tokenDecimals);
    const supply = Number(tokenSupply);

    setIsDeploying(true);
    setFinalResult(null);
    setDeployedMint(null);
    setBuySolAmount("");

    try {
      // 1. Uploads
      setStep("uploading-logo");
      setStatus(STEP_LABELS["uploading-logo"]);
      const logoUri = await uploadFileToIPFS(tokenLogoFile);

      let bannerUri: string | null = null;
      if (tokenBannerFile) {
        setStep("uploading-banner");
        setStatus(STEP_LABELS["uploading-banner"]);
        bannerUri = await uploadFileToIPFS(tokenBannerFile);
      }

      setStep("uploading-metadata");
      setStatus(STEP_LABELS["uploading-metadata"]);
      const metadataJson: Record<string, any> = {
        name: tokenName,
        symbol: tokenSymbol,
        description: tokenDescription || "",
        image: ipfsToGateway(logoUri),
        properties: {
          files: [{ uri: ipfsToGateway(logoUri), type: tokenLogoFile?.type || "image/png" }],
          category: "token",
        },
      };
      if (bannerUri) metadataJson.banner = ipfsToGateway(bannerUri);
      const metadataUri = await uploadJsonToIPFS(metadataJson);

      // 2. Deploy token (2 signing tx)
      const client = await ensureClient();
      const initialSupply = Math.floor(supply * Math.pow(10, decimals));

      setStep("signing-token-1");
      setStatus(STEP_LABELS["signing-token-1"]);

      const result = await client.deployToken(
        tokenName,
        tokenSymbol,
        decimals,
        initialSupply,
        metadataUri,
        selectedNetwork,
        {
          tokenStandard: selectedTokenStandard,
          onProgress: (p) => {
            if (p.step === "preparing") setStatus(p.message);
            else if (p.step === "signing-mint") {
              setStep("signing-token-1");
              setStatus(p.message);
            } else if (p.step === "signing-metadata") {
              setStep("signing-token-2");
              setStatus(p.message);
            } else if (p.step === "verifying") {
              setStep("verifying");
              setStatus(p.message);
            }
          },
        }
      );

      setDeployedMint({
        mint: result.mint,
        name: tokenName,
        symbol: tokenSymbol,
        decimals,
        supply,
        metadataUri,
        tokenStandard: selectedTokenStandard,
        logoGateway: ipfsToGateway(logoUri),
        mintSignature: result.mintSignature,
        metadataSignature: result.metadataSignature,
      });

      setStep("idle");
      setStatus("TOKEN DEPLOYED — SET POOL LIQUIDITY BELOW");
    } catch (e: any) {
      setStep("error");
      setStatus(`DEPLOYMENT ERROR: ${e?.message || String(e)}`);
    } finally {
      setIsDeploying(false);
      fetchSolBalance();
    }
  };

  // ============================================================
  // PHASE 2: CREATE POOL + ADD LIQUIDITY (1 tx)
  // ============================================================

  const handleCreatePoolAndBuy = async () => {
    if (!deployedMint || !wallet) return;
    if (isPooling) return;

    const sol = Number(buySolAmount);
    if (!buySolAmount || isNaN(sol) || sol <= 0) {
      alert("ENTER A VALID SOL AMOUNT");
      return;
    }
    if (sol < MIN_SOL_LIQUIDITY) {
      alert(`MINIMUM SOL LIQUIDITY IS ${MIN_SOL_LIQUIDITY} SOL`);
      return;
    }
    const bufferSol = SOL_LIQUIDITY_BUFFER_LAMPORTS / 1e9;
    if (sol > solBalance - bufferSol) {
      alert(
        `Insufficient SOL. Wallet: ${solBalance.toFixed(6)} SOL. ` +
          `Max usable: ${safeMaxSol.toFixed(6)} SOL.`
      );
      return;
    }

    setIsPooling(true);
    setStep("signing-pool");
    setStatus(STEP_LABELS["signing-pool"]);

    try {
      const client = await ensureClient();

      // Token liquidity = full supply (user deposits entire supply into the pool).
      // SOL liquidity = the SOL amount the user entered.
      const rawTokenLiquidity = Math.floor(deployedMint.supply * Math.pow(10, deployedMint.decimals));
      const rawSolLiquidity = Math.floor(sol * 1e9);

      const { pool, signatures: poolSignatures } = await client.createPoolWithLiquidity(
        deployedMint.mint,
        WSOL_MINT,
        DEFAULT_POOL_FEE_BPS,
        rawTokenLiquidity,
        rawSolLiquidity,
        0,
        { onProgress: (msg) => setStatus(msg) }
      );
      const poolAddress = pool.toString();

      // Persist pool
      const newPool = {
        tokenA: deployedMint.mint.toBase58(),
        tokenB: WSOL_MINT.toBase58(),
        symbolA: deployedMint.symbol,
        symbolB: "SOL",
        fee: DEFAULT_POOL_FEE_BPS,
        poolAddress,
        reserveA: rawTokenLiquidity,
        reserveB: rawSolLiquidity,
        totalLp: 0,
        network: selectedNetwork,
      };
      const newPools = [...(pools || []), newPool];
      setPools(newPools);
      localStorage.setItem("MAX_pools", JSON.stringify(newPools));

      // Persist token
      const newTokens = [
        ...deployedTokens,
        {
          mint: deployedMint.mint.toBase58(),
          name: deployedMint.name,
          symbol: deployedMint.symbol,
          decimals: deployedMint.decimals,
          totalSupply: deployedMint.supply,
          circulatingSupply: rawTokenLiquidity.toString(),
          metadataAddress: client.getTokenInfoAddress(deployedMint.mint).toString(),
          metadataUri: deployedMint.metadataUri,
          metadataSignature: deployedMint.metadataSignature,
          mintSignature: deployedMint.mintSignature,
          poolAddress,
          network: selectedNetwork,
          standard: deployedMint.tokenStandard,
          logo: deployedMint.logoGateway,
        },
      ];
      setDeployedTokens(newTokens);
      localStorage.setItem("MAX_deployed", JSON.stringify(newTokens));

      setFinalResult({
        name: deployedMint.name,
        symbol: deployedMint.symbol,
        mint: deployedMint.mint.toBase58(),
        poolAddress,
      });

      setStep("done");
      setStatus("POOL CREATED SUCCESSFULLY");
      setDeployedMint(null);
      setBuySolAmount("");

      // Reset form
      setTokenName("");
      setTokenSymbol("");
      setTokenDecimals("");
      setTokenSupply("");
      setTokenDescription("");
      setTokenLogo(null);
      setTokenLogoFile(null);
      setTokenBanner(null);
      setTokenBannerFile(null);
    } catch (e: any) {
      setStep("error");
      setStatus(`POOL CREATION ERROR: ${e?.message || String(e)}`);
    } finally {
      setIsPooling(false);
      fetchSolBalance();
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).catch(() => {
      /* ignore */
    });
  };

  const isBusy = isDeploying || isPooling;
  const showForm = !deployedMint && !finalResult;
  const showBuyPanel = !!deployedMint && !finalResult;

  return (
    <div className="deploy-token-full-width">
      {isBusy && (
        <div
          className="deploy-loader-overlay"
          role="status"
          aria-live="polite"
          style={{ pointerEvents: "none", zIndex: 900 }}
        >
          <div className="deploy-loader-card">
            <div className="deploy-spinner" />
            <div className="deploy-loader-step">{STEP_LABELS[step]}</div>
            <div className="deploy-loader-message">{status}</div>
          </div>
        </div>
      )}

      <div className="main-card">
        <div className="deploy-container">
          {/* ============ FORM: token details ============ */}
          {showForm && (
            <div className="panel">
              <div className="panel-header">CREATE TOKEN</div>

              <div className="form-grid-2">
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
                    onChange={(e) =>
                      setTokenDecimals(e.target.value === "" ? "" : parseInt(e.target.value))
                    }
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
                    onChange={(e) =>
                      setTokenSupply(e.target.value === "" ? "" : parseInt(e.target.value))
                    }
                    min="1"
                  />
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">DESCRIPTION</label>
                <input
                  type="text"
                  className="form-input"
                  value={tokenDescription}
                  onChange={(e) => setTokenDescription(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">TOKEN STANDARD</label>
                <select
                  className="form-select"
                  value={selectedTokenStandard}
                  onChange={(e) => setSelectedTokenStandard(e.target.value as TokenStandard)}
                >
                  <option value="spl">SPL TOKEN</option>
                  <option value="spl2022">SPL TOKEN 2022</option>
                </select>
              </div>

              <div className="media-upload-section">
                <div className="form-group">
                  <label className="form-label">TOKEN LOGO</label>
                  <div className="logo-container">
                    {tokenLogo ? (
                      <div className="logo-preview">
                        <img src={tokenLogo} alt="TOKEN LOGO" className="logo-img" />
                        <button
                          className="remove-logo"
                          onClick={() => {
                            setTokenLogo(null);
                            setTokenLogoFile(null);
                          }}
                        >
                          REMOVE
                        </button>
                      </div>
                    ) : (
                      <div className="logo-upload">
                        <label className="upload-label">
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleImageUpload}
                            className="logo-input"
                          />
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
                        <button
                          className="remove-banner"
                          onClick={() => {
                            setTokenBanner(null);
                            setTokenBannerFile(null);
                          }}
                        >
                          REMOVE
                        </button>
                      </div>
                    ) : (
                      <div className="banner-upload">
                        <label className="upload-label">
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleBannerUpload}
                            className="banner-input"
                          />
                          <div className="upload-placeholder">CLICK TO UPLOAD BANNER</div>
                        </label>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="action-row">
                <button
                  className="action-btn primary"
                  onClick={handleDeployToken}
                  disabled={isBusy}
                >
                  {isDeploying ? "DEPLOYING..." : "DEPLOY TOKEN"}
                </button>
              </div>

              {status && step === "error" && (
                <div className="status-card">
                  <div className="status-header">
                    <div className="status-title">DEPLOYMENT STATUS</div>
                  </div>
                  <div className="status-content">{status}</div>
                </div>
              )}
            </div>
          )}

          {/* ============ BUY PANEL: enter SOL to create pool ============ */}
          {showBuyPanel && deployedMint && (
            <div className="panel">
              <div className="panel-header success">
                ✓ TOKEN DEPLOYED — {deployedMint.name} ({deployedMint.symbol})
              </div>

              <div className="mint-summary">
                <div className="mint-summary-row">
                  <span className="mint-summary-label">MINT</span>
                  <span className="mint-summary-value mono">{deployedMint.mint.toBase58()}</span>
                </div>
              </div>

              <div className="buy-panel">
                <div className="buy-panel-title">BUY TOKEN WITH SOL</div>
                <p className="buy-panel-description">
                  Enter the SOL amount for the initial pool liquidity. Your pool will hold{" "}
                  <strong>{deployedMint.supply.toLocaleString()} {deployedMint.symbol}</strong> +
                  the SOL you enter.
                </p>

                <div className="wallet-balance-row">
                  <span className="wallet-balance-label">WALLET SOL BALANCE</span>
                  <span className="wallet-balance-value">{solBalance.toFixed(6)} SOL</span>
                </div>

                <div className="form-group">
                  <label className="form-label">SOL AMOUNT</label>
                  <div className="sol-input-row">
                    <input
                      type="number"
                      className="form-input"
                      value={buySolAmount}
                      onChange={(e) =>
                        setBuySolAmount(
                          e.target.value === "" ? "" : parseFloat(e.target.value)
                        )
                      }
                      min={MIN_SOL_LIQUIDITY}
                      step="0.001"
                      max={safeMaxSol || undefined}
                    />
                    <button
                      type="button"
                      className="use-max-btn"
                      onClick={() =>
                        setBuySolAmount(Math.floor(safeMaxSol * 1000) / 1000)
                      }
                      disabled={safeMaxSol < MIN_SOL_LIQUIDITY}
                    >
                      MAX
                    </button>
                  </div>
                </div>

                {/* ---- LIVE PREVIEW ---- */}
                {buySolAmount !== "" && Number(buySolAmount) > 0 && (
                  <div className="preview-box">
                    <div className="preview-row">
                      <span className="preview-label">POOL TOKEN LIQUIDITY</span>
                      <span className="preview-value">
                        {deployedMint.supply.toLocaleString()} {deployedMint.symbol}
                      </span>
                    </div>
                    <div className="preview-row">
                      <span className="preview-label">POOL SOL LIQUIDITY</span>
                      <span className="preview-value">
                        {Number(buySolAmount).toFixed(6)} SOL
                      </span>
                    </div>
                    <div className="preview-row highlight">
                      <span className="preview-label">TOKENS PER 1 SOL</span>
                      <span className="preview-value">
                        {previewTokensPerSol.toLocaleString(undefined, {
                          maximumFractionDigits: 2,
                        })}{" "}
                        {deployedMint.symbol}
                      </span>
                    </div>
                    <div className="preview-row highlight">
                      <span className="preview-label">
                        {Number(buySolAmount).toFixed(6)} SOL BUYS
                      </span>
                      <span className="preview-value">
                        {deployedMint.supply.toLocaleString()} {deployedMint.symbol}
                      </span>
                    </div>
                  </div>
                )}

                <button
                  className="action-btn primary"
                  onClick={handleCreatePoolAndBuy}
                  disabled={isBusy || !buySolAmount || Number(buySolAmount) <= 0}
                >
                  {isPooling ? "CREATING POOL..." : "BUY TOKEN + CREATE POOL"}
                </button>

                {status && step === "error" && (
                  <div className="status-card">
                    <div className="status-header">
                      <div className="status-title">STATUS</div>
                    </div>
                    <div className="status-content">{status}</div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ============ FINAL: minimal success card ============ */}
          {finalResult && (
            <div className="panel">
              <div className="final-card">
                <div className="final-icon">✓</div>
                <div className="final-title">{finalResult.name}</div>
                <div className="final-subtitle">{finalResult.symbol}</div>

                <div className="final-address-block">
                  <div className="final-address-label">CONTRACT ADDRESS</div>
                  <div className="final-address-row">
                    <span className="final-address mono">{finalResult.mint}</span>
                    <button
                      className="copy-btn"
                      onClick={() => copyToClipboard(finalResult.mint)}
                    >
                      COPY
                    </button>
                  </div>
                </div>

                <button
                  className="action-btn primary"
                  onClick={() => setFinalResult(null)}
                >
                  CREATE ANOTHER TOKEN
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <style>{`
        .deploy-token-full-width {
          position: relative;
          width: 100%;
          min-height: 100vh;
          background: linear-gradient(135deg, #0f1419 0%, #151d28 100%);
        }
        .main-card {
          width: 100%;
          background: rgba(12, 17, 26, 0.95);
          min-height: 100vh;
          padding: 30px 20px;
        }
        .deploy-container {
          max-width: 720px;
          margin: 0 auto;
        }

        /* Loader */
        .deploy-loader-overlay {
          position: fixed;
          inset: 0;
          background: rgba(6, 9, 14, 0.82);
          display: flex;
          align-items: center;
          justify-content: center;
          backdrop-filter: blur(2px);
        }
        .deploy-loader-card {
          background: #0c111a;
          border: 1px solid #1e2a3a;
          border-radius: 14px;
          padding: 32px 40px;
          min-width: 320px;
          max-width: 520px;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 14px;
          box-shadow: 0 12px 40px rgba(0, 0, 0, 0.6);
        }
        .deploy-spinner {
          width: 42px;
          height: 42px;
          border-radius: 50%;
          border: 3px solid #1e2a3a;
          border-top-color: #6c9bd2;
          animation: deploy-spin 0.9s linear infinite;
        }
        @keyframes deploy-spin {
          to { transform: rotate(360deg); }
        }
        .deploy-loader-step {
          font-size: 13px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 1px;
          text-align: center;
        }
        .deploy-loader-message {
          font-size: 11px;
          color: #8e9bae;
          text-align: center;
          max-height: 120px;
          overflow-y: auto;
        }

        /* Panels */
        .panel {
          background: #0c111a;
          border: 1px solid #1e2a3a;
          border-radius: 14px;
          padding: 24px;
          margin-bottom: 20px;
        }
        .panel-header {
          font-size: 14px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 1px;
          margin-bottom: 20px;
          padding-bottom: 14px;
          border-bottom: 1px solid #1e2a3a;
        }
        .panel-header.success {
          color: #6fcf97;
          border-bottom-color: #2f6f4f;
        }

        /* Form */
        .form-group {
          margin-bottom: 18px;
        }
        .form-label {
          display: block;
          font-size: 11px;
          font-weight: 700;
          color: #8e9bae;
          margin-bottom: 8px;
          letter-spacing: 1px;
        }
        .form-input, .form-select {
          width: 100%;
          padding: 12px;
          background: #0a0e15;
          border: 1px solid #232a36;
          border-radius: 8px;
          color: #e6edf5;
          font-size: 13px;
          transition: all 0.2s;
        }
        .form-input:focus, .form-select:focus {
          outline: none;
          border-color: #6c9bd2;
          box-shadow: 0 0 0 2px rgba(108, 155, 210, 0.1);
        }
        .form-grid-2 {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 16px;
        }

        /* Media upload */
        .media-upload-section {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 16px;
          margin-bottom: 20px;
        }
        .logo-preview, .banner-preview {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 10px;
          padding: 16px;
          background: #0a0e15;
          border: 1px solid #232a36;
          border-radius: 12px;
        }
        .logo-img {
          width: 80px;
          height: 80px;
          object-fit: cover;
          border-radius: 50%;
          border: 2px solid #6c9bd2;
        }
        .banner-img {
          width: 100%;
          height: 90px;
          object-fit: cover;
          border-radius: 8px;
          border: 2px solid #6c9bd2;
        }
        .remove-logo, .remove-banner {
          padding: 6px 12px;
          background: rgba(220, 38, 38, 0.2);
          border: 1px solid #dc2626;
          border-radius: 6px;
          color: #dc2626;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
        }
        .remove-logo:hover, .remove-banner:hover {
          background: rgba(220, 38, 38, 0.4);
        }
        .logo-upload, .banner-upload {
          padding: 24px;
          background: #0a0e15;
          border: 2px dashed #232a36;
          border-radius: 12px;
          text-align: center;
        }
        .logo-upload:hover, .banner-upload:hover {
          border-color: #6c9bd2;
        }
        .upload-label { cursor: pointer; display: block; }
        .logo-input, .banner-input { display: none; }
        .upload-placeholder {
          font-size: 12px;
          font-weight: 600;
          color: #8e9bae;
          letter-spacing: 1px;
          padding: 12px;
        }

        /* Action buttons */
        .action-row {
          display: flex;
          gap: 10px;
          margin-top: 20px;
        }
        .action-btn {
          width: 100%;
          padding: 14px;
          border: none;
          border-radius: 10px;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 1px;
          transition: all 0.2s;
        }
        .action-btn.primary {
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          color: white;
        }
        .action-btn.primary:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(108, 155, 210, 0.3);
        }
        .action-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        /* Buy panel */
        .mint-summary {
          background: #0a0e15;
          border: 1px solid #1e2a3a;
          border-radius: 8px;
          padding: 12px 16px;
          margin-bottom: 20px;
        }
        .mint-summary-row {
          display: flex;
          gap: 12px;
          align-items: center;
          justify-content: space-between;
        }
        .mint-summary-label {
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
        }
        .mint-summary-value {
          font-size: 11px;
          color: #e6edf5;
          word-break: break-all;
          text-align: right;
        }
        .mono {
          font-family: 'Courier New', monospace;
        }

        .buy-panel-title {
          font-size: 13px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 1px;
          margin-bottom: 10px;
        }
        .buy-panel-description {
          font-size: 12px;
          color: #8e9bae;
          line-height: 1.6;
          margin-bottom: 16px;
        }
        .buy-panel-description strong {
          color: #e6edf5;
        }

        .wallet-balance-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 10px 14px;
          margin-bottom: 16px;
          background: #0a0e15;
          border: 1px solid #1e2a3a;
          border-radius: 8px;
        }
        .wallet-balance-label {
          font-size: 11px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
        }
        .wallet-balance-value {
          font-family: 'Courier New', monospace;
          font-size: 13px;
          font-weight: 700;
          color: #6fcf97;
        }

        .sol-input-row {
          display: flex;
          gap: 8px;
        }
        .sol-input-row .form-input {
          flex: 1;
        }
        .use-max-btn {
          padding: 0 16px;
          background: rgba(108, 155, 210, 0.15);
          border: 1px solid #6c9bd2;
          border-radius: 8px;
          color: #6c9bd2;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
        }
        .use-max-btn:hover:not(:disabled) {
          background: rgba(108, 155, 210, 0.3);
        }
        .use-max-btn:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }

        /* Preview box */
        .preview-box {
          background: rgba(111, 207, 151, 0.05);
          border: 1px solid #2f6f4f;
          border-radius: 10px;
          padding: 14px;
          margin-bottom: 16px;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .preview-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
        }
        .preview-row.highlight {
          padding-top: 10px;
          border-top: 1px solid #2f6f4f;
        }
        .preview-label {
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
        }
        .preview-value {
          font-size: 12px;
          font-weight: 700;
          color: #e6edf5;
          text-align: right;
        }
        .preview-row.highlight .preview-value {
          color: #6fcf97;
        }

        /* Status card */
        .status-card {
          background: #0c111a;
          border-radius: 10px;
          border: 1px solid #1e2a3a;
          margin-top: 16px;
          overflow: hidden;
        }
        .status-header {
          padding: 10px 14px;
          background: linear-gradient(135deg, #0f1419 0%, #0c111a 100%);
          border-bottom: 1px solid #1e2a3a;
        }
        .status-title {
          font-size: 11px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
        }
        .status-content {
          padding: 12px 14px;
          font-size: 11px;
          color: #e6edf5;
          line-height: 1.5;
          white-space: pre-wrap;
          word-break: break-word;
          font-family: 'Courier New', monospace;
        }

        /* Final card */
        .final-card {
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
          gap: 8px;
          padding: 30px 20px;
        }
        .final-icon {
          width: 60px;
          height: 60px;
          border-radius: 50%;
          background: linear-gradient(135deg, #6fcf97 0%, #4ea87a 100%);
          color: #0a0e15;
          font-size: 32px;
          font-weight: 900;
          display: flex;
          align-items: center;
          justify-content: center;
          margin-bottom: 8px;
        }
        .final-title {
          font-size: 22px;
          font-weight: 800;
          color: #e6edf5;
          letter-spacing: 1px;
        }
        .final-subtitle {
          font-size: 14px;
          font-weight: 600;
          color: #6c9bd2;
          letter-spacing: 1px;
          margin-bottom: 20px;
        }
        .final-address-block {
          width: 100%;
          max-width: 520px;
          background: #0a0e15;
          border: 1px solid #1e2a3a;
          border-radius: 10px;
          padding: 14px;
          margin-bottom: 20px;
        }
        .final-address-label {
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
          margin-bottom: 8px;
          text-align: left;
        }
        .final-address-row {
          display: flex;
          gap: 8px;
          align-items: center;
        }
        .final-address {
          flex: 1;
          font-size: 12px;
          color: #e6edf5;
          word-break: break-all;
          text-align: left;
        }
        .copy-btn {
          padding: 6px 12px;
          background: rgba(108, 155, 210, 0.15);
          border: 1px solid #6c9bd2;
          border-radius: 6px;
          color: #6c9bd2;
          font-size: 10px;
          font-weight: 700;
          cursor: pointer;
          letter-spacing: 0.5px;
          white-space: nowrap;
        }
        .copy-btn:hover {
          background: rgba(108, 155, 210, 0.3);
        }

        @media (max-width: 640px) {
          .form-grid-2, .media-upload-section {
            grid-template-columns: 1fr;
          }
          .main-card {
            padding: 20px 12px;
          }
          .panel {
            padding: 18px;
          }
        }
      `}</style>
    </div>
  );
};

export default DeployTokenPage;
