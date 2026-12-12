import { MyContext } from "./types";
import {
  getBalance,
  getPnl,
  getEffectiveTier,
  hasUserDeposited,
  getActiveSubscription,
  getActivityPoints,
  getDepositCount,
  getKycStatus,
  getKycInfo,
} from "./db";
import {
  mainMenuKeyboard,
  kycDashboardKeyboard,
  kycReSubmitKeyboard,
  kycPendingKeyboard,
} from "./menus";
import { replaceUi } from "./uiMessages";

export async function renderDashboard(ctx: MyContext, userId: number): Promise<void> {
  ctx.session.balance = getBalance(userId);
  ctx.session.pnl = getPnl(userId);
  ctx.session.premiumTier = getEffectiveTier(userId);
  ctx.session.deposited = hasUserDeposited(userId);

  const sub = getActiveSubscription(userId);
  ctx.session.activated = !!sub;
  ctx.session.sniperKey = sub?.sniperKey;

  const pts = getActivityPoints(userId);
  const depCount = getDepositCount(userId);
  const kycStatus = getKycStatus(userId);

  // Hard gate: the dashboard is unavailable until KYC is approved. Admin bypasses.
  const isAdmin = userId === Number(process.env.ADMIN_ID);
  if (!isAdmin && kycStatus !== "approved") {
    if (kycStatus === "pending") {
      await replaceUi(ctx,
        "⏳ *KYC Under Review*\n\nYour identity verification is being processed. " +
        "You'll be notified as soon as it's approved.",
        { parse_mode: "Markdown" as const, reply_markup: kycPendingKeyboard },
      );
      return;
    }
    if (kycStatus === "rejected") {
      const info = getKycInfo(userId);
      await replaceUi(ctx,
        "⚠️ *KYC Rejected*\n\n" +
        `Reason: ${info?.kycReviewNotes || "No reason provided."}\n\n` +
        "Please re-submit your KYC to access the dashboard.",
        { parse_mode: "Markdown" as const, reply_markup: kycReSubmitKeyboard },
      );
      return;
    }
    await replaceUi(ctx,
      "📋 *KYC Required*\n\n" +
      "You must complete identity verification before you can access your dashboard.\n\n" +
      "Tap the button below to start.",
      { parse_mode: "Markdown" as const, reply_markup: kycDashboardKeyboard },
    );
    return;
  }

  const kycIcons: Record<string, string> = {
    none: "❌",
    pending: "⏳",
    approved: "✅",
    rejected: "⚠️",
  };
  const kycIcon = kycIcons[kycStatus] || "❌";
  const pnlPrefix = ctx.session.pnl >= 0 ? "+" : "";

  const text = `✨ *Premium Status*

💼 *Balance:* ${ctx.session.balance.toFixed(4)} SOL

════════════════════════
════════════════════════

📈 *Total Session PnL:* ${pnlPrefix}${ctx.session.pnl.toFixed(4)} SOL

════════════════════════
════════════════════════

🏆 *Activity:* ${pts}/100 pts (${depCount} deposits)
${kycIcon} *KYC:* ${kycStatus.charAt(0).toUpperCase() + kycStatus.slice(1)}

Select an execution option below:`;

  await replaceUi(ctx, text, {
    parse_mode: "Markdown" as const,
    reply_markup: mainMenuKeyboard,
  });
}
