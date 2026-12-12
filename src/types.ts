import { Context, SessionFlavor } from "grammy";
import { Conversation, ConversationFlavor } from "@grammyjs/conversations";

export interface TradingSession {
  activated: boolean;
  amount?: number;
  stopLoss?: number;
  takeProfit?: number;
  balance: number;
  pnl: number;
  defaultSlippage: number;
  defaultTradeSize: number;
  notificationsEnabled: boolean;
  aiTradingEnabled: boolean;
  sniperSlippage: number;
  sniperMinLiquidity: number;
  sniperMaxTxFee: number;
  copiedWallet?: string;
  copiedMaxAmount?: number;
  subscriptionExpiry?: number;
  referralCode?: string;
  totalReferrals: number;
  sniperKey?: string;
  premiumTier: number;
  deposited?: boolean;
  lastBotMsgId?: number;
  lastBotChatId?: number;
  uiMessageIds?: number[];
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

export interface GiftCardType {
  id: number;
  name: string;
  emoji: string;
  active: number;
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

export interface MyContext
  extends Context, SessionFlavor<TradingSession>, ConversationFlavor<Context> {}

export type MyConversation = Conversation<MyContext, MyContext>;
