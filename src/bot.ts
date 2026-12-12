import { Bot, session, InlineKeyboard, InputFile } from "grammy";
import { conversations, createConversation } from "@grammyjs/conversations";
import dotenv from "dotenv";
import path from "path";
import fs from "fs";
import { MyContext, TradingSession } from "./types";
import {
  getBalance,
  setBalance,
  getPnl,
  setPnl,
  adjustBalance,
  getUserProfile,
  setUserProfile,
  getAllUserIds,
  getUserCount,
  getPositions,
  addPosition,
  removePosition,
  getActivePositionCount,
  addTradeRecord,
  getTradeHistory,
  getTotalTradeCount,
  addPendingDeposit,
  getPendingDeposit,
  removePendingDeposit,
  getAllPendingDeposits,
  getPendingDepositCount,
  addPendingWithdrawal,
  getPendingWithdrawal,
  removePendingWithdrawal,
  getPendingWithdrawalCount,
  addWatchedToken,
  getWatchedTokens,
  getWatchedTokenCount,
  addPriceAlert,
  getPriceAlerts,
  getPriceAlertCount,
  setReferral,
  getReferral,
  createPendingSubscription,
  approveSubscription,
  isAwaitingScreenshot,
  generateAndSaveSniperKey,
  hasValidSniperKey,
  getActiveSubscription,
  getSubscriptionStatus,
  getPremiumTier,
  setPremiumTier,
  hasUserDeposited,
  setHasDeposited,
  getEffectiveTier,
  setPremiumSubscription,
  hasActiveTradingSetup,
  activateTradingSetup,
  getUserAiEngineEnabled,
  setUserAiEngineEnabled,
  getAiStrategies,
  removeAiStrategy,
  toggleAiStrategy,
  getAiPnl,
  getAiTradeHistory,
  getAiPositions,
  getEnabledAiStrategies,
  getActivityPoints,
  getDepositCount,
  incrementDepositCount,
  getPendingSolCards,
  getSolCardCount,
  getSolCardSubmission,
  denySolCard,
  getActiveGiftCardTypes,
  getAllGiftCardTypes,
  getUserSolCards,
  getSolCardTotalEarned,
  addGiftCardType,
  toggleGiftCardType,
  removeGiftCardType,
  getGiftCardTypeName,
  db,
  updatePositionCurrentPrice,
  updateAiPositionCurrentPrice,
  markPriceAlertTriggered,
  initDatabase,
  isPasskeySet,
  isPasskey24hExpired,
  updateLastPasskeyEntry,
  getKycStatus,
  getKycInfo,
  getPendingKycUsers,
  getPendingKycCount,
  approveKyc,
  rejectKyc,
  resetPassKey,
} from "./db";
import {
  mainMenuKeyboard,
  backToDashboardKeyboard,
  depositMenuKeyboard,
  settingsKeyboard,
  sniperActionKeyboard,
  watchlistActionKeyboard,
  alertActionKeyboard,
  adminMainKeyboard,
  adminBackKeyboard,
  adminUsersKeyboard,
  aiDashboardKeyboard,
  solCardMenuKeyboard,
  adminSolCardKeyboard,
  adminSolCardTypesKeyboard,
  welcomeKeyboard,
  kycDashboardKeyboard,
  kycReSubmitKeyboard,
} from "./menus";
import {
  tradingSetupConversation,
  submitDepositProofConversation,
  depositFlow,
  buyTokenConversation,
  sellTokenConversation,
  withdrawConversation,
  sniperConfigConversation,
  copyTradingConversation,
  adminViewUserConversation,
  adminBroadcastConversation,
  complaintFlow,
  purchasePremiumFlow,
  aiAddStrategyConversation,
  sniperAnalysisConversation,
  solCardConversation,
  adminSolCardApproveConversation,
  adminSolCardAddTypeConversation,
  adminSolCardUserConversation,
  createPasskeyConversation,
  kycConversation,
  verifyPasskeyConversation,
  adminKycRejectConversation,
} from "./conversations";
import { runSniperSimulation, runAiCycleForUser } from "./engine";
import { formatCompact, formatPrice, getTrackedMarketQuote, getTrackedMarketSnapshot, refreshMarketSnapshot } from "./market";
import { TRACKED_TOKENS, TRACKED_TOKEN_KEYS, getTrackedToken } from "./tokens";
import { replaceUi, replaceUiPhoto, trackCallbackUiMessage, trackUiMessage } from "./uiMessages";
import { renderDashboard as sendUserDashboard } from "./dashboard";
import { SqliteSessionStorage } from "./storage";

dotenv.config();

const BOT_TOKEN = (process.env.BOT_TOKEN || "").trim();
if (!BOT_TOKEN) {
  console.error("Missing BOT_TOKEN environment variable");
  process.exit(1);
}
const botIdPrefix = /^\d+:/.test(BOT_TOKEN) ? BOT_TOKEN.split(":")[0] : "(invalid format)";
console.log(
  `BOT_TOKEN diagnostic: present=${BOT_TOKEN.length > 0}, length=${BOT_TOKEN.length}, botId=${botIdPrefix}`,
);

initDatabase();

// --- Single-instance lock ---
// Telegram permits only one getUpdates poller per bot token. A second instance
// causes "409 Conflict: terminated by other getUpdates request", which splits
// updates between two processes and makes buttons appear dead. Refuse to start
// when another live instance already holds the lock.
const LOCK_FILE = path.resolve(process.cwd(), ".bot.lock");

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === "EPERM";
  }
}

function acquireInstanceLock(): boolean {
  try {
    if (fs.existsSync(LOCK_FILE)) {
      const raw = fs.readFileSync(LOCK_FILE, "utf8").trim();
      const pid = parseInt(raw, 10);
      if (!isNaN(pid) && pid !== process.pid && isProcessAlive(pid)) {
        console.error(
          `Another bot instance is already running (PID ${pid}). ` +
          `Refusing to start a second poller. Stop it first, or delete ${LOCK_FILE} if it is stale.`,
        );
        return false;
      }
    }
    fs.writeFileSync(LOCK_FILE, String(process.pid), "utf8");
    return true;
  } catch (err) {
    console.warn("Could not manage instance lock:", err);
    return true;
  }
}

