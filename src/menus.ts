import { InlineKeyboard } from "grammy";

export const mainMenuKeyboard = new InlineKeyboard()
  .text("🔄 Refresh", "refresh")
  .text("💼 Positions", "positions")
  .row()
  .text("📉 Buy", "buy")
  .text("📈 Sell", "sell")
  .row()
  .text("🪙 Tokens", "tokens")
  .text("📦 Orders", "orders")
  .row()
  .text("💰 Withdraw", "withdraw")
  .text("🎯 Sniper", "sniper")
  .row()
  .text("⚙️ Trading Setup", "trading_setup")
  .text("🤖 AI Trading Engine", "ai_engine")
  .row()
  .text("👥 Copy Trading", "copy_trading")
  .text("📊 Market Insights", "market_insights")
  .row()
  .text("📜 History", "history")
  .text("👥 Referrals", "referrals")
  .row()
  .text("🔔 Alerts", "alerts")
  .text("👁️ Watchlist", "watchlist")
  .row()
  .text("💎 Premium Subscriptions", "view_subscriptions")
  .text("🔧 Settings", "settings")
  .row()
  .text("🆘 Support", "support")
  .text("💳 Deposit", "initiate_deposit")
  .row()
  .text("🎁 SolCard", "solcard")
  .text("👥 Invite Friends", "view_referrals");

export const welcomeKeyboard = new InlineKeyboard().text(
  "🚀 Create Bot Account",
  "create_account",
);

export const backToDashboardKeyboard = new InlineKeyboard().text(
  "⬅️ Back To Dashboard",
  "back_to_dashboard",
);

export const depositMenuKeyboard = new InlineKeyboard()
  .text("💳 I Have Sent The Payment", "deposit_paid")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

  // Subscription options with your exact pricing
export const subscriptionDurationKeyboard = new InlineKeyboard()
  .text("🔴 1 Week Setup (1.5 SOL)", "sub_1week").row()
  .text("🟡 2 Weeks Setup (3 SOL)", "sub_2weeks").row()
  .text("🟢 1 Month Setup (10 SOL)", "sub_1month").row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const subscriptionPaymentKeyboard = new InlineKeyboard()
  .text("✅ I Have Paid for Subscription", "sub_paid").row()
  .text("⬅️ Cancel Setup", "back_to_dashboard");

export const settingsKeyboard = new InlineKeyboard()
  .text("🔔 Toggle Notifications", "toggle_notifications")
  .row()
  .text("🤖 Toggle AI Trading", "toggle_ai_trading")
  .row()
  .text("📉 Default Slippage", "set_slippage")
  .row()
  .text("🔐 Change PIN", "change_pin")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const sniperActionKeyboard = new InlineKeyboard()
  .text("🎯 Start Sniper", "sniper_start")
  .row()
  .text("⚙️ Reconfigure Sniper", "sniper_reconfigure")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const watchlistActionKeyboard = new InlineKeyboard()
  .text("➕ Add Token to Watchlist", "watchlist_add")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const alertActionKeyboard = new InlineKeyboard()
  .text("➕ Create Alert", "alert_create")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const adminMainKeyboard = new InlineKeyboard()
  .text("📊 Overview", "admin_overview")
  .text("👥 Users", "admin_users")
  .row()
  .text("⏳ Pending Requests", "admin_pending")
  .text("📋 Pending KYC", "admin_kyc_list")
  .row()
  .text("🃏 Pending SolCards", "admin_solcard_view")
  .text("📢 Broadcast", "admin_broadcast")
  .row()
  .text("⚙️ Config", "admin_config");

export const adminBackKeyboard = new InlineKeyboard().text(
  "⬅️ Back to Admin",
  "admin_back",
);

export const adminUsersKeyboard = new InlineKeyboard()
  .text("🔍 View User Details", "admin_view_user")
  .row()
  .text("⬅️ Back to Admin", "admin_back");

export const aiDashboardKeyboard = new InlineKeyboard()
  .text("➕ Add Strategy", "ai_add_strategy")
  .text("📋 My Strategies", "ai_view_strategies")
  .row()
  .text("⏯️ Start/Stop Engine", "ai_toggle_engine")
  .text("📊 AI Dashboard", "ai_dashboard")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const solCardMenuKeyboard = new InlineKeyboard()
  .text("🃏 Redeem a Gift Card", "solcard_redeem")
  .row()
  .text("📜 My Gift Card History", "solcard_history")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const adminSolCardKeyboard = new InlineKeyboard()
  .text("📋 View Pending SolCards", "admin_solcard_view")
  .row()
  .text("👤 Search User History", "admin_solcard_user")
  .row()
  .text("🃏 Manage Card Types", "admin_solcard_types")
  .row()
  .text("⬅️ Back to Admin", "admin_back");

export const adminSolCardTypesKeyboard = new InlineKeyboard()
  .text("➕ Add New Type", "admin_solcard_type_add")
  .row()
  .text("⬅️ Back to Admin", "admin_back");

export const kycDashboardKeyboard = new InlineKeyboard()
  .text("📋 Start KYC", "kyc_start")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const kycReSubmitKeyboard = new InlineKeyboard()
  .text("📋 Re-submit KYC", "kyc_resubmit")
  .row()
  .text("🆘 Contact Support", "support")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");

export const kycPendingKeyboard = new InlineKeyboard()
  .text("🔄 Refresh Status", "refresh")
  .row()
  .text("🆘 Contact Support", "support")
  .row()
  .text("⬅️ Back To Dashboard", "back_to_dashboard");
