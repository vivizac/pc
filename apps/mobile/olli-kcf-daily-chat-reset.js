/* Refresh today's badge; persisted feedback is owned by verified retention. */
(function(){
  let activeDateKey = getTodayDateKey();
  let midnightTimer = null;

  function getLocalDateKey(value) {
    const date = value ? new Date(value) : new Date();
    const safe = Number.isNaN(date.getTime()) ? new Date() : date;
    const year = safe.getFullYear();
    const month = String(safe.getMonth() + 1).padStart(2, '0');
    const day = String(safe.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getTodayDateKey() {
    try {
      if (typeof getTodayFeedbackDateKey === 'function') {
        const key = String(getTodayFeedbackDateKey() || '').trim();
        if (key) return key;
      }
    } catch(e) {}
    return getLocalDateKey();
  }

  function checkForNewDay() {
    const today = getTodayDateKey();
    if (today === activeDateKey) return false;
    activeDateKey = today;
    // Do not clear pending jobs, persisted drafts or rendered feedback at midnight.
    try { window.cleanupKinderChatFeedbackPhoneLocalRetention?.(); } catch(e) {}
    try { if (typeof updateKinderChatFeedbackBadge === 'function') updateKinderChatFeedbackBadge(); } catch(e) {}
    return true;
  }

  function scheduleMidnightReset() {
    if (midnightTimer) clearTimeout(midnightTimer);
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0);
    const delay = Math.max(1000, nextMidnight.getTime() - now.getTime());
    midnightTimer = window.setTimeout(() => {
      midnightTimer = null;
      checkForNewDay();
      scheduleMidnightReset();
    }, delay);
  }

  scheduleMidnightReset();

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    checkForNewDay();
    scheduleMidnightReset();
  });
  window.addEventListener('pageshow', () => {
    checkForNewDay();
    scheduleMidnightReset();
  });
  window.addEventListener('focus', () => {
    checkForNewDay();
  });

  window.OlliKcfDailyChatReset = Object.freeze({
    check: checkForNewDay
  });
})();