function releaseInstanceLock(): void {
  try {
    if (!fs.existsSync(LOCK_FILE)) return;
    const raw = fs.readFileSync(LOCK_FILE, "utf8").trim();
    if (parseInt(raw, 10) === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch {}
}

const bot = new Bot<MyContext>(BOT_TOKEN);

// Bound every Telegram API call so a single dead request can never freeze the
// sequential update loop. Long-poll getUpdates gets a larger budget but still
// honours the caller's stop/cancel signal.
bot.api.config.use((prev, method, payload, signal) => {
  const budgetMs = method === "getUpdates" ? 45000 : 8000;
  const timeoutSignal = AbortSignal.timeout(budgetMs);
  const combined: any = signal
    ? (AbortSignal as any).any([signal, timeoutSignal])
    : timeoutSignal;
  return prev(method, payload, combined);
});

bot.use(
  session({
    storage: new SqliteSessionStorage(),
    initial: (): TradingSession => ({
      activated: false,
      balance: 1.0,
      pnl: 0.0,
      defaultSlippage: 3,
      defaultTradeSize: 0.1,
      notificationsEnabled: true,
      aiTradingEnabled: false,
      sniperSlippage: 5,
      sniperMinLiquidity: 10,
      sniperMaxTxFee: 0.01,
      totalReferrals: 0,
      premiumTier: 0,
      deposited: false,
      uiMessageIds: [],
    }),
  }),
);

bot.use(async (ctx, next) => {
  trackCallbackUiMessage(ctx);
  await next();
});

// Slow-update watchdog: purely observational, so we can see what stalls.
bot.use(async (ctx, next) => {
  const started = Date.now();
  const updateId = ctx.update.update_id;
  const timer = setTimeout(() => {
    console.warn(`[watchdog] update ${updateId} still running after ${Date.now() - started}ms`);
  }, 20000);
  try {
    await next();
  } finally {
    clearTimeout(timer);
    const took = Date.now() - started;
    if (took > 5000) console.warn(`[watchdog] update ${updateId} took ${took}ms`);
  }
});

bot.use(conversations());

// Commands and the dashboard button must always be able to break out of an
// in-progress conversation, otherwise a half-finished flow traps the user and
// every unrelated button press gets dropped by the conversation engine.
bot.use(async (ctx, next) => {
  const text = ctx.message?.text;
  const isCommand = !!text && text.startsWith("/");
  const isDashboardJump = ctx.callbackQuery?.data === "back_to_dashboard";
  if (isCommand || isDashboardJump) {
    try { await ctx.conversation.exitAll(); } catch {}
  }
  await next();
});



bot.use(createConversation(tradingSetupConversation, "tradingSetupConversation"));
bot.use(createConversation(submitDepositProofConversation, "submitDepositProofConversation"));
bot.use(createConversation(depositFlow, "depositFlow"));
bot.use(createConversation(buyTokenConversation, "buyTokenConversation"));
bot.use(createConversation(sellTokenConversation, "sellTokenConversation"));
bot.use(createConversation(withdrawConversation, "withdrawConversation"));
bot.use(createConversation(sniperConfigConversation, "sniperConfigConversation"));
bot.use(createConversation(copyTradingConversation, "copyTradingConversation"));
bot.use(createConversation(adminViewUserConversation, "adminViewUserConversation"));
bot.use(createConversation(adminBroadcastConversation, "adminBroadcastConversation"));
bot.use(createConversation(complaintFlow, "complaintFlow"));
bot.use(createConversation(purchasePremiumFlow, "purchasePremiumFlow"));
bot.use(createConversation(aiAddStrategyConversation, "aiAddStrategyConversation"));
bot.use(createConversation(sniperAnalysisConversation, "sniperAnalysisConversation"));
bot.use(createConversation(solCardConversation, "solCardConversation"));
bot.use(createConversation(adminSolCardApproveConversation, "adminSolCardApproveConversation"));
bot.use(createConversation(adminSolCardAddTypeConversation, "adminSolCardAddTypeConversation"));
bot.use(createConversation(adminSolCardUserConversation, "adminSolCardUserConversation"));
bot.use(createConversation(createPasskeyConversation, "createPasskeyConversation"));
bot.use(createConversation(kycConversation, "kycConversation"));
bot.use(createConversation(verifyPasskeyConversation, "verifyPasskeyConversation"));
bot.use(createConversation(adminKycRejectConversation, "adminKycRejectConversation"));

// Recover automatically when an abandoned conversation is still registered for
// this chat. Exiting and retrying avoids the "conversation was already entered"
// error, which otherwise permanently blocks every new feature for that user.
bot.use(async (ctx, next) => {
  const convo = ctx.conversation;
  const originalEnter = convo.enter.bind(convo);
  (convo as any).enter = async (name: string, ...args: any[]) => {
    try {
      return await originalEnter(name, ...args);
    } catch (err) {
      const message = String((err as Error)?.message ?? err);
      if (message.includes("already entered")) {
        try { await convo.exitAll(); } catch {}
        return await originalEnter(name, ...args);
      }
      throw err;
    }
  };
  await next();
});


async function updateMsg(ctx: MyContext, text: string, extra?: any): Promise<void> {
  await replaceUi(ctx, text, extra);
}

async function initBotMsg(ctx: MyContext, text: string, extra?: any): Promise<void> {
  await replaceUi(ctx, text, extra);
}

const sendDashboard = async (ctx: MyContext) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;

  try {
    await ctx.conversation.exitAll();
  } catch { }

  const userId = ctx.from.id;

  // Admin bypasses all checks
  if (userId === Number(process.env.ADMIN_ID)) {
    return await sendUserDashboard(ctx, userId);
  }

  // The PIN conversations render the dashboard themselves once the user
  // succeeds, because conversation.enter() returns at the first wait().
  if (!isPasskeySet(userId)) {
    await ctx.conversation.enter("createPasskeyConversation");
    return;
  }

  if (isPasskey24hExpired(userId)) {
    await ctx.conversation.enter("verifyPasskeyConversation");
    return;
  }

  await sendUserDashboard(ctx, userId);
};

const sendAdminDashboard = async (ctx: MyContext) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;

  try {
    await ctx.conversation.exitAll();
  } catch { }

  const totalUsers = getUserCount();
  const pendingDepositCount = getPendingDepositCount();
  const pendingWithdrawalCount = getPendingWithdrawalCount();
  const activePositions = getActivePositionCount();

  await initBotMsg(ctx,
    "⚙️ *Admin Console*\n\n" +
    `👥 *Users:* ${totalUsers}\n` +
    `💳 *Pending Deposits:* ${pendingDepositCount}\n` +
    `💰 *Pending Withdrawals:* ${pendingWithdrawalCount}\n` +
    `📊 *Active Positions:* ${activePositions}`,
    { parse_mode: "Markdown", reply_markup: adminMainKeyboard },
  );
};

const checkTradeAccess = async (ctx: MyContext): Promise<boolean> => {
  const userId = ctx.from!.id;
  const kycStatus = getKycStatus(userId);
  if (kycStatus !== "approved") {
    if (kycStatus === "pending") {
      await replaceUi(ctx, "⏳ Your KYC is still under review. You'll be able to trade once approved.", { reply_markup: backToDashboardKeyboard }).catch(() => {});
    } else if (kycStatus === "rejected") {
      await replaceUi(ctx, "⚠️ Your KYC was rejected. Please re-submit from the dashboard.", { reply_markup: backToDashboardKeyboard }).catch(() => {});
    } else {
      await replaceUi(ctx, "📋 *KYC Required*\n\nYou need to complete KYC verification before trading. Go to your dashboard to start.", { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard }).catch(() => {});
    }
    return false;
  }
  if (!hasUserDeposited(userId)) {
    await replaceUi(ctx, "⚠️ You need to make a deposit first. Use '💳 Deposit' to fund your account.", { reply_markup: backToDashboardKeyboard }).catch(() => {});
    return false;
  }
  if (!hasActiveTradingSetup(userId)) {
    await replaceUi(ctx, "⚠️ You need an active Trading Setup plan. Go to '⚙️ Trading Setup' to subscribe.", { reply_markup: backToDashboardKeyboard }).catch(() => {});
    return false;
  }
  const tier = getEffectiveTier(userId);
  if (tier === 0) {
    await replaceUi(ctx, "⚠️ You need an active Premium Subscription. Use '💎 Premium Subscriptions' to unlock access.", { reply_markup: backToDashboardKeyboard }).catch(() => {});
    return false;
  }
  return true;
};

const checkAiAccess = async (ctx: MyContext): Promise<boolean> => {
  const userId = ctx.from!.id;
  const kycStatus = getKycStatus(userId);
  if (kycStatus !== "approved") {
    await replaceUi(ctx, 
      "📋 *KYC Required*\n\nYou need to complete KYC verification before using the AI Trading Engine.",
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    ).catch(() => {});
    return false;
  }
  const tier = getEffectiveTier(userId);
  if (tier < 3) {
    await replaceUi(ctx, 
      "🤖 *AI Trading Engine*\n\nRequires *Gold* or *Diamond* subscription. Upgrade via 💎 Premium Subscriptions.",
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    ).catch(() => {});
    return false;
  }
  return true;
};

bot.command("start", async (ctx: MyContext) => {
  if (!ctx.from) return;

  try {
    await ctx.conversation.exitAll();
  } catch { }

  const userId = ctx.from.id;
  const payload = ctx.match;

  if (payload && typeof payload === "string" && payload.startsWith("ref_")) {
    const referrerId = parseInt(payload.replace("ref_", ""), 10);
    if (!isNaN(referrerId) && referrerId !== userId) {
      const profile = getUserProfile(userId);
      if (!profile.referredBy) {
        setUserProfile(userId, { referredBy: String(referrerId) });
        const refProfile = getUserProfile(referrerId);
        setUserProfile(referrerId, { referralCount: refProfile.referralCount + 1 });
      }
    }
  }

  const overview =
    "🚀 *Welcome to Solana Sniper Bot!*\n\n" +
    "The ultimate automated trading terminal for the Solana ecosystem. " +
    "Execute lightning-fast trades, snipe new token launches, and manage your portfolio with AI-powered precision.\n\n" +
    "🔹 *Real-time sniping* on new Solana pairs\n" +
    "🔹 *AI Trading Engine* for autonomous strategies\n" +
    "🔹 *Copy Trading* — mirror top wallets\n" +
    "🔹 *Price Alerts* & Market Insights\n" +
    "🔹 *Referral Program* — earn while you trade";

  await replaceUiPhoto(ctx, new InputFile(path.resolve(__dirname, "..", "src", "assets", "welcome.jpg")), {
    caption: overview,
    parse_mode: "Markdown",
    reply_markup: welcomeKeyboard,
  }, overview);
});

bot.callbackQuery("create_account", async (ctx: MyContext) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await sendDashboard(ctx);
});

bot.callbackQuery("back_to_dashboard", sendDashboard);
bot.callbackQuery("refresh", sendDashboard);

