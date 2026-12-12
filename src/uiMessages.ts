import type { MyContext } from "./types";

type AnyCtx = MyContext | any;

const chatQueues = new Map<number, Promise<void>>();

const REPLY_TIMEOUT_MS = 8000;
const PHOTO_TIMEOUT_MS = 10000;
const EDIT_TIMEOUT_MS = 6000;
const DELETE_TIMEOUT_MS = 3000;
const QUEUE_WAIT_MS = 3000;
const OP_TIMEOUT_MS = 12000;

function getChatId(ctx: AnyCtx): number | undefined {
  return ctx.chat?.id ?? ctx.callbackQuery?.message?.chat?.id ?? ctx.from?.id;
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  const anySignal = AbortSignal as any;
  if (typeof anySignal?.timeout === "function") {
    try { return anySignal.timeout(ms); } catch { return undefined; }
  }
  return undefined;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  const guarded = Promise.resolve(promise);
  // Prevent an unhandled rejection if the timeout wins the race.
  guarded.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      guarded,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function withChatQueue<T>(chatId: number, fn: () => Promise<T>): Promise<T> {
  const prev = chatQueues.get(chatId);
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  // Register before waiting so later callers queue behind us, but every wait
  // is bounded so one slow/stuck operation can never deadlock the whole chat.
  chatQueues.set(chatId, current);
  if (prev) {
    await withTimeout(prev.catch(() => {}), QUEUE_WAIT_MS, "chat queue wait").catch(() => {});
  }
  try {
    return await withTimeout(Promise.resolve().then(fn), OP_TIMEOUT_MS, "chat ui operation");
  } finally {
    // Always release, even when the operation throws or times out.
    release();
    if (chatQueues.get(chatId) === current) chatQueues.delete(chatId);
  }
}

function ensureUiState(ctx: AnyCtx): void {
  if (!ctx.session) return;
  if (!Array.isArray(ctx.session.uiMessageIds)) ctx.session.uiMessageIds = [];
  const chatId = getChatId(ctx);
  if (chatId && ctx.session.lastBotChatId && ctx.session.lastBotChatId !== chatId) {
    ctx.session.uiMessageIds = [];
    ctx.session.lastBotMsgId = undefined;
    ctx.session.lastBotChatId = undefined;
  }
}

export function trackUiMessage(ctx: AnyCtx, message: { message_id: number; chat: { id: number } } | undefined): void {
  if (!ctx.session || !message) return;
  ensureUiState(ctx);
  ctx.session.lastBotChatId = message.chat.id;
  ctx.session.lastBotMsgId = message.message_id;
  const ids = ctx.session.uiMessageIds ?? [];
  if (!ids.includes(message.message_id)) ids.push(message.message_id);
  ctx.session.uiMessageIds = ids.slice(-5);
}

export function trackCallbackUiMessage(ctx: AnyCtx): void {
  const msg = ctx.callbackQuery?.message;
  if (msg && "message_id" in msg && "chat" in msg) trackUiMessage(ctx, msg as any);
}

async function deleteTrackedUiNow(ctx: AnyCtx, extraIds: number[] = []): Promise<void> {
  if (!ctx.session) return;
  ensureUiState(ctx);
  const chatId = ctx.session.lastBotChatId ?? getChatId(ctx);
  const ids = new Set<number>([
    ...(ctx.session.uiMessageIds ?? []),
    ...(ctx.session.lastBotMsgId ? [ctx.session.lastBotMsgId] : []),
    ...extraIds.filter((n) => Number.isFinite(n)),
  ]);
  ctx.session.uiMessageIds = [];
  ctx.session.lastBotMsgId = undefined;
  if (!chatId || ids.size === 0) return;
  await Promise.allSettled([...ids].map((id) =>
    withTimeout(ctx.api.deleteMessage(chatId, id, timeoutSignal(DELETE_TIMEOUT_MS)), DELETE_TIMEOUT_MS, "deleteMessage")
  ));
}

async function deleteSpecificUi(ctx: AnyCtx, chatId: number, ids: number[]): Promise<void> {
  if (!chatId || ids.length === 0) return;
  await Promise.allSettled(ids.map((id) =>
    withTimeout(ctx.api.deleteMessage(chatId, id, timeoutSignal(DELETE_TIMEOUT_MS)), DELETE_TIMEOUT_MS, "deleteMessage")
  ));
  if (!ctx.session) return;
  ensureUiState(ctx);
  const toDelete = new Set(ids);
  ctx.session.uiMessageIds = (ctx.session.uiMessageIds ?? []).filter((id: number) => !toDelete.has(id));
  if (ctx.session.lastBotMsgId && toDelete.has(ctx.session.lastBotMsgId)) {
    ctx.session.lastBotMsgId = ctx.session.uiMessageIds[ctx.session.uiMessageIds.length - 1];
  }
}

function errorText(err: any): string {
  return String(err?.description ?? err?.error?.description ?? err?.message ?? err ?? "");
}

function isNotModified(err: any): boolean {
  return /message is not modified/i.test(errorText(err));
}

function currentTrackedIds(ctx: AnyCtx, keepId?: number): number[] {
  const ids = new Set<number>([
    ...((ctx.session?.uiMessageIds as number[] | undefined) ?? []),
    ...(ctx.session?.lastBotMsgId ? [ctx.session.lastBotMsgId as number] : []),
  ]);
  if (keepId !== undefined) ids.delete(keepId);
  return [...ids];
}

export async function replaceUi(ctx: AnyCtx, text: string, extra?: any): Promise<any> {
  const chatId = getChatId(ctx);

  // Fast path: when the update came from an inline button, edit that exact
  // message in place instead of sending a new one and deleting the old one.
  // This removes a full send + delete round-trip from every button click.
  const callbackMsg = ctx.callbackQuery?.message;
  if (chatId && callbackMsg && typeof callbackMsg.text === "string") {
    try {
      const edited = await withTimeout<any>(
        ctx.editMessageText(text, extra),
        EDIT_TIMEOUT_MS,
        "editMessageText",
      );
      trackUiMessage(ctx, callbackMsg);
      // Non-blocking cleanup of any other stale messages for this chat.
      const stale = currentTrackedIds(ctx, callbackMsg.message_id);
      if (stale.length) void deleteSpecificUi(ctx, chatId, stale).catch(() => {});
      return edited;
    } catch (err) {
      if (isNotModified(err)) {
        trackUiMessage(ctx, callbackMsg);
        return callbackMsg;
      }
      // Message is a photo / too old / otherwise not editable -> send a new one.
    }
  }

  if (!chatId) {
    const sent = await withTimeout<any>(ctx.reply(text, extra, timeoutSignal(REPLY_TIMEOUT_MS)), REPLY_TIMEOUT_MS, "reply");
    trackUiMessage(ctx, sent);
    return sent;
  }
  return withChatQueue(chatId, async () => {
    ensureUiState(ctx);
    const oldIds = currentTrackedIds(ctx);
    const sent = await withTimeout<any>(ctx.reply(text, extra, timeoutSignal(REPLY_TIMEOUT_MS)), REPLY_TIMEOUT_MS, "reply");
    trackUiMessage(ctx, sent);
    // Fire-and-forget cleanup: the user never waits on delete latency.
    const stale = oldIds.filter((id) => id !== sent.message_id);
    if (stale.length) void deleteSpecificUi(ctx, chatId, stale).catch(() => {});
    return sent;
  });
}

export async function replaceUiPhoto(ctx: AnyCtx, photo: any, extra?: any, fallbackText?: string): Promise<any> {
  const chatId = getChatId(ctx);
  const sendPhotoOrFallback = async () => {
    try {
      const sent = await withTimeout<any>(ctx.replyWithPhoto(photo, extra, timeoutSignal(PHOTO_TIMEOUT_MS)), PHOTO_TIMEOUT_MS, "replyWithPhoto");
      trackUiMessage(ctx, sent);
      return sent;
    } catch {
      if (fallbackText) {
        const sent = await withTimeout<any>(ctx.reply(fallbackText, extra, timeoutSignal(REPLY_TIMEOUT_MS)), REPLY_TIMEOUT_MS, "reply");
        trackUiMessage(ctx, sent);
        return sent;
      }
      throw new Error("Failed to send photo");
    }
  };
  if (!chatId) return sendPhotoOrFallback();
  return withChatQueue(chatId, async () => {
    ensureUiState(ctx);
    const oldIds = [...new Set([...(ctx.session.uiMessageIds ?? []), ...(ctx.session.lastBotMsgId ? [ctx.session.lastBotMsgId] : [])])];
    const sent = await sendPhotoOrFallback();
    try {
      await deleteSpecificUi(ctx, chatId, oldIds.filter((id) => id !== sent.message_id));
    } catch {}
    return sent;
  });
}
