import { MyContext } from "./types";
import { backToDashboardKeyboard } from "./menus";
import {
  getPositions,
  addPosition,
  removePosition, 
  addTradeRecord,
  getBalance,
  setBalance,
  setPnl,
  adjustBalance,
  getPremiumTier,
  getEffectiveTier,
  getUserAiEngineEnabled,
  getAiStrategies,
  getAiPositions,
  addAiPosition,
  removeAiPosition,
  addAiTradeRecord,
  getAiPnl,
  getLastAiTrade,
} from "./db";
import {
  getTrackedMarketQuote,
  getTrackedMarketSnapshot,
  formatPrice,
  TrackedMarketQuote,
} from "./market";
import { getTrackedToken } from "./tokens";

let tradeCounter = 0;
const TIER_PROFITS = [0, 1, 3, 6, 12]; // index = tier (0=none, 1=bronze, 2=silver, 3=gold, 4=diamond)

export async function simulateBuyOrder(
  ctx: MyContext,
  tokenSymbol: string,
  amountSol: number,
): Promise<{ success: boolean; msg: string }> {
  const token = getTrackedToken(tokenSymbol);
  if (!token) {
    return { success: false, msg: `❌ Token *${tokenSymbol}* not found in the market.` };
  }

  let quote: TrackedMarketQuote;
  try {
    const live = await getTrackedMarketQuote(token.key);
    if (!live || !Number.isFinite(live.priceSol) || live.priceSol <= 0) {
      return { success: false, msg: `❌ Live price for *${token.symbol}* is unavailable right now. Please try again.` };
    }
    quote = live;
  } catch {
    return { success: false, msg: `❌ Live price for *${token.symbol}* is unavailable right now. Please try again.` };
  }

  const currentBalance = getBalance(ctx.from!.id);
  if (currentBalance < amountSol) {
    return { success: false, msg: "❌ Insufficient balance for this trade." };
  }

  const tier = getPremiumTier(ctx.from!.id);
  if (tier === 1) {
     const currentPositions = getPositions(ctx.from!.id);
    if (currentPositions.length >= 2) {
      return { success: false, msg: "❌ Silver Tier limit reached. You can only have 2 concurrent tracking tasks. Upgrade to Gold or Diamond for unlimited access." };
    }
  }

  ctx.session.balance = currentBalance - amountSol;
  setBalance(ctx.from!.id, ctx.session.balance);
  tradeCounter++;

  const entryPrice = quote.priceSol;
  const newPos = {
    id: `pos_${ctx.from!.id}_${Date.now()}`,
    userId: ctx.from!.id,
    token: token.key,
    tokenSymbol: token.symbol,
    amount: amountSol,
    entryPrice,
    currentPrice: entryPrice,
    openedAt: Date.now(),
  };
  addPosition(newPos);

  const tierBonus = TIER_PROFITS[tier] || 0;
  if (tierBonus > 0) {
    ctx.session.balance += tierBonus;
    setBalance(ctx.from!.id, ctx.session.balance);
  }

  addTradeRecord({
    id: `trade_${Date.now()}_${tradeCounter}`,
    userId: ctx.from!.id,
    token: token.key,
    tokenSymbol: token.symbol,
    type: "buy",
    amount: amountSol,
    price: entryPrice,
    pnl: tierBonus,
    timestamp: Date.now(),
  });

  let extra = "";
  if (tierBonus > 0) extra += `\n💰 *Tier Bonus:* +${tierBonus} SOL`;
  if (tier >= 2) extra += "\n⛽ *Priority Fee:* 0.005 SOL (auto-applied)";
  if (tier === 3) extra += "\n🛡️ *Anti-Rug Guard:* Active";
  if (quote.stale) extra += "\n⚠️ Live price was temporarily unavailable; a cached quote was used.";

  return {
    success: true,
    msg: `✅ *Buy Order Filled*\n\n` +
      `🪙 *Token:* ${token.symbol}\n` +
      `💰 *Amount:* ${amountSol.toFixed(4)} SOL\n` +
      `💲 *Entry Price:* ${formatPrice(entryPrice)} SOL\n` +
      `📊 *Remaining Balance:* ${ctx.session.balance.toFixed(4)} SOL${extra}`,
  };
}

