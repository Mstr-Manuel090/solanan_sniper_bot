import { MyContext, MyConversation } from "./types";
import {
  backToDashboardKeyboard,
  subscriptionDurationKeyboard,
  subscriptionPaymentKeyboard,
  adminMainKeyboard,
  adminBackKeyboard,
  solCardMenuKeyboard,
  adminSolCardKeyboard,
} from "./menus";
import { InlineKeyboard } from "grammy";
import {
  getPositions,
  addPendingDeposit,
  addPendingWithdrawal,
  getBalance,
  adjustBalance,
  addTradeRecord,
  createPendingSubscription,
  getAllUserIds,
  addAiStrategy,
  getActivityPoints,
  getPremiumTier,
  addSolCardSubmission,
  getSolCardSubmission,
  approveSolCard,
  denySolCard,
  setHasDeposited,
  incrementDepositCount,
  getActiveGiftCardTypes,
  getUserSolCards,
  getSolCardTotalEarned,
  addGiftCardType,
  getGiftCardTypeName,
  setPassKey,
  verifyPassKey,
  updateLastPasskeyEntry,
  submitKyc,
  getKycStatus,
  getKycInfo,
  approveKyc,
  rejectKyc,
  resetPassKey,
} from "./db";
import { simulateBuyOrder, simulateSellOrder, runSniperSimulation } from "./engine";
import { formatPrice } from "./market";
import { TRACKED_TOKENS, TRACKED_TOKEN_KEYS } from "./tokens";
import { replaceUi } from "./uiMessages";
import { renderDashboard } from "./dashboard";

function normalizeDigits(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660)) // Arabic-Indic
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0)) // Extended Arabic-Indic
    .replace(/[\uFF10-\uFF19]/g, (d) => String(d.charCodeAt(0) - 0xFF10)); // Full-width
}

// Accepts DD/MM/YYYY, D/M/YYYY and ISO YYYY-MM-DD, with any common separator
// (. - / space and unicode slashes) and non-ASCII/full-width digits. Returns a
// normalized "DD/MM/YYYY" string, or null if it is not a valid calendar date.
function parseDateOfBirth(raw: string): string | null {
  let s = normalizeDigits(String(raw || ""));
  s = s.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "");
  s = s.replace(/[^0-9]+/g, "/").replace(/^\/+|\/+$/g, "");
  let parts = s.split("/").filter((p) => p.length > 0);
  if (parts.length === 1 && parts[0].length === 8) {
    parts = [parts[0].slice(0, 2), parts[0].slice(2, 4), parts[0].slice(4, 8)];
  }
  if (parts.length !== 3) return null;
  const [a, b, c] = parts;
  let day: number, month: number, year: number;
  if (c.length === 4) {
    day = parseInt(a, 10);
    month = parseInt(b, 10);
    year = parseInt(c, 10);
  } else if (a.length === 4) {
    year = parseInt(a, 10);
    month = parseInt(b, 10);
    day = parseInt(c, 10);
  } else {
    return null;
  }
  if (year < 1900 || year > new Date().getUTCFullYear()) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
}

