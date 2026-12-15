import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, Keypair, Connection, SystemProgram, SYSVAR_RENT_PUBKEY, Transaction, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  getAccount,
  createAssociatedTokenAccountInstruction,
} from "@solana/spl-token";
import {
  createUmi,
  Umi,
  publicKey as umiPublicKey,
  signerIdentity,
  KeypairSigner,
} from "@metaplex-foundation/umi-bundle-defaults"; // if this import fails, use the two below
import idl from '../../idl.json';

export const DEX_PROGRAM_ID = new PublicKey("G1A5GRXGzLNnfRB7M3XggYdUoFJqFQ81c1tanwqW5zRU");

const SEED_CONFIG = Buffer.from("config");
const SEED_POOL = Buffer.from("pool");
const SEED_POOL_AUTHORITY = Buffer.from("pool_authority");
const SEED_VAULT_A = Buffer.from("vault_a");
const SEED_VAULT_B = Buffer.from("vault_b");
const SEED_LP_MINT = Buffer.from("lp_mint");
const SEED_TOKEN_INFO = Buffer.from("token_info");

export function sortMints(a: PublicKey, b: PublicKey): [PublicKey, PublicKey] {
  return Buffer.compare(a.toBuffer(), b.toBuffer()) < 0 ? [a, b] : [b, a];
}

export function getConfigAddress(): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_CONFIG], DEX_PROGRAM_ID)[0];
}

export function getPoolAddressFor(mintA: PublicKey, mintB: PublicKey): PublicKey {
  const [a, b] = sortMints(mintA, mintB);
  return PublicKey.findProgramAddressSync([SEED_POOL, a.toBuffer(), b.toBuffer()], DEX_PROGRAM_ID)[0];
}

export function getPoolAuthorityAddress(pool: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_POOL_AUTHORITY, pool.toBuffer()], DEX_PROGRAM_ID)[0];
}

export function getTokenInfoAddress(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_TOKEN_INFO, mint.toBuffer()], DEX_PROGRAM_ID)[0];
}

export class MaxDexClient {
  program: any;
  provider: anchor.AnchorProvider;
  private lastTx: string = '';
  connection: Connection;

  constructor(connection: Connection, wallet: any) {
    this.connection = connection;

    const walletForProvider = this.normalizeWallet(wallet);

    if (!walletForProvider.signTransaction) {
      console.warn('Wallet missing signTransaction method - adding async wrapper');
      walletForProvider.signTransaction = async (tx: any) => {
        if (wallet.signTransaction) return wallet.signTransaction(tx);
        throw new Error('Wallet does not support signTransaction');
      };
    }

    this.provider = new anchor.AnchorProvider(connection, walletForProvider, {
      commitment: 'confirmed'
    });
    anchor.setProvider(this.provider);
    this.program = new Program(idl as any, this.provider);
  }

  private normalizeWallet(wallet: any): any {
    if (!wallet) throw new Error('Wallet is required');

    const rawKey = wallet.publicKey ?? wallet.provider?.publicKey;
    if (!rawKey) throw new Error('Wallet public key is missing');
    const publicKey = new PublicKey(rawKey.toString());
    const signer = wallet.provider?.signTransaction ? wallet.provider : wallet;

    const signTransaction = async (tx: any) => {
      const result = await signer.signTransaction(tx);
      if (result && typeof result.serialize === 'function') return result;
      if (result?.signedTransaction) {
        const bytes = Buffer.from(result.signedTransaction, 'base64');
        return 'version' in tx ? VersionedTransaction.deserialize(bytes) : Transaction.from(bytes);
      }
      if (result?.signature && typeof tx.addSignature === 'function') {
        tx.addSignature(publicKey, Buffer.from(bs58.decode(result.signature)));
        return tx;
      }
      throw new Error('Wallet did not return a signed transaction');
    };

    return {
      publicKey,
      signTransaction,
      signAllTransactions: async (txs: any[]) => {
        const out = [];
        for (const t of txs) out.push(await signTransaction(t));
        return out;
      },
    };
  }

  getConnection(): Connection {
    return this.connection;
  }

