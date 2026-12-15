// Usage: node scripts/attach-metadata.js <MINT> "<NAME>" "<SYMBOL>" "ipfs://<CID>"
// Example: node scripts/attach-metadata.js BCtF2PSbBypue8nRg2L9EEFGRYxUza3gGbh85y8UjRCA "MAX PROTOCOL" "MAX" "ipfs://Qm..."

import {
  createV1,
  mplTokenMetadata,
  TokenStandard,
} from "@metaplex-foundation/mpl-token-metadata";
import {
  publicKey,
  percentAmount,
  signerIdentity,
  createSignerFromKeypair,
} from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { readFileSync } from "fs";

const [, , mintArg, nameArg, symbolArg, uriArg] = process.argv;

if (!mintArg || !nameArg || !symbolArg || !uriArg) {
  console.error('Usage: node scripts/attach-metadata.js <MINT> "<NAME>" "<SYMBOL>" "ipfs://<CID>"');
  process.exit(1);
}

// Load wallet keypair (must be the mint authority or update authority of the mint)
// Path can be overridden via WALLET_KEYPAIR env var.
const walletPath = process.env.WALLET_KEYPAIR || "./keypair.json";
const wallet = JSON.parse(readFileSync(walletPath, "utf-8"));
const secretKey = Uint8Array.isArray ? wallet : new Uint8Array(wallet);

const rpc = process.env.SOLANA_RPC || "https://api.devnet.solana.com";
const umi = createUmi(rpc).use(mplTokenMetadata());

const keypair = umi.eddsa.createKeypairFromSecretKey(secretKey);
const signer = createSignerFromKeypair(umi, keypair);
umi.use(signerIdentity(signer));

const mint = publicKey(mintArg);
const metadataUri = uriArg.startsWith("ipfs://") ? uriArg : `ipfs://${uriArg}`;

console.log(`Attaching metadata to ${mint.toBase58()}...`);
console.log(`  Name:   ${nameArg}`);
console.log(`  Symbol: ${symbolArg}`);
console.log(`  URI:    ${metadataUri}`);
console.log(`  RPC:    ${rpc}`);

try {
  const tx = await createV1(umi, {
    mint,
    authority: umi.identity,
    payer: umi.identity,
    updateAuthority: umi.identity,
    name: nameArg,
    symbol: symbolArg,
    uri: metadataUri,
    sellerFeeBasisPoints: percentAmount(0),
    tokenStandard: TokenStandard.Fungible,
  }).sendAndConfirm(umi);

  const sig = Buffer.from(tx.signature).toString("base64");
  console.log("✓ Metadata attached");
  console.log("Transaction signature:", sig);
  console.log("Explorer:", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);
  console.log("Token:", `https://explorer.solana.com/address/${mint.toBase58()}?cluster=devnet`);
} catch (e) {
  console.error("✗ Failed to attach metadata:", e);
  process.exit(1);
}