bot.callbackQuery("view_subscriptions", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  const userId = ctx.from.id;
  const tier = getEffectiveTier(userId);
  const tierLabels = ["", "🥉 Bronze", "🥈 Silver", "🥇 Gold", "💎 Diamond"];
  const current = tierLabels[tier] || "None";

  const msg =
    "💎 *Premium Level Subscriptions*\n\n" +
    `Your current tier: *${current}*\n\n` +
    `Select a level to unlock live trading execution:\n\n` +
    `🥉 *Bronze ($100 / 1.4 SOL / 30 days)*\n` +
    `- Access to basic sniper tools\n` +
    `- Max 2 concurrent tracking tasks\n\n` +
    `🥈 *Silver ($500 / 6.8 SOL / 30 days)*\n` +
    `- Unlimited concurrent sniper tasks\n` +
    `- Auto-Priority Fee routing (faster execution)\n\n` +
    `🥇 *Gold ($1,000 / 13.52 SOL / 30 days)*\n` +
    `- All Silver features\n` +
    `- Higher priority fee routing\n\n` +
    `💎 *Diamond ($3,000 / 40.6 SOL / 30 days)*\n` +
    `- All Gold features\n` +
    `- Active Anti-Rug Guard Engine (Auto-frontrun sell)`;

  const subKeyboard = new InlineKeyboard()
    .text("🥉 Buy Bronze", "buy_bronze")
    .text("🥈 Buy Silver", "buy_silver")
    .row()
    .text("🥇 Buy Gold", "buy_gold")
    .text("💎 Buy Diamond", "buy_diamond")
    .row()
    .text("⬅️ Back to Dashboard", "back_to_dashboard");

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: subKeyboard }).catch(() => {});
});

const TIER_MAP: Record<string, number> = {
  buy_bronze: 1,
  buy_silver: 2,
  buy_gold: 3,
  buy_diamond: 4,
};

bot.callbackQuery(/^buy_(bronze|silver|gold|diamond)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  const action = ctx.match[0] as keyof typeof TIER_MAP;
  const tier = TIER_MAP[action];
  if (!tier) return;
  await ctx.conversation.enter("purchasePremiumFlow");
});

bot.callbackQuery("initiate_deposit", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("depositFlow");
});

bot.callbackQuery("view_referrals", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  const userId = ctx.from.id;

  const profile = getUserProfile(userId);
  const botUsername = ctx.me?.username || "SolanaSniperBot";
  const inviteLink = `https://t.me/${botUsername}?start=ref_${userId}`;

  const refKeyboard = new InlineKeyboard().text(
    "⬅️ Back to Dashboard", "back_to_dashboard",
  );

  await replaceUi(ctx, 
    `👥 *Referral System Hub*\n\n` +
    `Share your link below to invite friends!\n\n` +
    `🔗 *Your Invite Link:*\n` +
    `\`${inviteLink}\`\n\n` +
    `📈 *Total Friends Invited:* ${profile.referralCount} users`,
    { parse_mode: "Markdown", reply_markup: refKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("trading_setup", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("tradingSetupConversation");
});

bot.callbackQuery("start_trade", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await runSniperSimulation(ctx);
});

bot.callbackQuery("deposit", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const wallet = process.env.SOLANA_DEPOSIT_ADDRESS || "Not Set";
  await replaceUi(ctx, 
    `💳 *Deposit Gateway*\n\nSend SOL to this address:\n\`${wallet}\``,
    { parse_mode: "Markdown", reply_markup: depositMenuKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("deposit_paid", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("submitDepositProofConversation");
});

bot.callbackQuery("buy", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkTradeAccess(ctx)) return;
  await ctx.conversation.enter("buyTokenConversation");
});

bot.callbackQuery("sell", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkTradeAccess(ctx)) return;
  await ctx.conversation.enter("sellTokenConversation");
});

bot.callbackQuery("withdraw", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("withdrawConversation");
});

