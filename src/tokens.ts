export interface TrackedToken {
  key: string;
  symbol: string;
  name: string;
  mint: string;
}

export const SOL_MINT = "So11111111111111111111111111111111111111112";

export const TRACKED_TOKENS: Record<string, TrackedToken> = {
  BONK: {
    key: "BONK",
    symbol: "BONK",
    name: "Bonk",
    mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  },
  WIF: {
    key: "WIF",
    symbol: "WIF",
    name: "dogwifhat",
    mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm",
  },
  MYRO: {
    key: "MYRO",
    symbol: "MYRO",
    name: "Myro",
    mint: "HhJpBhRRn4g56VsyLuT8DL5Bv31HkXqsrahTTUCZeZg4",
  },
  SILLY: {
    key: "SILLY",
    symbol: "SILLY",
    name: "Silly Dragon",
    mint: "7EYnhQoR9YM3N7UoaKRoA44Uy8JeaZV3qyouov87awMs",
  },
  SAMO: {
    key: "SAMO",
    symbol: "SAMO",
    name: "Samoyed Coin",
    mint: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
  },
  POPCAT: {
    key: "POPCAT",
    symbol: "POPCAT",
    name: "Popcat",
    mint: "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
  },
  TRUMP: {
    key: "TRUMP",
    symbol: "TRUMP",
    name: "OFFICIAL TRUMP",
    mint: "6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN",
  },
};

export const TRACKED_TOKEN_KEYS = Object.keys(TRACKED_TOKENS);

export function normalizeTokenKey(value: string): string {
  return value.trim().toUpperCase().replace(/^\$/, "");
}

export function getTrackedToken(value: string): TrackedToken | undefined {
  const trimmed = value.trim();
  const key = normalizeTokenKey(trimmed);
  if (TRACKED_TOKENS[key]) return TRACKED_TOKENS[key];
  return Object.values(TRACKED_TOKENS).find(token => token.mint === trimmed);
}