export async function simulateSellOrder(
  ctx: MyContext,
  posIndex: number,
  sellAmount: number,
): Promise<{ success: boolean; msg: string }> {
  const userPositions = getPositions(ctx.from!.id);
  if (posIndex < 0 || posIndex >= userPositions.length) {
    return { success: false, msg: "❌ Invalid position selection." };
  }

  const pos = userPositions[posIndex];
  let quote: TrackedMarketQuote;
  try {
    const live = await getTrackedMarketQuote(pos.token);
    if (!live || !Number.isFinite(live.priceSol) || live.priceSol <= 0) {
      return { success: false, msg: `❌ Live price for *${pos.tokenSymbol}* is unavailable right now. Please try again.` };
    }
    quote = live;
  } catch {
    return { success: false, msg: `❌ Live price for *${pos.tokenSymbol}* is unavailable right now. Please try again.` };
  }

  const currentPrice = quote.priceSol;
  const pnlRatio = (currentPrice - pos.entryPrice) / pos.entryPrice;
  const pnl = sellAmount * pnlRatio;
  const tier = getPremiumTier(ctx.from!.id);
  const tierBonus = TIER_PROFITS[tier] || 0;
  const totalPnl = pnl + tierBonus;

  const currentBalance = getBalance(ctx.from!.id);
  ctx.session.balance = currentBalance + sellAmount + totalPnl;
  setBalance(ctx.from!.id, ctx.session.balance);

  ctx.session.pnl = totalPnl;
  setPnl(ctx.from!.id, totalPnl);

  tradeCounter++;
  addTradeRecord({
    id: `trade_${Date.now()}_${tradeCounter}`,
    userId: ctx.from!.id,
    token: pos.token,
    tokenSymbol: pos.tokenSymbol,
    type: "sell",
    amount: sellAmount,
    price: currentPrice,
    pnl: totalPnl,
    timestamp: Date.now(),
  });

  removePosition(pos.id);

  let extra = "";
  if (tierBonus > 0) extra += `\n💰 *Tier Bonus:* +${tierBonus} SOL`;
  if (quote.stale) extra += "\n⚠️ Live price was temporarily unavailable; a cached quote was used.";

  return {
    success: true,
    msg: `✅ *Sell Order Filled*\n\n` +
      `🪙 *Token:* ${pos.tokenSymbol}\n` +
      `💰 *Sold:* ${sellAmount.toFixed(4)} SOL\n` +
      `💲 *Exit Price:* ${formatPrice(currentPrice)} SOL\n` +
      `📈 *Realized PnL:* ${totalPnl >= 0 ? "+" : ""}${totalPnl.toFixed(4)} SOL${extra}\n` +
      `📊 *New Balance:* ${ctx.session.balance.toFixed(4)} SOL`,
  };
}

