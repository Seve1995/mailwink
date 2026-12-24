// One periodic check of an account. Returns the new state, which holds only
// numbers and an error code, the messages to announce, and whether anything changed.

const AUTH_RETRY = 15 * 60_000;
const RECOUNT = 5 * 60_000;

export async function checkAccount(api, previous = {}, now = Date.now()) {
  if (previous.error === "expired" && now < previous.retryAt) return { state: previous, arrivals: [], changed: false };
  try {
    let { historyId, unread, counted = 0 } = previous;
    let ids = [];
    let changed = true;
    if (historyId) {
      try {
        ({ ids, historyId, changed } = await api.arrivals(historyId));
      } catch (error) {
        if (error.code !== "notFound") throw error;
        historyId = undefined; // Gmail no longer keeps that point in time: start again
      }
    }
    historyId ??= (await api.profile()).historyId;
    // Usually nothing has changed, and one tiny request is enough.
    if (changed || previous.error || unread === undefined || now - counted > RECOUNT) {
      unread = await api.unreadCount();
      counted = now;
    }
    return { state: { unread, historyId, counted }, arrivals: ids, changed };
  } catch (error) {
    const code = error.code ?? "unknown";
    return {
      state: { ...previous, error: code, retryAt: code === "expired" ? now + AUTH_RETRY : undefined },
      arrivals: [],
      changed: false,
    };
  }
}

export function badge(states) {
  const known = states.filter((state) => state?.unread !== undefined);
  const failed = states.some((state) => state?.error);
  const total = known.reduce((sum, state) => sum + state.unread, 0);
  if (!known.length) return { text: failed ? "!" : "", failed };
  if (total > 999) return { text: "999+", failed };
  return { text: total ? String(total) : failed ? "!" : "", failed };
}
