import { getExplorerTxUrl } from '@/lib/stellar';

/**
 * Canonical transaction URL for a credential on the configured Stellar network.
 * Centralising this prevents components from hardcoding a testnet URL.
 */
export function credentialTxExplorerUrl(txHash: string): string {
  return getExplorerTxUrl(txHash);
}
