import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, Keypair, Connection, SystemProgram, Transaction, VersionedTransaction, TransactionInstruction, TransactionMessage, AccountMeta } from "@solana/web3.js";
import bs58 from "bs58";
import {
  TOKEN_PROGRAM_ID,
  TOKEN_2022_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  NATIVE_MINT,
  getAssociatedTokenAddressSync,
  getAccount,
  getMint,
  AuthorityType,
  createSetAuthorityInstruction,
  createAssociatedTokenAccountInstruction,
  createSyncNativeInstruction,
} from "@solana/spl-token";
import idl from '../../idl.json';

export const DEX_PROGRAM_ID = new PublicKey("6HhiSs8K89yZDTQ5QcQ8mgb5PmP3HyHj34vTkRaBPuPx");
export const WSOL_MINT = NATIVE_MINT;

const SEED_CONFIG = Buffer.from("config");
const SEED_POOL = Buffer.from("pool");
const SEED_POOL_AUTHORITY = Buffer.from("pool_authority");
const SEED_VAULT_A = Buffer.from("vault_a");
const SEED_VAULT_B = Buffer.from("vault_b");
const SEED_LP_MINT = Buffer.from("lp_mint");
const SEED_TOKEN_INFO = Buffer.from("token_info");
const SEED_TREASURY = Buffer.from("treasury");
const SEED_SELL_WINDOW = Buffer.from("sell_window");
const SEED_SELL_LEDGER = Buffer.from("sell_ledger");
const SEED_EXTRA_ACCOUNT_METAS = Buffer.from("extra-account-metas");

const ATTACH_METADATA_ENDPOINT = '/api/attach-metadata';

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

export function getTreasuryAddress(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_TREASURY, mint.toBuffer()], DEX_PROGRAM_ID)[0];
}

export function getExtraAccountMetasAddress(mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_EXTRA_ACCOUNT_METAS, mint.toBuffer()], DEX_PROGRAM_ID)[0];
}

export function getSellWindowAddress(mint: PublicKey, owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_SELL_WINDOW, mint.toBuffer(), owner.toBuffer()], DEX_PROGRAM_ID)[0];
}