bot.callbackQuery("positions", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const userPositions = getPositions(ctx.from!.id);

  if (userPositions.length === 0) {
    await replaceUi(ctx, "📭 *No Open Positions*\n\nYou have no active positions. Use *Buy* to open one.", {
      parse_mode: "Markdown", reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  const snapshot = await getTrackedMarketSnapshot().catch(() => null);
  let msg = `📊 *Your Open Positions (${userPositions.length})*\n\n`;
  userPositions.forEach((p, i) => {
    const token = getTrackedToken(p.token);
    const quote = token && snapshot ? snapshot.quotes[token.key] : undefined;
    const currentPrice = quote && quote.priceSol > 0 ? quote.priceSol : p.currentPrice;
    if (quote && quote.priceSol > 0) updatePositionCurrentPrice(p.id, quote.priceSol);
    const change = p.entryPrice > 0 ? ((currentPrice - p.entryPrice) / p.entryPrice * 100) : 0;
    msg += `${i + 1}. 🪙 *${p.tokenSymbol}*\n   💰 ${p.amount.toFixed(4)} SOL @ ${formatPrice(p.entryPrice)} SOL\n   📊 Now: ${formatPrice(currentPrice)} SOL (${change >= 0 ? "+" : ""}${change.toFixed(2)}%)\n\n`;
  });

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("tokens", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const snapshot = await getTrackedMarketSnapshot().catch(() => null);
  if (!snapshot) {
    await replaceUi(ctx, "⚠️ Live market data is unavailable right now. Please try again.", {
      reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  let msg = "🪙 *Token Market*\n\n";
  const quotes = Object.values(snapshot.quotes);
  if (quotes.length === 0) {
    await replaceUi(ctx, "⚠️ No live token quotes are available right now. Please try again.", {
      reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  quotes.forEach(t => {
    const arrow = t.change24h >= 0 ? "📈" : "📉";
    const solPrice = t.priceSol > 0 ? ` (${formatPrice(t.priceSol)} SOL)` : "";
    const stale = t.stale ? " ⚠️ cached" : "";
    msg += `${arrow} *${t.symbol}* — $${formatPrice(t.priceUsd)}${solPrice}\n   *24h:* ${t.change24h >= 0 ? "+" : ""}${t.change24h.toFixed(1)}%${stale}\n\n`;
  });

  if (snapshot.stale) msg += "⚠️ Some quotes are cached while the market API recovers.";

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("orders", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const userPositions = getPositions(ctx.from!.id);

  if (userPositions.length === 0) {
    await replaceUi(ctx, "📦 *No Pending Orders*", {
      parse_mode: "Markdown", reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  let msg = "📦 *Active Orders*\n\n";
  userPositions.forEach((p, i) => {
    msg += `${i + 1}. ${p.tokenSymbol} | ${p.amount.toFixed(4)} SOL\n`;
  });

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("sniper", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkTradeAccess(ctx)) return;
  const userId = ctx.from.id;

  if (!hasValidSniperKey(userId)) {
    await replaceUi(ctx, 
      "🔒 *Sniper Access Locked*\n\nYou need an active subscription with a sniper key to use this feature.\n\nGo to *Trading Setup* to subscribe and unlock automated sniping.",
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    ).catch(() => {});
    return;
  }

  const s = ctx.session;
  const msg =
    "🎯 *Sniper Configuration*\n\n" +
    `• Slippage: *${s.sniperSlippage}%*\n` +
    `• Min Liquidity: *${s.sniperMinLiquidity} SOL*\n` +
    `• Max Tx Fee: *${s.sniperMaxTxFee} SOL*\n\n` +
    `🔑 Sniper Key: Active\n\n` +
    `Use the button below to start sniping or modify settings.`;

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: sniperActionKeyboard }).catch(() => {});
});

bot.callbackQuery("sniper_reconfigure", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("sniperConfigConversation");
});

bot.callbackQuery("sniper_start", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkTradeAccess(ctx)) return;
  const userId = ctx.from.id;

  if (!hasValidSniperKey(userId)) {
    await replaceUi(ctx, "🔒 You need an active sniper key to start sniping.", {
      reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }
  await ctx.conversation.enter("sniperAnalysisConversation");
});

bot.callbackQuery("ai_engine", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkAiAccess(ctx)) return;

  const userId = ctx.from.id;
  const enabled = getUserAiEngineEnabled(userId);
  const strategies = getAiStrategies(userId);
  const active = strategies.filter(s => s.enabled).length;
  const aiPnl = getAiPnl(userId);
  const status = enabled ? "🟢 *Running*" : "🔴 *Stopped*";

  const msg =
    "🤖 *AI Trading Engine*\n\n" +
    `Status: ${status}\n` +
    `Active Strategies: *${active}/${strategies.length}*\n` +
    `AI Total PnL: *${aiPnl >= 0 ? "+" : ""}${aiPnl.toFixed(4)} SOL*\n\n` +
    `🥇 *Gold*: Auto Buy on Dip + Auto Take-Profit\n` +
    `💎 *Diamond*: Full Auto Mode + Stop-Loss + Anti-Rug`;

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: aiDashboardKeyboard }).catch(() => {});
});

// --- AI Engine Callbacks ---

bot.callbackQuery("ai_add_strategy", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkAiAccess(ctx)) return;
  await ctx.conversation.enter("aiAddStrategyConversation");
});

bot.callbackQuery("ai_view_strategies", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkAiAccess(ctx)) return;
  const userId = ctx.from.id;
  const strategies = getAiStrategies(userId);

  if (strategies.length === 0) {
    await replaceUi(ctx, "📋 *AI Strategies*\n\nNo strategies configured yet. Use '➕ Add Strategy' to create one.", {
      parse_mode: "Markdown", reply_markup: aiDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  const stratKeyboard = new InlineKeyboard();
  strategies.forEach((s) => {
    const icon = s.enabled ? "✅" : "⏸️";
    stratKeyboard.text(`${icon} ${s.token}`, `ai_strat_view_${s.id}`).row();
  });
  stratKeyboard.text("⬅️ Back", "back_to_dashboard");

  let msg = "📋 *AI Strategies*\n\n";
  strategies.forEach((s, i) => {
    const status = s.enabled ? "🟢 Active" : "🔴 Paused";
    msg += `${i + 1}. *${s.token}* — ${status}\n` +
      `   📉 Trigger: ${s.buyTriggerPct}% | 🎯 TP: ${s.takeProfitPct}%\n` +
      `   💰 Max: ${s.maxTradeAmount} SOL | ⏱️ Cooldown: ${s.cooldownMinutes}min\n\n`;
  });

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: stratKeyboard }).catch(() => {});
});

bot.callbackQuery(/^ai_strat_view_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  const stratId = parseInt(ctx.match[1]);
  const strategy = getAiStrategies(ctx.from.id).find(s => s.id === stratId);
  if (!strategy) {
    await replaceUi(ctx, "❌ Strategy not found.", { reply_markup: backToDashboardKeyboard }).catch(() => {});
    return;
  }

  const detailKeyboard = new InlineKeyboard()
    .text(strategy.enabled ? "⏸️ Pause" : "▶️ Resume", `ai_toggle_strategy_${stratId}`)
    .text("🗑️ Delete", `ai_delete_strategy_${stratId}`)
    .row()
    .text("⬅️ Back", "ai_view_strategies");

  await replaceUi(ctx, 
    `📋 *Strategy: ${strategy.token}*\n\n` +
    `Status: *${strategy.enabled ? "🟢 Active" : "🔴 Paused"}*\n` +
    `Mode: *${strategy.mode === "auto" ? "💎 Full Auto" : "🥇 Dip Buy"}*\n` +
    `📉 Buy Trigger: *${strategy.buyTriggerPct}%*\n` +
    `🎯 Take-Profit: *${strategy.takeProfitPct}%*\n` +
    `${strategy.stopLossPct < 0 ? `🛑 Stop-Loss: *${strategy.stopLossPct}%*\n` : ""}` +
    `💰 Max Trade: *${strategy.maxTradeAmount} SOL*\n` +
    `⏱️ Cooldown: *${strategy.cooldownMinutes} min*`,
    { parse_mode: "Markdown", reply_markup: detailKeyboard },
  ).catch(() => {});
});

bot.callbackQuery(/^ai_toggle_strategy_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  const stratId = parseInt(ctx.match[1]);
  toggleAiStrategy(stratId);
  await replaceUi(ctx, "✅ Strategy toggled.", { reply_markup: aiDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery(/^ai_delete_strategy_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  const stratId = parseInt(ctx.match[1]);
  removeAiStrategy(stratId);
  await replaceUi(ctx, "🗑️ Strategy deleted.", { reply_markup: aiDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("ai_toggle_engine", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkAiAccess(ctx)) return;
  const userId = ctx.from.id;
  const current = getUserAiEngineEnabled(userId);
  setUserAiEngineEnabled(userId, !current);
  await replaceUi(ctx, 
    `🤖 AI Engine ${!current ? "started" : "stopped"}. ${!current ? "🟢 It will now scan for trading opportunities every 45 seconds." : ""}`,
    { reply_markup: aiDashboardKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("ai_dashboard", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkAiAccess(ctx)) return;
  const userId = ctx.from.id;
  const aiPnl = getAiPnl(userId);
  const aiPositions = getAiPositions(userId);
  const history = getAiTradeHistory(userId).slice(0, 5);
  const enabled = getUserAiEngineEnabled(userId);
  const snapshot = await getTrackedMarketSnapshot().catch(() => null);

  let msg =
    "📊 *AI Dashboard*\n\n" +
    `Engine: *${enabled ? "🟢 Running" : "🔴 Stopped"}*\n` +
    `AI Total PnL: *${aiPnl >= 0 ? "+" : ""}${aiPnl.toFixed(4)} SOL*\n` +
    `Open AI Positions: *${aiPositions.length}*\n\n`;

  if (aiPositions.length > 0) {
    msg += "📌 *Active AI Positions:*\n";
    aiPositions.forEach(p => {
      const token = getTrackedToken(p.token);
      const quote = token && snapshot ? snapshot.quotes[token.key] : undefined;
      const currentPrice = quote && quote.priceSol > 0 ? quote.priceSol : p.currentPrice;
      if (quote && quote.priceSol > 0) updateAiPositionCurrentPrice(p.id, quote.priceSol);
      const gain = p.entryPrice > 0 ? ((currentPrice - p.entryPrice) / p.entryPrice * 100) : 0;
      msg += `• *${token?.symbol || p.token}* — ${p.amount.toFixed(4)} SOL @ ${formatPrice(p.entryPrice)} (${gain >= 0 ? "+" : ""}${gain.toFixed(2)}%)\n`;
    });
    msg += "\n";
  }

  if (history.length > 0) {
    msg += "📜 *Last 5 AI Trades:*\n";
    history.forEach(t => {
      const icon = t.type === "buy" ? "📉" : "📈";
      msg += `${icon} *${t.type.toUpperCase()}* ${t.token} — ${t.pnl >= 0 ? "+" : ""}${t.pnl.toFixed(4)} SOL\n`;
    });
  } else {
    msg += "No AI trades yet.";
  }

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: aiDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("copy_trading", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  if (!await checkTradeAccess(ctx)) return;
  if (ctx.session.copiedWallet) {
    const msg =
      "👥 *Copy Trading Active*\n\n" +
      `• Tracking: \`${ctx.session.copiedWallet}\`\n` +
      `• Max Per Trade: *${ctx.session.copiedMaxAmount} SOL*\n\n` +
      `Enter a new wallet to replace the current target.`;
    await replaceUi(ctx, msg, { parse_mode: "Markdown" }).catch(() => {});
  }
  await ctx.conversation.enter("copyTradingConversation");
});

bot.callbackQuery("market_insights", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const snapshot = await getTrackedMarketSnapshot().catch(() => null);
  const data = snapshot ? Object.values(snapshot.quotes) : [];
  if (!snapshot || data.length === 0) {
    await replaceUi(ctx, "⚠️ Live market insights are unavailable right now. Please try again.", {
      reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  const topGainer = data.reduce((a, b) => a.change24h > b.change24h ? a : b);
  const topLoser = data.reduce((a, b) => a.change24h < b.change24h ? a : b);
  const volume = data.reduce((sum, quote) => sum + quote.volume24h, 0);
  const solPrice = snapshot.solUsd > 0 ? snapshot.solUsd.toFixed(2) : "N/A";

  const msg =
    "📊 *Market Insights*\n\n" +
    `🪙 *SOL Price:* $${solPrice}\n` +
    `📈 *Tracked 24h Volume:* ${formatCompact(volume)}\n\n` +
    `🏆 *Top Gainer:* ${topGainer.symbol} (${topGainer.change24h >= 0 ? "+" : ""}${topGainer.change24h.toFixed(1)}%)\n` +
    `📉 *Top Loser:* ${topLoser.symbol} (${topLoser.change24h >= 0 ? "+" : ""}${topLoser.change24h.toFixed(1)}%)` +
    (snapshot.stale ? "\n\n⚠️ Some quotes are cached while the market API recovers." : "");

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("history", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const userHistory = getTradeHistory(ctx.from!.id);

  if (userHistory.length === 0) {
    await replaceUi(ctx, "📜 *Trade History*\n\nNo trades executed yet.", {
      parse_mode: "Markdown", reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  const recent = userHistory.slice(-10).reverse();
  let msg = `📜 *Recent Trades (Last ${recent.length})*\n\n`;
  recent.forEach(t => {
    const icon = t.type === "buy" ? "📉" : "📈";
    const pnlStr = t.pnl !== 0 ? ` | PnL: ${t.pnl >= 0 ? "+" : ""}${t.pnl.toFixed(4)}` : "";
    msg += `${icon} *${t.type.toUpperCase()}* ${t.tokenSymbol}\n   ${t.amount.toFixed(4)} SOL @ ${formatPrice(t.price)}${pnlStr}\n\n`;
  });

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("watchlist", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const userWatched = getWatchedTokens(ctx.from!.id);

  if (userWatched.length === 0) {
    await replaceUi(ctx, "👁️ *Watchlist*\n\nYou are not watching any tokens yet.", {
      parse_mode: "Markdown", reply_markup: watchlistActionKeyboard,
    }).catch(() => {});
    return;
  }

  const snapshot = await getTrackedMarketSnapshot().catch(() => null);
  let msg = "👁️ *Your Watchlist*\n\n";
  userWatched.forEach(w => {
    const token = getTrackedToken(w.symbol) ?? (w.address ? getTrackedToken(w.address) : undefined);
    const quote = token && snapshot ? snapshot.quotes[token.key] : undefined;
    const price = quote ? `$${formatPrice(quote.priceUsd)}` : "N/A";
    msg += `🪙 *${token?.symbol || w.symbol}* — ${price}\n`;
  });

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: watchlistActionKeyboard }).catch(() => {});
});

bot.callbackQuery("watchlist_add", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const snapshot = await getTrackedMarketSnapshot().catch(() => null);
  const tokenPicker = new InlineKeyboard();
  for (const key of TRACKED_TOKEN_KEYS) {
    const token = TRACKED_TOKENS[key];
    const quote = snapshot?.quotes[key];
    const label = quote ? `${token.symbol} ($${formatPrice(quote.priceUsd)})` : token.symbol;
    tokenPicker.text(label, `watchlist_add_${key}`).row();
  }
  tokenPicker.text("⬅️ Back", "back_to_dashboard");

  await replaceUi(ctx, "➕ *Add to Watchlist*\n\nSelect a token to add:", {
    parse_mode: "Markdown", reply_markup: tokenPicker,
  }).catch(() => {});
});

bot.callbackQuery(/^watchlist_add_(.+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const token = getTrackedToken(ctx.match[1]);
  if (!token) {
    await replaceUi(ctx, `❌ Token *${ctx.match[1]}* not recognized.`, {
      parse_mode: "Markdown", reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  const existing = getWatchedTokens(ctx.from!.id);
  const exists = existing.some(w => w.symbol === token.key);
  if (!exists) {
    addWatchedToken({
      userId: ctx.from!.id,
      symbol: token.key,
      address: token.mint,
      addedAt: Date.now(),
    });
  }

  await replaceUi(ctx, `✅ *${token.symbol}* added to your watchlist!`, {
    parse_mode: "Markdown", reply_markup: watchlistActionKeyboard,
  }).catch(() => {});
});

bot.callbackQuery("alerts", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const userAlerts = getPriceAlerts(ctx.from!.id).filter(a => !a.triggered);

  if (userAlerts.length === 0) {
    await replaceUi(ctx, "🔔 *Price Alerts*\n\nNo active alerts. Create one below.", {
      parse_mode: "Markdown", reply_markup: alertActionKeyboard,
    }).catch(() => {});
    return;
  }

  let msg = "🔔 *Active Price Alerts*\n\n";
  userAlerts.forEach(a => {
    msg += `🪙 *${a.token}* ${a.direction === "above" ? "📈 above" : "📉 below"} $${a.targetPrice}\n`;
  });

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: alertActionKeyboard }).catch(() => {});
});

bot.callbackQuery("alert_create", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const tokenPicker = new InlineKeyboard();
  for (const key of TRACKED_TOKEN_KEYS) {
    tokenPicker.text(TRACKED_TOKENS[key].symbol, `alert_token_${key}`).row();
  }
  tokenPicker.text("⬅️ Cancel", "back_to_dashboard");

  await replaceUi(ctx, "🔔 *Create Price Alert*\n\nSelect a token:", {
    parse_mode: "Markdown", reply_markup: tokenPicker,
  }).catch(() => {});
});

bot.callbackQuery(/^alert_token_(.+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const token = getTrackedToken(ctx.match[1]);
  if (!token) {
    await replaceUi(ctx, "❌ Token not recognized.", { reply_markup: backToDashboardKeyboard }).catch(() => {});
    return;
  }

  const quote = await getTrackedMarketQuote(token.key).catch(() => null);
  if (!quote || quote.priceUsd <= 0) {
    await replaceUi(ctx, `⚠️ Live price for *${token.symbol}* is unavailable. Please try again.`, {
      parse_mode: "Markdown", reply_markup: backToDashboardKeyboard,
    }).catch(() => {});
    return;
  }

  const price = quote.priceUsd;
  const above = Number((price * 1.1).toPrecision(8));
  const below = Number((price * 0.9).toPrecision(8));
  const dirKeyboard = new InlineKeyboard()
    .text("📈 Above", `alert_dir_${token.key}_above_${above}`)
    .row()
    .text("📉 Below", `alert_dir_${token.key}_below_${below}`)
    .row()
    .text("⬅️ Back", "back_to_dashboard");

  await replaceUi(ctx, 
    `🔔 *Alert for ${token.symbol}*\n\nCurrent price: $${formatPrice(price)}\n\nAlert when price goes:` +
    (quote.stale ? "\n⚠️ Using a cached quote." : ""),
    { parse_mode: "Markdown", reply_markup: dirKeyboard },
  ).catch(() => {});
});

bot.callbackQuery(/^alert_dir_(.+)_(above|below)_(.+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const symbol = ctx.match[1];
  const direction = ctx.match[2] as "above" | "below";
  const targetPrice = parseFloat(ctx.match[3]);

  const alertId = `alert_${ctx.from!.id}_${Date.now()}`;
  addPriceAlert({
    id: alertId,
    userId: ctx.from!.id,
    token: symbol,
    targetPrice,
    direction,
    triggered: false,
  });

  await replaceUi(ctx, 
    `✅ *Alert Created*\n\n🪙 *${symbol}* ${direction === "above" ? "📈 above" : "📉 below"} $${targetPrice}\n\nYou'll be notified when the price reaches this level.`,
    { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("subscription", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const sub = getActiveSubscription(ctx.from!.id);
  const status = sub
    ? "✅ *Active*"
    : `❌ *Inactive* — ${getSubscriptionStatus(ctx.from!.id) === "pending" ? "Payment pending approval" : "Use Trading Setup to subscribe"}`;

  const msg =
    "💎 *Subscription*\n\n" +
    `Status: ${status}\n` +
    (sub ? `🔑 *Sniper Key:* \`${sub.sniperKey}\`\n` : "") +
    (sub ? `📦 *Plan:* ${sub.plan}` : "");

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("referrals", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const userId = ctx.from!.id;
  if (!ctx.session.referralCode) {
    ctx.session.referralCode = `REF${userId}${Date.now().toString(36).toUpperCase()}`;
  }

  const refData = getReferral(ctx.session.referralCode) || { code: ctx.session.referralCode, userId, count: 0, earnings: 0 };

  const msg =
    "👥 *Referral Program*\n\n" +
    `🔗 *Your Code:* \`${ctx.session.referralCode}\`\n` +
    `👤 *Referrals:* ${refData.count}\n` +
    `💰 *Earnings:* ${refData.earnings.toFixed(4)} SOL\n\n` +
    `Share your referral code with friends. You earn 10% of their trading fees!`;

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard }).catch(() => {});
});

bot.callbackQuery("settings", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const s = ctx.session;
  const notifStatus = s.notificationsEnabled ? "✅ On" : "❌ Off";
  const aiEnabled = ctx.from ? getUserAiEngineEnabled(ctx.from.id) : false;
  const aiStatus = aiEnabled ? "✅ On" : "❌ Off";

  const msg =
    "🔧 *Settings*\n\n" +
    `🔔 Notifications: ${notifStatus}\n` +
    `🤖 AI Trading: ${aiStatus}\n` +
    `📉 Default Slippage: ${s.defaultSlippage}%\n` +
    `💰 Default Trade Size: ${s.defaultTradeSize} SOL\n`;

  await replaceUi(ctx, msg, { parse_mode: "Markdown", reply_markup: settingsKeyboard }).catch(() => {});
});

bot.callbackQuery("toggle_notifications", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  ctx.session.notificationsEnabled = !ctx.session.notificationsEnabled;
  await replaceUi(ctx, 
    `🔔 Notifications ${ctx.session.notificationsEnabled ? "enabled" : "disabled"}.`,
    { reply_markup: settingsKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("toggle_ai_trading", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  const userId = ctx.from.id;
  const current = getUserAiEngineEnabled(userId);
  setUserAiEngineEnabled(userId, !current);
  ctx.session.aiTradingEnabled = !current;
  await replaceUi(ctx, 
    `🤖 AI Trading Engine ${!current ? "enabled" : "disabled"}. Use the AI Trading button on the main menu for full controls.`,
    { reply_markup: settingsKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("set_slippage", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  const slipKeyboard = new InlineKeyboard()
    .text("1%", "slippage_1").text("3%", "slippage_3").text("5%", "slippage_5").row()
    .text("10%", "slippage_10").text("15%", "slippage_15").text("20%", "slippage_20").row()
    .text("⬅️ Back", "back_to_dashboard");

  await replaceUi(ctx, "📉 *Select Default Slippage*", {
    parse_mode: "Markdown", reply_markup: slipKeyboard,
  }).catch(() => {});
});

bot.callbackQuery(/^slippage_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  ctx.session.defaultSlippage = parseInt(ctx.match[1]);
  await replaceUi(ctx, `✅ Default slippage set to *${ctx.match[1]}%*`, {
    parse_mode: "Markdown", reply_markup: settingsKeyboard,
  }).catch(() => {});
});

bot.callbackQuery("support", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("complaintFlow");
});

// --- SolCard Gift Card ---

bot.callbackQuery("solcard", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await replaceUi(ctx, 
    "🃏 *SolCard Gift Card*\n\nRedeem gift cards from popular brands and get credited in SOL.\n\nSelect an option below:",
    { parse_mode: "Markdown", reply_markup: solCardMenuKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("solcard_redeem", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("solCardConversation");
});

bot.callbackQuery("solcard_history", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  const userId = ctx.from.id;
  const subs = getUserSolCards(userId);
  const totalEarned = getSolCardTotalEarned(userId);

  if (subs.length === 0) {
    await replaceUi(ctx, 
      "📜 *My Gift Card History*\n\nNo submissions yet. Use '🃏 Redeem a Gift Card' to get started.",
      { parse_mode: "Markdown", reply_markup: solCardMenuKeyboard },
    ).catch(() => {});
    return;
  }

  let msg = `📜 *My Gift Card History*\n\n💰 *Total Earned:* ${totalEarned.toFixed(2)} SOL\n\n`;
  subs.slice(0, 10).forEach((s, i) => {
    const brand = s.cardTypeId ? getGiftCardTypeName(s.cardTypeId) : "Unknown";
    const statusIcon = s.status === "approved" ? "✅" : s.status === "denied" ? "❌" : "⏳";
    const amountStr = s.approvedAmount ? `${s.approvedAmount.toFixed(2)} SOL` : "-";
    msg += `${i + 1}. ${statusIcon} *${brand}* — ${amountStr}\n`;
  });
  if (subs.length > 10) msg += `\n...and ${subs.length - 10} more`;

  await replaceUi(ctx, msg, {
    parse_mode: "Markdown", reply_markup: solCardMenuKeyboard,
  }).catch(() => {});
});

bot.callbackQuery(/^solcard_approve_(.+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;
  await ctx.conversation.enter("adminSolCardApproveConversation");
});

bot.callbackQuery(/^solcard_deny_(.+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const subId = ctx.match[1];
  denySolCard(subId, ctx.from.id);

  await replaceUi(ctx, `❌ Denied SolCard \`${subId}\`.`, { parse_mode: "Markdown" }).catch(() => {});

  const sub = getSolCardSubmission(subId);
  if (sub) {
    await ctx.api.sendMessage(
      sub.userId,
      "❌ Your Gift card submission was declined. Please contact support if you believe this is an error.",
    );
  }
});

// --- Admin Panel Callbacks ---

bot.callbackQuery("admin_overview", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const totalUsers = getUserCount();
  const pendingDepositCount = getPendingDepositCount();
  const pendingWithdrawalCount = getPendingWithdrawalCount();
  const activePositions = getActivePositionCount();
  const totalTrades = getTotalTradeCount();
  const totalAlerts = getPriceAlertCount();
  const totalWatched = getWatchedTokenCount();

  await replaceUi(ctx, 
    "📊 *Admin Overview*\n\n" +
    `👥 Total Users: *${totalUsers}*\n` +
    `💳 Pending Deposits: *${pendingDepositCount}*\n` +
    `💰 Pending Withdrawals: *${pendingWithdrawalCount}*\n` +
    `📊 Active Positions: *${activePositions}*\n` +
    `📜 Total Trades: *${totalTrades}*\n` +
    `🔔 Active Alerts: *${totalAlerts}*\n` +
    `👁️ Watched Tokens: *${totalWatched}*`,
    { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("admin_users", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const userIds = getAllUserIds();

  if (userIds.length === 0) {
    await replaceUi(ctx, "👥 *Users*\n\nNo users registered yet.", {
      parse_mode: "Markdown", reply_markup: adminBackKeyboard,
    }).catch(() => {});
    return;
  }

  let msg = `👥 *Registered Users (${userIds.length})*\n\n`;
  userIds.forEach((uid, i) => {
    const balance = getBalance(uid);
    msg += `${i + 1}. \`${uid}\` — ${balance.toFixed(4)} SOL\n`;
  });

  await replaceUi(ctx, msg, {
    parse_mode: "Markdown", reply_markup: adminUsersKeyboard,
  }).catch(() => {});
});

bot.callbackQuery("admin_view_user", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;
  await ctx.conversation.enter("adminViewUserConversation");
});

bot.callbackQuery("admin_pending", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const depKeys = Object.keys(getAllPendingDeposits());

  let msg = "⏳ *Pending Requests*\n\n";

  if (depKeys.length === 0) {
    msg += "No pending requests.";
  } else {
    msg += `*Deposits (${depKeys.length}):*\n`;
    const deposits = getAllPendingDeposits();
    depKeys.slice(0, 5).forEach(k => {
      const d = deposits[k];
      msg += `• @${d.username} — ${d.amount} SOL\n`;
    });
    if (depKeys.length > 5) msg += `  ...and ${depKeys.length - 5} more\n`;
  }

  await replaceUi(ctx, msg, {
    parse_mode: "Markdown", reply_markup: adminBackKeyboard,
  }).catch(() => {});
});

bot.callbackQuery("admin_broadcast", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;
  await ctx.conversation.enter("adminBroadcastConversation");
});

bot.callbackQuery("admin_config", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const configured = (v?: string) => v && v.trim() ? "? Configured" : "? Missing";
  const token = BOT_TOKEN;
  const adminId = process.env.ADMIN_ID;
  const solAddr = process.env.SOLANA_DEPOSIT_ADDRESS;
  const rpc = process.env.SOLANA_RPC_URL;

  await replaceUi(ctx,
    "?? *System Configuration*\n\n" +
    `?? Bot Token: ${configured(token)}\n` +
    `?? Admin ID: ${adminId ? "? Configured" : "? Missing"}\n` +
    `?? Deposit Address: ${configured(solAddr)}\n` +
    `?? RPC URL: ${configured(rpc)}`,
    { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
  ).catch(() => {});
});

bot.callbackQuery("admin_solcard_view", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const pending = getPendingSolCards();

  if (pending.length === 0) {
    await replaceUi(ctx, "🃏 *Pending SolCards*\n\nNo pending submissions.", {
      parse_mode: "Markdown", reply_markup: adminSolCardKeyboard,
    }).catch(() => {});
    return;
  }

  let msg = `🃏 *Pending SolCards (${pending.length})*\n\n`;
  pending.forEach((s, i) => {
    const brand = s.cardTypeId ? getGiftCardTypeName(s.cardTypeId) : "Unknown";
    const typeStr = s.photoFileId ? "📸 Photo" : "⌨️ Code";
    msg += `${i + 1}. 👤 \`${s.userId}\` | ${brand} | ${typeStr}\n`;
  });

  await replaceUi(ctx, msg, {
    parse_mode: "Markdown", reply_markup: adminSolCardKeyboard,
  }).catch(() => {});
});

bot.callbackQuery("admin_solcard_user", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;
  await ctx.conversation.enter("adminSolCardUserConversation");
});

bot.callbackQuery("admin_solcard_types", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const allTypes = getAllGiftCardTypes();
  let msg = "🃏 *Gift Card Types*\n\n";
  const typeKeyboard = new InlineKeyboard();

  allTypes.forEach((t, i) => {
    const status = t.active ? "✅" : "❌";
    msg += `${status} ${t.emoji} *${t.name}*\n`;
    typeKeyboard.text(`${status} ${t.emoji} ${t.name}`, `admin_solcard_type_toggle_${t.id}`).row();
  });

  typeKeyboard.text("➕ Add New Type", "admin_solcard_type_add");
  typeKeyboard.row();
  typeKeyboard.text("⬅️ Back to Admin", "admin_back");

  await replaceUi(ctx, msg, {
    parse_mode: "Markdown", reply_markup: typeKeyboard,
  }).catch(() => {});
});

bot.callbackQuery(/^admin_solcard_type_toggle_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;
  toggleGiftCardType(parseInt(ctx.match[1]));
  await replaceUi(ctx, "✅ Toggled gift card type.", { parse_mode: "Markdown", reply_markup: adminSolCardKeyboard }).catch(() => {});
});

bot.callbackQuery("admin_solcard_type_add", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;
  await ctx.conversation.enter("adminSolCardAddTypeConversation");
});

bot.callbackQuery("admin_back", sendAdminDashboard);

// --- Subscription Admin Approval ---

bot.callbackQuery(/^sub_(approve|deny)_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from || ctx.from.id !== Number(process.env.ADMIN_ID)) return;

  const action = ctx.match[1];
  const userId = parseInt(ctx.match[2]);

  if (action === "approve") {
    approveSubscription(userId);
    await replaceUi(ctx, `✅ Subscription approved for user \`${userId}\`. Awaiting screenshot for sniper key activation.`);
    await ctx.api.sendMessage(
      userId,
      "✅ *Subscription Approved!*\n\nYour subscription has been approved. Please upload a screenshot of your payment to activate your sniper key and start trading.",
      { parse_mode: "Markdown" },
    );
  } else {
    await replaceUi(ctx, `❌ Denied subscription request for user \`${userId}\`.`);
    await ctx.api.sendMessage(
      userId,
      "❌ Your subscription request was declined by admin.",
    );
  }
});

// --- Deposit/Withdrawal Admin Approval ---

bot.callbackQuery(/^admin_(approve|deny)_(.+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from || ctx.from.id !== Number(process.env.ADMIN_ID)) return;

  const action = ctx.match[1];
  const reqId = ctx.match[2];
  const record = getPendingDeposit(reqId);

  if (!record) {
    await replaceUi(ctx, "❌ Transaction expired or missing.").catch(() => {});
    return;
  }

  if (action === "approve") {
    const newBal = adjustBalance(record.userId, record.amount);
    setHasDeposited(record.userId);
    incrementDepositCount(record.userId);

    const pts = getActivityPoints(record.userId);

    await replaceUi(ctx, `✅ Approved deposit of ${record.amount} SOL.`);
    await ctx.api.sendMessage(
      record.userId,
      `🎉 Deposit of *${record.amount} SOL* has been approved and your deposit status is now active!\n🏆 Activity Points: *${pts}/100*`,
      { parse_mode: "Markdown" },
    );
  } else {
    await replaceUi(ctx, `❌ Rejected deposit claim.`);
    await ctx.api.sendMessage(
      record.userId,
      "❌ Your deposit proof claim was declined.",
    );
  }
  removePendingDeposit(reqId);
});

bot.callbackQuery(/^admin_withdraw_(approve|deny)_(.+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from || ctx.from.id !== Number(process.env.ADMIN_ID)) return;

  const action = ctx.match[1];
  const reqId = ctx.match[2];
  const record = getPendingWithdrawal(reqId);

  if (!record) {
    await replaceUi(ctx, "❌ Withdrawal request expired or missing.").catch(() => {});
    return;
  }

  if (action === "approve") {
    const newBal = adjustBalance(record.userId, -record.amount);
    await replaceUi(ctx, `✅ Approved withdrawal of ${record.amount} SOL.`);
    await ctx.api.sendMessage(
      record.userId,
      `✅ Withdrawal of *${record.amount} SOL* has been approved and sent to:\n\`${record.address}\``,
      { parse_mode: "Markdown" },
    );
  } else {
    await replaceUi(ctx, `❌ Rejected withdrawal request.`);
    await ctx.api.sendMessage(
      record.userId,
      "❌ Your withdrawal request was declined.",
    );
  }
  removePendingWithdrawal(reqId);
});

// --- New Deposit Flow Admin Approval ---

bot.callbackQuery(/^approve_dep_(\d+)_([\d.]+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from || ctx.from.id !== Number(process.env.ADMIN_ID)) return;

  const userId = parseInt(ctx.match[1]);
  const amount = parseFloat(ctx.match[2]);
  const newBal = adjustBalance(userId, amount);
  setHasDeposited(userId);
  incrementDepositCount(userId);

  const pts = getActivityPoints(userId);

  await replaceUi(ctx, 
    `✅ Approved deposit of *${amount} SOL* for user \`${userId}\`.\n💰 New balance: *${newBal.toFixed(4)} SOL*`,
    { parse_mode: "Markdown" },
  );

  await ctx.api.sendMessage(
    userId,
    `✅ Your deposit of *${amount} SOL* has been approved and credited to your balance!\n🏆 Activity Points: *${pts}/100*`,
    { parse_mode: "Markdown" },
  );
});

bot.callbackQuery(/^deny_dep_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from || ctx.from.id !== Number(process.env.ADMIN_ID)) return;

  const userId = parseInt(ctx.match[1]);

  await replaceUi(ctx, `❌ Denied deposit request for user \`${userId}\`.`);

  await ctx.api.sendMessage(
    userId,
    "❌ Your deposit verification failed. Please contact support if you believe this is an error.",
  );
});

// --- Premium Subscription Admin Approval ---

const TIER_LABELS: Record<number, string> = { 1: "🥉 Bronze", 2: "🥈 Silver", 3: "🥇 Gold", 4: "💎 Diamond" };

bot.callbackQuery(/^approve_prem_(\d+)_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from || ctx.from.id !== Number(process.env.ADMIN_ID)) return;

  const userId = parseInt(ctx.match[1]);
  const tier = parseInt(ctx.match[2]);
  const label = TIER_LABELS[tier] || `Tier ${tier}`;

  setPremiumSubscription(userId, tier);

  await replaceUi(ctx, `✅ Approved *${label}* for user \`${userId}\`. Subscription is active for 30 days.`, { parse_mode: "Markdown" });

  await ctx.api.sendMessage(
    userId,
    `✅ Your *${label}* Premium Subscription has been approved and activated! It is valid for 30 days.`,
    { parse_mode: "Markdown" },
  );
});

bot.callbackQuery(/^deny_prem_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from || ctx.from.id !== Number(process.env.ADMIN_ID)) return;

  const userId = parseInt(ctx.match[1]);

  await replaceUi(ctx, `❌ Denied premium subscription request for user \`${userId}\`.`);

  await ctx.api.sendMessage(
    userId,
    "❌ Your Premium Subscription request was declined by admin.",
  );
});

