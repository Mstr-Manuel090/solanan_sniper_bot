import Database from "better-sqlite3";
import path from "path";
import crypto from "crypto";

  const db = new Database(path.join(__dirname, "..", "bot.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      userId INTEGER PRIMARY KEY,
      balance REAL DEFAULT 1.0,
      pnl REAL DEFAULT 0.0,
      solanaPublicKey TEXT DEFAULT '',
      referredBy TEXT,
      referralCount INTEGER DEFAULT 0,
      premiumTier INTEGER DEFAULT 0,
      hasDeposited INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS positions (
      id TEXT PRIMARY KEY,
      userId INTEGER,
      token TEXT,
      tokenSymbol TEXT,
      amount REAL,
      entryPrice REAL,
      currentPrice REAL,
      openedAt INTEGER
    );

    CREATE TABLE IF NOT EXISTS trade_history (
      id TEXT PRIMARY KEY,
      userId INTEGER,
      token TEXT,
      tokenSymbol TEXT,
      type TEXT,
      amount REAL,
      price REAL,
      pnl REAL,
      timestamp INTEGER
    );

    CREATE TABLE IF NOT EXISTS pending_deposits (
      id TEXT PRIMARY KEY,
      userId INTEGER,
      username TEXT,
      amount REAL,
      txHash TEXT
    );

    CREATE TABLE IF NOT EXISTS pending_withdrawals (
      id TEXT PRIMARY KEY,
      userId INTEGER,
      username TEXT,
      amount REAL,
      address TEXT,
      timestamp INTEGER
    );

    CREATE TABLE IF NOT EXISTS watched_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER,
      symbol TEXT,
      address TEXT,
      addedAt INTEGER
    );

    CREATE TABLE IF NOT EXISTS price_alerts (
      id TEXT PRIMARY KEY,
      userId INTEGER,
      token TEXT,
      targetPrice REAL,
      direction TEXT,
      triggered INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS referrals (
      code TEXT PRIMARY KEY,
      userId INTEGER,
      count INTEGER DEFAULT 0,
      earnings REAL DEFAULT 0.0
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      userId INTEGER PRIMARY KEY,
      plan TEXT,
      amount REAL,
      status TEXT DEFAULT 'pending',
      awaitingScreenshot INTEGER DEFAULT 0,
      sniperKey TEXT,
      createdAt INTEGER,
      expiresAt INTEGER
    );

    CREATE TABLE IF NOT EXISTS premium_subscriptions (
      userId INTEGER PRIMARY KEY,
      tier INTEGER NOT NULL,
      expiresAt INTEGER NOT NULL,
      status TEXT DEFAULT 'active'
    );

    CREATE TABLE IF NOT EXISTS ai_strategies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      token TEXT NOT NULL,
      buyTriggerPct REAL NOT NULL,
      takeProfitPct REAL NOT NULL,
      stopLossPct REAL DEFAULT 0,
      maxTradeAmount REAL NOT NULL,
      enabled INTEGER DEFAULT 1,
      mode TEXT DEFAULT 'dip',
      cooldownMinutes INTEGER DEFAULT 60,
      createdAt INTEGER
    );

    CREATE TABLE IF NOT EXISTS ai_positions (
      id TEXT PRIMARY KEY,
      userId INTEGER NOT NULL,
      strategyId INTEGER NOT NULL,
      token TEXT NOT NULL,
      amount REAL NOT NULL,
      entryPrice REAL NOT NULL,
      currentPrice REAL NOT NULL,
      openedAt INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_trade_history (
      id TEXT PRIMARY KEY,
      userId INTEGER NOT NULL,
      strategyId INTEGER NOT NULL,
      token TEXT NOT NULL,
      type TEXT NOT NULL,
      amount REAL NOT NULL,
      entryPrice REAL NOT NULL,
      exitPrice REAL DEFAULT 0,
      pnl REAL DEFAULT 0,
      timestamp INTEGER NOT NULL
    );
  `);

  try {
    db.exec("ALTER TABLE users ADD COLUMN premiumTier INTEGER DEFAULT 0");
  } catch {
    // Column already exists — safe to ignore
  }
  try {
    db.exec("ALTER TABLE users ADD COLUMN hasDeposited INTEGER DEFAULT 0");
  } catch {
    // Column already exists — safe to ignore
  }
  try {
    db.exec("ALTER TABLE users ADD COLUMN aiEngineEnabled INTEGER DEFAULT 0");
  } catch {
    // Column already exists — safe to ignore
  }
  try {
    db.exec("ALTER TABLE users ADD COLUMN depositCount INTEGER DEFAULT 0");
  } catch {
    // Column already exists — safe to ignore
  }
  try {
    db.exec("ALTER TABLE users ADD COLUMN aiEngineEnabled INTEGER DEFAULT 0");
  } catch {
    // Column already exists — safe to ignore
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS solcard_submissions (
      id TEXT PRIMARY KEY,
      userId INTEGER NOT NULL,
      cardTypeId INTEGER,
      code TEXT,
      photoFileId TEXT,
      status TEXT DEFAULT 'pending',
      approvedAmount REAL,
      adminId INTEGER,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS gift_card_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      emoji TEXT NOT NULL DEFAULT '🎁',
      active INTEGER DEFAULT 1
    );
  `);

  const existingTypes = db.prepare("SELECT COUNT(*) as count FROM gift_card_types").get() as { count: number };
  if (existingTypes.count === 0) {
    const seed = db.prepare(
      "INSERT INTO gift_card_types (id, name, emoji, active) VALUES (?, ?, ?, ?)"
    );
    const brands: [number, string, string][] = [
      [1, "iTunes/Apple", "🎵"],
      [2, "Amazon", "📦"],
      [3, "Steam", "🎮"],
      [4, "Google Play", "▶️"],
      [5, "Walmart", "🏪"],
      [6, "Visa/Mastercard", "🎁"],
      [7, "Best Buy", "🟦"],
      [8, "eBay", "🧾"],
      [9, "Xbox", "🎮"],
      [10, "PlayStation", "🎮"],
      [11, "Vanilla Gift Card", "💳"],
      [12, "Starbucks", "☕"],
    ];
    for (const [id, name, emoji] of brands) {
      seed.run(id, name, emoji, 1);
    }
  }

  try {
    db.exec("ALTER TABLE solcard_submissions ADD COLUMN cardTypeId INTEGER");
  } catch {
    // Column already exists
  }

  // --- KYC & Passkey columns ---
  const kycColumns: [string, string][] = [
    ["passKeyHash", "TEXT DEFAULT ''"],
    ["passKeySalt", "TEXT DEFAULT ''"],
    ["lastPasskeyEntry", "TEXT DEFAULT ''"],
    ["kycStatus", "TEXT DEFAULT 'none'"],
    ["kycFullName", "TEXT DEFAULT ''"],
    ["kycDateOfBirth", "TEXT DEFAULT ''"],
    ["kycAddress", "TEXT DEFAULT ''"],
    ["kycEmail", "TEXT DEFAULT ''"],
    ["kycSelfieFileId", "TEXT DEFAULT ''"],
    ["kycSubmittedAt", "TEXT DEFAULT ''"],
    ["kycReviewedAt", "TEXT DEFAULT ''"],
    ["kycReviewNotes", "TEXT DEFAULT ''"],
  ];
  for (const [col, def] of kycColumns) {
    try {
      db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def}`);
    } catch {
      // Column already exists
    }
  }

  // --- Persistent session/conversation storage ---
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

function ensureUser(userId: number): void {
  db.prepare(
    "INSERT OR IGNORE INTO users (userId, balance, pnl) VALUES (?, 1.0, 0.0)"
  ).run(userId);
}

export function getBalance(userId: number): number {
  ensureUser(userId);
  const row = db.prepare("SELECT balance FROM users WHERE userId = ?").get(userId) as { balance: number };
  return row.balance;
}

export function setBalance(userId: number, balance: number): void {
  ensureUser(userId);
  db.prepare("UPDATE users SET balance = ? WHERE userId = ?").run(balance, userId);
}

export function getPnl(userId: number): number {
  ensureUser(userId);
  const row = db.prepare("SELECT pnl FROM users WHERE userId = ?").get(userId) as { pnl: number };
  return row.pnl;
}

export function setPnl(userId: number, pnl: number): void {
  ensureUser(userId);
  db.prepare("UPDATE users SET pnl = ? WHERE userId = ?").run(pnl, userId);
}

export function adjustBalance(userId: number, delta: number): number {
  ensureUser(userId);
  db.prepare("UPDATE users SET balance = balance + ? WHERE userId = ?").run(delta, userId);
  return getBalance(userId);
}

export function getUserProfile(userId: number): { solanaPublicKey: string; referredBy: string | null; referralCount: number } {
  ensureUser(userId);
  const row = db.prepare("SELECT solanaPublicKey, referredBy, referralCount FROM users WHERE userId = ?").get(userId) as any;
  return {
    solanaPublicKey: row.solanaPublicKey || "",
    referredBy: row.referredBy || null,
    referralCount: row.referralCount || 0,
  };
}

export function setUserProfile(userId: number, profile: { solanaPublicKey?: string; referredBy?: string | null; referralCount?: number }): void {
  ensureUser(userId);
  const existing = getUserProfile(userId);
  db.prepare(
    "UPDATE users SET solanaPublicKey = ?, referredBy = ?, referralCount = ? WHERE userId = ?"
  ).run(
    profile.solanaPublicKey ?? existing.solanaPublicKey,
    profile.referredBy ?? existing.referredBy,
    profile.referralCount ?? existing.referralCount,
    userId,
  );
}

export function getPremiumTier(userId: number): number {
  ensureUser(userId);
  const row = db.prepare("SELECT premiumTier FROM users WHERE userId = ?").get(userId) as { premiumTier: number } | undefined;
  return row?.premiumTier ?? 0;
}

export function setPremiumTier(userId: number, tier: number): void {
  ensureUser(userId);
  db.prepare("UPDATE users SET premiumTier = ? WHERE userId = ?").run(tier, userId);
}

export function getAllUserIds(): number[] {
  const rows = db.prepare("SELECT userId FROM users").all() as { userId: number }[];
  return rows.map(r => r.userId);
}

export function getUserCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number };
  return row.count;
}

export function getPositions(userId?: number): Position[] {
  if (userId !== undefined) {
    return db.prepare("SELECT * FROM positions WHERE userId = ?").all(userId) as Position[];
  }
  return db.prepare("SELECT * FROM positions").all() as Position[];
}

export function addPosition(pos: Position): void {
  db.prepare(
    "INSERT INTO positions (id, userId, token, tokenSymbol, amount, entryPrice, currentPrice, openedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(pos.id, pos.userId, pos.token, pos.tokenSymbol, pos.amount, pos.entryPrice, pos.currentPrice, pos.openedAt);
}

export function removePosition(id: string): void {
  db.prepare("DELETE FROM positions WHERE id = ?").run(id);
}

export function getActivePositionCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM positions").get() as { count: number };
  return row.count;
}

export function addTradeRecord(record: TradeRecord): void {
  db.prepare(
    "INSERT INTO trade_history (id, userId, token, tokenSymbol, type, amount, price, pnl, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(record.id, record.userId, record.token, record.tokenSymbol, record.type, record.amount, record.price, record.pnl, record.timestamp);
}

export function getTradeHistory(userId?: number): TradeRecord[] {
  if (userId !== undefined) {
    return db.prepare("SELECT * FROM trade_history WHERE userId = ? ORDER BY timestamp DESC").all(userId) as TradeRecord[];
  }
  return db.prepare("SELECT * FROM trade_history ORDER BY timestamp DESC").all() as TradeRecord[];
}

export function getTotalTradeCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM trade_history").get() as { count: number };
  return row.count;
}

export function addPendingDeposit(id: string, deposit: PendingDeposit): void {
  db.prepare(
    "INSERT INTO pending_deposits (id, userId, username, amount, txHash) VALUES (?, ?, ?, ?, ?)"
  ).run(id, deposit.userId, deposit.username, deposit.amount, deposit.txHash);
}

export function getPendingDeposit(id: string): PendingDeposit | undefined {
  return db.prepare("SELECT * FROM pending_deposits WHERE id = ?").get(id) as PendingDeposit | undefined;
}

export function removePendingDeposit(id: string): void {
  db.prepare("DELETE FROM pending_deposits WHERE id = ?").run(id);
}

export function getAllPendingDeposits(): Record<string, PendingDeposit> {
  const rows = db.prepare("SELECT * FROM pending_deposits").all() as (PendingDeposit & { id: string })[];
  const result: Record<string, PendingDeposit> = {};
  for (const r of rows) {
    result[r.id] = { userId: r.userId, username: r.username, amount: r.amount, txHash: r.txHash };
  }
  return result;
}

export function getPendingDepositCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM pending_deposits").get() as { count: number };
  return row.count;
}

export function addPendingWithdrawal(id: string, wd: PendingWithdrawal): void {
  db.prepare(
    "INSERT INTO pending_withdrawals (id, userId, username, amount, address, timestamp) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(id, wd.userId, wd.username, wd.amount, wd.address, wd.timestamp);
}

export function getPendingWithdrawal(id: string): PendingWithdrawal | undefined {
  return db.prepare("SELECT * FROM pending_withdrawals WHERE id = ?").get(id) as PendingWithdrawal | undefined;
}

export function removePendingWithdrawal(id: string): void {
  db.prepare("DELETE FROM pending_withdrawals WHERE id = ?").run(id);
}

export function getPendingWithdrawalCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM pending_withdrawals").get() as { count: number };
  return row.count;
}

export function addWatchedToken(wt: WatchedToken): void {
  db.prepare(
    "INSERT INTO watched_tokens (userId, symbol, address, addedAt) VALUES (?, ?, ?, ?)"
  ).run(wt.userId, wt.symbol, wt.address, wt.addedAt);
}

export function getWatchedTokens(userId?: number): WatchedToken[] {
  if (userId !== undefined) {
    return db.prepare("SELECT * FROM watched_tokens WHERE userId = ?").all(userId) as WatchedToken[];
  }
  return db.prepare("SELECT * FROM watched_tokens").all() as WatchedToken[];
}

export function getWatchedTokenCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM watched_tokens").get() as { count: number };
  return row.count;
}

export function addPriceAlert(alert: PriceAlert): void {
  db.prepare(
    "INSERT INTO price_alerts (id, userId, token, targetPrice, direction, triggered) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(alert.id, alert.userId, alert.token, alert.targetPrice, alert.direction, alert.triggered ? 1 : 0);
}

export function getPriceAlerts(userId?: number): PriceAlert[] {
  if (userId !== undefined) {
    return db.prepare("SELECT * FROM price_alerts WHERE userId = ?").all(userId) as PriceAlert[];
  }
  return db.prepare("SELECT * FROM price_alerts").all() as PriceAlert[];
}

export function getPriceAlertCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM price_alerts").get() as { count: number };
  return row.count;
}

export function setReferral(code: string, data: ReferralData): void {
  db.prepare(
    "INSERT OR REPLACE INTO referrals (code, userId, count, earnings) VALUES (?, ?, ?, ?)"
  ).run(code, data.userId, data.count, data.earnings);
}

export function getReferral(code: string): ReferralData | undefined {
  return db.prepare("SELECT * FROM referrals WHERE code = ?").get(code) as ReferralData | undefined;
}

export function createPendingSubscription(userId: number, plan: string, amount: number): void {
  db.prepare(
    "INSERT OR REPLACE INTO subscriptions (userId, plan, amount, status, createdAt) VALUES (?, ?, ?, 'pending', ?)"
  ).run(userId, plan, amount, Date.now());
}

export function approveSubscription(userId: number): void {
  db.prepare(
    "UPDATE subscriptions SET status = 'approved', awaitingScreenshot = 1 WHERE userId = ? AND status = 'pending'"
  ).run(userId);
}

export function isAwaitingScreenshot(userId: number): boolean {
  const row = db.prepare(
    "SELECT awaitingScreenshot FROM subscriptions WHERE userId = ? AND awaitingScreenshot = 1"
  ).get(userId) as { awaitingScreenshot: number } | undefined;
  return !!row;
}

export function generateAndSaveSniperKey(userId: number): string {
  const randomPart = Math.random().toString(16).substring(2, 10).toUpperCase();
  const key = `SNIPER-${userId}-${randomPart}`;
  db.prepare(
    "UPDATE subscriptions SET status = 'active', awaitingScreenshot = 0, sniperKey = ? WHERE userId = ?"
  ).run(key, userId);
  return key;
}

export function hasValidSniperKey(userId: number): boolean {
  const row = db.prepare(
    "SELECT sniperKey FROM subscriptions WHERE userId = ? AND status = 'active' AND sniperKey IS NOT NULL"
  ).get(userId) as { sniperKey: string } | undefined;
  return !!row;
}

export function getActiveSubscription(userId: number): { plan: string; sniperKey: string } | undefined {
  return db.prepare(
    "SELECT plan, sniperKey FROM subscriptions WHERE userId = ? AND status = 'active'"
  ).get(userId) as { plan: string; sniperKey: string } | undefined;
}

export function getSubscriptionStatus(userId: number): string {
  const row = db.prepare("SELECT status FROM subscriptions WHERE userId = ?").get(userId) as { status: string } | undefined;
  return row?.status || "none";
}

// --- New gates (deposit, trading setup, premium subscription) ---

export function setHasDeposited(userId: number): void {
  ensureUser(userId);
  db.prepare("UPDATE users SET hasDeposited = 1 WHERE userId = ?").run(userId);
}

export function hasUserDeposited(userId: number): boolean {
  ensureUser(userId);
  const row = db.prepare("SELECT hasDeposited FROM users WHERE userId = ?").get(userId) as { hasDeposited: number } | undefined;
  return row?.hasDeposited === 1;
}

export function setPremiumSubscription(userId: number, tier: number): void {
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
  db.prepare(
    "INSERT OR REPLACE INTO premium_subscriptions (userId, tier, expiresAt, status) VALUES (?, ?, ?, 'active')"
  ).run(userId, tier, expiresAt);
  setPremiumTier(userId, tier);
}

export function getEffectiveTier(userId: number): number {
  const tier = getPremiumTier(userId);
  if (tier === 0) return 0;
  const row = db.prepare(
    "SELECT expiresAt FROM premium_subscriptions WHERE userId = ? AND status = 'active'"
  ).get(userId) as { expiresAt: number } | undefined;
  if (!row || Date.now() > row.expiresAt) {
    setPremiumTier(userId, 0);
    db.prepare("UPDATE premium_subscriptions SET status = 'expired' WHERE userId = ?").run(userId);
    return 0;
  }
  return tier;
}

export function activateTradingSetup(userId: number, plan?: string): void {
  const durationMap: Record<string, number> = {
    "1 Week License": 7 * 24 * 60 * 60 * 1000,
    "2 Weeks License": 14 * 24 * 60 * 60 * 1000,
    "1 Month License": 30 * 24 * 60 * 60 * 1000,
  };
  const duration = (plan && durationMap[plan]) || 30 * 24 * 60 * 60 * 1000;
  const expiresAt = Date.now() + duration;
  const sniperKey = `SNIPER-${userId}-${Math.random().toString(16).substring(2, 10).toUpperCase()}`;
  db.prepare(
    "UPDATE subscriptions SET status = 'active', awaitingScreenshot = 0, sniperKey = ?, expiresAt = ? WHERE userId = ?"
  ).run(sniperKey, expiresAt, userId);
}

export function hasActiveTradingSetup(userId: number): boolean {
  const row = db.prepare(
    "SELECT expiresAt FROM subscriptions WHERE userId = ? AND status = 'active'"
  ).get(userId) as { expiresAt: number } | undefined;
  if (!row) return false;
  if (Date.now() > row.expiresAt) {
    db.prepare("UPDATE subscriptions SET status = 'expired' WHERE userId = ?").run(userId);
    return false;
  }
  return true;
}

export { db };

// --- AI Engine CRUD ---

export function getUserAiEngineEnabled(userId: number): boolean {
  ensureUser(userId);
  const row = db.prepare("SELECT aiEngineEnabled FROM users WHERE userId = ?").get(userId) as { aiEngineEnabled: number } | undefined;
  return row?.aiEngineEnabled === 1;
}

export function setUserAiEngineEnabled(userId: number, enabled: boolean): void {
  ensureUser(userId);
  db.prepare("UPDATE users SET aiEngineEnabled = ? WHERE userId = ?").run(enabled ? 1 : 0, userId);
}

export function addAiStrategy(strategy: Omit<AiStrategy, "id">): number {
  const result = db.prepare(
    "INSERT INTO ai_strategies (userId, token, buyTriggerPct, takeProfitPct, stopLossPct, maxTradeAmount, mode, cooldownMinutes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(strategy.userId, strategy.token, strategy.buyTriggerPct, strategy.takeProfitPct, strategy.stopLossPct, strategy.maxTradeAmount, strategy.mode, strategy.cooldownMinutes, strategy.createdAt);
  return result.lastInsertRowid as number;
}

export function getAiStrategies(userId: number): AiStrategy[] {
  return db.prepare("SELECT * FROM ai_strategies WHERE userId = ? ORDER BY createdAt DESC").all(userId) as AiStrategy[];
}

export function getAiStrategy(id: number): AiStrategy | undefined {
  return db.prepare("SELECT * FROM ai_strategies WHERE id = ?").get(id) as AiStrategy | undefined;
}

export function removeAiStrategy(id: number): void {
  db.prepare("DELETE FROM ai_strategies WHERE id = ?").run(id);
}

export function toggleAiStrategy(id: number): void {
  db.prepare("UPDATE ai_strategies SET enabled = CASE WHEN enabled = 1 THEN 0 ELSE 1 END WHERE id = ?").run(id);
}

export function getEnabledAiStrategies(): AiStrategy[] {
  return db.prepare("SELECT * FROM ai_strategies WHERE enabled = 1").all() as AiStrategy[];
}

export function addAiPosition(pos: AiPosition): void {
  db.prepare(
    "INSERT INTO ai_positions (id, userId, strategyId, token, amount, entryPrice, currentPrice, openedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(pos.id, pos.userId, pos.strategyId, pos.token, pos.amount, pos.entryPrice, pos.currentPrice, pos.openedAt);
}

export function getAiPositions(userId?: number): AiPosition[] {
  if (userId !== undefined) {
    return db.prepare("SELECT * FROM ai_positions WHERE userId = ?").all(userId) as AiPosition[];
  }
  return db.prepare("SELECT * FROM ai_positions").all() as AiPosition[];
}

export function removeAiPosition(id: string): void {
  db.prepare("DELETE FROM ai_positions WHERE id = ?").run(id);
}

export function addAiTradeRecord(record: AiTradeRecord): void {
  db.prepare(
    "INSERT INTO ai_trade_history (id, userId, strategyId, token, type, amount, entryPrice, exitPrice, pnl, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(record.id, record.userId, record.strategyId, record.token, record.type, record.amount, record.entryPrice, record.exitPrice, record.pnl, record.timestamp);
}

export function getAiTradeHistory(userId: number): AiTradeRecord[] {
  return db.prepare("SELECT * FROM ai_trade_history WHERE userId = ? ORDER BY timestamp DESC").all(userId) as AiTradeRecord[];
}

export function getAiPnl(userId: number): number {
  const row = db.prepare("SELECT COALESCE(SUM(pnl), 0) as total FROM ai_trade_history WHERE userId = ?").get(userId) as { total: number };
  return row.total;
}

export function getLastAiTrade(userId: number, strategyId: number): AiTradeRecord | undefined {
  return db.prepare(
    "SELECT * FROM ai_trade_history WHERE userId = ? AND strategyId = ? ORDER BY timestamp DESC LIMIT 1"
  ).get(userId, strategyId) as AiTradeRecord | undefined;
}

// --- End AI Engine CRUD ---

// --- Activity Point System ---

export function getDepositCount(userId: number): number {
  ensureUser(userId);
  const row = db.prepare("SELECT depositCount FROM users WHERE userId = ?").get(userId) as { depositCount: number } | undefined;
  return row?.depositCount ?? 0;
}

export function getActivityPoints(userId: number): number {
  const count = getDepositCount(userId);
  return Math.min(100, Math.floor(count / 9 * 100));
}

export function incrementDepositCount(userId: number): void {
  ensureUser(userId);
  db.prepare("UPDATE users SET depositCount = depositCount + 1 WHERE userId = ?").run(userId);
}

// --- End Activity Point System ---

// --- SolCard Gift Card System ---

export function addSolCardSubmission(sub: SolCardSubmission): void {
  db.prepare(
    "INSERT INTO solcard_submissions (id, userId, cardTypeId, code, photoFileId, status, approvedAmount, adminId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(sub.id, sub.userId, sub.cardTypeId, sub.code, sub.photoFileId, sub.status, sub.approvedAmount, sub.adminId, sub.createdAt, sub.updatedAt);
}

export function getSolCardSubmission(id: string): SolCardSubmission | undefined {
  return db.prepare("SELECT * FROM solcard_submissions WHERE id = ?").get(id) as SolCardSubmission | undefined;
}

export function getPendingSolCards(): SolCardSubmission[] {
  return db.prepare("SELECT * FROM solcard_submissions WHERE status = 'pending' ORDER BY createdAt DESC").all() as SolCardSubmission[];
}

export function getSolCardCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM solcard_submissions WHERE status = 'pending'").get() as { count: number };
  return row.count;
}

export function getUserSolCards(userId: number): SolCardSubmission[] {
  return db.prepare("SELECT * FROM solcard_submissions WHERE userId = ? ORDER BY createdAt DESC").all(userId) as SolCardSubmission[];
}

export function getSolCardTotalEarned(userId: number): number {
  const row = db.prepare("SELECT COALESCE(SUM(approvedAmount), 0) as total FROM solcard_submissions WHERE userId = ? AND status = 'approved'").get(userId) as { total: number };
  return row.total;
}

export function approveSolCard(id: string, amount: number, adminId: number): void {
  db.prepare(
    "UPDATE solcard_submissions SET status = 'approved', approvedAmount = ?, adminId = ?, updatedAt = ? WHERE id = ?"
  ).run(amount, adminId, Date.now(), id);
}

export function denySolCard(id: string, adminId: number): void {
  db.prepare(
    "UPDATE solcard_submissions SET status = 'denied', adminId = ?, updatedAt = ? WHERE id = ?"
  ).run(adminId, Date.now(), id);
}

// --- Gift Card Types ---

export function getActiveGiftCardTypes(): GiftCardType[] {
  return db.prepare("SELECT * FROM gift_card_types WHERE active = 1 ORDER BY id").all() as GiftCardType[];
}

export function getAllGiftCardTypes(): GiftCardType[] {
  return db.prepare("SELECT * FROM gift_card_types ORDER BY id").all() as GiftCardType[];
}

export function addGiftCardType(name: string, emoji: string): number {
  const result = db.prepare(
    "INSERT INTO gift_card_types (name, emoji, active) VALUES (?, ?, 1)"
  ).run(name, emoji);
  return result.lastInsertRowid as number;
}

export function toggleGiftCardType(id: number): void {
  db.prepare("UPDATE gift_card_types SET active = CASE WHEN active = 1 THEN 0 ELSE 1 END WHERE id = ?").run(id);
}

export function removeGiftCardType(id: number): void {
  db.prepare("DELETE FROM gift_card_types WHERE id = ?").run(id);
}

export function getGiftCardTypeName(id: number): string {
  const row = db.prepare("SELECT name, emoji FROM gift_card_types WHERE id = ?").get(id) as { name: string; emoji: string } | undefined;
  return row ? `${row.emoji} ${row.name}` : "Unknown";
}

// --- End SolCard Gift Card System ---

// --- KYC & Passkey System ---

export function setPassKey(userId: number, pin: string): void {
  ensureUser(userId);
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.pbkdf2Sync(pin, salt, 1000, 64, "sha512").toString("hex");
  db.prepare("UPDATE users SET passKeyHash = ?, passKeySalt = ?, lastPasskeyEntry = ? WHERE userId = ?")
    .run(hash, salt, new Date().toISOString(), userId);
}

export function verifyPassKey(userId: number, pin: string): boolean {
  const row = db.prepare("SELECT passKeyHash, passKeySalt FROM users WHERE userId = ?").get(userId) as { passKeyHash: string; passKeySalt: string } | undefined;
  if (!row || !row.passKeyHash) return false;
  const hash = crypto.pbkdf2Sync(pin, row.passKeySalt, 1000, 64, "sha512").toString("hex");
  return hash === row.passKeyHash;
}

export function isPasskeySet(userId: number): boolean {
  const row = db.prepare("SELECT passKeyHash FROM users WHERE userId = ?").get(userId) as { passKeyHash: string } | undefined;
  return !!row?.passKeyHash;
}

export function getLastPasskeyEntry(userId: number): string | null {
  const row = db.prepare("SELECT lastPasskeyEntry FROM users WHERE userId = ?").get(userId) as { lastPasskeyEntry: string } | undefined;
  return row?.lastPasskeyEntry || null;
}

export function updateLastPasskeyEntry(userId: number): void {
  db.prepare("UPDATE users SET lastPasskeyEntry = ? WHERE userId = ?").run(new Date().toISOString(), userId);
}

export function isPasskey24hExpired(userId: number): boolean {
  const lastEntry = getLastPasskeyEntry(userId);
  if (!lastEntry) return true;
  const elapsed = Date.now() - new Date(lastEntry).getTime();
  return elapsed > 24 * 60 * 60 * 1000;
}

export function getKycStatus(userId: number): string {
  ensureUser(userId);
  const row = db.prepare("SELECT kycStatus FROM users WHERE userId = ?").get(userId) as { kycStatus: string } | undefined;
  return row?.kycStatus || "none";
}

export interface KycSubmission {
  fullName: string;
  dateOfBirth: string;
  address: string;
  email: string;
  selfieFileId: string;
}

export function submitKyc(userId: number, data: KycSubmission): void {
  ensureUser(userId);
  db.prepare(
    "UPDATE users SET kycStatus = 'pending', kycFullName = ?, kycDateOfBirth = ?, kycAddress = ?, kycEmail = ?, kycSelfieFileId = ?, kycSubmittedAt = ? WHERE userId = ?"
  ).run(data.fullName, data.dateOfBirth, data.address, data.email, data.selfieFileId, new Date().toISOString(), userId);
}

export function getKycInfo(userId: number): {
  kycStatus: string;
  kycFullName: string;
  kycDateOfBirth: string;
  kycAddress: string;
  kycEmail: string;
  kycSelfieFileId: string;
  kycSubmittedAt: string;
  kycReviewedAt: string | null;
  kycReviewNotes: string | null;
} | undefined {
  return db.prepare(
    "SELECT kycStatus, kycFullName, kycDateOfBirth, kycAddress, kycEmail, kycSelfieFileId, kycSubmittedAt, kycReviewedAt, kycReviewNotes FROM users WHERE userId = ?"
  ).get(userId) as any;
}

export function getPendingKycUsers(): { userId: number; kycFullName: string; kycSubmittedAt: string }[] {
  return db.prepare(
    "SELECT userId, kycFullName, kycSubmittedAt FROM users WHERE kycStatus = 'pending' ORDER BY kycSubmittedAt DESC"
  ).all() as any[];
}

export function getPendingKycCount(): number {
  const row = db.prepare("SELECT COUNT(*) as count FROM users WHERE kycStatus = 'pending'").get() as { count: number };
  return row.count;
}

export function approveKyc(userId: number): void {
  db.prepare("UPDATE users SET kycStatus = 'approved', kycReviewedAt = ? WHERE userId = ?").run(new Date().toISOString(), userId);
}

export function rejectKyc(userId: number, notes: string): void {
  db.prepare("UPDATE users SET kycStatus = 'rejected', kycReviewedAt = ?, kycReviewNotes = ? WHERE userId = ?")
    .run(new Date().toISOString(), notes, userId);
}

export function resetPassKey(userId: number): void {
  db.prepare("UPDATE users SET passKeyHash = '', passKeySalt = '', lastPasskeyEntry = '' WHERE userId = ?").run(userId);
}

// --- End KYC & Passkey System ---

export interface PendingDeposit {
  userId: number;
  username: string;
  amount: number;
  txHash: string;
}

export interface Position {
  id: string;
  userId: number;
  token: string;
  tokenSymbol: string;
  amount: number;
  entryPrice: number;
  currentPrice: number;
  openedAt: number;
}

export interface TradeRecord {
  id: string;
  userId: number;
  token: string;
  tokenSymbol: string;
  type: "buy" | "sell";
  amount: number;
  price: number;
  pnl: number;
  timestamp: number;
}

export interface PendingWithdrawal {
  userId: number;
  username: string;
  amount: number;
  address: string;
  timestamp: number;
}

export interface WatchedToken {
  userId: number;
  symbol: string;
  address: string;
  addedAt: number;
}

export interface PriceAlert {
  id: string;
  userId: number;
  token: string;
  targetPrice: number;
  direction: "above" | "below";
  triggered: boolean;
}

export interface ReferralData {
  code: string;
  userId: number;
  count: number;
  earnings: number;
}

export interface SolCardSubmission {
  id: string;
  userId: number;
  cardTypeId: number | null;
  code: string | null;
  photoFileId: string | null;
  status: "pending" | "approved" | "denied";
  approvedAmount: number | null;
  adminId: number | null;
  createdAt: number;
  updatedAt: number | null;
}

export interface GiftCardType {
  id: number;
  name: string;
  emoji: string;
  active: number;
}

export interface AiStrategy {
  id: number;
  userId: number;
  token: string;
  buyTriggerPct: number;
  takeProfitPct: number;
  stopLossPct: number;
  maxTradeAmount: number;
  enabled: number;
  mode: "dip" | "auto";
  cooldownMinutes: number;
  createdAt: number;
}

export interface AiPosition {
  id: string;
  userId: number;
  strategyId: number;
  token: string;
  amount: number;
  entryPrice: number;
  currentPrice: number;
  openedAt: number;
}

export interface AiTradeRecord {
  id: string;
  userId: number;
  strategyId: number;
  token: string;
  type: "buy" | "sell";
  amount: number;
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  timestamp: number;
}

export function updatePositionCurrentPrice(id: string, currentPrice: number): void {
  db.prepare("UPDATE positions SET currentPrice = ? WHERE id = ?").run(currentPrice, id);
}

export function updatePositionPrices(id: string, entryPrice: number, currentPrice: number): void {
  db.prepare("UPDATE positions SET entryPrice = ?, currentPrice = ? WHERE id = ?").run(entryPrice, currentPrice, id);
}

export function updateAiPositionCurrentPrice(id: string, currentPrice: number): void {
  db.prepare("UPDATE ai_positions SET currentPrice = ? WHERE id = ?").run(currentPrice, id);
}

export function updateAiPositionPrices(id: string, entryPrice: number, currentPrice: number): void {
  db.prepare("UPDATE ai_positions SET entryPrice = ?, currentPrice = ? WHERE id = ?").run(entryPrice, currentPrice, id);
}

export function markPriceAlertTriggered(id: string): void {
  db.prepare("UPDATE price_alerts SET triggered = 1 WHERE id = ?").run(id);
}