  private async confirmTx(txHash: string): Promise<void> {
    try {
      await Promise.race([
        this.connection.confirmTransaction(txHash, 'confirmed'),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Confirmation timeout')), 30000)
        )
      ]);
    } catch (e) {
      console.warn('Transaction confirmation timeout, but may still succeed:', txHash);
    }
  }

  private async executeRpcWithTimeout(
    promise: Promise<string>,
    timeoutMs: number = 60000
  ): Promise<string> {
    return Promise.race([
      promise,
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error('RPC call timeout - network may be slow')), timeoutMs)
      )
    ]);
  }

  private async getTokenProgramId(mint: PublicKey): Promise<PublicKey> {
    const info = await this.connection.getAccountInfo(mint);
    if (!info) throw new Error('Token mint does not exist');
    return info.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  }

  // ---- Metaplex metadata helper ----

  private buildUmi(): Umi {
    // Use the same RPC endpoint the client is connected to
    const umi = createUmi(this.connection.rpcEndpoint, 'confirmed').use(mplTokenMetadata());

    // Build a signer from the wallet. We use the provider wallet's publicKey
    // and route signing through the wallet adapter so the user approves it.
    const authority = this.provider.wallet.publicKey;
    const signer: KeypairSigner = {
      publicKey: umiPublicKey(authority.toBase58()),
      secretKey: new Uint8Array(), // not used — signing goes through wallet adapter below
    } as any;

    // Override signer so umi calls the wallet adapter's signTransaction
    const walletSigner = {
      publicKey: umiPublicKey(authority.toBase58()),
      signTransaction: async (tx: any) => {
        // umi passes transactions as Uint8Array-packed Transaction objects.
        // We convert to web3.js Transaction, ask the wallet to sign, and
        // convert back.
        const { Transaction: Web3Tx, VersionedTransaction: Web3VTx } = await import('@solana/web3.js');
        const raw = tx.serialize ? tx.serialize() : tx;
        const web3Tx = Web3Tx.from(raw);
        const signed = await this.provider.wallet.signTransaction(web3Tx);
        return {
          ...tx,
          signatures: signed.signatures.map((s: any) => Uint8Array.from(s.signature)),
        };
      },
      signAllTransactions: async (txs: any[]) => {
        const out = [];
        for (const t of txs) out.push(await walletSigner.signTransaction(t));
        return out;
      },
    };

    umi.use(signerIdentity(walletSigner as any));
    return umi;
  }

  private async attachMetaplexMetadata(
    mint: PublicKey,
    name: string,
    symbol: string,
    uri: string
  ): Promise<void> {
    // Import lazily so apps that never call deployToken-with-uri don't pay
    // the bundle cost.
    const { createV1, findMetadataPda, TokenStandard } = await import(
      '@metaplex-foundation/mpl-token-metadata'
    );

    const umi = this.buildUmi();
    const mintPk = umiPublicKey(mint.toBase58());

    const tx = await createV1(umi, {
      mint: mintPk,
      authority: umi.identity,
      payer: umi.identity,
      updateAuthority: umi.identity,
      name,
      symbol,
      uri,
      tokenStandard: TokenStandard.Fungible,
    }).sendAndConfirm(umi);

    this.lastTx = bs58.encode(tx.signature);
  }

  // ---- deployToken with optional Metaplex metadata ----

  async deployToken(
    name: string,
    symbol: string,
    decimals: number,
    initialSupply: number,
    metadataUri?: string
  ): Promise<PublicKey> {
    const authority = this.provider.wallet.publicKey;
    const mintKeypair = Keypair.generate();
    const configAddress = getConfigAddress();

    const configInstruction = await this.connection.getAccountInfo(configAddress, 'confirmed')
      ? null
      : await this.program.methods
          .initializeConfig(0)
          .accounts({
            admin: authority,
            config: configAddress,
            systemProgram: SystemProgram.programId,
          } as any)
          .instruction();

    // Build the deploy instruction once
    const deployInstruction = await this.program.methods
      .deployToken(name, symbol, decimals, new anchor.BN(initialSupply))
      .accounts({
        authority,
        tokenProgram: TOKEN_PROGRAM_ID,
        mint: mintKeypair.publicKey,
        tokenInfo: getTokenInfoAddress(mintKeypair.publicKey),
        authorityTokenAccount: getAssociatedTokenAddressSync(
          mintKeypair.publicKey,
          authority,
          false,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID
        ),
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      } as any)
      .instruction();

    const instructions = configInstruction
      ? [configInstruction, deployInstruction]
      : [deployInstruction];

    // Retry loop: fetch a fresh blockhash for every attempt so it cannot
    // expire while the wallet popup is waiting for user approval.
    for (let attempt = 0; attempt < 3; attempt++) {
      const { blockhash, lastValidBlockHeight } =
        await this.connection.getLatestBlockhash('confirmed');

      const tx = new Transaction({
        feePayer: authority,
        recentBlockhash: blockhash,
      });
      tx.add(...instructions);

      // Mint keypair signs first, then the wallet adds the authority signature.
      tx.partialSign(mintKeypair);
      const signed = await this.provider.wallet.signTransaction(tx);

      try {
        const raw = signed.serialize();
        const signature = await this.connection.sendRawTransaction(raw, {
          skipPreflight: false,
          maxRetries: 2,
        });

        await this.connection.confirmTransaction(
          { signature, blockhash, lastValidBlockHeight },
          'confirmed'
        );

        this.lastTx = signature;

        // If a metadata URI was supplied, attach Metaplex metadata now that
        // the mint exists. This creates the PDA that Solana Explorer reads.
        if (metadataUri && metadataUri.length > 0) {
          try {
            await this.attachMetaplexMetadata(
              mintKeypair.publicKey,
              name,
              symbol,
              metadataUri
            );
          } catch (metaErr: any) {
            // Mint is deployed; surface metadata failure without losing the mint.
            console.warn('[deployToken] metadata attach failed:', metaErr);
            throw new Error(
              `Token minted at ${mintKeypair.publicKey.toBase58()} but metadata attach failed: ${metaErr?.message || metaErr}`
            );
          }
        }

        return mintKeypair.publicKey;
      } catch (e: any) {
        const msg = e?.message || '';
        const isBlockhashError =
          msg.includes('Blockhash not found') ||
          msg.includes('BlockhashNotFound') ||
          msg.includes('block height exceeded');

        if (isBlockhashError && attempt < 2) {
          console.warn(`[deployToken] blockhash expired, retrying (${attempt + 1}/3)`);
          continue;
        }

        if (msg.includes('insufficient funds')) {
          throw new Error('Insufficient SOL for transaction fees and account creation');
        }
        throw e;
      }
    }

    throw new Error('Token deployment failed: blockhash kept expiring during signing');
  }

  async getTokenInfo(mint: PublicKey): Promise<any> {
    return this.program.account.tokenInfo.fetch(getTokenInfoAddress(mint));
  }

  async createPool(tokenA: PublicKey, tokenB: PublicKey, feeBps: number): Promise<PublicKey> {
    if (!tokenA || !tokenB) {
      throw new Error('Token addresses are required');
    }

    if (tokenA.toString() === tokenB.toString()) {
      throw new Error('Cannot create pool with same token for both pairs');
    }

    if (feeBps < 0 || feeBps > 10000) {
      throw new Error('Fee must be between 0 and 10000 basis points');
    }

    const tokenAValidation = await this.validateTokenExists(tokenA);
    if (!tokenAValidation.exists) {
      throw new Error(`Token A does not exist: ${tokenAValidation.error}`);
    }

    const tokenBValidation = await this.validateTokenExists(tokenB);
    if (!tokenBValidation.exists) {
      throw new Error(`Token B does not exist: ${tokenBValidation.error}`);
    }

    const exists = await this.poolExists(tokenA, tokenB);
    if (exists) {
      throw new Error('Pool for this token pair already exists');
    }

    const [mintA, mintB] = sortMints(tokenA, tokenB);
    const pool = getPoolAddressFor(mintA, mintB);
    const tokenProgramA = await this.getTokenProgramId(mintA);
    const tokenProgramB = await this.getTokenProgramId(mintB);

    try {
      const tx = await this.executeRpcWithTimeout(
        this.program.methods
          .createPool(feeBps)
          .accounts({
            authority: this.provider.wallet.publicKey,
            config: getConfigAddress(),
            tokenProgramA,
            tokenProgramB,
            tokenProgramLp: TOKEN_PROGRAM_ID,
            mintA,
            mintB,
            pool,
            poolAuthority: getPoolAuthorityAddress(pool),
            vaultA: PublicKey.findProgramAddressSync([SEED_VAULT_A, pool.toBuffer()], DEX_PROGRAM_ID)[0],
            vaultB: PublicKey.findProgramAddressSync([SEED_VAULT_B, pool.toBuffer()], DEX_PROGRAM_ID)[0],
            lpMint: PublicKey.findProgramAddressSync([SEED_LP_MINT, pool.toBuffer()], DEX_PROGRAM_ID)[0],
            systemProgram: SystemProgram.programId,
          } as any)
          .rpc()
      );

      await this.confirmTx(tx);
      this.lastTx = tx;
      return pool;
    } catch (e: any) {
      if (e.message?.includes('insufficient funds')) {
        throw new Error('Insufficient SOL for transaction fees and account creation');
      }
      throw e;
    }
  }

  private async buildPoolAccounts(pool: PublicKey, poolAccount: any, user: PublicKey) {
    const mintA: PublicKey = poolAccount.mintA;
    const mintB: PublicKey = poolAccount.mintB;
    const lpMint: PublicKey = poolAccount.lpMint;
    const tokenProgramA = await this.getTokenProgramId(mintA);
    const tokenProgramB = await this.getTokenProgramId(mintB);

    return {
      tokenProgramA,
      tokenProgramB,
      tokenProgramLp: TOKEN_PROGRAM_ID,
      pool,
      poolAuthority: getPoolAuthorityAddress(pool),
      mintA,
      mintB,
      vaultA: poolAccount.vaultA as PublicKey,
      vaultB: poolAccount.vaultB as PublicKey,
      lpMint,
      userTokenA: getAssociatedTokenAddressSync(mintA, user, false, tokenProgramA, ASSOCIATED_TOKEN_PROGRAM_ID),
      userTokenB: getAssociatedTokenAddressSync(mintB, user, false, tokenProgramB, ASSOCIATED_TOKEN_PROGRAM_ID),
      userLp: getAssociatedTokenAddressSync(lpMint, user, false, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    };
  }

  async addLiquidity(
    pool: PublicKey,
    amountA: number,
    amountB: number,
    tokenA: PublicKey,
    tokenB: PublicKey,
    minLp: number = 0
  ): Promise<string> {
    const userPublicKey = this.provider.wallet.publicKey;

    const validation = await this.validateLiquidityAddition(tokenA, tokenB, amountA, amountB, userPublicKey);
    if (!validation.valid) {
      throw new Error(validation.error || 'Liquidity validation failed');
    }

    const poolAccount = await this.program.account.pool.fetch(pool) as any;
    const sameOrder = tokenA.equals(poolAccount.mintA);
    const onChainAmountA = sameOrder ? amountA : amountB;
    const onChainAmountB = sameOrder ? amountB : amountA;

    try {
      const accounts = await this.buildPoolAccounts(pool, poolAccount, userPublicKey);

      const tx = await this.executeRpcWithTimeout(
        this.program.methods
          .addLiquidity(new anchor.BN(onChainAmountA), new anchor.BN(onChainAmountB), new anchor.BN(minLp))
          .accounts({ user: userPublicKey, ...accounts } as any)
          .rpc()
      );

      await this.confirmTx(tx);
      this.lastTx = tx;
      return tx;
    } catch (e: any) {
      if (e.message?.includes('insufficient funds')) {
        throw new Error('Insufficient SOL for transaction fees');
      }
      throw e;
    }
  }

  async removeLiquidity(pool: PublicKey, lpAmount: number, minA: number = 0, minB: number = 0): Promise<string> {
    const userPublicKey = this.provider.wallet.publicKey;
    const poolAccount = await this.program.account.pool.fetch(pool) as any;

    try {
      const accounts = await this.buildPoolAccounts(pool, poolAccount, userPublicKey);

      const tx = await this.executeRpcWithTimeout(
        this.program.methods
          .removeLiquidity(new anchor.BN(lpAmount), new anchor.BN(minA), new anchor.BN(minB))
          .accounts({ user: userPublicKey, ...accounts } as any)
          .rpc()
      );

      await this.confirmTx(tx);
      this.lastTx = tx;
      return tx;
    } catch (e: any) {
      if (e.message?.includes('insufficient funds')) {
        throw new Error('Insufficient SOL for transaction fees');
      }
      throw e;
    }
  }

  async swap(
    pool: PublicKey,
    tokenIn: PublicKey,
    tokenOut: PublicKey,
    amountIn: number,
    minAmountOut: number
  ): Promise<string> {
    const userPublicKey = this.provider.wallet.publicKey;

    const validation = await this.validateSwapPossibility(
      pool,
      tokenIn,
      tokenOut,
      amountIn,
      userPublicKey
    );

    if (!validation.valid) {
      throw new Error(validation.error || 'Swap validation failed');
    }

    const poolAccount = await this.program.account.pool.fetch(pool) as any;
    const aToB = tokenIn.equals(poolAccount.mintA);

    try {
      const accounts = await this.buildPoolAccounts(pool, poolAccount, userPublicKey);

      const tx = await this.executeRpcWithTimeout(
        this.program.methods
          .swap(new anchor.BN(amountIn), new anchor.BN(minAmountOut), aToB)
          .accounts({ user: userPublicKey, ...accounts } as any)
          .rpc()
      );

      await this.confirmTx(tx);
      this.lastTx = tx;
      return tx;
    } catch (e: any) {
      if (e.message?.includes('insufficient funds')) {
        throw new Error('Insufficient SOL for transaction fees');
      }
      throw e;
    }
  }

  async withdrawProtocolFees(pool: PublicKey, amountA: number, amountB: number): Promise<string> {
    const adminPublicKey = this.provider.wallet.publicKey;
    const poolAccount = await this.program.account.pool.fetch(pool) as any;

    try {
      const tokenProgramA = await this.getTokenProgramId(poolAccount.mintA);
      const tokenProgramB = await this.getTokenProgramId(poolAccount.mintB);
      const adminTokenA = await this.ensureAssociatedTokenAccount(poolAccount.mintA, adminPublicKey);
      const adminTokenB = await this.ensureAssociatedTokenAccount(poolAccount.mintB, adminPublicKey);

      const tx = await this.executeRpcWithTimeout(
        this.program.methods
          .withdrawProtocolFees(new anchor.BN(amountA), new anchor.BN(amountB))
          .accounts({
            admin: adminPublicKey,
            config: getConfigAddress(),
            tokenProgramA,
            tokenProgramB,
            pool,
            poolAuthority: getPoolAuthorityAddress(pool),
            mintA: poolAccount.mintA,
            mintB: poolAccount.mintB,
            vaultA: poolAccount.vaultA,
            vaultB: poolAccount.vaultB,
            adminTokenA,
            adminTokenB,
            associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          } as any)
          .rpc()
      );

      await this.confirmTx(tx);
      this.lastTx = tx;
      return tx;
    } catch (e: any) {
      if (e.message?.includes('insufficient funds')) {
        throw new Error('Insufficient SOL for transaction fees');
      }
      throw e;
    }
  }

  async getPoolAccount(pool: PublicKey): Promise<any> {
    return this.program.account.pool.fetch(pool);
  }

  getTokenInfoAddress(mint: PublicKey): PublicKey {
    return getTokenInfoAddress(mint);
  }

  getPoolAddress(tokenA: PublicKey, tokenB: PublicKey): PublicKey {
    return getPoolAddressFor(tokenA, tokenB);
  }

  async fetchPoolReserves(pool: PublicKey): Promise<any> {
    try {
      return await this.program.account.pool.fetch(pool);
    } catch (e) {
      console.error("Failed to fetch pool reserves:", e);
      return null;
    }
  }

  async fetchAllPoolsByTokens(tokenMints: PublicKey[]): Promise<any[]> {
    const pools = [];
    for (let i = 0; i < tokenMints.length; i++) {
      for (let j = i + 1; j < tokenMints.length; j++) {
        try {
          const poolAddress = this.getPoolAddress(tokenMints[i], tokenMints[j]);
          const poolData: any = await this.program.account.pool.fetch(poolAddress);
          pools.push({
            poolAddress: poolAddress.toString(),
            tokenA: poolData.mintA.toString(),
            tokenB: poolData.mintB.toString(),
            reserveA: poolData.reserveA.toNumber(),
            reserveB: poolData.reserveB.toNumber(),
            totalLp: poolData.lpSupply.toNumber(),
            fee: poolData.feeBps,
          });
        } catch (e) {
          // Pool doesn't exist yet
        }
      }
    }
    return pools;
  }

  getLastTransaction(): string {
    return this.lastTx;
  }

  async getTokenBalance(mint: PublicKey, owner: PublicKey): Promise<number> {
    try {
      const programId = await this.getTokenProgramId(mint);
      const ata = getAssociatedTokenAddressSync(mint, owner, false, programId, ASSOCIATED_TOKEN_PROGRAM_ID);
      const accountInfo = await this.connection.getAccountInfo(ata);

      if (!accountInfo) {
        return 0;
      }

      const account = await getAccount(this.connection, ata, 'confirmed', programId);
      return Number(account.amount);
    } catch (e) {
      console.error('Failed to fetch token balance:', e);
      return 0;
    }
  }

  async getTokenAccount(mint: PublicKey, owner: PublicKey): Promise<{ amount: number } | null> {
    const programId = await this.getTokenProgramId(mint);
    const ata = getAssociatedTokenAddressSync(mint, owner, false, programId, ASSOCIATED_TOKEN_PROGRAM_ID);
    const accountInfo = await this.connection.getAccountInfo(ata);
    if (!accountInfo) return null;

    const account = await getAccount(this.connection, ata, 'confirmed', programId);
    return { amount: Number(account.amount) };
  }

  async getAllPools(): Promise<any[]> {
    const accounts = await this.program.account.pool.all();
    return accounts.map(({ publicKey, account }: any) => ({
      poolAddress: publicKey.toString(),
      tokenA: account.mintA.toString(),
      tokenB: account.mintB.toString(),
      reserveA: account.reserveA.toNumber(),
      reserveB: account.reserveB.toNumber(),
      totalLp: account.lpSupply.toNumber(),
      fee: account.feeBps,
    }));
  }

  async ensureAssociatedTokenAccount(mint: PublicKey, owner: PublicKey): Promise<PublicKey> {
    const programId = await this.getTokenProgramId(mint);
    const ata = getAssociatedTokenAddressSync(mint, owner, false, programId, ASSOCIATED_TOKEN_PROGRAM_ID);
    const accountInfo = await this.connection.getAccountInfo(ata);

    if (accountInfo) {
      return ata;
    }

    const transaction = new anchor.web3.Transaction().add(
      createAssociatedTokenAccountInstruction(
        this.provider.wallet.publicKey,
        ata,
        owner,
        mint,
        programId,
        ASSOCIATED_TOKEN_PROGRAM_ID
      )
    );

    await this.provider.sendAndConfirm(transaction);
    return ata;
  }

  async validateSwapPossibility(
    pool: PublicKey,
    tokenIn: PublicKey,
    tokenOut: PublicKey,
    amountIn: number,
    userPublicKey: PublicKey
  ): Promise<{ valid: boolean; error?: string }> {
    try {
      const poolAccount = await this.program.account.pool.fetch(pool) as any;

      const isAtoB = tokenIn.equals(poolAccount.mintA);
      if (!isAtoB && !tokenIn.equals(poolAccount.mintB)) {
        return { valid: false, error: 'Input token is not part of this pool' };
      }
      if (!tokenOut.equals(isAtoB ? poolAccount.mintB : poolAccount.mintA)) {
        return { valid: false, error: 'Output token is not part of this pool' };
      }

      const reserveIn = isAtoB ? poolAccount.reserveA : poolAccount.reserveB;
      const reserveOut = isAtoB ? poolAccount.reserveB : poolAccount.reserveA;

      if (reserveIn.isZero() || reserveOut.isZero()) {
        return { valid: false, error: 'Pool has no liquidity' };
      }

      const userBalance = await this.getTokenBalance(tokenIn, userPublicKey);
      if (userBalance < amountIn) {
        return { valid: false, error: `Insufficient balance. Have: ${userBalance}, Need: ${amountIn}` };
      }

      return { valid: true };
    } catch (e: any) {
      return { valid: false, error: e.message || 'Failed to validate swap' };
    }
  }

  async validateTokenExists(mint: PublicKey): Promise<{ exists: boolean; error?: string }> {
    try {
      const accountInfo = await this.connection.getAccountInfo(mint);
      if (!accountInfo) {
        return { exists: false, error: 'Token mint does not exist' };
      }
      return { exists: true };
    } catch (e: any) {
      return { exists: false, error: e.message || 'Failed to validate token' };
    }
  }

  async poolExists(tokenA: PublicKey, tokenB: PublicKey): Promise<boolean> {
    try {
      const poolAccount = await this.program.account.pool.fetch(this.getPoolAddress(tokenA, tokenB));
      return !!poolAccount;
    } catch (e) {
      return false;
    }
  }

  async validateLiquidityAddition(
    tokenA: PublicKey,
    tokenB: PublicKey,
    amountA: number,
    amountB: number,
    userPublicKey: PublicKey
  ): Promise<{ valid: boolean; error?: string }> {
    try {
      const balanceA = await this.getTokenBalance(tokenA, userPublicKey);
      if (balanceA < amountA) {
        return { valid: false, error: `Insufficient tokenA balance. Have: ${balanceA}, Need: ${amountA}` };
      }

      const balanceB = await this.getTokenBalance(tokenB, userPublicKey);
      if (balanceB < amountB) {
        return { valid: false, error: `Insufficient tokenB balance. Have: ${balanceB}, Need: ${amountB}` };
      }

      return { valid: true };
    } catch (e: any) {
      return { valid: false, error: e.message || 'Failed to validate liquidity addition' };
    }
  }
}