// --- KYC & Passkey Callbacks ---

bot.callbackQuery("kyc_start", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("kycConversation");
});

bot.callbackQuery("kyc_resubmit", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (!ctx.from) return;
  await ctx.conversation.enter("kycConversation");
});

bot.callbackQuery("change_pin", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  await ctx.conversation.enter("createPasskeyConversation");
});

// --- Admin KYC Management ---

bot.callbackQuery("admin_kyc_list", async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const pending = getPendingKycUsers();
  const totalPending = getPendingKycCount();

  if (pending.length === 0) {
    await replaceUi(ctx, 
      "📋 *Pending KYC*\n\nNo pending KYC submissions.",
      { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
    ).catch(() => {});
    return;
  }

  let msg = `📋 *Pending KYC (${totalPending})*\n\n`;
  const kycListKeyboard = new InlineKeyboard();

  for (let i = 0; i < Math.min(pending.length, 10); i++) {
    const p = pending[i];
    const date = p.kycSubmittedAt ? new Date(p.kycSubmittedAt).toLocaleDateString() : "N/A";
    msg += `${i + 1}. 👤 \`${p.userId}\` — ${p.kycFullName} (${date})\n`;
    kycListKeyboard.text(`👤 ${p.kycFullName.substring(0, 10)}`, `admin_kyc_view_${p.userId}`).row();
  }

  if (pending.length > 10) {
    msg += `\n...and ${pending.length - 10} more`;
  }

  kycListKeyboard.text("⬅️ Back to Admin", "admin_back");

  await replaceUi(ctx, msg, {
    parse_mode: "Markdown", reply_markup: kycListKeyboard,
  }).catch(() => {});
});

