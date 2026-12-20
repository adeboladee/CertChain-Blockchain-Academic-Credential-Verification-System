# Browser connection sources and CSP

The app's `connect-src` policy is maintained in
`frontend/src/lib/securityHeaders.ts`; its exact allowlist is guarded by
`frontend/tests/security-headers.test.ts`. Keep the list explicit and update
the test and this table together when an integration changes.

| Consumer                        | Network or wallet                           | Required `connect-src` source                                                 |
| ------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------- |
| Application                     | Same-origin API routes                      | `'self'`                                                                      |
| Supabase Auth and database      | Configured Supabase project                 | `*.supabase.co`                                                               |
| Stellar Horizon and Soroban RPC | Testnet                                     | `https://horizon-testnet.stellar.org`, `https://soroban-testnet.stellar.org`  |
| Stellar Horizon and Soroban RPC | Mainnet                                     | `https://horizon.stellar.org`, `https://mainnet.sorobanrpc.com`               |
| IPFS reads and pinning          | Pinata and public gateway                   | `https://gateway.pinata.cloud`, `https://api.pinata.cloud`, `https://ipfs.io` |
| Mobile wallet sessions          | WalletConnect relay                         | `wss://relay.walletconnect.org`                                               |
| Mobile wallet sessions          | WalletConnect domain verification           | `https://verify.walletconnect.org`                                            |
| Mobile wallet sessions          | Reown AppKit telemetry (enabled by default) | `https://pulse.walletconnect.org`                                             |
| Mobile wallet sessions          | Reown AppKit blockchain RPC                 | `https://rpc.walletconnect.org`                                               |

Freighter, xBull, Albedo, Rabet, Lobstr, Hana, HOT Wallet, Klever, OneKey, and
Bitget use their wallet provider/extension rather than an app-owned remote
connection endpoint. They still rely on the selected network's Horizon and
Soroban RPC sources above. WalletConnect uses the relay over secure WebSocket;
it uses the verification service for peer metadata, and the AppKit package
uses its telemetry and blockchain RPC origins. These are exact hosts, not
wildcard wallet-provider domains. Do not add a source unless the corresponding
integration uses it.

`NEXT_PUBLIC_HORIZON_URL` and `NEXT_PUBLIC_SOROBAN_RPC_URL` can be overridden
for custom deployments. If a custom endpoint is used, add only that endpoint's
origin to `connect-src` and update the allowlist test and this document.