export function getSellLedgerAddress(mint: PublicKey, owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SEED_SELL_LEDGER, mint.toBuffer(), owner.toBuffer()], DEX_PROGRAM_ID)[0];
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
    if (info.owner.equals(TOKEN_2022_PROGRAM_ID)) return TOKEN_2022_PROGRAM_ID;
    if (info.owner.equals(TOKEN_PROGRAM_ID)) return TOKEN_PROGRAM_ID;
    throw new Error('Address is not owned by an SPL token program');
  }

  // ---- shared: sign + send with confirmed blockhash + retry ----

  private async getTransactionErrorMessage(error: any): Promise<string> {
    const message = error?.message || String(error);
    if (typeof error?.getLogs !== 'function') return message;

    try {
      const logs = await error.getLogs(this.connection);
      return logs.length ? `${message}\nLogs:\n${logs.join('\n')}` : message;
    } catch {
      return message;
    }
  }

  private async signAndSendWithRetry(
    tx: Transaction,
    extraSigners: Keypair[] = [],
    maxAttempts: number = 5
  ): Promise<string> {
    const authority = this.provider.wallet.publicKey;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const { blockhash, lastValidBlockHeight } =
        await this.connection.getLatestBlockhash('confirmed');
      tx.recentBlockhash = blockhash;
      tx.feePayer = authority;

      for (const s of extraSigners) tx.partialSign(s);
      const signed = await this.provider.wallet.signTransaction(tx);
      let signature: string | undefined;

      try {
        signature = await this.connection.sendRawTransaction(signed.serialize(), {
          skipPreflight: false,
          preflightCommitment: 'confirmed',
          maxRetries: 2,
        });
        const confirmation = await this.connection.confirmTransaction(
          { signature, blockhash, lastValidBlockHeight },
          'confirmed'
        );
        if (confirmation.value.err) throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
        this.lastTx = signature;
        return signature;
      } catch (e: any) {
        const msg = await this.getTransactionErrorMessage(e);
        const isBlockhashError =
          msg.includes('Blockhash not found') ||
          msg.includes('BlockhashNotFound') ||
          msg.includes('block height exceeded');
        if (isBlockhashError && signature) {
          const status = (await this.connection.getSignatureStatuses([signature])).value[0];
          if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
          if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') {
            this.lastTx = signature;
            return signature;
          }
        }
        if (isBlockhashError && attempt < maxAttempts - 1) {
          console.warn(`[send] blockhash expired, retrying (${attempt + 1}/${maxAttempts})`);
          continue;
        }
        if (msg.includes('insufficient funds')) {
          throw new Error('Insufficient SOL for transaction fees and account creation');
        }
        throw new Error(msg);
      }
    }
    throw new Error('Transaction failed: blockhash kept expiring during signing');
  }

  // ---- deployToken ----

  async deployToken(
    name: string,
    symbol: string,
    decimals: number,
    initialSupply: number,
    metadataUri: string,
    network: string = 'devnet'
  ): Promise<{ mint: PublicKey; signature: string }> {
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

    const deployInstruction = await this.program.methods
      .deployToken(name, symbol, decimals, new anchor.BN(initialSupply))
      .accounts({
        authority,
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        mint: mintKeypair.publicKey,
        tokenInfo: getTokenInfoAddress(mintKeypair.publicKey),
        treasury: getTreasuryAddress(mintKeypair.publicKey),
        treasuryTokenAccount: getAssociatedTokenAddressSync(
          mintKeypair.publicKey,
          getTreasuryAddress(mintKeypair.publicKey),
          true,
          TOKEN_2022_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID
        ),
        extraAccountMetas: getExtraAccountMetasAddress(mintKeypair.publicKey),
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      } as any)
      .instruction();

    const instructions = configInstruction
      ? [configInstruction, deployInstruction]
      : [deployInstruction];

    const metadataTx = await this.fetchMetadataTransaction(mintKeypair.publicKey, name, symbol, metadataUri, network);
    const metadataInstructions = metadataTx instanceof Transaction
      ? metadataTx.instructions
      : TransactionMessage.decompile(metadataTx.message).instructions;
    instructions.push(
      ...metadataInstructions,
      createSetAuthorityInstruction(mintKeypair.publicKey, authority, AuthorityType.MintTokens, null, [], TOKEN_2022_PROGRAM_ID),
      createSetAuthorityInstruction(mintKeypair.publicKey, authority, AuthorityType.FreezeAccount, null, [], TOKEN_2022_PROGRAM_ID)
    );

    const tx = new Transaction().add(...instructions);
    const signature = await this.signAndSendWithRetry(tx, [mintKeypair]);
    return { mint: mintKeypair.publicKey, signature };
  }

  // ---- attachMetadata ----

  private async fetchMetadataTransaction(
    mint: PublicKey,
    name: string,
    symbol: string,
    uri: string,
    network: string
  ): Promise<Transaction | VersionedTransaction> {
    const authority = this.provider.wallet.publicKey;
    const res = await fetch(ATTACH_METADATA_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mint: mint.toBase58(),
        name,
        symbol,
        uri,
        authority: authority.toBase58(),
        network,
      }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Metadata backend failed (${res.status}): ${text}`);
    }

    const { transaction } = await res.json();
    if (!transaction) throw new Error('Backend did not return a transaction');

    const txBytes = Buffer.from(transaction, 'base64');
    try {
      return VersionedTransaction.deserialize(txBytes);
    } catch {
      return Transaction.from(txBytes);
    }
  }

  async attachMetadata(
    mint: PublicKey,
    name: string,
    symbol: string,
    uri: string,
    network: string = 'devnet'
  ): Promise<string> {
    const tx = await this.fetchMetadataTransaction(mint, name, symbol, uri, network);
    let signature: string | undefined;

    for (let attempt = 0; attempt < 5; attempt++) {
      const latest = await this.connection.getLatestBlockhash('confirmed');
      if (tx instanceof Transaction) {
        tx.recentBlockhash = latest.blockhash;
        tx.lastValidBlockHeight = latest.lastValidBlockHeight;
        tx.feePayer = this.provider.wallet.publicKey;
      } else {
        tx.message.recentBlockhash = latest.blockhash;
      }

      const signed = await this.provider.wallet.signTransaction(tx);
      try {
        signature = await this.connection.sendRawTransaction(signed.serialize(), {
          skipPreflight: false,
          preflightCommitment: 'confirmed',
          maxRetries: 2,
        });
        await this.connection.confirmTransaction(
          { signature, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight },
          'confirmed'
        );
        this.lastTx = signature;
        break;
      } catch (e: any) {
        const message = await this.getTransactionErrorMessage(e);
        const isBlockhashError =
          message.includes('Blockhash not found') ||
          message.includes('BlockhashNotFound') ||
          message.includes('block height exceeded');

        if (isBlockhashError && signature) {
          const status = (await this.connection.getSignatureStatuses([signature])).value[0];
          if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') {
            this.lastTx = signature;
            break;
          }
          if (status?.err) throw new Error(`Transaction failed: ${JSON.stringify(status.err)}`);
        }
        if (!isBlockhashError || attempt === 4) throw new Error(message);
        console.warn(`[send] metadata blockhash expired, retrying (${attempt + 1}/5)`);
        signature = undefined;
      }
    }

    if (!signature) throw new Error('Metadata transaction failed after blockhash retries');

    const authority = this.provider.wallet.publicKey;
    let mintAccount = await getMint(this.connection, mint, 'confirmed', TOKEN_2022_PROGRAM_ID);
    const remainingAuthorities = [mintAccount.mintAuthority, mintAccount.freezeAuthority].filter(Boolean);
    if (remainingAuthorities.some((remainingAuthority) => remainingAuthority !== null && !remainingAuthority.equals(authority))) {
      throw new Error('A token authority is still active and is not controlled by the connected wallet');
    }

    const revokeInstructions: TransactionInstruction[] = [];
    if (mintAccount.mintAuthority) {
      revokeInstructions.push(createSetAuthorityInstruction(
        mint,
        authority,
        AuthorityType.MintTokens,
        null,
        [],
        TOKEN_2022_PROGRAM_ID
      ));
    }
    if (mintAccount.freezeAuthority) {
      revokeInstructions.push(createSetAuthorityInstruction(
        mint,
        authority,
        AuthorityType.FreezeAccount,
        null,
        [],
        TOKEN_2022_PROGRAM_ID
      ));
    }

    if (revokeInstructions.length > 0) {
      await this.signAndSendWithRetry(new Transaction().add(...revokeInstructions));
      mintAccount = await getMint(this.connection, mint, 'confirmed', TOKEN_2022_PROGRAM_ID);
      if (mintAccount.mintAuthority !== null || mintAccount.freezeAuthority !== null) {
        throw new Error('Token authorities remain active after the revocation transaction');
      }
    }

    return signature;
  }

  async getTokenInfo(mint: PublicKey): Promise<any> {
    return this.program.account.tokenInfo.fetch(getTokenInfoAddress(mint));
  }

  // ---- createPool ----

  async createPool(tokenA: PublicKey, tokenB: PublicKey, feeBps: number): Promise<PublicKey> {
    if (!tokenA || !tokenB) throw new Error('Token addresses are required');
    if (tokenA.toString() === tokenB.toString()) throw new Error('Cannot create pool with same token for both pairs');
    if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 10000) throw new Error('Fee must be an integer between 0 and 10000 basis points');

    const tokenAValidation = await this.validateTokenExists(tokenA);
    if (!tokenAValidation.exists) throw new Error(`Token A does not exist: ${tokenAValidation.error}`);

    const tokenBValidation = await this.validateTokenExists(tokenB);
    if (!tokenBValidation.exists) throw new Error(`Token B does not exist: ${tokenBValidation.error}`);

    const exists = await this.poolExists(tokenA, tokenB);
    if (exists) throw new Error('Pool for this token pair already exists');

    const [mintA, mintB] = sortMints(tokenA, tokenB);
    const pool = getPoolAddressFor(mintA, mintB);
    const tokenProgramA = await this.getTokenProgramId(mintA);
    const tokenProgramB = await this.getTokenProgramId(mintB);

    const ix = await this.program.methods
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
      .instruction();

    const tx = new Transaction().add(ix);
    await this.signAndSendWithRetry(tx);
    return pool;
  }

  private async buildPoolAccounts(pool: PublicKey, poolAccount: any, user: PublicKey) {
    const mintA: PublicKey = poolAccount.mintA;
    const mintB: PublicKey = poolAccount.mintB;
    const lpMint: PublicKey = poolAccount.lpMint;
    const tokenProgramA = await this.getTokenProgramId(mintA);
    const tokenProgramB = await this.getTokenProgramId(mintB);
    const tokenMint = mintA.equals(NATIVE_MINT) ? mintB : mintA;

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
      tokenMint,
      sellLedger: getSellLedgerAddress(tokenMint, user),
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    };
  }

  // ---- wrap SOL ----

  private async buildWrapSolInstructions(amountLamports: number): Promise<{
    instructions: TransactionInstruction[];
    wSolAta: PublicKey;
  }> {
    const owner = this.provider.wallet.publicKey;
    const wSolAta = getAssociatedTokenAddressSync(
      NATIVE_MINT,
      owner,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    const instructions: TransactionInstruction[] = [];
    const ataInfo = await this.connection.getAccountInfo(wSolAta);

    if (!ataInfo) {
      instructions.push(
        createAssociatedTokenAccountInstruction(
          owner,
          wSolAta,
          owner,
          NATIVE_MINT,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID
        )
      );
    }

    instructions.push(
      SystemProgram.transfer({
        fromPubkey: owner,
        toPubkey: wSolAta,
        lamports: amountLamports,
      })
    );

    instructions.push(createSyncNativeInstruction(wSolAta));

    return { instructions, wSolAta };
  }

  async wrapSol(amountLamports: number): Promise<PublicKey> {
    const { instructions, wSolAta } = await this.buildWrapSolInstructions(amountLamports);
    const tx = new Transaction().add(...instructions);
    await this.signAndSendWithRetry(tx);
    return wSolAta;
  }

  private async buildPoolRemainingAccounts(
    pool: PublicKey,
    mintA: PublicKey,
    mintB: PublicKey,
    user: PublicKey
  ): Promise<AccountMeta[]> {
    const programs = await Promise.all([this.getTokenProgramId(mintA), this.getTokenProgramId(mintB)]);
    const hookedMints = [mintA, mintB].filter((_, i) => programs[i].equals(TOKEN_2022_PROGRAM_ID));
    if (hookedMints.length === 0) return [];

    const poolAuthority = getPoolAuthorityAddress(pool);
    const metas = new Map<string, AccountMeta>();
    const add = (pubkey: PublicKey, isWritable: boolean) => {
      const key = pubkey.toBase58();
      const existing = metas.get(key);
      if (existing) existing.isWritable = existing.isWritable || isWritable;
      else metas.set(key, { pubkey, isSigner: false, isWritable });
    };
    for (const mint of hookedMints) {
      add(getExtraAccountMetasAddress(mint), false);
      add(getSellWindowAddress(mint, user), true);
      add(getSellWindowAddress(mint, poolAuthority), true);
    }
    add(poolAuthority, false);
    add(SystemProgram.programId, false);
    add(DEX_PROGRAM_ID, false);
    return [...metas.values()];
  }

  private async getTreasuryBalance(mint: PublicKey): Promise<bigint> {
    const tokenProgram = await this.getTokenProgramId(mint);
    const treasuryAta = getAssociatedTokenAddressSync(
      mint,
      getTreasuryAddress(mint),
      true,
      tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    const balance = await this.connection.getTokenAccountBalance(treasuryAta).catch(() => null);
    return balance ? BigInt(balance.value.amount) : BigInt(0);
  }

  private async buildSeedFromTreasuryIx(
    mint: PublicKey,
    poolAccounts: any,
    amountToken: number,
    amountSol: number,
    minLp: number,
    user: PublicKey,
    remainingAccounts: AccountMeta[]
  ): Promise<TransactionInstruction> {
    const treasury = getTreasuryAddress(mint);
    const tokenProgram = await this.getTokenProgramId(mint);
    return this.program.methods
      .seedPoolFromTreasury(new anchor.BN(amountToken), new anchor.BN(amountSol), new anchor.BN(minLp))
      .accounts({
        user,
        ...poolAccounts,
        treasuryTokenProgram: tokenProgram,
        treasuryMint: mint,
        tokenInfo: getTokenInfoAddress(mint),
        treasury,
        treasuryTokenAccount: getAssociatedTokenAddressSync(mint, treasury, true, tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID),
      } as any)
      .remainingAccounts(remainingAccounts)
      .instruction();
  }

  // ---- createPoolWithLiquidity: bundles createPool + wrap SOL + addLiquidity in one tx ----

  async createPoolWithLiquidity(
    tokenA: PublicKey,
    tokenB: PublicKey,
    feeBps: number,
    amountA: number,
    amountB: number,
    minLp: number = 0
  ): Promise<{ pool: PublicKey; signature: string }> {
    if (!tokenA || !tokenB) throw new Error('Token addresses are required');
    if (tokenA.toString() === tokenB.toString()) throw new Error('Cannot create pool with same token for both pairs');
    if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 10000) throw new Error('Fee must be an integer between 0 and 10000 basis points');

    const isSolA = tokenA.equals(WSOL_MINT);
    const isSolB = tokenB.equals(WSOL_MINT);

    const tokenAValidation = await this.validateTokenExists(tokenA);
    if (!tokenAValidation.exists) throw new Error(`Token A does not exist: ${tokenAValidation.error}`);

    const tokenBValidation = await this.validateTokenExists(tokenB);
    if (!tokenBValidation.exists) throw new Error(`Token B does not exist: ${tokenBValidation.error}`);

    const exists = await this.poolExists(tokenA, tokenB);
    if (exists) throw new Error('Pool for this token pair already exists');

    const [mintA, mintB] = sortMints(tokenA, tokenB);
    const pool = getPoolAddressFor(mintA, mintB);
    const tokenProgramA = await this.getTokenProgramId(mintA);
    const tokenProgramB = await this.getTokenProgramId(mintB);

    const userPublicKey = this.provider.wallet.publicKey;

    // If one side is wSOL, wrap enough SOL first
    const instructions: TransactionInstruction[] = [];
    const extraSigners: Keypair[] = [];

    if (isSolA) {
      const { instructions: wrapIxs } = await this.buildWrapSolInstructions(amountA);
      instructions.push(...wrapIxs);
    } else if (isSolB) {
      const { instructions: wrapIxs } = await this.buildWrapSolInstructions(amountB);
      instructions.push(...wrapIxs);
    }

    // 1. createPool instruction
    const createPoolIx = await this.program.methods
      .createPool(feeBps)
      .accounts({
        authority: userPublicKey,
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
      .instruction();

    instructions.push(createPoolIx);

    // 2. addLiquidity instruction — amounts must match pool's on-chain mint order
    const sameOrder = tokenA.equals(mintA);
    const onChainAmountA = sameOrder ? amountA : amountB;
    const onChainAmountB = sameOrder ? amountB : amountA;

    const poolAccountLike = { mintA, mintB, vaultA: PublicKey.findProgramAddressSync([SEED_VAULT_A, pool.toBuffer()], DEX_PROGRAM_ID)[0], vaultB: PublicKey.findProgramAddressSync([SEED_VAULT_B, pool.toBuffer()], DEX_PROGRAM_ID)[0], lpMint: PublicKey.findProgramAddressSync([SEED_LP_MINT, pool.toBuffer()], DEX_PROGRAM_ID)[0] };
    const accounts = await this.buildPoolAccounts(pool, poolAccountLike, userPublicKey);
    const remainingAccounts = await this.buildPoolRemainingAccounts(pool, mintA, mintB, userPublicKey);

    const tokenMint = isSolA ? tokenB : tokenA;
    const treasuryBalance = isSolA || isSolB ? await this.getTreasuryBalance(tokenMint) : BigInt(0);
    if (treasuryBalance > BigInt(0)) {
      const tokenInfo = await this.program.account.tokenInfo.fetch(getTokenInfoAddress(tokenMint)) as any;
      if (!tokenInfo.creator.equals(userPublicKey)) {
        throw new Error('Only the token creator can seed this pool from the treasury');
      }
      const amountToken = isSolA ? amountB : amountA;
      const amountSol = isSolA ? amountA : amountB;
      if (BigInt(amountToken) > treasuryBalance) {
        throw new Error('Token amount exceeds the treasury balance');
      }
      const seedIx = await this.buildSeedFromTreasuryIx(
        tokenMint, accounts, amountToken, amountSol, minLp, userPublicKey, remainingAccounts
      );
      instructions.push(seedIx);
    } else {
      const addLiquidityIx = await this.program.methods
        .addLiquidity(new anchor.BN(onChainAmountA), new anchor.BN(onChainAmountB), new anchor.BN(minLp))
        .accounts({ user: userPublicKey, ...accounts } as any)
        .remainingAccounts(remainingAccounts)
        .instruction();
      instructions.push(addLiquidityIx);
    }

    const tx = new Transaction().add(...instructions);
    const signature = await this.signAndSendWithRetry(tx, extraSigners);
    return { pool, signature };
  }

  // ---- addLiquidity (separate, for existing pools) ----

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
    if (!validation.valid) throw new Error(validation.error || 'Liquidity validation failed');

    const poolAccount = await this.program.account.pool.fetch(pool) as any;
    const sameOrder = tokenA.equals(poolAccount.mintA);
    const onChainAmountA = sameOrder ? amountA : amountB;
    const onChainAmountB = sameOrder ? amountB : amountA;

    const accounts = await this.buildPoolAccounts(pool, poolAccount, userPublicKey);
    const ix = await this.program.methods
      .addLiquidity(new anchor.BN(onChainAmountA), new anchor.BN(onChainAmountB), new anchor.BN(minLp))
      .accounts({ user: userPublicKey, ...accounts } as any)
      .remainingAccounts(await this.buildPoolRemainingAccounts(pool, poolAccount.mintA, poolAccount.mintB, userPublicKey))
      .instruction();

    const tx = new Transaction().add(ix);
    return this.signAndSendWithRetry(tx);
  }

  async removeLiquidity(pool: PublicKey, lpAmount: number, minA: number = 0, minB: number = 0): Promise<string> {
    const userPublicKey = this.provider.wallet.publicKey;
    const poolAccount = await this.program.account.pool.fetch(pool) as any;
    const accounts = await this.buildPoolAccounts(pool, poolAccount, userPublicKey);

    const ix = await this.program.methods
      .removeLiquidity(new anchor.BN(lpAmount), new anchor.BN(minA), new anchor.BN(minB))
      .accounts({ user: userPublicKey, ...accounts } as any)
      .remainingAccounts(await this.buildPoolRemainingAccounts(pool, poolAccount.mintA, poolAccount.mintB, userPublicKey))
      .instruction();

    const tx = new Transaction().add(ix);
    return this.signAndSendWithRetry(tx);
  }

  async swap(
    pool: PublicKey,
    tokenIn: PublicKey,
    tokenOut: PublicKey,
    amountIn: number,
    minAmountOut: number
  ): Promise<string> {
    const userPublicKey = this.provider.wallet.publicKey;
    const validation = await this.validateSwapPossibility(pool, tokenIn, tokenOut, amountIn, userPublicKey);
    if (!validation.valid) throw new Error(validation.error || 'Swap validation failed');

    const poolAccount = await this.program.account.pool.fetch(pool) as any;
    const aToB = tokenIn.equals(poolAccount.mintA);

    const allAccounts = await this.buildPoolAccounts(pool, poolAccount, userPublicKey);
    const {
      tokenProgramA,
      tokenProgramB,
      pool: poolAddress,
      poolAuthority,
      mintA,
      mintB,
      vaultA,
      vaultB,
      userTokenA,
      userTokenB,
      tokenMint,
      sellLedger,
      associatedTokenProgram,
      systemProgram,
    } = allAccounts;
    const ix = await this.program.methods
      .swap(new anchor.BN(amountIn), new anchor.BN(minAmountOut), aToB)
      .accounts({
        user: userPublicKey,
        tokenProgramA,
        tokenProgramB,
        pool: poolAddress,
        poolAuthority,
        mintA,
        mintB,
        vaultA,
        vaultB,
        userTokenA,
        userTokenB,
        tokenMint,
        sellLedger,
        associatedTokenProgram,
        systemProgram,
      } as any)
      .remainingAccounts(await this.buildPoolRemainingAccounts(pool, poolAccount.mintA, poolAccount.mintB, userPublicKey))
      .instruction();

    // Native SOL input is wrapped in the same transaction, so one signature covers both
    // and a failed swap leaves no SOL stranded as wSOL.
    const wrapInstructions = tokenIn.equals(NATIVE_MINT)
      ? (await this.buildWrapSolInstructions(amountIn)).instructions
      : [];

    const tx = new Transaction().add(...wrapInstructions, ix);
    return this.signAndSendWithRetry(tx);
  }

  async withdrawProtocolFees(pool: PublicKey, amountA: number, amountB: number): Promise<string> {
    const adminPublicKey = this.provider.wallet.publicKey;
    const poolAccount = await this.program.account.pool.fetch(pool) as any;
    const tokenProgramA = await this.getTokenProgramId(poolAccount.mintA);
    const tokenProgramB = await this.getTokenProgramId(poolAccount.mintB);
    const adminTokenA = await this.ensureAssociatedTokenAccount(poolAccount.mintA, adminPublicKey);
    const adminTokenB = await this.ensureAssociatedTokenAccount(poolAccount.mintB, adminPublicKey);

    const ix = await this.program.methods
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
      .remainingAccounts(await this.buildPoolRemainingAccounts(pool, poolAccount.mintA, poolAccount.mintB, adminPublicKey))
      .instruction();

    const tx = new Transaction().add(ix);
    return this.signAndSendWithRetry(tx);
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
        } catch (e) { /* pool doesn't exist */ }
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
      if (!accountInfo) return 0;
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

  async getAllTokens(): Promise<any[]> {
    const accounts = await this.program.account.tokenInfo.all();
    return accounts.map(({ publicKey, account }: any) => ({
      mint: account.mint.toString(),
      name: account.name,
      symbol: account.symbol,
      decimals: account.decimals,
      creator: account.creator.toString(),
      metadataAddress: publicKey.toString(),
      network: 'devnet',
    }));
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
    if (accountInfo) return ata;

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

  async getMaxSellAmount(mint: PublicKey, owner: PublicKey): Promise<bigint> {
    const tokenProgram = await this.getTokenProgramId(mint);
    const tokenAccount = getAssociatedTokenAddressSync(mint, owner, false, tokenProgram, ASSOCIATED_TOKEN_PROGRAM_ID);
    const tokenAccountInfo = await this.connection.getAccountInfo(tokenAccount);
    const balance = tokenAccountInfo
      ? BigInt((await getAccount(this.connection, tokenAccount, 'confirmed', tokenProgram)).amount.toString())
      : BigInt(0);
    const ledger = await this.program.account.sellLedger.fetchNullable(getSellLedgerAddress(mint, owner)) as any;
    const currentSlot = await this.connection.getSlot('confirmed');
    const currentTime = await this.connection.getBlockTime(currentSlot);
    const currentHour = Math.floor((currentTime ?? Date.now() / 1000) / 3600);
    let soldInWindow = BigInt(0);

    if (ledger) {
      ledger.hours.forEach((hour: any, index: number) => {
        if (Number(hour.toString()) > currentHour - 24) {
          soldInWindow += BigInt(ledger.sold[index].toString());
        }
      });
    }

    const holdings = balance + soldInWindow;
    const allowance = holdings / BigInt(10) - soldInWindow;
    return allowance > BigInt(0) ? allowance : BigInt(0);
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
      if (!isAtoB && !tokenIn.equals(poolAccount.mintB)) return { valid: false, error: 'Input token is not part of this pool' };
      if (!tokenOut.equals(isAtoB ? poolAccount.mintB : poolAccount.mintA)) return { valid: false, error: 'Output token is not part of this pool' };

      const reserveIn = isAtoB ? poolAccount.reserveA : poolAccount.reserveB;
      const reserveOut = isAtoB ? poolAccount.reserveB : poolAccount.reserveA;
      if (reserveIn.isZero() || reserveOut.isZero()) return { valid: false, error: 'Pool has no liquidity' };

      // SOL input is wrapped by swap() itself, so the spendable balance is native lamports.
      const userBalance = tokenIn.equals(NATIVE_MINT)
        ? await this.connection.getBalance(userPublicKey, 'confirmed')
        : await this.getTokenBalance(tokenIn, userPublicKey);
      if (userBalance < amountIn) return { valid: false, error: `Insufficient balance. Have: ${userBalance}, Need: ${amountIn}` };

      if (!tokenIn.equals(NATIVE_MINT)) {
        const maxSell = await this.getMaxSellAmount(tokenIn, userPublicKey);
        if (BigInt(amountIn) > maxSell) {
          const mintAccount = await getMint(this.connection, tokenIn, 'confirmed', await this.getTokenProgramId(tokenIn));
          const maxSellDisplay = Number(maxSell) / Math.pow(10, mintAccount.decimals);
          return {
            valid: false,
            error: `Sell limit exceeded. Maximum available in the current 24-hour window: ${maxSellDisplay.toLocaleString(undefined, { maximumFractionDigits: mintAccount.decimals })}`,
          };
        }
      }

      return { valid: true };
    } catch (e: any) {
      return { valid: false, error: e.message || 'Failed to validate swap' };
    }
  }

  async validateTokenExists(mint: PublicKey): Promise<{ exists: boolean; error?: string }> {
    try {
      const accountInfo = await this.connection.getAccountInfo(mint);
      if (!accountInfo) return { exists: false, error: 'Token mint does not exist' };
      if (!accountInfo.owner.equals(TOKEN_PROGRAM_ID) && !accountInfo.owner.equals(TOKEN_2022_PROGRAM_ID)) {
        return { exists: false, error: 'Address is not owned by an SPL token program' };
      }
      await getMint(this.connection, mint, 'confirmed', accountInfo.owner);
      return { exists: true };
    } catch (e: any) {
      return { exists: false, error: e.message || 'Failed to validate token mint' };
    }
  }

  async poolExists(tokenA: PublicKey, tokenB: PublicKey): Promise<boolean> {
    try {
      const poolAccount = await this.program.account.pool.fetch(this.getPoolAddress(tokenA, tokenB));
      return !!poolAccount;
    } catch (e) { return false; }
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
      if (balanceA < amountA) return { valid: false, error: `Insufficient tokenA balance. Have: ${balanceA}, Need: ${amountA}` };
      const balanceB = await this.getTokenBalance(tokenB, userPublicKey);
      if (balanceB < amountB) return { valid: false, error: `Insufficient tokenB balance. Have: ${balanceB}, Need: ${amountB}` };
      return { valid: true };
    } catch (e: any) {
      return { valid: false, error: e.message || 'Failed to validate liquidity addition' };
    }
  }
}
