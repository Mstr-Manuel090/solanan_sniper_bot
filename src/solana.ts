import {
  Connection,
  PublicKey,
  LAMPORTS_PER_SOL,
} from "@solana/web3.js";

const rpcUrl = process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const connection = new Connection(rpcUrl, "confirmed");

export async function verifyTransaction(
  signature: string,
  expectedAmountSol: number,
  expectedToAddress: string,
): Promise<{ verified: boolean; message: string }> {
  try {
    const tx = await connection.getTransaction(signature, {
      commitment: "confirmed",
      maxSupportedTransactionVersion: 0,
    });

    if (!tx) {
      return { verified: false, message: "Transaction not found on-chain. Check the signature or wait for confirmation." };
    }

    const toPubkey = new PublicKey(expectedToAddress);

    const postBalances = tx.meta?.postBalances || [];
    const preBalances = tx.meta?.preBalances || [];
    const accountKeys = tx.transaction.message.getAccountKeys().staticAccountKeys || [];

    let transferredAmount = 0;
    let foundRecipient = false;

    for (let i = 0; i < accountKeys.length; i++) {
      if (accountKeys[i].equals(toPubkey)) {
        foundRecipient = true;
        transferredAmount = (postBalances[i] - preBalances[i]) / LAMPORTS_PER_SOL;
        break;
      }
    }

    if (!foundRecipient) {
      return { verified: false, message: "Deposit address not found in this transaction." };
    }

    if (transferredAmount < expectedAmountSol * 0.99) {
      return {
        verified: false,
        message: `Amount mismatch. Expected ~${expectedAmountSol} SOL, found ${transferredAmount.toFixed(4)} SOL.`,
      };
    }

    return { verified: true, message: `✅ Transaction verified! ${transferredAmount.toFixed(4)} SOL received.` };
  } catch (err) {
    return { verified: false, message: `Error verifying transaction: ${err instanceof Error ? err.message : "Unknown error"}` };
  }
}

export async function getAddressBalance(address: string): Promise<number> {
  try {
    const pubkey = new PublicKey(address);
    const balance = await connection.getBalance(pubkey);
    return balance / LAMPORTS_PER_SOL;
  } catch {
    return 0;
  }
}

export { connection };