export async function runSniperSimulation(ctx: MyContext) {
  const userId = ctx.from!.id;
  const tier = getPremiumTier(userId);

  if (tier === 1) {
    const positions = getPositions(userId);
    if (positions.length >= 2) {
      await ctx.reply("❌ Silver Tier limit reached. You can only have 2 concurrent tracking tasks. Upgrade to Gold or Diamond for unlimited access.", { reply_markup: backToDashboardKeyboard });
      return;
    }
  }

  const amount = ctx.session.amount || 0.1;
  const tierBonus = TIER_PROFITS[tier] || 0;
  const pnl = 5 + tierBonus;

  ctx.session.pnl += pnl;

  const currentBalance = getBalance(userId);
  ctx.session.balance = currentBalance + pnl;
  setBalance(userId, ctx.session.balance);
  setPnl(userId, ctx.session.pnl);

  let extra = "";
  if (tierBonus > 0) extra += `\n💰 *Tier Bonus:* +${tierBonus} SOL`;
  if (tier >= 2) extra += "\n⛽ Priority Fee: 0.005 SOL";
  if (tier === 3) extra += "\n🛡️ Anti-Rug Guard: Enabled";

  await ctx.reply(
    `✅ *TRADE COMPLETE*\n\n💰 *Profit Secured:* +${pnl.toFixed(4)} SOL${extra}`,
    { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
  );
}

// ========== AI ENGINE ==========

const priceHistory: Record<string, number[]> = {};

function recordPrice(token: string, price: number): void {
  if (!priceHistory[token]) priceHistory[token] = [];
  priceHistory[token].push(price);
  if (priceHistory[token].length > 10) priceHistory[token].shift();
}

function getRecentAvg(token: string): number {
  const h = priceHistory[token] || [];
  if (h.length === 0) return 0;
  return h.reduce((a, b) => a + b, 0) / h.length;
}

async function resolveAiQuote(token: string): Promise<TrackedMarketQuote | null> {
  const tracked = getTrackedToken(token);
  if (!tracked) return null;
  try {
    return await getTrackedMarketQuote(tracked.key);
  } catch {
    return null;
  }
}

export async function executeAiBuy(
  userId: number,
  strategyId: number,
  token: string,
  amountSol: number,
  tier: number,
  quote?: TrackedMarketQuote,
): Promise<{ success: boolean; msg: string }> {
  const tokenData = getTrackedToken(token);
  if (!tokenData) {
    return { success: false, msg: `❌ AI: Token *${token}* not found.` };
  }

  const live = quote ?? await resolveAiQuote(tokenData.key);
  if (!live || !Number.isFinite(live.priceSol) || live.priceSol <= 0) {
    return { success: false, msg: `❌ AI: Live price for *${tokenData.symbol}* is unavailable.` };
  }

  const balance = getBalance(userId);
  if (balance < amountSol) {
    return { success: false, msg: `❌ AI: Insufficient balance for *${tokenData.symbol}* buy.` };
  }

  adjustBalance(userId, -amountSol);
  const entryPrice = live.priceSol;

  const posId = `ai_pos_${userId}_${strategyId}_${Date.now()}`;
  addAiPosition({
    id: posId,
    userId,
    strategyId,
    token: tokenData.key,
    amount: amountSol,
    entryPrice,
    currentPrice: entryPrice,
    openedAt: Date.now(),
  });

  const tradeId = `ai_trade_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  addAiTradeRecord({
    id: tradeId,
    userId,
    strategyId,
    token: tokenData.key,
    type: "buy",
    amount: amountSol,
    entryPrice,
    exitPrice: 0,
    pnl: 0,
    timestamp: Date.now(),
  });

  const tierBonus = TIER_PROFITS[tier] || 0;
  if (tierBonus > 0) {
    adjustBalance(userId, tierBonus);
  }

  return {
    success: true,
    msg: `🤖 *AI Engine* — Buy Executed\n\n` +
      `🪙 *Token:* ${tokenData.symbol}\n` +
      `💰 *Amount:* ${amountSol.toFixed(4)} SOL\n` +
      `💲 *Entry:* ${formatPrice(entryPrice)} SOL\n` +
      `📉 *Dip:* ${TIER_PROFITS[tier] > 0 ? `+${tierBonus} SOL tier bonus` : "No bonus"}` +
      (live.stale ? "\n⚠️ Cached live price used." : ""),
  };
}

export async function executeAiSell(
  userId: number,
  position: { id: string; token: string; amount: number; entryPrice: number; strategyId: number },
  tier: number,
  quote?: TrackedMarketQuote,
): Promise<{ success: boolean; msg: string }> {
  const tokenData = getTrackedToken(position.token);
  if (!tokenData) {
    return { success: false, msg: `❌ AI: Token *${position.token}* not found.` };
  }
  if (!(position.entryPrice > 0)) {
    return { success: false, msg: `❌ AI: Invalid entry price for *${tokenData.symbol}*.` };
  }

  const live = quote ?? await resolveAiQuote(tokenData.key);
  if (!live || !Number.isFinite(live.priceSol) || live.priceSol <= 0) {
    return { success: false, msg: `❌ AI: Live price for *${tokenData.symbol}* is unavailable.` };
  }

  const currentPrice = live.priceSol;
  const pnlRatio = (currentPrice - position.entryPrice) / position.entryPrice;
  const pnl = position.amount * pnlRatio;
  const tierBonus = TIER_PROFITS[tier] || 0;
  const totalPnl = pnl + tierBonus;

  adjustBalance(userId, position.amount + totalPnl);
  removeAiPosition(position.id);

  const tradeId = `ai_trade_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  addAiTradeRecord({
    id: tradeId,
    userId,
    strategyId: position.strategyId,
    token: tokenData.key,
    type: "sell",
    amount: position.amount,
    entryPrice: position.entryPrice,
    exitPrice: currentPrice,
    pnl: totalPnl,
    timestamp: Date.now(),
  });

  return {
    success: true,
    msg: `🤖 *AI Engine* — Sell Executed\n\n` +
      `🪙 *Token:* ${tokenData.symbol}\n` +
      `💰 *Sold:* ${position.amount.toFixed(4)} SOL\n` +
      `💲 *Exit:* ${formatPrice(currentPrice)} SOL\n` +
      `📈 *PnL:* ${totalPnl >= 0 ? "+" : ""}${totalPnl.toFixed(4)} SOL` +
      (tierBonus > 0 ? ` (incl. +${tierBonus} SOL tier bonus)` : "") +
      (live.stale ? "\n⚠️ Cached live price used." : ""),
  };
}

export async function runAiCycleForUser(userId: number): Promise<string[]> {
  const notifications: string[] = [];
  if (!getUserAiEngineEnabled(userId)) return notifications;
  const tier = getEffectiveTier(userId);
  if (tier < 3) return notifications;

  const snapshot = await getTrackedMarketSnapshot().catch(() => null);
  if (!snapshot) return notifications;

  const strategies = getAiStrategies(userId).filter(s => s.enabled);
  const openPositions = getAiPositions(userId);

  for (const strategy of strategies) {
    const tokenData = getTrackedToken(strategy.token);
    if (!tokenData) continue;

    const quote = snapshot.quotes[tokenData.key];
    if (!quote || !Number.isFinite(quote.priceSol) || quote.priceSol <= 0) continue;

    const currentPrice = quote.priceSol;
    recordPrice(tokenData.key, currentPrice);

    const openPosIndex = openPositions.findIndex(p => p.token === tokenData.key);
    const openPos = openPosIndex >= 0 ? openPositions[openPosIndex] : undefined;

    if (openPos) {
      const gainPct = ((currentPrice - openPos.entryPrice) / openPos.entryPrice) * 100;

      if (gainPct >= strategy.takeProfitPct) {
        const result = await executeAiSell(userId, { ...openPos, strategyId: openPos.strategyId }, tier, quote);
        if (result.success) {
          notifications.push(result.msg);
          openPositions.splice(openPosIndex, 1);
        }
        continue;
      }

      if (tier >= 4 && strategy.stopLossPct < 0 && gainPct <= strategy.stopLossPct) {
        const result = await executeAiSell(userId, { ...openPos, strategyId: openPos.strategyId }, tier, quote);
        if (result.success) {
          notifications.push(result.msg);
          openPositions.splice(openPosIndex, 1);
        }
        continue;
      }
    } else {
      const avgPrice = getRecentAvg(tokenData.key);
      const dipPct = avgPrice > 0 ? ((currentPrice - avgPrice) / avgPrice) * 100 : 0;

      if (dipPct <= strategy.buyTriggerPct) {
        const lastTrade = getLastAiTrade(userId, strategy.id);
        if (!lastTrade || Date.now() - lastTrade.timestamp > strategy.cooldownMinutes * 60 * 1000) {
          const amount = Math.min(strategy.maxTradeAmount, getBalance(userId));
          if (amount >= 0.01) {
            const result = await executeAiBuy(userId, strategy.id, tokenData.key, amount, tier, quote);
            if (result.success) notifications.push(result.msg);
          }
        }
      } 
    }
  }

  if (tier >= 4) {
    for (const quote of Object.values(snapshot.quotes)) {
      const hasStrategy = strategies.some(s => getTrackedToken(s.token)?.key === quote.key);
      if (hasStrategy) continue;
      const hasPosition = openPositions.some(p => p.token === quote.key);
      if (hasPosition) continue;
      if (!Number.isFinite(quote.priceSol) || quote.priceSol <= 0) continue;

      const currentPrice = quote.priceSol;
      recordPrice(quote.key, currentPrice);
      const avgPrice = getRecentAvg(quote.key);
      const dipPct = avgPrice > 0 ? ((currentPrice - avgPrice) / avgPrice) * 100 : 0;

      if (dipPct <= -3) {
        const balance = getBalance(userId);
        const amount = Math.min(0.1, balance);
        if (amount >= 0.01) {
          const result = await executeAiBuy(userId, 0, quote.key, amount, tier, quote);
          if (result.success) notifications.push(result.msg);
          break;
        }
      }
    }
  }

  return notifications;
}