bot.callbackQuery(/^admin_kyc_view_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const targetUserId = parseInt(ctx.match[1]);
  const info = getKycInfo(targetUserId);

  if (!info) {
    await replaceUi(ctx, "❌ User not found.", { reply_markup: adminBackKeyboard }).catch(() => {});
    return;
  }

  const date = info.kycSubmittedAt ? new Date(info.kycSubmittedAt).toLocaleString() : "N/A";

  let msg =
    `📋 *KYC Details — User \`${targetUserId}\`*\n\n` +
    `📛 *Name:* ${info.kycFullName || "N/A"}\n` +
    `🎂 *DOB:* ${info.kycDateOfBirth || "N/A"}\n` +
    `🏠 *Address:* ${info.kycAddress || "N/A"}\n` +
    `📧 *Email:* ${info.kycEmail || "N/A"}\n` +
    `📅 *Submitted:* ${date}\n` +
    `📌 *Status:* *${info.kycStatus}*`;

  if (info.kycReviewNotes) {
    msg += `\n📝 *Notes:* ${info.kycReviewNotes}`;
  }

  const viewKeyboard = new InlineKeyboard();
  if (info.kycStatus === "pending") {
    viewKeyboard
      .text("✅ Approve", `admin_kyc_approve_${targetUserId}`)
      .text("❌ Reject", `admin_kyc_reject_${targetUserId}`)
      .row();
  }
  viewKeyboard.text("⬅️ Back to KYC List", "admin_kyc_list");

  await replaceUi(ctx, msg, {
    parse_mode: "Markdown", reply_markup: viewKeyboard,
  }).catch(() => {});

  // Forward the selfie photo if it exists
  if (info.kycSelfieFileId) {
    try {
      await ctx.api.sendPhoto(ctx.from!.id, info.kycSelfieFileId, {
        caption: `🤳 *Selfie — User \`${targetUserId}\`*`,
        parse_mode: "Markdown",
      });
    } catch {}
  }
});

