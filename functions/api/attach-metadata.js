// functions/api/attach-metadata.js
// Builds an unsigned Metaplex createV1 transaction for an existing mint.
// The browser wallet signs it, so the user's wallet stays the mint authority.

import {
  createV1,
  mplTokenMetadata,
  TokenStandard,
} from "@metaplex-foundation/mpl-token-metadata";
import {
  publicKey,
  percentAmount,
  signerIdentity,
  createNoopSigner,
} from "@metaplex-foundation/umi";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";

const DEFAULT_RPC_BY_NETWORK = {
  devnet: "https://devnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2",
  mainnet: "https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2",
  "mainnet-beta": "https://mainnet.helius-rpc.com/?api-key=5b23be01-d173-442f-b05a-f923a192e8b2",
};

function resolveRpc(network, env) {
  if (network === "mainnet" || network === "mainnet-beta") {
    return env?.SOLANA_MAINNET_RPC_URL || DEFAULT_RPC_BY_NETWORK["mainnet-beta"];
  }
  return env?.SOLANA_DEVNET_RPC_URL || DEFAULT_RPC_BY_NETWORK.devnet;
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const { mint, name, symbol, uri, authority, network } = body;

    if (!mint || !name || !symbol || !uri || !authority) {
      return json({ error: "Missing required fields: mint, name, symbol, uri, authority" }, 400);
    }

    const rpc = resolveRpc(network || "devnet", env);
    const umi = createUmi(rpc).use(mplTokenMetadata());

    const authorityPk = publicKey(authority);
    const authoritySigner = createNoopSigner(authorityPk);
    umi.use(signerIdentity(authoritySigner));

    const tx = await createV1(umi, {
      mint: publicKey(mint),
      authority: authoritySigner,
      payer: authoritySigner,
      updateAuthority: authoritySigner,
      name,
      symbol,
      uri,
      sellerFeeBasisPoints: percentAmount(0),
      tokenStandard: TokenStandard.Fungible,
    }).buildAndSign(umi);

    const serialized = umi.transactions.serialize(tx);
    const base64 = btoa(String.fromCharCode(...serialized));

    return json({ transaction: base64 });
  } catch (e) {
    console.error("attach-metadata error:", e);
    return json({ error: e?.message || String(e) }, 500);
  }
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
