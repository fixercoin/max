// src/client/lib/pages/HomePage.tsx
import React from 'react';
import { useAppContext } from '../../context/AppContext';

const HomePage: React.FC = () => {
  const { setCurrentPage, deployedTokens, wallet } = useAppContext();

  const totalTokens = deployedTokens.length;

  return (
    <div className="home-page">
      {/* HERO */}
      <section className="home-hero">
        <div className="home-hero-content">
          <div className="home-badge">SOLANA DEVNET</div>
          <h1 className="home-title">
            MAX <span className="home-title-accent"></span>
          </h1>
          <p className="home-subtitle">
            LAUNCH TOKENS ON SOLANA IN ONE CLICK. DEPLOY A MINT, ATTACH
            METAPLEX METADATA, AND CREATE A LIQUIDITY POOL WITH INITIAL
            LIQUIDITY — ALL IN A SINGLE FLOW. ZERO PLATFORM FEES.
          </p>
          <div className="home-cta-row">
            <button
              className="home-cta-primary"
              onClick={() => setCurrentPage('deploy')}
            >
              CREATE TOKEN
            </button>
            <button
              className="home-cta-secondary"
              onClick={() => setCurrentPage('tokens')}
            >
              OPEN MARKET
            </button>
          </div>
        </div>
      </section>

      {/* STATS */}
      <section className="home-stats">
        <div className="home-stat">
          <div className="home-stat-value">{totalTokens}</div>
          <div className="home-stat-label">TOKENS LAUNCHED</div>
        </div>
        <div className="home-stat">
          <div className="home-stat-value">0%</div>
          <div className="home-stat-label">PLATFORM FEE</div>
        </div>
        <div className="home-stat">
          <div className="home-stat-value">1-CLICK</div>
          <div className="home-stat-label">DEPLOYMENT</div>
        </div>
        <div className="home-stat">
          <div className="home-stat-value">{wallet ? 'CONNECTED' : 'NOT CONNECTED'}</div>
          <div className="home-stat-label">WALLET</div>
        </div>
      </section>

      {/* FEATURES */}
      <section className="home-features">
        <h2 className="home-section-title">TOKEN DEPLOYMENT FEATURES</h2>
        <div className="home-features-grid">
          <div className="home-feature-card">
            <div className="home-feature-icon"></div>
            <div className="home-feature-title">SPL TOKEN MINT</div>
            <div className="home-feature-text">
              DEPLOY A STANDARD SPL TOKEN WITH CUSTOM NAME, SYMBOL, DECIMALS,
              AND SUPPLY. MINT AUTHORITY GOES TO YOUR WALLET.
            </div>
          </div>

          <div className="home-feature-card">
            <div className="home-feature-icon"></div>
            <div className="home-feature-title">METADATA + LOGO</div>
            <div className="home-feature-text">
              UPLOAD A LOGO AND BANNER TO IPFS. METAPLEX METADATA IS ATTACHED
              AUTOMATICALLY SO WALLETS AND EXPLORERS SHOW THE TOKEN NAME AND
              LOGO.
            </div>
          </div>

          <div className="home-feature-card">
            <div className="home-feature-icon"></div>
            <div className="home-feature-title">AUTO POOL + LIQUIDITY</div>
            <div className="home-feature-text">
              A TOKEN/SOL POOL IS CREATED AUTOMATICALLY WITH YOUR INITIAL
              LIQUIDITY. NO SEPARATE POOL CREATION STEP — NO NEED TO WRAP SOL
              MANUALLY.
            </div>
          </div>

          <div className="home-feature-card">
            <div className="home-feature-icon"></div>
            <div className="home-feature-title">BONDING CURVE</div>
            <div className="home-feature-text">
              TRACK YOUR POOL'S PROGRESS TOWARD GRADUATION. THE BONDING CURVE
              PANEL SHOWS MIN, CURRENT, AND MAX SOL RESERVES WITH A LIVE
              PROGRESS BAR.
            </div>
          </div>

          <div className="home-feature-card">
            <div className="home-feature-icon"></div>
            <div className="home-feature-title">SWAP</div>
            <div className="home-feature-text">
              TRADE YOUR TOKEN AGAINST SOL ON THE MAX DEX PROGRAM. BUY AND SELL
              WITH ONE CLICK — POOL RESERVES AND BALANCE UPDATE AUTOMATICALLY.
            </div>
          </div>

          <div className="home-feature-card">
            <div className="home-feature-icon"></div>
            <div className="home-feature-title">LIVE CHART</div>
            <div className="home-feature-text">
              EACH TOKEN GETS A LIVE BIRDEYE CHART, ORDER BOOK WITH RECENT
              TRADES, AND A DETAILS PAGE WITH HOLDERS, POOL RESERVES, AND
              TRANSACTION HISTORY.
            </div>
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="home-steps">
        <h2 className="home-section-title">HOW IT WORKS</h2>
        <div className="home-steps-list">
          <div className="home-step">
            <div className="home-step-number">1</div>
            <div className="home-step-body">
              <div className="home-step-title">CONNECT WALLET</div>
              <div className="home-step-text">
                CLICK THE PROFILE ICON IN THE HEADER AND CONNECT PHANTOM,
                SOLFLARE, OR FIXORIUM WALLET.
              </div>
            </div>
          </div>
          <div className="home-step">
            <div className="home-step-number">2</div>
            <div className="home-step-body">
              <div className="home-step-title">CREATE TOKEN</div>
              <div className="home-step-text">
                ENTER NAME, SYMBOL, DECIMALS, SUPPLY, UPLOAD A LOGO, AND SET
                THE INITIAL SOL LIQUIDITY.
              </div>
            </div>
          </div>
          <div className="home-step">
            <div className="home-step-number">3</div>
            <div className="home-step-body">
              <div className="home-step-title">DEPLOY</div>
              <div className="home-step-text">
                ONE SIGNATURE FLOW: DEPLOY THE MINT, ATTACH METADATA, AND
                CREATE THE POOL WITH INITIAL LIQUIDITY.
              </div>
            </div>
          </div>
          <div className="home-step">
            <div className="home-step-number">4</div>
            <div className="home-step-body">
              <div className="home-step-title">OPEN MARKET</div>
              <div className="home-step-text">
                YOUR TOKEN APPEARS ON THE MARKET PAGE — TRADE IT, VIEW ITS
                CHART, AND MONITOR ITS BONDING CURVE.
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="home-final-cta">
        <h2 className="home-final-title">READY TO LAUNCH YOUR TOKEN?</h2>
        <p className="home-final-text">
          DEPLOY AN SPL TOKEN WITH METADATA AND LIQUIDITY IN UNDER A MINUTE.
        </p>
        <button
          className="home-cta-primary"
          onClick={() => setCurrentPage('deploy')}
        >
          CREATE TOKEN NOW
        </button>
      </section>

      <style>{`
        .home-page {
          width: 100%;
          min-height: 100vh;
          background: linear-gradient(135deg, #0f1419 0%, #151d28 100%);
          color: #e6edf5;
          display: flex;
          flex-direction: column;
        }

        /* HERO */
        .home-hero {
          padding: 60px 20px 40px;
          text-align: center;
          background: radial-gradient(circle at 50% 0%, rgba(108, 155, 210, 0.15), transparent 60%);
          border-bottom: 1px solid #232a36;
        }
        .home-hero-content {
          max-width: 720px;
          margin: 0 auto;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 16px;
        }
        .home-badge {
          padding: 6px 14px;
          background: rgba(108, 155, 210, 0.15);
          border: 1px solid #6c9bd2;
          border-radius: 20px;
          font-size: 11px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 2px;
        }
        .home-title {
          font-size: 56px;
          font-weight: 900;
          letter-spacing: 4px;
          margin: 0;
          color: #e6edf5;
          text-transform: uppercase;
        }
        .home-title-accent { color: #6c9bd2; }
        .home-subtitle {
          font-size: 15px;
          line-height: 1.7;
          color: #8e9bae;
          margin: 0;
          max-width: 560px;
          text-transform: uppercase;
        }
        .home-cta-row {
          display: flex;
          gap: 12px;
          margin-top: 8px;
          flex-wrap: wrap;
          justify-content: center;
        }
        .home-cta-primary {
          padding: 14px 28px;
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          border: none;
          border-radius: 8px;
          color: white;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 1px;
          cursor: pointer;
          transition: all 0.2s;
        }
        .home-cta-primary:hover {
          transform: translateY(-2px);
          box-shadow: 0 6px 16px rgba(108, 155, 210, 0.4);
        }
        .home-cta-secondary {
          padding: 14px 28px;
          background: transparent;
          border: 1px solid #6c9bd2;
          border-radius: 8px;
          color: #6c9bd2;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 1px;
          cursor: pointer;
          transition: all 0.2s;
        }
        .home-cta-secondary:hover {
          background: rgba(108, 155, 210, 0.1);
        }

        /* STATS */
        .home-stats {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 16px;
          padding: 30px 20px;
          max-width: 1000px;
          margin: 0 auto;
          width: 100%;
        }
        .home-stat {
          background: rgba(12, 17, 26, 0.9);
          border: 1px solid #232a36;
          border-radius: 12px;
          padding: 20px;
          text-align: center;
        }
        .home-stat-value {
          font-size: 22px;
          font-weight: 800;
          color: #6fcf97;
          letter-spacing: 1px;
        }
        .home-stat-label {
          font-size: 10px;
          font-weight: 700;
          color: #8e9bae;
          letter-spacing: 1px;
          margin-top: 6px;
        }

        /* FEATURES */
        .home-features {
          padding: 40px 20px;
          max-width: 1100px;
          margin: 0 auto;
          width: 100%;
        }
        .home-section-title {
          font-size: 18px;
          font-weight: 800;
          color: #6c9bd2;
          letter-spacing: 2px;
          text-align: center;
          margin: 0 0 24px 0;
          text-transform: uppercase;
        }
        .home-features-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 16px;
        }
        .home-feature-card {
          background: rgba(12, 17, 26, 0.9);
          border: 1px solid #232a36;
          border-radius: 12px;
          padding: 24px;
          transition: all 0.2s;
        }
        .home-feature-card:hover {
          border-color: #6c9bd2;
          transform: translateY(-3px);
          box-shadow: 0 6px 20px rgba(108, 155, 210, 0.15);
        }
        .home-feature-icon {
          font-size: 32px;
          margin-bottom: 12px;
        }
        .home-feature-title {
          font-size: 13px;
          font-weight: 700;
          color: #e6edf5;
          letter-spacing: 1px;
          margin-bottom: 8px;
        }
        .home-feature-text {
          font-size: 12px;
          color: #8e9bae;
          line-height: 1.6;
          text-transform: uppercase;
        }

        /* STEPS */
        .home-steps {
          padding: 40px 20px;
          max-width: 800px;
          margin: 0 auto;
          width: 100%;
        }
        .home-steps-list {
          display: flex;
          flex-direction: column;
          gap: 16px;
        }
        .home-step {
          display: flex;
          gap: 16px;
          background: rgba(12, 17, 26, 0.9);
          border: 1px solid #232a36;
          border-radius: 12px;
          padding: 20px;
          align-items: flex-start;
        }
        .home-step-number {
          width: 36px;
          height: 36px;
          border-radius: 50%;
          background: linear-gradient(135deg, #6c9bd2 0%, #4a7aab 100%);
          color: white;
          font-size: 16px;
          font-weight: 800;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .home-step-body {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .home-step-title {
          font-size: 13px;
          font-weight: 700;
          color: #6c9bd2;
          letter-spacing: 1px;
        }
        .home-step-text {
          font-size: 12px;
          color: #8e9bae;
          line-height: 1.6;
          text-transform: uppercase;
        }

        /* FINAL CTA */
        .home-final-cta {
          padding: 60px 20px;
          text-align: center;
          background: radial-gradient(circle at 50% 100%, rgba(108, 155, 210, 0.1), transparent 60%);
          border-top: 1px solid #232a36;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 16px;
        }
        .home-final-title {
          font-size: 24px;
          font-weight: 800;
          color: #e6edf5;
          letter-spacing: 2px;
          margin: 0;
        }
        .home-final-text {
          font-size: 13px;
          color: #8e9bae;
          margin: 0;
          text-transform: uppercase;
        }

        /* MOBILE */
        @media (max-width: 1024px) {
          .home-features-grid { grid-template-columns: repeat(2, 1fr); }
          .home-stats { grid-template-columns: repeat(2, 1fr); }
        }
        @media (max-width: 600px) {
          .home-hero { padding: 40px 16px 30px; }
          .home-title { font-size: 36px; letter-spacing: 2px; }
          .home-subtitle { font-size: 13px; }
          .home-cta-primary, .home-cta-secondary { padding: 12px 20px; font-size: 12px; }
          .home-features-grid { grid-template-columns: 1fr; }
          .home-stats { grid-template-columns: 1fr 1fr; gap: 10px; padding: 20px 16px; }
          .home-stat-value { font-size: 18px; }
          .home-section-title { font-size: 15px; }
          .home-final-title { font-size: 18px; }
        }
      `}</style>
    </div>
  );
};

export default HomePage;