bot.callbackQuery(/^admin_kyc_approve_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const targetUserId = parseInt(ctx.match[1]);
  approveKyc(targetUserId);

  await replaceUi(ctx, `✅ KYC approved for user \`${targetUserId}\`.`, {
    parse_mode: "Markdown",
  }).catch(() => {});

  await ctx.api.sendMessage(
    targetUserId,
    "✅ *KYC Approved!*\n\nYour identity verification has been approved. You now have full access to all trading features.",
    { parse_mode: "Markdown" },
  );
});

bot.callbackQuery(/^admin_kyc_reject_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  await ctx.conversation.enter("adminKycRejectConversation");
});

// --- Admin PIN Reset ---

bot.callbackQuery(/^admin_reset_pin_(\d+)$/, async (ctx) => {
  try { await ctx.answerCallbackQuery(); } catch {}
  if (ctx.from?.id !== Number(process.env.ADMIN_ID)) return;

  const targetUserId = parseInt(ctx.match[1]);
  resetPassKey(targetUserId);

  await replaceUi(ctx, `🔑 PIN reset for user \`${targetUserId}\`. They will be prompted to set a new PIN on next dashboard access.`).catch(() => {});

  await ctx.api.sendMessage(
    targetUserId,
    "🔑 *PIN Reset*\n\nYour security PIN has been reset by the admin. Please set a new PIN when you access the dashboard.",
    { parse_mode: "Markdown" },
  );
});

