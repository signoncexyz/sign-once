// Generated from config/tokens.json (symbol() and decimals() read on Robinhood Chain mainnet at block 129684031, 2026-12-04T08:31:13.780Z).
export interface TokenInfo { symbol: string; name: string; address: string; decimals: number; kind: "eth" | "stable" | "stock" }
export const TOKENS: TokenInfo[] = [
  { symbol: "WETH", name: "Wrapped Ether", address: "0x0bd7d308f8e1639fab988df18a8011f41eacad73", decimals: 18, kind: "eth" },
  { symbol: "USDG", name: "Global Dollar", address: "0x5fc5360d0400a0fd4f2af552add042d716f1d168", decimals: 6, kind: "stable" },
  { symbol: "TSLA", name: "Tesla", address: "0x322f0929c4625ed5bad873c95208d54e1c003b2d", decimals: 18, kind: "stock" },
  { symbol: "NVDA", name: "NVIDIA", address: "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec", decimals: 18, kind: "stock" },
  { symbol: "AAPL", name: "Apple", address: "0xaf3d76f1834a1d425780943c99ea8a608f8a93f9", decimals: 18, kind: "stock" },
  { symbol: "GOOGL", name: "Alphabet", address: "0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3", decimals: 18, kind: "stock" },
  { symbol: "AMZN", name: "Amazon", address: "0x12f190a9f9d7d37a250758b26824b97ce941bf54", decimals: 18, kind: "stock" },
  { symbol: "META", name: "Meta", address: "0xc0d6457c16cc70d6790dd43521c899c87ce02f35", decimals: 18, kind: "stock" },
  { symbol: "MSFT", name: "Microsoft", address: "0xe93237c50d904957cf27e7b1133b510c669c2e74", decimals: 18, kind: "stock" },
  { symbol: "AMD", name: "AMD", address: "0x86923f96303d656e4aa86d9d42d1e57ad2023fdc", decimals: 18, kind: "stock" },
  { symbol: "COIN", name: "Coinbase", address: "0x6330d8c3178a418788df01a47479c0ce7ccf450b", decimals: 18, kind: "stock" },
  { symbol: "MSTR", name: "Strategy", address: "0xec262a75e413fafd0df80480274532c79d42da09", decimals: 18, kind: "stock" },
  { symbol: "PLTR", name: "Palantir", address: "0x894e1ec2d74ffe5aef8dc8a9e84686accb964f2a", decimals: 18, kind: "stock" },
  { symbol: "SPY", name: "S&P 500 ETF", address: "0x117cc2133c37b721f49de2a7a74833232b3b4c0c", decimals: 18, kind: "stock" },
];
export const tokenByAddress = (a: string): TokenInfo | undefined => TOKENS.find((t) => t.address === a.toLowerCase());
export const tokenBySymbol = (s: string): TokenInfo | undefined => TOKENS.find((t) => t.symbol.toLowerCase() === s.toLowerCase());