export async function tradingSetupConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const masterWallet = process.env.SOLANA_DEPOSIT_ADDRESS || "Not Configured";

    await conversation.external((ctx) => replaceUi(ctx, 
      "⚙️ *Trading Setup: Step 1*\n\nSelect your preferred subscription plan:",
      { parse_mode: "Markdown", reply_markup: subscriptionDurationKeyboard },
    ));

    const planCallback = await conversation.waitForCallbackQuery([
      "sub_1week",
      "sub_2weeks",
      "sub_1month",
    ]);
    await planCallback.answerCallbackQuery();

    let selectedPlan = "";
    let requiredCost = "";

    if (planCallback.callbackQuery.data === "sub_1week") {
      selectedPlan = "1 Week License";
      requiredCost = "1.5 SOL";
    } else if (planCallback.callbackQuery.data === "sub_2weeks") {
      selectedPlan = "2 Weeks License";
      requiredCost = "3 SOL";
    } else {
      selectedPlan = "1 Month License";
      requiredCost = "10 SOL";
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      `💳 *Payment Required*\n\n` +
      `📦 *Plan:* ${selectedPlan}\n` +
      `💰 *Cost:* ${requiredCost}\n\n` +
      `Send exactly *${requiredCost}* to the bot deposit address:\n` +
      `\`${masterWallet}\`\n\n` +
      `After sending, click the button below.`,
      { parse_mode: "Markdown", reply_markup: subscriptionPaymentKeyboard },
    ));

    const paymentCallback = await conversation.waitForCallbackQuery("sub_paid");
    await paymentCallback.answerCallbackQuery();

    const userId = ctx.from!.id;
    const username = ctx.from!.username || "UnknownUser";
    const amount = parseFloat(requiredCost);

    createPendingSubscription(userId, selectedPlan, amount);

    const adminId = Number(process.env.ADMIN_ID);
    const adminKeyboard = new InlineKeyboard()
      .text("✅ Approve Payment", `sub_approve_${userId}`)
      .text("❌ Deny", `sub_deny_${userId}`);

    await conversation.external((ctx) => ctx.api.sendMessage(
      adminId,
      `🚨 *NEW SUBSCRIPTION REQUEST*\n\n👤 *User:* \`@${username.replace(/_/g, "\\_")}\` (\`${userId}\`)\n📦 *Plan:* ${selectedPlan}\n💰 *Amount:* ${requiredCost}`,
      { parse_mode: "Markdown", reply_markup: adminKeyboard },
    ));

    await conversation.external((ctx) => replaceUi(ctx, 
      "⏳ Your subscription payment is pending admin approval. You'll be notified once confirmed.",
      { reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (tradingSetupConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function submitDepositProofConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const adminId = Number(process.env.ADMIN_ID);

    await conversation.external((ctx) => replaceUi(ctx, "✍️ Enter the *Amount of SOL* you deposited:", {
      parse_mode: "Markdown",
    }));
    const amountCtx = await conversation.waitFor("message:text");
    const amount = parseFloat(amountCtx.message?.text || "0");

    await conversation.external((ctx) => replaceUi(ctx, "🔗 Paste your *Solana Transaction Signature / Hash*:", {
      parse_mode: "Markdown",
    }));
    const txCtx = await conversation.waitFor("message:text");
    const txHash = txCtx.message?.text || "None";

    const userId = ctx.from!.id;
    const username = ctx.from!.username || "UnknownUser";
    const requestId = `req_${userId}_${Date.now()}`;

    addPendingDeposit(requestId, { userId, username, amount, txHash });

    const adminKeyboard = new InlineKeyboard()
      .text("✅ Approve", `admin_approve_${requestId}`)
      .text("❌ Deny", `admin_deny_${requestId}`);

    if (Number.isFinite(adminId)) {
      try {
        await conversation.external((ctx) => ctx.api.sendMessage(
          adminId,
          `🚨 *NEW DEPOSIT SUBMISSION*\n\n👤 *User:* \`@${username.replace(/_/g, "\\_")}\`\n💰 *Amount:* ${amount} SOL\n📑 *Hash:* \`${txHash}\``,
          { parse_mode: "Markdown", reply_markup: adminKeyboard },
        ));
      } catch (notifyErr) {
        // A failed admin notification must not abort the user's deposit flow.
        console.error("🚨 Failed to notify admin about deposit proof:", notifyErr);
      }
    } else {
      console.error("🚨 ADMIN_ID is not configured; deposit proof not forwarded.");
    }

    await conversation.external((ctx) => replaceUi(ctx, "✅ Proof submitted. Awaiting admin review.", {
      reply_markup: backToDashboardKeyboard,
    }));
  } catch (err) {
    console.error(`🚨 Conversation error (submitDepositProofConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function depositFlow(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "📥 *Deposit Funds*\n\nPlease enter the amount of SOL you want to deposit:",
      { parse_mode: "Markdown" },
    ));

    let amount = NaN;
    while (true) {
      const amountCtx = await conversation.waitFor("message:text");
      amount = parseFloat(amountCtx.message?.text || "");
      if (!isNaN(amount) && amount > 0) break;
      await conversation.external((ctx) => replaceUi(ctx, 
        "⚠️ Invalid amount. Please enter a proper numerical value (e.g., 0.5, 1, 2.5):",
      ));
    }

    const wallet = process.env.SOLANA_DEPOSIT_ADDRESS || "Not Configured";

    const depositKeyboard = new InlineKeyboard()
      .text("✅ I have deposited", "confirm_deposit_sent")
      .row()
      .text("⬅️ Back to Dashboard", "back_to_dashboard");

    await conversation.external((ctx) => replaceUi(ctx, 
      `💰 *Deposit Request Details*\n` +
      `Amount to Send: *${amount}* SOL\n\n` +
      `Please send the exact amount of SOL directly to the secure platform bot deposit address below:\n\n` +
      `\`${wallet}\` (Tap text to copy)\n\n` +
      `After completing the transaction on-chain, click the button below to alert the admin for manual verification.`,
      { parse_mode: "Markdown", reply_markup: depositKeyboard },
    ));

    const confirmCtx = await conversation.waitForCallbackQuery([
      "confirm_deposit_sent",
      "back_to_dashboard",
    ]);
    await confirmCtx.answerCallbackQuery();

    if (confirmCtx.callbackQuery.data === "back_to_dashboard") {
      return;
    }

    const userId = ctx.from!.id;
    const username = ctx.from!.username || "UnknownUser";

    const adminId = Number(process.env.ADMIN_ID);
    const adminKeyboard = new InlineKeyboard()
      .text("✅ Approve", `approve_dep_${userId}_${amount}`)
      .text("❌ Deny", `deny_dep_${userId}`);

    if (Number.isFinite(adminId)) {
      try {
        await conversation.external((ctx) => ctx.api.sendMessage(
          adminId,
          `🚨 *PENDING DEPOSIT REVIEW*\n\n` +
          `👤 *User:* @${username.replace(/_/g, "\\_")} (ID: \`${userId}\`)\n` +
          `💰 *Declared Amount:* ${amount} SOL`,
          { parse_mode: "Markdown", reply_markup: adminKeyboard },
        ));
      } catch (notifyErr) {
        // A failed admin notification must not abort the user's deposit flow.
        console.error("🚨 Failed to notify admin about deposit:", notifyErr);
      }
    } else {
      console.error("🚨 ADMIN_ID is not configured; deposit not forwarded.");
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "✅ Your deposit notification has been sent to the admin. You will be notified once it is reviewed.",
      { reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (depositFlow):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function buyTokenConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "📉 *Buy Order*\n\nEnter the *token symbol* you want to buy (e.g. TRUMP, BONK, WIF):",
      { parse_mode: "Markdown" },
    ));
    const tokenCtx = await conversation.waitFor("message:text");
    const symbol = tokenCtx.message?.text?.trim().toUpperCase() || "";

    await conversation.external((ctx) => replaceUi(ctx, 
      `🪙 *Token:* ${symbol}\n\nEnter the amount in *SOL* to spend:`,
      { parse_mode: "Markdown" },
    ));
    const amountCtx = await conversation.waitFor("message:text");
    const amount = parseFloat(amountCtx.message?.text || "0");

    if (amount <= 0) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid amount. Please try again.", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    const result = await conversation.external((ctx) => simulateBuyOrder(ctx, symbol, amount));

    await conversation.external((ctx) => replaceUi(ctx, result.msg, {
      parse_mode: "Markdown", reply_markup: backToDashboardKeyboard,
    }));
  } catch (err) {
    console.error(`🚨 Conversation error (buyTokenConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function sellTokenConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const userPositions = getPositions(ctx.from!.id);

    if (userPositions.length === 0) {
      await conversation.external((ctx) => replaceUi(ctx, "📭 *No open positions* to sell.", {
        parse_mode: "Markdown",
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    let msg = "📈 *Sell Order*\n\n*Your Open Positions:*\n\n";
    const posButtons: string[] = [];
    userPositions.forEach((p, i) => {
      msg += `${i + 1}. 🪙 *${p.tokenSymbol}* | ${p.amount.toFixed(4)} SOL @ ${formatPrice(p.entryPrice)} SOL\n`;
      posButtons.push(`sell_pos_${i}`);
    });

    const posKeyboard = new InlineKeyboard();
    userPositions.forEach((_, i) => {
      posKeyboard.text(`#${i + 1} ${_.tokenSymbol}`, `sell_pos_${i}`).row();
    });
    posKeyboard.text("⬅️ Cancel", "back_to_dashboard");

    await conversation.external((ctx) => replaceUi(ctx, msg + "\nSelect a position to sell:", {
      parse_mode: "Markdown",
      reply_markup: posKeyboard,
    }));

    const selection = await conversation.waitForCallbackQuery(
      posButtons.concat(["back_to_dashboard"]),
    )
    await selection.answerCallbackQuery();

    if (selection.callbackQuery.data === "back_to_dashboard") return;

    const posIndex = parseInt(selection.callbackQuery.data.replace("sell_pos_", ""));
    const selectedPos = userPositions[posIndex];

    await conversation.external((ctx) => replaceUi(ctx, 
      `📤 Enter amount of *SOL* to sell from *${selectedPos.tokenSymbol}* (max ${selectedPos.amount.toFixed(4)}):`,
      { parse_mode: "Markdown" },
    ));
    const amountCtx = await conversation.waitFor("message:text");
    const sellAmount = parseFloat(amountCtx.message?.text || "0");

    if (sellAmount <= 0 || sellAmount > selectedPos.amount) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid amount. Sale cancelled.", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    const result = await conversation.external((ctx) => simulateSellOrder(ctx, posIndex, sellAmount));

    await conversation.external((ctx) => replaceUi(ctx, result.msg, {
      parse_mode: "Markdown", reply_markup: backToDashboardKeyboard,
    }));
  } catch (err) {
    console.error(`🚨 Conversation error (sellTokenConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function withdrawConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, "💰 *Withdrawal*\n\nEnter the amount of *SOL* to withdraw:", {
      parse_mode: "Markdown",
    }));
    const amountCtx = await conversation.waitFor("message:text");
    const amount = parseFloat(amountCtx.message?.text || "0");

    const balance = getBalance(ctx.from!.id);
    if (amount <= 0 || amount > balance) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid amount or insufficient balance.", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    const pts = getActivityPoints(ctx.from!.id);
    if (pts < 100) {
      const needed = 9 - Math.min(9, Math.floor(pts / 100 * 9));
      await conversation.external((ctx) => replaceUi(ctx, 
        `❌ *Withdrawal Locked*\n\n` +
        `You need *100 Activity Points* to withdraw. You currently have *${pts}*.\n\n` +
        `Make *${needed} more deposit(s)* to unlock withdrawals.\n\n` +
        `Each approved deposit gives you ~11 points.`,
        { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
      ));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, "🔗 Enter your *Solana wallet address* for the withdrawal:", {
      parse_mode: "Markdown",
    }));
    const addrCtx = await conversation.waitFor("message:text");
    const address = addrCtx.message?.text?.trim() || "None";

    const userId = ctx.from!.id;
    const username = ctx.from!.username || "UnknownUser";
    const requestId = `wd_${userId}_${Date.now()}`;
    addPendingWithdrawal(requestId, { userId, username, amount, address, timestamp: Date.now() });

    const adminId = Number(process.env.ADMIN_ID);
    const adminKeyboard = new InlineKeyboard()
      .text("✅ Approve", `admin_withdraw_approve_${requestId}`)
      .text("❌ Deny", `admin_withdraw_deny_${requestId}`);

    await conversation.external((ctx) => ctx.api.sendMessage(
      adminId,
      `🚨 *NEW WITHDRAWAL REQUEST*\n\n👤 *User:* \`@${username.replace(/_/g, "\\_")}\`\n💰 *Amount:* ${amount} SOL\n📬 *Address:* \`${address}\``,
      { parse_mode: "Markdown", reply_markup: adminKeyboard },
    ));

    await conversation.external((ctx) => replaceUi(ctx, 
      `✅ Withdrawal request for *${amount} SOL* submitted for admin approval.`,
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (withdrawConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function sniperConfigConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "🎯 *Sniper Configuration*\n\nEnter *slippage tolerance %* (e.g. 5):",
      { parse_mode: "Markdown" },
    ));
    const slipCtx = await conversation.waitFor("message:text");
    ctx.session.sniperSlippage = parseFloat(slipCtx.message?.text || "5");

    await conversation.external((ctx) => replaceUi(ctx, 
      "💧 Enter *minimum liquidity (SOL)* (e.g. 10):",
      { parse_mode: "Markdown" },
    ));
    const liqCtx = await conversation.waitFor("message:text");
    ctx.session.sniperMinLiquidity = parseFloat(liqCtx.message?.text || "10");

    await conversation.external((ctx) => replaceUi(ctx, 
      "⛽ Enter *max transaction fee (SOL)* (e.g. 0.01):",
      { parse_mode: "Markdown" },
    ));
    const feeCtx = await conversation.waitFor("message:text");
    ctx.session.sniperMaxTxFee = parseFloat(feeCtx.message?.text || "0.01");

    await conversation.external((ctx) => replaceUi(ctx, 
      `✅ *Sniper configured!*\n\n` +
      `• Slippage: *${ctx.session.sniperSlippage}%*\n` +
      `• Min Liquidity: *${ctx.session.sniperMinLiquidity} SOL*\n` +
      `• Max Tx Fee: *${ctx.session.sniperMaxTxFee} SOL*`,
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (sniperConfigConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function copyTradingConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "👥 *Copy Trading*\n\nEnter the *Solana wallet address* you want to copy:",
      { parse_mode: "Markdown" },
    ));
    const walletCtx = await conversation.waitFor("message:text");
    ctx.session.copiedWallet = walletCtx.message?.text?.trim() || "None";

    await conversation.external((ctx) => replaceUi(ctx, 
      "💰 Enter the *maximum amount (SOL)* to allocate per copied trade:",
      { parse_mode: "Markdown" },
    ));
    const maxCtx = await conversation.waitFor("message:text");
    ctx.session.copiedMaxAmount = parseFloat(maxCtx.message?.text || "0.1");

    await conversation.external((ctx) => replaceUi(ctx, 
      `✅ *Copy Trading Active*\n\n` +
      `• Tracking Wallet: \`${ctx.session.copiedWallet}\`\n` +
      `• Max Per Trade: *${ctx.session.copiedMaxAmount} SOL*`,
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (copyTradingConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function adminViewUserConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "🔍 *View User*\n\nEnter the user ID to view details:",
      { parse_mode: "Markdown" },
    ));

    const idCtx = await conversation.waitFor("message:text");
    const userId = parseInt(idCtx.message?.text || "");

    if (isNaN(userId)) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid user ID.", { reply_markup: adminBackKeyboard }));
      return;
    }

    const balance = getBalance(userId);
    const userPositions = getPositions(userId);

    const adjustKeyboard = new InlineKeyboard()
      .text("➕ 1 SOL", "bal_add_1")
      .text("➕ 5 SOL", "bal_add_5")
      .text("➕ 10 SOL", "bal_add_10")
      .row()
      .text("➖ 1 SOL", "bal_deduct_1")
      .text("➖ 5 SOL", "bal_deduct_5")
      .row()
      .text("⬅️ Back to Admin", "bal_back");

    await conversation.external((ctx) => replaceUi(ctx, 
      `👤 *User Details*\n\n` +
      `🆔 ID: \`${userId}\`\n` +
      `💰 Balance: *${balance.toFixed(4)} SOL*\n` +
      `📊 Open Positions: *${userPositions.length}*`,
      { parse_mode: "Markdown", reply_markup: adjustKeyboard },
    ));

    const action = await conversation.waitForCallbackQuery([
      /^bal_(add|deduct)_(\d+)$/,
      "bal_back",
    ]);
    await action.answerCallbackQuery();

    if (action.callbackQuery.data === "bal_back") return;

    const match = action.callbackQuery.data.match(/^bal_(add|deduct)_(\d+)$/);
    if (!match) return;

    const op = match[1];
    const amount = parseFloat(match[2]);

    if (op === "add") {
      const newBal = adjustBalance(userId, amount);
      await conversation.external((ctx) => replaceUi(ctx, 
        `✅ Added *${amount} SOL* to user \`${userId}\`.\n` +
        `💰 New balance: *${newBal.toFixed(4)} SOL*`,
        { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
      ));
    } else {
      const currentBal = getBalance(userId);
      if (currentBal < amount) {
        await conversation.external((ctx) => replaceUi(ctx, "❌ Insufficient balance to deduct that amount.", {
          reply_markup: adminBackKeyboard,
        }));
      } else {
        const newBal = adjustBalance(userId, -amount);
        await conversation.external((ctx) => replaceUi(ctx, 
          `✅ Deducted *${amount} SOL* from user \`${userId}\`.\n` +
          `💰 New balance: *${newBal.toFixed(4)} SOL*`,
          { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
        ));
      }
    }
  } catch (err) {
    console.error(`🚨 Conversation error (adminViewUserConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function adminBroadcastConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "📢 *Broadcast Message*\n\nSend the message you want to broadcast to *all users*:",
      { parse_mode: "Markdown" },
    ));

    const msgCtx = await conversation.waitFor("message:text");
    const messageText = msgCtx.message?.text;

    if (!messageText) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ No message provided.", { reply_markup: adminBackKeyboard }));
      return;
    }

    const confirmKeyboard = new InlineKeyboard()
      .text("✅ Send Now", "broadcast_confirm")
      .row()
      .text("❌ Cancel", "bal_back");

    await conversation.external((ctx) => replaceUi(ctx, 
      `📢 *Broadcast Preview:*\n\n${messageText}\n\nSend this to all users?`,
      { parse_mode: "Markdown", reply_markup: confirmKeyboard },
    ));

    const confirmCtx = await conversation.waitForCallbackQuery([
      "broadcast_confirm",
      "bal_back",
    ]);
    await confirmCtx.answerCallbackQuery();

    if (confirmCtx.callbackQuery.data === "bal_back") {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Broadcast cancelled.", { reply_markup: adminBackKeyboard }));
      return;
    }

    const userIds = getAllUserIds();

    await conversation.external((ctx) => replaceUi(ctx, `⏳ Sending to *${userIds.length}* users...`, {
      parse_mode: "Markdown",
    }));

    const { sent, failed } = await conversation.external(async (ctx) => {
      let sent = 0;
      let failed = 0;
      const batchSize = 20;
      for (let i = 0; i < userIds.length; i += batchSize) {
        const batch = userIds.slice(i, i + batchSize);
        const results = await Promise.allSettled(
          batch.map((uid) => ctx.api.sendMessage(Number(uid), messageText, { parse_mode: "Markdown" })),
        );
        for (const result of results) {
          if (result.status === "fulfilled") sent++;
          else failed++;
        }
      }
      return { sent, failed };
    });

    await conversation.external((ctx) => replaceUi(ctx, 
      `✅ *Broadcast Complete*\n\n📨 Sent: *${sent}*\n❌ Failed: *${failed}*`,
      { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (adminBroadcastConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function purchasePremiumFlow(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const tierFromCb = (() => {
      const data = ctx.callbackQuery?.data || "";
      const m = data.match(/^buy_(bronze|silver|gold|diamond)$/);
      if (!m) return 0;
      const map: Record<string, number> = { bronze: 1, silver: 2, gold: 3, diamond: 4 };
      return map[m[1]] || 0;
    })();
    const tier = tierFromCb || (ctx.session as any)._pendingTier || 0;
    if (!tier) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid tier selected.", { reply_markup: backToDashboardKeyboard }));
      return;
    }
    const tierInfo: Record<number, { label: string; cost: string; sol: number }> = {
      1: { label: "🥉 Bronze", cost: "$100", sol: 1.4 },
      2: { label: "🥈 Silver", cost: "$500", sol: 6.8 },
      3: { label: "🥇 Gold", cost: "$1,000", sol: 13.52 },
      4: { label: "💎 Diamond", cost: "$3,000", sol: 40.6 },
    };
    const initialInfo = tierInfo[tier];
    if (!initialInfo) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid tier selected.", { reply_markup: backToDashboardKeyboard }));
      return;
    }

    const wallet = process.env.SOLANA_DEPOSIT_ADDRESS || "Not Configured";

    await conversation.external((ctx) => replaceUi(ctx, 
      `💎 *Premium Subscription — ${initialInfo.label}*\n\n` +
      `Plan: *${initialInfo.label}* (${initialInfo.cost} / ${initialInfo.sol} SOL)\n` +
      `Duration: *30 days*\n\n` +
      `Send exactly *${initialInfo.sol} SOL* to the address below:\n\n` +
      `\`${wallet}\` (Tap to copy)\n\n` +
      `After sending, click the button below to alert the admin.`,
      { parse_mode: "Markdown" },
    ));

    const payKeyboard = new InlineKeyboard()
      .text("✅ I Have Paid", `confirm_prem_paid_${tier}`)
      .row()
      .text("⬅️ Cancel", "back_to_dashboard");

    await conversation.external((ctx) => replaceUi(ctx, "Click confirm after you've sent the payment:", {
      reply_markup: payKeyboard,
    }));

    const confirmCtx = await conversation.waitForCallbackQuery([
      /^confirm_prem_paid_\d$/,
      "back_to_dashboard",
    ]);
    await confirmCtx.answerCallbackQuery();

    const cbData = confirmCtx.callbackQuery.data;
    if (cbData === "back_to_dashboard") return;
    const confirmedTier = parseInt(cbData.replace("confirm_prem_paid_", ""));
    const info = tierInfo[confirmedTier];
    if (!info) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid tier confirmation.", { reply_markup: backToDashboardKeyboard }));
      return;
    }

    const userId = ctx.from!.id;
    const username = ctx.from!.username || "UnknownUser";

    const adminId = Number(process.env.ADMIN_ID);
    const adminKeyboard = new InlineKeyboard()
      .text("✅ Approve", `approve_prem_${userId}_${confirmedTier}`)
      .text("❌ Deny", `deny_prem_${userId}`);

    await conversation.external((ctx) => ctx.api.sendMessage(
      adminId,
      `🚨 *PREMIUM SUBSCRIPTION REQUEST*\n\n` +
      `👤 *User:* @${username.replace(/_/g, "\\_")} (ID: \`${userId}\`)\n` +
      `📦 *Tier:* ${info.label}\n` +
      `💰 *Amount:* ${info.sol} SOL (${info.cost})`,
      { parse_mode: "Markdown", reply_markup: adminKeyboard },
    ));

    await conversation.external((ctx) => replaceUi(ctx, 
      "⏳ Your premium subscription request has been sent to the admin. You'll be notified once approved.",
      { reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (purchasePremiumFlow):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function aiAddStrategyConversation(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const tier = (ctx.session as any).premiumTier || 0;
    const tokenKeyboard = new InlineKeyboard();
    TRACKED_TOKEN_KEYS.forEach((key, i) => {
      if (i > 0 && i % 2 === 0) tokenKeyboard.row();
      tokenKeyboard.text(TRACKED_TOKENS[key].symbol, `ai_token_${key}`);
    });
    tokenKeyboard.row().text("⬅️ Cancel", "back_to_dashboard");

    await conversation.external((ctx) => replaceUi(ctx, "🤖 *AI Strategy — Step 1*\n\nSelect a token to trade:", {
      parse_mode: "Markdown",
      reply_markup: tokenKeyboard,
    }));

    const tokenCtx = await conversation.waitForCallbackQuery([/^ai_token_/, "back_to_dashboard"]);
    await tokenCtx.answerCallbackQuery();
    if (tokenCtx.callbackQuery.data === "back_to_dashboard") return;

    const selectedToken = tokenCtx.callbackQuery.data.replace("ai_token_", "");

    await conversation.external((ctx) => replaceUi(ctx, 
      `📉 *Buy Trigger %*\n\n` +
      `How far must *${selectedToken}* dip below its average price before AI buys?\n\n` +
      `Example: \`-5\` means buy when price drops 5% below the recent average.\n\n` +
      `Enter a negative number (e.g., -3, -5, -10):`,
      { parse_mode: "Markdown" },
    ));
    const triggerCtx = await conversation.waitFor("message:text");
    const buyTriggerPct = parseFloat(triggerCtx.message?.text || "0");
    if (buyTriggerPct >= 0) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Buy trigger must be a negative number (e.g., -5). Strategy cancelled.", { reply_markup: backToDashboardKeyboard }));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      `🎯 *Take-Profit %*\n\n` +
      `At what profit percentage should AI sell *${selectedToken}*?\n\n` +
      `Example: \`10\` means sell when price rises 10% above entry.\n\n` +
      `Enter a positive number (e.g., 5, 10, 20):`,
      { parse_mode: "Markdown" },
    ));
    const tpCtx = await conversation.waitFor("message:text");
    const takeProfitPct = parseFloat(tpCtx.message?.text || "0");
    if (takeProfitPct <= 0) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Take-profit must be a positive number (e.g., 10). Strategy cancelled.", { reply_markup: backToDashboardKeyboard }));
      return;
    }

    let stopLossPct = 0;
    if (tier >= 4) {
      await conversation.external((ctx) => replaceUi(ctx, 
        `🛑 *Stop-Loss % (Diamond Only)*\n\n` +
        `At what loss percentage should AI sell *${selectedToken}*?\n\n` +
        `Example: \`-3\` means sell if price drops 3% below entry.\n\n` +
        `Enter a negative number (e.g., -3, -5) or \`0\` to disable:`,
        { parse_mode: "Markdown" },
      ));
      const slCtx = await conversation.waitFor("message:text");
      stopLossPct = parseFloat(slCtx.message?.text || "0");
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      `💰 *Max Trade Amount*\n\n` +
      `Maximum amount of *SOL* to spend per AI trade on *${selectedToken}*:\n\n` +
      `Enter a number (e.g., 0.5, 1, 2):`,
      { parse_mode: "Markdown" },
    ));
    const maxCtx = await conversation.waitFor("message:text");
    const maxTradeAmount = parseFloat(maxCtx.message?.text || "0");
    if (maxTradeAmount <= 0) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid amount. Strategy cancelled.", { reply_markup: backToDashboardKeyboard }));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      `⏱️ *Cooldown Period*\n\n` +
      `Minutes to wait between AI trades on *${selectedToken}*.\n\n` +
      `Enter a number (e.g., 30, 60, 120):`,
      { parse_mode: "Markdown" },
    ));
    const coolCtx = await conversation.waitFor("message:text");
    const cooldownMinutes = parseInt(coolCtx.message?.text || "60");
    if (cooldownMinutes < 1) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Cooldown must be at least 1 minute. Strategy cancelled.", { reply_markup: backToDashboardKeyboard }));
      return;
    }

    const confirmKeyboard = new InlineKeyboard()
      .text("✅ Confirm Strategy", "ai_strat_confirm")
      .row()
      .text("❌ Cancel", "back_to_dashboard");

    await conversation.external((ctx) => replaceUi(ctx, 
      `🤖 *Strategy Summary*\n\n` +
      `🪙 Token: *${selectedToken}*\n` +
      `📉 Buy Trigger: *${buyTriggerPct}%*\n` +
      `🎯 Take-Profit: *${takeProfitPct}%*\n` +
      `${tier >= 4 ? `🛑 Stop-Loss: *${stopLossPct === 0 ? "Disabled" : stopLossPct + "%"}*\n` : ""}` +
      `💰 Max Trade: *${maxTradeAmount} SOL*\n` +
      `⏱️ Cooldown: *${cooldownMinutes} min*\n\n` +
      `Save this strategy?`,
      { parse_mode: "Markdown", reply_markup: confirmKeyboard },
    ));

    const confirmCtx = await conversation.waitForCallbackQuery(["ai_strat_confirm", "back_to_dashboard"]);
    await confirmCtx.answerCallbackQuery();
    if (confirmCtx.callbackQuery.data === "back_to_dashboard") return;

    const userId = ctx.from!.id;
    addAiStrategy({
      userId,
      token: selectedToken.toUpperCase(),
      buyTriggerPct,
      takeProfitPct,
      stopLossPct,
      maxTradeAmount,
      enabled: 1,
      mode: tier >= 4 ? "auto" : "dip",
      cooldownMinutes,
      createdAt: Date.now(),
    });

    await conversation.external((ctx) => replaceUi(ctx, 
      `✅ *AI Strategy Activated!*\n\n` +
      `Your strategy for *${selectedToken}* is now live. ` +
      `Make sure the AI Engine is running (use "⏯️ Start/Stop Engine" from the AI dashboard).`,
      { parse_mode: "Markdown", reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (aiAddStrategyConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function sniperAnalysisConversation(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const s = ctx.session;
    const tier = getPremiumTier(ctx.from!.id);

    await conversation.external((ctx) => replaceUi(ctx, 
      "🎯 *Sniper Analysis — Scanning Pool*\n\n" +
      "🔍 Analyzing new token pool...\n" +
      "⏳ Please wait...",
      { parse_mode: "Markdown" },
    ));

    const poolAge = (Math.random() * 30 + 5).toFixed(1);
    const liqAmount = (Math.random() * 50 + s.sniperMinLiquidity).toFixed(2);
    const liqCheck = parseFloat(liqAmount) >= s.sniperMinLiquidity;
    const antiRugScore = tier >= 4 ? 95 : tier >= 3 ? 85 : tier >= 2 ? 75 : 65;
    const rugPass = antiRugScore >= 70;
    const priceImpact = (Math.random() * s.sniperSlippage * 0.3).toFixed(2);
    const impactPass = parseFloat(priceImpact) <= s.sniperSlippage;

    let report = "📋 *Sniper Analysis Report*\n\n";

    if (parseFloat(poolAge) > 5) {
      report += `✅ *Pool Age:* ${poolAge} minutes — Safe\n`;
    } else {
      report += `❌ *Pool Age:* ${poolAge} minutes — Too new, high risk\n`;
    }

    if (liqCheck) {
      report += `✅ *Liquidity:* ${liqAmount} SOL — Meets minimum (${s.sniperMinLiquidity} SOL)\n`;
    } else {
      report += `❌ *Liquidity:* ${liqAmount} SOL — Below minimum (${s.sniperMinLiquidity} SOL)\n`;
    }

    report += `${rugPass ? "✅" : "⚠️"} *Anti-Rug Score:* ${antiRugScore}/100 — ${rugPass ? "Pass" : "Potential risk detected"}\n`;

    if (impactPass) {
      report += `✅ *Price Impact:* ~${priceImpact}% — Within slippage (${s.sniperSlippage}%)\n`;
    } else {
      report += `❌ *Price Impact:* ~${priceImpact}% — Exceeds slippage (${s.sniperSlippage}%)\n`;
    }

    const allPass = parseFloat(poolAge) > 5 && liqCheck && rugPass && impactPass;
    report += `\n${allPass ? "✅ *All checks passed!*" : "⚠️ *Some checks failed — trade at your own risk.*"}`;

    const actionKeyboard = new InlineKeyboard()
      .text("💥 Execute Trade", "sniper_analysis_execute")
      .row()
      .text("⬅️ Cancel", "back_to_dashboard");

    await conversation.external((ctx) => replaceUi(ctx, report, { parse_mode: "Markdown", reply_markup: actionKeyboard }));

    const actionCtx = await conversation.waitForCallbackQuery([
      "sniper_analysis_execute",
      "back_to_dashboard",
    ]);
    await actionCtx.answerCallbackQuery();

    if (actionCtx.callbackQuery.data === "back_to_dashboard") return;

    await conversation.external((ctx) => replaceUi(ctx, "💥 *Executing sniper trade...*", { parse_mode: "Markdown" }));
    await conversation.external((ctx) => runSniperSimulation(ctx));
  } catch (err) {
    console.error(`🚨 Conversation error (sniperAnalysisConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function complaintFlow(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "📝 *Support Ticket*\n\nDescribe your issue or complaint below. Your message will be sent directly to the admin.",
      { parse_mode: "Markdown" },
    ));

    const msgCtx = await conversation.waitFor("message:text");
    const message = msgCtx.message?.text || "No message";

    const userId = ctx.from!.id;
    const username = ctx.from!.username || "UnknownUser";
    const adminId = Number(process.env.ADMIN_ID);

    await conversation.external((ctx) => ctx.api.sendMessage(
      adminId,
      `🆘 *NEW SUPPORT TICKET*\n\n` +
      `👤 *User:* @${username.replace(/_/g, "\\_")} (ID: \`${userId}\`)\n` +
      `📬 *Message:*\n${message}`,
      { parse_mode: "Markdown" },
    ));

    await conversation.external((ctx) => replaceUi(ctx, 
      "✅ Your message has been sent to the admin. You'll hear back soon.",
      { reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (complaintFlow):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function solCardConversation(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const cardTypes = getActiveGiftCardTypes();
    if (cardTypes.length === 0) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ No gift card types available. Please try again later.", { reply_markup: backToDashboardKeyboard }));
      return;
    }

    const brandKeyboard = new InlineKeyboard();
    for (let i = 0; i < cardTypes.length; i++) {
      const ct = cardTypes[i];
      brandKeyboard.text(`${ct.emoji} ${ct.name}`, `solcard_brand_${ct.id}`);
      if (i % 2 === 1) brandKeyboard.row();
    }
    if (cardTypes.length % 2 !== 0) brandKeyboard.row();
    brandKeyboard.text("⬅️ Cancel", "back_to_dashboard");

    await conversation.external((ctx) => replaceUi(ctx, "🃏 *Select Gift Card Brand*\n\nChoose the brand of your gift card:", {
      parse_mode: "Markdown",
      reply_markup: brandKeyboard,
    }));

    const brandCtx = await conversation.waitForCallbackQuery([/^solcard_brand_\d+$/, "back_to_dashboard"]);
    await brandCtx.answerCallbackQuery();
    if (brandCtx.callbackQuery.data === "back_to_dashboard") return;

    const cardTypeId = parseInt(brandCtx.callbackQuery.data.replace("solcard_brand_", ""));
    const brandName = getGiftCardTypeName(cardTypeId);

    await conversation.external((ctx) => replaceUi(ctx, 
      `🃏 *Redeem ${brandName}*\n\nSend a photo of your gift card *or* type in the code below:`,
      { parse_mode: "Markdown" },
    ));

    let code: string | null = null;
    let photoFileId: string | null = null;
    let isPhotoMode = false;

    const msgCtx = await conversation.wait();
    if (msgCtx.message?.photo) {
      const photos = msgCtx.message.photo;
      photoFileId = photos[photos.length - 1].file_id;
      isPhotoMode = true;
    } else if (msgCtx.message?.text) {
      code = msgCtx.message.text.trim();
      if (!code) {
        await conversation.external((ctx) => replaceUi(ctx, "❌ No code entered. Cancelled.", { reply_markup: backToDashboardKeyboard }));
        return;
      }
    } else {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Unrecognized input. Please send a photo or text code.", { reply_markup: backToDashboardKeyboard }));
      return;
    }

    const confirmKeyboard = new InlineKeyboard()
      .text("✅ Confirm", isPhotoMode ? "solcard_confirm_photo" : "solcard_confirm_code")
      .row()
      .text("❌ Cancel", "back_to_dashboard");

    if (isPhotoMode) {
      await conversation.external((ctx) => replaceUi(ctx, "📸 *Preview:* Gift card photo received.\n\nConfirm submission?", {
        parse_mode: "Markdown",
        reply_markup: confirmKeyboard,
      }));
    } else {
      await conversation.external((ctx) => replaceUi(ctx, 
        `📋 *Gift Card Code:* \`${code}\`\n\nConfirm submission?`,
        { parse_mode: "Markdown", reply_markup: confirmKeyboard },
      ));
    }

    const confirmCtx = await conversation.waitForCallbackQuery([
      "solcard_confirm_photo",
      "solcard_confirm_code",
      "back_to_dashboard",
    ]);
    await confirmCtx.answerCallbackQuery();
    if (confirmCtx.callbackQuery.data === "back_to_dashboard") return;

    const userId = ctx.from!.id;
    const username = ctx.from!.username || "UnknownUser";
    const subId = `solcard_${userId}_${Date.now()}`;

    addSolCardSubmission({
      id: subId,
      userId,
      cardTypeId,
      code,
      photoFileId,
      status: "pending",
      approvedAmount: null,
      adminId: null,
      createdAt: Date.now(),
      updatedAt: null,
    });

    const adminId = Number(process.env.ADMIN_ID);
    const adminApproveKeyboard = new InlineKeyboard()
      .text("✅ Approve", `solcard_approve_${subId}`)
      .text("❌ Deny", `solcard_deny_${subId}`);

    const userLink = `@${username.replace(/_/g, "\\_")} (ID: \`${userId}\`)`;
    const brandInfo = `🏷️ *Brand:* ${brandName}`;

    if (photoFileId) {
      await conversation.external((ctx) => ctx.api.sendPhoto(adminId, photoFileId, {
        caption: `🃏 *NEW SOLCARD SUBMISSION*\n\n👤 *User:* ${userLink}\n${brandInfo}\n📸 *Type:* Photo\n🆔 *ID:* \`${subId}\``,
        parse_mode: "Markdown",
        reply_markup: adminApproveKeyboard,
      }));
    } else {
      await conversation.external((ctx) => ctx.api.sendMessage(
        adminId,
        `🃏 *NEW SOLCARD SUBMISSION*\n\n👤 *User:* ${userLink}\n${brandInfo}\n⌨️ *Code:* \`${code}\`\n🆔 *ID:* \`${subId}\``,
        { parse_mode: "Markdown", reply_markup: adminApproveKeyboard },
      ));
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "Your Gift card deposit is under review. Review normally takes 12-24 hours",
      { reply_markup: backToDashboardKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (solCardConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function adminSolCardApproveConversation(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const cbData = ctx.callbackQuery?.data || "";
    const subId = cbData.replace("solcard_approve_", "");
    const sub = getSolCardSubmission(subId);

    if (!sub || sub.status !== "pending") {
      await conversation.external((ctx) => replaceUi(ctx, "❌ SolCard submission not found or already processed.", { reply_markup: adminBackKeyboard }));
      return;
    }

    const brandDisplay = sub.cardTypeId ? getGiftCardTypeName(sub.cardTypeId) : "Unknown";

    await conversation.external((ctx) => replaceUi(ctx, 
      `🃏 *Approve SolCard*\n\n👤 User: \`${sub.userId}\`\n🏷️ Brand: ${brandDisplay}\n\nEnter the SOL amount to credit:`,
      { parse_mode: "Markdown" },
    ));

    const amountCtx = await conversation.waitFor("message:text");
    const amount = parseFloat(amountCtx.message?.text || "");

    if (isNaN(amount) || amount <= 0) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid amount. Operation cancelled.", { reply_markup: adminBackKeyboard }));
      return;
    }

    approveSolCard(subId, amount, ctx.from!.id);
    const newBal = adjustBalance(sub.userId, amount);
    setHasDeposited(sub.userId);
    incrementDepositCount(sub.userId);

    const pts = getActivityPoints(sub.userId);

    await conversation.external((ctx) => replaceUi(ctx, 
      `✅ *SolCard Approved!*\n\n💰 Credited *${amount} SOL* to user \`${sub.userId}\`\n💰 New balance: *${newBal.toFixed(4)} SOL*`,
      { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
    ));

    await conversation.external((ctx) => ctx.api.sendMessage(
      sub.userId,
      `🎉 *Gift Card Approved!*\n\nYour ${brandDisplay} gift card has been approved and *${amount} SOL* has been credited to your balance!\n🏆 Activity Points: *${pts}/100*`,
      { parse_mode: "Markdown" },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (adminSolCardApproveConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function adminSolCardAddTypeConversation(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "🃏 *Add Gift Card Type*\n\nEnter the name of the new gift card type (e.g. Sephora, Nike):",
      { parse_mode: "Markdown" },
    ));

    const nameCtx = await conversation.waitFor("message:text");
    const name = nameCtx.message?.text?.trim();
    if (!name) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ No name entered. Cancelled.", { reply_markup: adminBackKeyboard }));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "🃏 *Add Gift Card Type*\n\nEnter an emoji for this type (e.g. 💄, 👟):",
      { parse_mode: "Markdown" },
    ));

    const emojiCtx = await conversation.waitFor("message:text");
    const emoji = emojiCtx.message?.text?.trim() || "🎁";

    addGiftCardType(name, emoji);

    await conversation.external((ctx) => replaceUi(ctx, 
      `✅ *Gift Card Type Added!*\n\n${emoji} *${name}* has been added to the catalog.`,
      { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (adminSolCardAddTypeConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function adminSolCardUserConversation(conversation: MyConversation, ctx: MyContext) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    await conversation.external((ctx) => replaceUi(ctx, 
      "👤 *Search User SolCard History*\n\nEnter the User ID to view their gift card submissions:",
      { parse_mode: "Markdown" },
    ));

    const idCtx = await conversation.waitFor("message:text");
    const userId = parseInt(idCtx.message?.text || "");

    if (isNaN(userId)) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid user ID.", { reply_markup: adminSolCardKeyboard }));
      return;
    }

    const subs = getUserSolCards(userId);
    const totalEarned = getSolCardTotalEarned(userId);

    let msg = `👤 *SolCard History — User \`${userId}\`*\n\n💰 *Total Earned:* ${totalEarned.toFixed(2)} SOL\n\n`;

    if (subs.length === 0) {
      msg += "No submissions found.";
    } else {
      subs.slice(0, 15).forEach((s, i) => {
        const brand = s.cardTypeId ? getGiftCardTypeName(s.cardTypeId) : "Unknown";
        const statusIcon = s.status === "approved" ? "✅" : s.status === "denied" ? "❌" : "⏳";
        const amountStr = s.approvedAmount ? `${s.approvedAmount.toFixed(2)} SOL` : "-";
        msg += `${i + 1}. ${statusIcon} ${brand} — ${s.status} — ${amountStr}\n`;
      });
      if (subs.length > 15) msg += `\n...and ${subs.length - 15} more`;
    }

    await conversation.external((ctx) => replaceUi(ctx, msg, {
      parse_mode: "Markdown", reply_markup: adminSolCardKeyboard,
    }));
  } catch (err) {
    console.error(`🚨 Conversation error (adminSolCardUserConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred. Returning to dashboard.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

// --- Passkey & KYC Conversations ---

export async function createPasskeyConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const userId = ctx.from!.id;

    const isChangeMode = ctx.callbackQuery?.data === "change_pin";
    if (isChangeMode) {
      await conversation.external((ctx) => replaceUi(ctx, 
        "🔐 *Change Security PIN*\n\nEnter your *current* PIN to proceed:",
        { parse_mode: "Markdown" },
      ));
      const oldPinCtx = await conversation.waitFor("message:text");
      const oldPin = oldPinCtx.message?.text?.trim() || "";
      if (!verifyPassKey(userId, oldPin)) {
        await conversation.external((ctx) => replaceUi(ctx, "❌ Incorrect current PIN. PIN change cancelled.", {
          reply_markup: backToDashboardKeyboard,
        }));
        return;
      }
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "🔐 *Set Security PIN*\n\n" +
      "Enter a *4-6 digit numeric PIN*. This PIN will be required every 24 hours to access your dashboard.\n\n" +
      (isChangeMode ? "Enter your *new* PIN:" : ""),
      { parse_mode: "Markdown" },
    ));

    let pin = "";
    let attempts = 0;
    while (attempts < 3) {
      const pinCtx = await conversation.waitFor("message:text");
      pin = pinCtx.message?.text?.trim() || "";
      if (/^\d{4,6}$/.test(pin)) break;
      attempts++;
      if (attempts < 3) {
        await conversation.external((ctx) => replaceUi(ctx, "⚠️ PIN must be 4-6 digits (numbers only). Try again:"));
      } else {
        await conversation.external((ctx) => replaceUi(ctx, "❌ Too many invalid attempts. Please try again later.", {
          reply_markup: backToDashboardKeyboard,
        }));
        return;
      }
    }

    await conversation.external((ctx) => replaceUi(ctx, "🔁 Confirm your PIN by entering it again:"));

    const confirmCtx = await conversation.waitFor("message:text");
    const confirmPin = confirmCtx.message?.text?.trim() || "";

    if (pin !== confirmPin) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ PINs don't match. Please start over.", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    setPassKey(userId, pin);

    if (isChangeMode) {
      await conversation.external((ctx) => replaceUi(ctx, "✅ *PIN changed successfully!*", {
        parse_mode: "Markdown",
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    const kycStatus = getKycStatus(userId);
    if (kycStatus === "none" || kycStatus === "rejected") {
      await conversation.external((ctx) => replaceUi(ctx, 
        "✅ *PIN set successfully!*\n\n" +
        "📋 *KYC Verification Required*\n\n" +
        "To start trading, you need to complete KYC verification first.\n" +
        "Click the button below to begin.",
        { parse_mode: "Markdown", reply_markup: new InlineKeyboard().text("📋 Start KYC", "kyc_start").row().text("⬅️ Dashboard", "back_to_dashboard") },
      ));
    } else {
      await conversation.external((ctx) => replaceUi(ctx, "✅ *PIN set successfully!*", {
        parse_mode: "Markdown",
        reply_markup: backToDashboardKeyboard,
      }));
    }
  } catch (err) {
    console.error(`🚨 Conversation error (createPasskeyConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function kycConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const userId = ctx.from!.id;
    const prevStatus = getKycStatus(userId);

    if (prevStatus === "approved") {
      await conversation.external((ctx) => replaceUi(ctx, "✅ Your KYC is already approved!", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "📋 *KYC Verification — Step 1/5*\n\nPlease enter your *full legal name* (as shown on your ID):",
      { parse_mode: "Markdown" },
    ));
    const nameCtx = await conversation.waitFor("message:text");
    const fullName = nameCtx.message?.text?.trim() || "";
    if (!fullName) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Name is required. KYC cancelled.", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "📋 *KYC Verification — Step 2/5*\n\nEnter your *date of birth* (DD/MM/YYYY), e.g. 31/12/1990:",
      { parse_mode: "Markdown" },
    ));
    let dateOfBirth = "";
    let dobAttempts = 0;
    while (dobAttempts < 3) {
      const dobCtx = await conversation.waitFor("message:text");
      const rawDob = dobCtx.message?.text?.trim() || "";
      const parsedDob = parseDateOfBirth(rawDob);
      if (parsedDob) {
        dateOfBirth = parsedDob;
        break;
      }
      dobAttempts++;
      console.log(`[kyc] rejected DOB, shape=${rawDob.replace(/\d/g, "#")}`);
      if (dobAttempts >= 3) {
        await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid date format. Use DD/MM/YYYY (e.g. 31/12/1990). KYC cancelled.", {
          reply_markup: backToDashboardKeyboard,
        }));
        return;
      }
      await conversation.external((ctx) => replaceUi(ctx, 
        "⚠️ That date isn't valid. Please enter your *date of birth* as *DD/MM/YYYY* (e.g. 31/12/1990):",
        { parse_mode: "Markdown" },
      ));
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "📋 *KYC Verification — Step 3/4*\n\nEnter your *residential address*:",
      { parse_mode: "Markdown" },
    ));
    const addrCtx = await conversation.waitFor("message:text");
    const address = addrCtx.message?.text?.trim() || "";
    if (!address) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Address is required. KYC cancelled.", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "📋 *KYC Verification — Step 4/4*\n\nEnter your *email address*:",
      { parse_mode: "Markdown" },
    ));
    const emailCtx = await conversation.waitFor("message:text");
    const email = emailCtx.message?.text?.trim() || "";
    if (!email || !email.includes("@") || !email.includes(".")) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid email address. KYC cancelled.", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "📋 *KYC — Selfie*\n\nNow upload a *selfie* (a clear photo of your face):",
      { parse_mode: "Markdown" },
    ));
    const selfieCtx = await conversation.waitFor([":photo", ":document"]);
    let selfieFileId = "";
    let selfieKind: "photo" | "document" = "photo";
    const selfiePhotos = selfieCtx.message?.photo;
    if (selfiePhotos && selfiePhotos.length > 0) {
      selfieFileId = selfiePhotos[selfiePhotos.length - 1].file_id;
      selfieKind = "photo";
    } else {
      const doc = selfieCtx.message?.document;
      if (doc && (doc.mime_type || "").startsWith("image/")) {
        selfieFileId = doc.file_id;
        selfieKind = "document";
      }
    }
    if (!selfieFileId) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ No image received. Please send your selfie as a photo or image file. KYC cancelled.", {
        reply_markup: backToDashboardKeyboard,
      }));
      return;
    }

    const confirmKeyboard = new InlineKeyboard()
      .text("✅ Submit KYC", "kyc_confirm")
      .row()
      .text("❌ Cancel", "back_to_dashboard");

    await conversation.external((ctx) => replaceUi(ctx, 
      "📋 *KYC Summary*\n\n" +
      `👤 *Name:* ${fullName}\n` +
      `🎂 *DOB:* ${dateOfBirth}\n` +
      `🏠 *Address:* ${address}\n` +
      `📧 *Email:* ${email}\n` +
      `🤳 *Selfie:* Received ✅\n\n` +
      `Submit for review?`,
      { parse_mode: "Markdown", reply_markup: confirmKeyboard },
    ));

    const confirmCtx = await conversation.waitForCallbackQuery([
      "kyc_confirm",
      "back_to_dashboard",
    ]);
    await confirmCtx.answerCallbackQuery();
    if (confirmCtx.callbackQuery.data === "back_to_dashboard") return;

    submitKyc(userId, { fullName, dateOfBirth, address, email, selfieFileId });

    // Confirm to the user first, so any admin-side failure cannot block them.
    await conversation.external((ctx) => replaceUi(ctx,
      "✅ *KYC Submitted!*\n\nYour identity verification is under review. " +
      "You'll be notified once it's approved or rejected.\n\n" +
      "Trading features will be available after KYC approval.",
      { reply_markup: backToDashboardKeyboard },
    ));

    const adminId = Number(process.env.ADMIN_ID);
    const adminKycKeyboard = new InlineKeyboard()
      .text("✅ Approve", `admin_kyc_approve_${userId}`)
      .text("❌ Reject", `admin_kyc_reject_${userId}`);

    // Plain text (no parse_mode) so user-supplied fields can never break parsing.
    try {
      await conversation.external((ctx) => ctx.api.sendMessage(
        adminId,
        `🆔 NEW KYC SUBMISSION\n\n` +
        `👤 User: @${ctx.from?.username || "Unknown"} (ID: ${userId})\n` +
        `📛 Name: ${fullName}\n` +
        `🎂 DOB: ${dateOfBirth}\n` +
        `🏠 Address: ${address}\n` +
        `📧 Email: ${email}`,
        { reply_markup: adminKycKeyboard },
      ));
    } catch (notifyErr) {
      console.error("kycConversation: admin text notify failed:", notifyErr);
    }

    try {
      if (selfieKind === "document") {
        await conversation.external((ctx) => ctx.api.sendDocument(adminId, selfieFileId, {
          caption: `🤳 Selfie — User ${userId}`,
        }));
      } else {
        await conversation.external((ctx) => ctx.api.sendPhoto(adminId, selfieFileId, {
          caption: `🤳 Selfie — User ${userId}`,
        }));
      }
    } catch (notifyErr) {
      console.error("kycConversation: admin selfie notify failed:", notifyErr);
    }
  } catch (err) {
    console.error(`🚨 Conversation error (kycConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function verifyPasskeyConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const userId = ctx.from!.id;
    let attempts = 0;

    await conversation.external((ctx) => replaceUi(ctx, 
      "🔐 *24-Hour Security Check*\n\n" +
      "More than 24 hours have passed since your last verification.\n\n" +
      "Please enter your *security PIN* to continue:",
      { parse_mode: "Markdown" },
    ));

    while (attempts < 3) {
      const pinCtx = await conversation.waitFor("message:text");
      const pin = pinCtx.message?.text?.trim() || "";

      if (verifyPassKey(userId, pin)) {
        updateLastPasskeyEntry(userId);
        await conversation.external((ctx) => replaceUi(ctx, "✅ *PIN verified! Loading dashboard...*", {
          parse_mode: "Markdown",
        }));
        // The PIN gate is part of the dashboard flow, so actually load it.
        // Without this the user is left on "Loading dashboard..." forever.
        await conversation.external((ctx) => renderDashboard(ctx, userId));
        return;
      }

      attempts++;
      if (attempts < 3) {
        await conversation.external((ctx) => replaceUi(ctx, 
          `❌ Incorrect PIN. ${3 - attempts} attempt(s) remaining.\n\n` +
          "If you've forgotten your PIN, contact the admin for a reset.",
        ));
      }
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      "❌ *Too many incorrect attempts.*\n\n" +
      "Your access has been locked. Please contact the admin to reset your PIN.",
      { parse_mode: "Markdown" },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (verifyPasskeyConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}

export async function adminKycRejectConversation(
  conversation: MyConversation,
  ctx: MyContext,
) {
  if (!ctx.session) {
    ctx.session = { activated: false, balance: 1.0, pnl: 0.0 } as any;
  }
  try {
    const cbData = ctx.callbackQuery?.data || "";
    const targetUserId = parseInt(cbData.replace("admin_kyc_reject_", ""));

    if (!targetUserId || isNaN(targetUserId)) {
      await conversation.external((ctx) => replaceUi(ctx, "❌ Invalid user ID.", { reply_markup: adminBackKeyboard }));
      return;
    }

    await conversation.external((ctx) => replaceUi(ctx, 
      `📝 *Reject KYC — User \`${targetUserId}\`*\n\n` +
      "Enter the reason for rejection (this will be sent to the user):",
      { parse_mode: "Markdown" },
    ));
    const reasonCtx = await conversation.waitFor("message:text");
    const reason = reasonCtx.message?.text?.trim() || "No reason provided.";

    rejectKyc(targetUserId, reason);

    await conversation.external((ctx) => replaceUi(ctx, 
      `❌ KYC rejected for user \`${targetUserId}\`.\nReason: ${reason}`,
      { parse_mode: "Markdown", reply_markup: adminBackKeyboard },
    ));

    await conversation.external((ctx) => ctx.api.sendMessage(
      targetUserId,
      `❌ *KYC Verification Rejected*\n\nReason: ${reason}\n\n` +
      "You can re-submit your KYC from the dashboard.",
      { parse_mode: "Markdown" },
    ));
  } catch (err) {
    console.error(`🚨 Conversation error (adminKycRejectConversation):`, err);
    await conversation.external((ctx) => replaceUi(ctx, "⚠️ An error occurred.", {
      reply_markup: backToDashboardKeyboard,
    })).catch(() => {});
  }
}