// --- Photo/Document Screenshot Handler ---

bot.on(":photo", async (ctx) => {
  if (!ctx.from) return;
  const userId = ctx.from.id;

  if (isAwaitingScreenshot(userId)) {
    const sub = db.prepare("SELECT plan FROM subscriptions WHERE userId = ?").get(userId) as { plan: string } | undefined;
    activateTradingSetup(userId, sub?.plan);
    const key = db.prepare("SELECT sniperKey FROM subscriptions WHERE userId = ? AND status = 'active'").get(userId) as { sniperKey: string } | undefined;
    ctx.session.activated = true;
    await replaceUi(ctx, 
      `✅ *Subscription Activated!*\n\nYour Trading Setup plan is now active.\n🔑 *Sniper Key:* \`${key?.sniperKey || "N/A"}\`\n\nYou can now use the *🎯 Sniper* feature.`,
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    );
  }
});

bot.on(":document", async (ctx) => {
  if (!ctx.from) return;
  const userId = ctx.from.id;

  if (isAwaitingScreenshot(userId)) {
    const sub = db.prepare("SELECT plan FROM subscriptions WHERE userId = ?").get(userId) as { plan: string } | undefined;
    activateTradingSetup(userId, sub?.plan);
    const key = db.prepare("SELECT sniperKey FROM subscriptions WHERE userId = ? AND status = 'active'").get(userId) as { sniperKey: string } | undefined;
    ctx.session.activated = true;
    await replaceUi(ctx, 
      `✅ *Subscription Activated!*\n\nYour Trading Setup plan is now active.\n🔑 *Sniper Key:* \`${key?.sniperKey || "N/A"}\`\n\nYou can now use the *🎯 Sniper* feature.`,
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    );
  }
});

// --- Text Fallback (recover from lost/expired conversations) ---

bot.on("message:text", async (ctx: MyContext, next) => {
  try {
    if (!ctx.from) return await next();
    const text = (ctx.message?.text || "").trim();
    // Commands are handled by their own handlers above.
    if (text.startsWith("/")) return await next();

    // If a conversation is active and this update reached us, the conversation
    // did NOT consume it (it is probably waiting for a button or a photo).
    // Nudge the user instead of silently dropping the message.
    let hasActiveConversation = false;
    try {
      const active = ctx.conversation.active();
      hasActiveConversation = Object.values(active).some((n) => n > 0);
    } catch {}
    if (hasActiveConversation) {
      const sent = await ctx.reply(
        "📲 The bot is waiting for a specific step.\n\n" +
        "Please tap a button on the last message, or send the exact input requested.\n" +
        "Use /start to reset.",
        { reply_markup: backToDashboardKeyboard },
      );
      trackUiMessage(ctx, sent);
      return;
    }

    // No active conversation: re-open the dashboard/PIN flow instead of going silent.
    await sendDashboard(ctx);
  } catch (err) {
    console.error("🚨 Text fallback error:", err);
    try {
      await ctx.reply("⚠️ Something went wrong handling that message. Tap /start to continue.");
    } catch {}
  }
});

// --- Admin Command ---

bot.command("admin", async (ctx) => {
  const adminId = Number(process.env.ADMIN_ID);
  if (ctx.from?.id !== adminId) {
    await replaceUi(ctx, "⛔ Unauthorized access block.");
    return;
  }
  await sendAdminDashboard(ctx);
});

// --- Error Handler ---

bot.catch(async (err) => {
  console.error("🚨 Error in bot execution:", err.error);
  console.error("🚨 Update that caused it:", JSON.stringify(err.ctx?.update, null, 2));
  try { await err.ctx?.answerCallbackQuery().catch(() => {}); } catch {}
  if (!err.ctx) return;
  try {
    await replaceUi(err.ctx as any, "⚠️ An unexpected error occurred. Please try again.", {
      reply_markup: backToDashboardKeyboard,
    });
  } catch {
    // Never let the error reply itself hang or crash the update loop.
    try {
      await err.ctx.reply("⚠️ An unexpected error occurred. Tap /start to continue.");
    } catch {}
  }
});

// --- Background Market Snapshot Refresher ---
// Keeps the shared snapshot warm so handlers never wait on DexScreener.
void refreshMarketSnapshot();
const marketInterval = setInterval(() => {
  void refreshMarketSnapshot();
}, 20_000);
marketInterval.unref?.();

// --- Live Price Alert Monitor ---
async function checkPriceAlerts(): Promise<void> {
  const alerts = getPriceAlerts().filter(alert => !alert.triggered);
  if (alerts.length === 0) return;

  const snapshot = await getTrackedMarketSnapshot().catch(() => null);
  if (!snapshot) return;

  for (const alert of alerts) {
    const token = getTrackedToken(alert.token);
    const quote = token ? snapshot.quotes[token.key] : undefined;
    if (!quote || quote.stale || quote.priceUsd <= 0) continue;

    const hit = alert.direction === "above"
      ? quote.priceUsd >= alert.targetPrice
      : quote.priceUsd <= alert.targetPrice;
    if (!hit) continue;

    markPriceAlertTriggered(alert.id);
    await bot.api.sendMessage(
      alert.userId,
      `?? *Price Alert Triggered*\n\n` +
      `?? *${token?.symbol || alert.token}* is now $${formatPrice(quote.priceUsd)}\n` +
      `?? Target: ${alert.direction === "above" ? "above" : "below"} $${formatPrice(alert.targetPrice)}`,
      { parse_mode: "Markdown" },
    ).catch(() => {});
  }
}

const alertInterval = setInterval(async () => {
  try {
    await checkPriceAlerts();
  } catch (e) {
    console.error("Price alert monitor error:", e);
  }
}, 60_000);

// --- Global AI Engine Cycle ---
const aiInterval = setInterval(async () => {
  try {
    const strategies = getEnabledAiStrategies();
    const userIds = [...new Set(strategies.map(s => s.userId))];
    for (const userId of userIds) {
      try {
        const notifications = await runAiCycleForUser(userId);
        for (const notif of notifications) {
          try {
            await bot.api.sendMessage(userId, notif, { parse_mode: "Markdown" });
          } catch {}
        }
      } catch (e) {
        console.error(`AI cycle error for user ${userId}:`, e);
      }
    }
  } catch (e) {
    console.error("AI cycle global error:", e);
  }
}, 45_000);

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception:", err);
});

let shuttingDown = false;
const shutdown = async (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down bot...`);
  clearInterval(alertInterval);
  clearInterval(aiInterval);
  clearInterval(marketInterval);
  try { await bot.stop(); } catch (e) { console.error("Error stopping bot:", e); }
  releaseInstanceLock();
  process.exit(0);
};
process.once("SIGINT", () => { void shutdown("SIGINT"); });
process.once("SIGTERM", () => { void shutdown("SIGTERM"); });

if (!acquireInstanceLock()) {
  process.exit(1);
}

bot.start({
  // Process updates that arrived while the bot was offline instead of dropping
  // them. Dropping them is why taps made during downtime looked unresponsive.
  drop_pending_updates: false,
  onStart: (info) => console.log(`? Solana Bot initialized as @${info.username}`),
}).catch((err) => {
  console.error("?? Failed to start bot:", err);
  releaseInstanceLock();
  process.exit(1);
});
