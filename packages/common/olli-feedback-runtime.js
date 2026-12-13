let currentKinderSceneInfoId = null;

function handleKinderSceneCardTap(event, id) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }

  if (!selectedSceneIds.has(id)) {
    selectedSceneIds.add(id);
    try { insertSceneMemoLabel(id); } catch (err) {}
    closeKinderSceneInfo();
    renderSceneInput();
    return;
  }

  openKinderSceneInfo(id);
}

function toggleKinderSceneMarker(event, id) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }

  if (selectedSceneIds.has(id)) {
    selectedSceneIds.delete(id);
    try { removeSceneMemoLabel(id); } catch (err) {}
    if (currentKinderSceneInfoId === id) {
      const marker = document.getElementById('kinderSceneInfoMarker');
      if (marker) marker.dataset.selected = 'false';
    }
  } else {
    selectedSceneIds.add(id);
    try { insertSceneMemoLabel(id); } catch (err) {}
    if (currentKinderSceneInfoId === id) {
      const marker = document.getElementById('kinderSceneInfoMarker');
      if (marker) marker.dataset.selected = 'true';
    }
  }

  renderSceneInput();
}

function openKinderSceneInfo(id) {
  const item = getSceneById(id);
  const overlay = document.getElementById('kinderSceneInfoOverlay');
  if (!item || !overlay) return;

  currentKinderSceneInfoId = id;

  const marker = document.getElementById('kinderSceneInfoMarker');
  const noText = document.getElementById('kinderSceneInfoNumText');
  const titleEl = document.getElementById('kinderSceneInfoTitle');
  const mainEl = document.getElementById('kinderSceneInfoMain');
  const subEl = document.getElementById('kinderSceneInfoSub');
  const keyEl = document.getElementById('kinderSceneInfoKeywords');

  if (marker) marker.dataset.selected = selectedSceneIds.has(id) ? 'true' : 'false';
  if (noText) noText.textContent = item.no;
  if (titleEl) titleEl.textContent = item.title;
  if (mainEl) mainEl.textContent = item.main;
  if (subEl) subEl.textContent = item.sub;
  if (keyEl) keyEl.innerHTML = item.keywords.map(k => `<span>${escapeHtml(k)}</span>`).join('');

  overlay.classList.add('show');
}

function toggleKinderSceneInfoSelection(event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  if (!currentKinderSceneInfoId) return;

  if (selectedSceneIds.has(currentKinderSceneInfoId)) {
    selectedSceneIds.delete(currentKinderSceneInfoId);
    try { removeSceneMemoLabel(currentKinderSceneInfoId); } catch (err) {}
  } else {
    selectedSceneIds.add(currentKinderSceneInfoId);
    try { insertSceneMemoLabel(currentKinderSceneInfoId); } catch (err) {}
  }

  const marker = document.getElementById('kinderSceneInfoMarker');
  if (marker) marker.dataset.selected = selectedSceneIds.has(currentKinderSceneInfoId) ? 'true' : 'false';
  renderSceneInput();
}

function closeKinderSceneInfo() {
  const overlay = document.getElementById('kinderSceneInfoOverlay');
  if (overlay) overlay.classList.remove('show');
}

function handleKinderSceneInfoOverlayClick(event) {
  if (event && event.target && event.target.id === 'kinderSceneInfoOverlay') closeKinderSceneInfo();
}

function unselectKinderSceneFromInfo() {
  if (!currentKinderSceneInfoId) return;
  selectedSceneIds.delete(currentKinderSceneInfoId);
  try { removeSceneMemoLabel(currentKinderSceneInfoId); } catch (err) {}
  const marker = document.getElementById('kinderSceneInfoMarker');
  if (marker) marker.dataset.selected = 'false';
  renderSceneInput();
}

function resetOneMinuteFeedback() {
  try {
    selectedSceneIds.clear();
    if (typeof flippedSceneIds !== 'undefined') flippedSceneIds.clear();
    currentKinderSceneInfoId = null;
    const memo = document.getElementById('sceneMemoInput');
    if (memo) {
      memo.value = '';
      delete memo.dataset.userFocusedOnce;
      memo.style.height = '';
      memo.scrollTop = 0;
      memo.scrollLeft = 0;
    }
    const result = document.getElementById('sceneResultArea');
    if (result) result.innerHTML = '';
    closeKinderSceneInfo();
    const modal = document.getElementById('sceneCardModalOverlay');
    if (modal) modal.classList.remove('show');
    document.body.classList.remove('modalOpen');
    try { updateSceneMemoPlaceholder(); } catch (err) {}
    renderSceneInput();
  } catch (err) {
    console.warn('resetOneMinuteFeedback skipped:', err);
  }
}


function setSceneMemoCursorAfterFirstLine(textarea) {
  if (!textarea) return;
  const value = textarea.value || '';
  if (!value.trim()) return;

  const firstLineEnd = value.indexOf('\n') >= 0 ? value.indexOf('\n') : value.length;

  try {
    textarea.setSelectionRange(firstLineEnd, firstLineEnd);
  } catch (err) {}

  requestAnimationFrame(() => {
    try {
      textarea.setSelectionRange(firstLineEnd, firstLineEnd);
    } catch (err) {}
  });
}

document.addEventListener('focusin', function(event) {
  if (!event.target || event.target.id !== 'sceneMemoInput') return;
  const textarea = event.target;

  // 카드 선택으로 자동 포커스가 생기지 않도록 카드 선택에서는 focus()를 호출하지 않습니다.
  // 사용자가 메모장을 처음 터치해 포커스가 들어온 순간에만 첫 줄 텍스트 바로 뒤로 이동합니다.
  if (!textarea.dataset.userFocusedOnce && (textarea.value || '').trim()) {
    textarea.dataset.userFocusedOnce = '1';
    setSceneMemoCursorAfterFirstLine(textarea);
  }
});

document.addEventListener('blur', function(event) {
  if (event.target && event.target.id === 'sceneMemoInput') {
    delete event.target.dataset.userFocusedOnce;
  }
}, true);

function insertTemplate(text) {
  const input = document.getElementById('sceneMemoInput');
  if (!input) return;
  const current = (input.value || '').trim();
  input.value = current ? `${current}
${text}` : text;
  autoResizeSceneMemoInput(input);
  updateSceneMemoPlaceholder();
  try { input.focus(); } catch (err) {}
}
function autoResizeSceneMemoInput(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.max(el.scrollHeight, 162) + 'px';
}
document.addEventListener('input', function(event) {
  if (event.target && event.target.id === 'sceneMemoInput') {
    autoResizeSceneMemoInput(event.target);
  }
});
document.addEventListener('DOMContentLoaded', function() {
  const textarea = document.getElementById('sceneMemoInput');
  if (textarea) autoResizeSceneMemoInput(textarea);
  renderKinderFeedbackSceneGrid();
  updateSceneCardModalMeta();
});


/* v40-64: 모든 피드백 생성/전송 버튼 입력값 없을 때 차단 */
(function(){
  if (window.__feedbackInputGuardV64) return;
  window.__feedbackInputGuardV64 = true;

  const EMPTY_FEEDBACK_MESSAGE = '수업 내용이 부족합니다.';

  function notifyFeedbackInputRequired() {
    alert(EMPTY_FEEDBACK_MESSAGE);
  }

  function textValue(id) {
    const el = document.getElementById(id);
    return el && 'value' in el ? String(el.value || '').trim() : '';
  }

  function hasSceneCardFeedbackInput(customText) {
    if (typeof customText === 'string' && customText.trim()) return true;
    const memo = textValue('sceneMemoInput');
    const hasSelectedCards = !!(window.selectedSceneIds && window.selectedSceneIds.size > 0);
    return !!memo || hasSelectedCards;
  }

  function hasCurrentElementaryAnalysisContentSafe() {
    try {
      if (!currentMemoStudent) return false;
      if (typeof getElementaryAnalysisByStudent !== 'function') return false;
      const analysisData = getElementaryAnalysisByStudent(currentMemoStudent);
      if (typeof elementaryAnalysisHasContent === 'function') {
        return !!elementaryAnalysisHasContent(analysisData);
      }
      return false;
    } catch (err) {
      return false;
    }
  }

  function hasElementaryMemoFeedbackInput(text, analysisPromptText) {
    const memoText = typeof text === 'string' ? text.trim() : textValue('memoEditor');
    const analysisText = typeof analysisPromptText === 'string' ? analysisPromptText.trim() : '';
    const hasExplicitAnalysisPrompt = !!analysisText && !/^\[초등부 분석 선택 데이터\]\s*$/.test(analysisText);
    return !!memoText || hasCurrentElementaryAnalysisContentSafe() || hasExplicitAnalysisPrompt;
  }


  /* 입력 검증은 각 canonical request 함수가 직접 소유한다.
   이 블록은 버튼 capture 단계의 조기 안내만 담당하며 전역 함수를 교체하지 않는다. */

  /* onclick보다 먼저 막아야 하는 버튼은 capture 단계에서도 한 번 더 방어 */
  document.addEventListener('click', function(event) {
    const btn = event.target && event.target.closest
      ? event.target.closest('button')
      : null;
    if (!btn) return;

    const id = btn.id || '';
    const cls = btn.className || '';
    const text = String(btn.textContent || '').trim();

    const isFeedbackButton =
      id === 'cardGenerateBtn' ||
      id === 'memoFeedbackBtn' ||
      id === 'failGrowthGenerateBtn' ||
      id === 'elementaryFailGrowthGenerateBtn' ||
      String(cls).includes('kinderGenerateBtn') ||
      String(cls).includes('memoFeedbackBottomBtn') ||
      String(cls).includes('growthGenerateBtn') ||
      (text.includes('피드백') && (text.includes('생성') || text.includes('만들기') || text.includes('받기')));

    if (!isFeedbackButton) return;

    let ok = true;

    if (id === 'cardGenerateBtn' || String(cls).includes('kinderGenerateBtn')) {
      ok = hasSceneCardFeedbackInput();
    } else if (id === 'memoFeedbackBtn' || String(cls).includes('memoFeedbackBottomBtn')) {
      ok = hasElementaryMemoFeedbackInput();
    } else if (id === 'failGrowthGenerateBtn') {
      ok = hasFailGrowthInput();
    } else if (id === 'elementaryFailGrowthGenerateBtn') {
      ok = hasElementaryFailGrowthInput();
    }

    if (!ok) {
      event.preventDefault();
      event.stopPropagation();
      if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      notifyFeedbackInputRequired();
    }
  }, true);

})();


/* Feedback local-storage diagnostics: metadata only, never student or feedback content.
   Keep a bounded in-memory/session log even when localStorage itself cannot be written. */
const OLLI_FEEDBACK_STORAGE_CHECKS_KEY = 'olli_feedback_storage_checks_v1';
const OLLI_FEEDBACK_STORAGE_CHECKS_LIMIT = 40;
let olliFeedbackStorageChecks = [];
try {
  const previous = JSON.parse(sessionStorage.getItem(OLLI_FEEDBACK_STORAGE_CHECKS_KEY) || '[]');
  if (Array.isArray(previous)) olliFeedbackStorageChecks = previous.slice(-OLLI_FEEDBACK_STORAGE_CHECKS_LIMIT);
} catch (_) {}

function getOlliFeedbackStorageErrorReason(error, phase) {
  const name = String(error?.name || '');
  if (name === 'QuotaExceededError' || error?.code === 22 || error?.code === 1014) return 'quota_exceeded';
  if (name === 'SecurityError') return 'storage_access_blocked';
  if (name === 'FeedbackStorageReadbackMismatch') return 'readback_mismatch';
  if (name === 'SyntaxError') return 'invalid_json';
  if (phase === 'prepare' || phase === 'serialize') return 'serialization_failed';
  return 'storage_exception';
}
function recordOlliFeedbackStorageCheck(kind, operation, result, details = {}) {
  try {
    const entry = {
      at:new Date().toISOString(),
      kind:String(kind),
      operation:String(operation),
      result:String(result),
      phase:String(details.phase || ''),
      reason:String(details.reason || ''),
      errorName:String(details.error?.name || ''),
      count:Number.isFinite(details.count) ? details.count : null,
      scope:details.scope === 'unscoped' ? 'unscoped' : (details.scope === 'unknown' ? 'unknown' : 'academy')
    };
    const previous = olliFeedbackStorageChecks[olliFeedbackStorageChecks.length - 1];
    if (previous && previous.kind === entry.kind && previous.operation === entry.operation
      && previous.result === entry.result && previous.phase === entry.phase
      && previous.reason === entry.reason && previous.scope === entry.scope
      && Date.parse(entry.at) - Date.parse(previous.at) < 1500) return;
    olliFeedbackStorageChecks.push(entry);
    if (olliFeedbackStorageChecks.length > OLLI_FEEDBACK_STORAGE_CHECKS_LIMIT) {
      olliFeedbackStorageChecks.splice(0, olliFeedbackStorageChecks.length - OLLI_FEEDBACK_STORAGE_CHECKS_LIMIT);
    }
    if (result === 'failed' || result === 'skipped') console.warn('[OLLI feedback storage]', entry);
    try {
      sessionStorage.setItem(OLLI_FEEDBACK_STORAGE_CHECKS_KEY, JSON.stringify(olliFeedbackStorageChecks));
    } catch (_) { /* sessionStorage can also be unavailable; retain memory and console */ }
  } catch (_) { /* diagnostics must never interfere with feedback */ }
}
window.getOlliFeedbackStorageChecks = () => olliFeedbackStorageChecks.map(entry => ({ ...entry }));
window.recordOlliFeedbackStorageCheck = recordOlliFeedbackStorageCheck;

// A server-verified edit can remain readable in this page session even when
// iOS localStorage is full. The server remains authoritative across reloads.
const olliPhoneQuickNoteVerifiedEditsInMemory = new Map();
function rememberOlliPhoneQuickNoteVerifiedEdit(item) {
  if (window.OLLI_MOBILE_FEEDBACK_24H_RETENTION !== true || !item?.id) return;
  olliPhoneQuickNoteVerifiedEditsInMemory.set(
    getFeedbackJobQueueStorageKey() + ':' + String(item.id), {...item});
}
window.rememberOlliPhoneQuickNoteVerifiedEdit = rememberOlliPhoneQuickNoteVerifiedEdit;
function mergeOlliPhoneQuickNoteVerifiedEdits(list) {
  if (window.OLLI_MOBILE_FEEDBACK_24H_RETENTION !== true || !Array.isArray(list)) return list;
  const prefix = getFeedbackJobQueueStorageKey() + ':';
  return list.map(item => olliPhoneQuickNoteVerifiedEditsInMemory.get(prefix + String(item?.id || '')) || item);
}

/* ── 내부 피드백 작업 보관함: 화면용 '오늘 피드백' 기능은 사용하지 않음 ── */
const FEEDBACK_JOB_QUEUE_KEY = 'olli_feedback_jobs_v2';
const TODAY_FEEDBACK_QUEUE_KEY = FEEDBACK_JOB_QUEUE_KEY;
function getFeedbackJobQueueStorageKey() {
  const academyId = (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '') || 'unscoped';
  return `${FEEDBACK_JOB_QUEUE_KEY}_${academyId}`;
}
// Phone-only local retention policy. This never reads or deletes Supabase rows,
// observation drafts, attendance notes, or other local-storage keys.
const OLLI_PHONE_FEEDBACK_LOCAL_RETENTION_MS = 24 * 60 * 60 * 1000;
// Records written before this policy change are legacy data; after this moment
// unfinished saves must remain locally protected until server verification.
const OLLI_PHONE_FEEDBACK_UNSAVED_PROTECTION_SINCE = Date.parse('2026-11-20T04:43:00Z');
function isOlliPhoneFeedbackServerVerified(item) {
  if (!item || item.saved !== true || item.savedRow?.__pending_sync === true) return false;
  const rowId = String(item.savedRowId || item.savedRow?.id || '').trim();
  return !!rowId;
}
function isOlliPhoneFeedbackProtected(item) {
  if (!item || typeof item !== 'object') return false;
  // Desktop is adopting retention later: preserve ALL unverified legacy jobs.
  if (window.OLLI_PC_FEEDBACK_PRESERVE_UNVERIFIED === true) return !isOlliPhoneFeedbackServerVerified(item);
  const created = Date.parse(String(item.createdAt || item.created_at || ''));
  return Number.isFinite(created) && created >= OLLI_PHONE_FEEDBACK_UNSAVED_PROTECTION_SINCE
    && !isOlliPhoneFeedbackServerVerified(item);
}
window.isOlliPhoneFeedbackProtected = isOlliPhoneFeedbackProtected;
window.isOlliPhoneFeedbackServerVerified = isOlliPhoneFeedbackServerVerified;
function isExpiredOlliPhoneLocalFeedback(item, nowMs = Date.now()) {
  if (window.OLLI_MOBILE_FEEDBACK_24H_RETENTION !== true || !item || typeof item !== 'object') return false;
  if (window.OLLI_PC_FEEDBACK_PRESERVE_UNVERIFIED === true && getFeedbackJobQueueStorageKey().endsWith('_unscoped')) return false;
  const created = Date.parse(String(item.createdAt || item.created_at || ''));
  // Missing/invalid timestamps are preserved; deleting unknown-age data is unsafe.
  if (!Number.isFinite(created) || created <= 0) return false;
  if (isOlliPhoneFeedbackProtected(item)) return false;
  return nowMs - created >= OLLI_PHONE_FEEDBACK_LOCAL_RETENTION_MS;
}
function limitOlliPhoneFeedbackJobs(items, max = 300) {
  if (!Array.isArray(items)) return [];
  if (window.OLLI_MOBILE_FEEDBACK_24H_RETENTION !== true) return items.slice(0,max);
  // Never evict an unsaved post-migration feedback just to satisfy a list cap.
  // Desktop keeps all remaining jobs; the verified 24-hour filter controls expiry.
  if (window.OLLI_PC_FEEDBACK_PRESERVE_UNVERIFIED === true) return items;
  let unprotectedCount = 0;
  return items.filter(item => isOlliPhoneFeedbackProtected(item) || ++unprotectedCount <= max);
}
function cleanupOlliPhoneFeedbackJobQueue() {
  if (window.OLLI_MOBILE_FEEDBACK_24H_RETENTION !== true) return { removed:0 };
  const key = getFeedbackJobQueueStorageKey();
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return { removed:0 };
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return { removed:0 };
    const now = Date.now();
    const kept = list.filter(item => !isExpiredOlliPhoneLocalFeedback(item,now));
    if (kept.length === list.length) return { removed:0 };
    // Replace only this academy's queue, never clear the browser's entire storage.
    if (kept.length) localStorage.setItem(key,JSON.stringify(kept));
    else localStorage.removeItem(key);
    recordOlliFeedbackStorageCheck('inbox_queue','retention','ok',{count:list.length-kept.length});
    return {removed:list.length-kept.length};
  } catch(error) {
    recordOlliFeedbackStorageCheck('inbox_queue','retention','failed',{
      error,reason:getOlliFeedbackStorageErrorReason(error,'write')
    });
    return {removed:0,error};
  }
}
window.cleanupOlliPhoneFeedbackJobQueue = cleanupOlliPhoneFeedbackJobQueue;

try { localStorage.removeItem('olli_today_feedback_queue_v1'); } catch(e) {}

function getTodayFeedbackDateKey(dateValue) {
  const d = dateValue ? new Date(dateValue) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0,10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function getTodayFeedbackItemsRaw() {
  let phase = 'read';
  let scope = 'unknown';
  try {
    const key = getFeedbackJobQueueStorageKey();
    scope = key.endsWith('_unscoped') ? 'unscoped' : 'academy';
    const raw = localStorage.getItem(key);
    if (raw == null) {
      recordOlliFeedbackStorageCheck('inbox_queue', 'read', 'missing', { scope, reason:'key_missing' });
      return [];
    }
    phase = 'parse';
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) {
      recordOlliFeedbackStorageCheck('inbox_queue', 'read', 'failed', { scope, phase, reason:'invalid_payload' });
      return [];
    }
    if (window.OLLI_MOBILE_FEEDBACK_24H_RETENTION === true) {
      const now = Date.now();
      const kept = list.filter(item => !isExpiredOlliPhoneLocalFeedback(item,now));
      if (kept.length !== list.length) {
        // Display only in-retention jobs even if the quota prevents rewriting the cache.
        cleanupOlliPhoneFeedbackJobQueue();
        return mergeOlliPhoneQuickNoteVerifiedEdits(kept);
      }
    }
    return mergeOlliPhoneQuickNoteVerifiedEdits(list);
  } catch (error) {
    recordOlliFeedbackStorageCheck('inbox_queue', 'read', 'failed', {
      scope, phase, error, reason:getOlliFeedbackStorageErrorReason(error, phase)
    });
    return [];
  }
}
function setTodayFeedbackItemsRaw(list) {
  let scope = 'unknown';
  let phase = 'prepare';
  let count = null;
  try {
    const key = getFeedbackJobQueueStorageKey();
    scope = key.endsWith('_unscoped') ? 'unscoped' : 'academy';
    const filtered = window.KcfAutoMode && typeof window.KcfAutoMode.filterFeedbackItems === 'function'
      ? window.KcfAutoMode.filterFeedbackItems(list)
      : list;
    const items = limitOlliPhoneFeedbackJobs((Array.isArray(filtered) ? filtered : [])
      .filter(item => !isExpiredOlliPhoneLocalFeedback(item)), 300);
    count = items.length;
    const serialized = JSON.stringify(items);
    phase = 'write';
    localStorage.setItem(key, serialized);
    phase = 'verify';
    if (localStorage.getItem(key) !== serialized) {
      const error = new Error('Feedback local write could not be verified');
      error.name = 'FeedbackStorageReadbackMismatch';
      throw error;
    }
    recordOlliFeedbackStorageCheck('inbox_queue', 'save', 'ok', { scope, count });
  } catch (error) {
    recordOlliFeedbackStorageCheck('inbox_queue', 'save', 'failed', {
      scope, phase, count, error, reason:getOlliFeedbackStorageErrorReason(error, phase)
    });
    throw error;
  }
  try { updateKinderChatFeedbackBadge(); } catch(e) {}
  try { renderKinderChatFeedbackInbox(); } catch(e) {}
}
function getTodayFeedbackItems() {
  const today = getTodayFeedbackDateKey();
  return getTodayFeedbackItemsRaw().filter(item => item && item.dateKey === today);
}
function getTodayFeedbackCounts() {
  const items = getTodayFeedbackItems();
  return {
    generating: items.filter(item => item.status === 'generating').length,
    done: items.filter(item => item.status === 'done' && !item.reviewed).length,
    error: items.filter(item => item.status === 'error' || item.status === 'review').length,
    total: items.length
  };
}
function normalizeTodayFeedbackStudentName(name, fallback) {
  let value = String(name || fallback || '').trim();
  const bad = new Set(['학생 이름','아이 이름','성장 피드백','초등부','유치부','OLLI','오늘 피드백']);
  return bad.has(value) ? '' : value;
}

const OLLI_COMPOUND_KOREAN_SURNAMES = new Set(['남궁','황보','제갈','선우','독고','동방','사공','서문']);
function getFeedbackDisplayStudentName(name) {
  const original = normalizeTodayFeedbackStudentName(name);
  const compact = String(original || '').replace(/\s+/g, '');
  if (!compact || !/^[가-힣]+$/.test(compact)) return original;
  if (compact.length === 3) return compact.slice(1);
  if (compact.length === 4 && OLLI_COMPOUND_KOREAN_SURNAMES.has(compact.slice(0, 2))) return compact.slice(2);
  return compact;
}
function restoreFeedbackStudentAliases(text, studentName) {
  let output = String(text || '');
  if (!output) return '';
  const displayName = getFeedbackDisplayStudentName(studentName);
  if (displayName) output = output.replace(/학생\s*A/g, displayName);
  output = output.replace(/학생\s*[B-Z]/g, '다른 친구');
  return output;
}

function getSuspiciousFeedbackPattern() {
  return /[\u0900-\u097F]+|[\u3040-\u30FF]+|[\u3400-\u4DBF\u4E00-\u9FFF]+|[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+|[\u0E00-\u0E7F]+|[\u0400-\u04FF]+|[\u0590-\u05FF]+|[\u0370-\u03FF]+|\uFFFD+|[\uD800-\uDFFF]+/gu;
}
function getSuspiciousFeedbackSegments(text) {
  const source = String(text || '');
  if (!source) return [];
  const pattern = getSuspiciousFeedbackPattern();
  const found = source.match(pattern) || [];
  return Array.from(new Set(found.map(v => String(v || '').trim()).filter(Boolean))).slice(0, 20);
}
function hasSuspiciousFeedbackText(text) {
  return getSuspiciousFeedbackSegments(text).length > 0;
}
function renderSuspiciousFeedbackText(text) {
  const source = String(text || '');
  if (!source) return '';
  const pattern = getSuspiciousFeedbackPattern();
  let html = '';
  let lastIndex = 0;
  source.replace(pattern, (match, offset) => {
    html += escapeHtml(source.slice(lastIndex, offset));
    html += `<span class="todayFeedbackSuspiciousChar">${escapeHtml(match)}</span>`;
    lastIndex = offset + match.length;
    return match;
  });
  html += escapeHtml(source.slice(lastIndex));
  return html;
}
function buildTodayFeedbackIssueHtml(segments) {
  const list = Array.isArray(segments) ? segments.filter(Boolean) : [];
  if (!list.length) return '';
  return `<div class="todayFeedbackIssueBox">확인이 필요한 문자가 포함되어 있어요. 수정 후 복사/저장할 수 있습니다.<div class="todayFeedbackIssueChars">${list.map(v => `<span class="todayFeedbackIssueChar">${escapeHtml(v)}</span>`).join('')}</div></div>`;
}
/* The chat API streams plain text. Detect high-confidence requests for more
   information before treating the response as a finished parent-facing note.
   Questions quoted *inside* a child's lesson narrative must remain valid feedback. */
function isOlliFeedbackClarificationResponse(text) {
  const source = String(text || '').replace(/^\s*(?:올리로그|올리)\s*\n?/, '').trim();
  if (!source) return false;
  const firstLine = source.split(/\n/).find(line => line.trim())?.trim() || '';
  const hasQuestion = /[?？]/.test(source);
  const explicitOpening = /^(?:몇\s*가지(?:만)?\s*(?:확인|질문|여쭤)|(?:한|두)\s*가지\s*(?:확인|질문|여쭤)|(?:먼저|우선|잠시)\s*(?:확인|질문|여쭤)|(?:확인|질문)\s*(?:해도|드려도))/.test(firstLine);
  const userInputReference = /(?:입력(?:해)?\s*주셨|입력하신|작성(?:해)?\s*주셨|작성하신|말씀하신|적어\s*주신|적으신|쓰신|표현하신|뜻하신|어떤\s*의미인지|무슨\s*뜻인지|무엇을\s*뜻)/.test(source);
  const asksTeacher = /(?:확인해도\s*될까요|질문(?:해도|드려도)\s*될까요|알려\s*주실\s*수\s*있나요|알려\s*주시면|알려\s*주세요|말씀해\s*주시면|말씀해\s*주세요|답해\s*주시면|확인해\s*주세요|의미인가요|뜻인가요|맞으신가요|뜻하신\s*건가요)/.test(source);
  const asksBeforeFeedback = /(?:알려\s*주시면|말씀해\s*주시면|답해\s*주시면|확인해\s*주시면)[\s\S]{0,100}(?:피드백|학부모|부모님)[\s\S]{0,70}(?:정리|작성|전달|드리)/.test(source);
  const numberedQuestions = (source.match(/(?:^|\n)\s*\d{1,2}[.)]\s*[^\n]*[?？]/g) || []).length;
  return (explicitOpening && (hasQuestion || asksTeacher))
    || (hasQuestion && userInputReference && asksTeacher)
    || asksBeforeFeedback
    || (numberedQuestions >= 2 && asksTeacher);
}
function isTodayFeedbackLoadFailItem(item) {
  const text = [item?.label, item?.sourceText, item?.resultText, item?.errorMessage].map(value => String(value || '').toLowerCase()).join(' ');
  return /로드\s*페일|로드페일|load\s*fail|load\s*failed|failed\s*to\s*load/.test(text);
}
function getTodayFeedbackExportBlockReason(item) {
  if (item?.sourcePage === 'kinderChatFeedback'
      && (item?.status === 'clarification' || isOlliFeedbackClarificationResponse(item?.resultText))) {
    return '올리의 추가 질문은 수업 피드백으로 저장하지 않습니다.';
  }
  if (isTodayFeedbackLoadFailItem(item)) return '로드페일 항목은 기록실에 저장하지 않습니다.';
  const segments = getSuspiciousFeedbackSegments(item?.resultText || '');
  if (!segments.length) return '';
  try { updateTodayFeedbackItem(item.id, { status:'review', suspiciousSegments:segments }); } catch(e) {}
  return `확인이 필요한 문자(${segments.join(', ')})가 남아 있어요. 수정 후 다시 시도해 주세요.`;
}
function showFeedbackQueueNotice(title, message) {
  const old = document.getElementById('feedbackQueueNotice');
  if (old) old.remove();
  const overlay = document.createElement('div');
  overlay.id = 'feedbackQueueNotice';
  overlay.className = 'feedbackQueueNotice';
  overlay.innerHTML = `<div class="feedbackQueueNoticeCard"><div class="feedbackQueueNoticeTitle">${escapeHtml(title || '')}</div><div class="feedbackQueueNoticeText">${escapeHtml(message || '')}</div></div>`;
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('show'));
  setTimeout(() => {
    overlay.classList.remove('show');
    setTimeout(() => overlay.remove(), 220);
  }, 1700);
}
function getCurrentFeedbackStudentNameForToday(preferredDivision) {
  const candidates = [];
  if (currentMemoStudent && currentMemoStudent.name) candidates.push(currentMemoStudent.name);
  ['memoStudentName','kinderObservationNoteTitle'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    candidates.push(el.value || el.textContent || '');
  });
  if (preferredDivision === 'kinder') {
    const kinder = document.querySelector('.kinderStudentRow.studentRowSelected .studentTextWrap span:first-child, .kinderStudentRow .studentTextWrap span:first-child');
    if (kinder) candidates.push(kinder.textContent || '');
  }
  for (const name of candidates) {
    const normalized = normalizeTodayFeedbackStudentName(name);
    if (normalized) return normalized;
  }
  return '';
}
function inferFeedbackDivisionFromLabel(label) {
  const text = String(label || '');
  if (text.includes('유치')) return 'kinder';
  if (text.includes('초등')) return 'elementary';
  if (currentMemoType === 'kinder') return 'kinder';
  if (currentMemoType === 'elementary') return 'elementary';
  return 'elementary';
}
function createTodayFeedbackItem(options = {}) {
  const now = new Date().toISOString();
  const item = {
    id: options.id || `tf_${Date.now()}_${Math.random().toString(36).slice(2,8)}`,
    status: options.status || 'generating',
    studentName: normalizeTodayFeedbackStudentName(options.studentName) || '학생',
    studentDivision: options.studentDivision === 'kinder' ? 'kinder' : 'elementary',
    studentId: String(options.studentId || options.student_id || options.savedStudentId || '').trim(),
    feedbackType: options.feedbackType || 'class',
    ...(options.growthObservationRef && !options.supersededFeedbacks?.length ? {growthObservationRef:options.growthObservationRef} : {}),
    label: options.label || '피드백',
    sourcePage: String(options.sourcePage || ''),
    sourceText: String(options.sourceText || ''),
    attachments: Array.isArray(options.attachments) ? options.attachments : [],
    resultText: String(options.resultText || ''),
    errorMessage: String(options.errorMessage || ''),
    suspiciousSegments: Array.isArray(options.suspiciousSegments) ? options.suspiciousSegments : getSuspiciousFeedbackSegments(options.resultText || ''),
    createdAt: options.createdAt || now,
    updatedAt: now,
    dateKey: getTodayFeedbackDateKey(now),
    feedbackMonth: String(options.feedbackMonth || getFeedbackMonthLabel(now)),
    feedbackMonthNumber: Number(options.feedbackMonthNumber || getFeedbackMonthNumber(now)),
    reviewed: false,
    saved: false,
    supersededFeedbacks: Array.isArray(options.supersededFeedbacks) ? options.supersededFeedbacks.slice() : []
  };
  const list = getTodayFeedbackItemsRaw();
  list.unshift(item);
  setTodayFeedbackItemsRaw(list);
  return item;
}
function updateTodayFeedbackItem(id, patch = {}) {
  if (window.KcfAutoMode && typeof window.KcfAutoMode.shouldDiscardFeedbackJob === 'function' && window.KcfAutoMode.shouldDiscardFeedbackJob(id)) return null;
  const list = getTodayFeedbackItemsRaw();
  let changed = false;
  const next = list.map(item => {
    if (!item || item.id !== id) return item;
    changed = true;
    return { ...item, ...patch, updatedAt: new Date().toISOString() };
  });
  if (changed) setTodayFeedbackItemsRaw(next);
}
function addCompletedTodayFeedback(options = {}) {
  const text = String(options.resultText || options.text || '').trim();
  if (!text) return null;
  return createTodayFeedbackItem({ ...options, status:'done', resultText:text });
}
function getTodayFeedbackStatusLabel(status) {
  if (status === 'generating') return '생성 중';
  if (status === 'error' || status === 'review') return '확인 필요';
  return '생성 완료';
}
function renderTodayFeedbackPage() {}

function getTodayFeedbackItemById(id) {
  return getTodayFeedbackItemsRaw().find(item => item && item.id === id) || null;
}
// Quick Note edit-save diagnostics: one implementation for PC and mobile.
// Submit only an error category and failure phase; never transmit feedback content.
function getQuicknoteEditSaveErrorCode(error) {
  const candidates = [error?.code, error?.details?.code, error?.error_code, error?.errorCode];
  for (const candidate of candidates) {
    const value = String(candidate || '').trim().toUpperCase();
    if (/^[A-Z0-9_]{1,64}$/.test(value)) return value;
  }
  return 'UNKNOWN';
}
function reportQuicknoteEditSaveFailure(item = {}, savePhase = 'server_patch', error, appType = 'mobile') {
  const code = getQuicknoteEditSaveErrorCode(error);
  const phase = ['record_lookup', 'server_record_id', 'server_patch', 'local_queue_save'].includes(savePhase)
    ? savePhase : 'server_patch';
  const platform = appType === 'pc' ? 'pc' : 'mobile';
  // Keep the local issue available even when the network or server logging is down.
  try {
    if (typeof recordOlliStorageIssue === 'function') recordOlliStorageIssue({
      feature: 'quicknote_feedback_edit',
      resource: 'feedbacks',
      operation: phase,
      message: '퀵노트 수정 저장 오류 [' + code + '] · ' + phase,
      severity: 'error'
    });
  } catch (_) { /* A diagnostic failure must not block editing. */ }
  try {
    const academyId = String(item.savedAcademyId || item.academyId
      || (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '') || '').trim();
    const sessionToken = String((typeof window.getOlliPhoneWritableAccountSessionToken === 'function'
      ? window.getOlliPhoneWritableAccountSessionToken() : '')
      || localStorage.getItem('olli_account_session_token_v1') || '').trim();
    if (!academyId || !sessionToken) return code;
    const rawStatus = Number(error?.httpStatus || error?.status || 0);
    const status = Number.isInteger(rawStatus) && rawStatus >= 0 && rawStatus <= 599 ? rawStatus : 0;
    fetch('/api/feedback-client-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        academyId, sessionToken,
        requestId: String(item.id || '').slice(0, 100),
        promptType: 'class',
        stage: 'EDIT_SAVE_FAILED',
        errorCode: code,
        savePhase: phase,
        appType: platform,
        httpStatus: status
      })
    }).catch(() => { /* The local diagnostic remains available. */ });
  } catch (_) { /* Never turn telemetry into another feedback save error. */ }
  return code;
}
window.reportQuicknoteEditSaveFailure = reportQuicknoteEditSaveFailure;

// Initial-save diagnostic uses the existing authenticated endpoint without student content.
function reportQuicknoteInitialSaveFailure(item = {}, savePhase = 'feedback_write', error, appType = 'mobile') {
  const phase = ['student_lookup','feedback_write','feedback_verify','unexpected_exception'].includes(savePhase)
    ? savePhase : 'unexpected_exception';
  const code = getQuicknoteEditSaveErrorCode(error);
  try {
    if (typeof recordOlliStorageIssue === 'function') recordOlliStorageIssue({
      feature:'quicknote_feedback_save',resource:'feedbacks',operation:phase,
      message:'퀵노트 저장 오류 [' + code + '] · ' + phase,severity:'error'
    });
  } catch (_) {}
  try {
    const academyId = String(item.academyId
      || (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '') || '').trim();
    const sessionToken = String((typeof window.getOlliPhoneWritableAccountSessionToken === 'function'
      ? window.getOlliPhoneWritableAccountSessionToken() : '')
      || localStorage.getItem('olli_account_session_token_v1') || '').trim();
    if (!academyId || !sessionToken) return code;
    const raw = Number(error?.httpStatus || error?.status || 0);
    const status = Number.isInteger(raw) && raw >= 0 && raw <= 599 ? raw : 0;
    fetch('/api/feedback-client-error',{
      method:'POST',headers:{'Content-Type':'application/json'},keepalive:true,
      body:JSON.stringify({academyId,sessionToken,requestId:String(item.id || '').slice(0,100),
        promptType:['class','elementary','fail','summary','kinder_one_month'].includes(item.promptType)
          ? item.promptType : 'class',
        stage:'SAVE_FAILED',errorCode:code,savePhase:phase,
        appType:appType === 'pc' ? 'pc' : 'mobile',httpStatus:status})
    }).catch(() => {});
  } catch (_) {}
  return code;
}
window.reportQuicknoteInitialSaveFailure = reportQuicknoteInitialSaveFailure;

function getTodayFeedbackSavedSourceTable(item = {}) {
  const explicitTable = String(item.savedSourceTable || item.sourceTable || item.serverTable || '').trim();
  if (explicitTable) return explicitTable;
  return getFeedbackTableNameByType(item.feedbackType || 'class');
}
function getTodayFeedbackSavedRowId(item = {}) {
  return String(item.savedRowId || item.savedRow?.id || item.serverRowId || item.feedbackRowId || item.rowId || item.row?.id || '').trim();
}
function getTodayFeedbackEditFeatureByTable(tableName) {
  if (typeof getMemoFeedbackArchiveEditFeature === 'function') return getMemoFeedbackArchiveEditFeature(tableName);
  const table = String(tableName || '').trim();
  if (table === 'feedbacks') return 'general_feedback_edit';
  if (table === 'fail_feedbacks') return 'growth_feedback_edit';
  if (table === 'summary_feedbacks') return 'summary_feedback_edit';
  return '';
}
async function patchSavedTodayFeedbackItem(item = {}, nextText = '') {
  const tableName = getTodayFeedbackSavedSourceTable(item);
  const feature = getTodayFeedbackEditFeatureByTable(tableName);
  const academyId = String(item.savedAcademyId || item.academy_id || (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '') || '').trim();
  const studentId = String(item.savedStudentId || item.studentId || item.student_id || '').trim();
  const recordId = getTodayFeedbackSavedRowId(item);
  const content = String(nextText || '').trim();
  if (!feature) throw new Error(`지원하지 않는 피드백 수정 테이블입니다: ${tableName || 'unknown'}`);
  if (!academyId || !studentId || !recordId) throw new Error('저장된 피드백의 서버 식별값을 찾지 못해 수정 저장을 할 수 없습니다.');
  if (typeof saveOlliData !== 'function') throw new Error('공통 저장 함수가 준비되지 않았습니다.');
  const patch = { content, updated_at: new Date().toISOString() };
  // Quick Note edits are SERVER-ONLY on platforms opting into retention.
  // A full localStorage must not prevent a verified patch to a stored row.
  // Observation records keep their existing common save/sync path.
  if (typeof window !== 'undefined' && window.OLLI_MOBILE_FEEDBACK_24H_RETENTION === true) {
    const core = window.OlliStorageCore;
    if (!core?.FeatureRegistry?.require || !core?.ServerAdapter?.write
        || !core?.ServerAdapter?.verifyReturnedRow || !core?.AcademyContext?.getCurrent) {
      const error = new Error('모바일 피드백 수정용 서버 저장 기능이 준비되지 않았습니다.');
      error.code = 'FEEDBACK_EDIT_SERVER_UNAVAILABLE';
      throw error;
    }
    const currentAcademy = String(core.AcademyContext.getCurrent()?.academyId || '').trim();
    if (currentAcademy !== academyId) {
      const error = new Error('피드백 수정 중 현재 학원 정보가 바뀌었습니다.');
      error.code = 'STALE_ACADEMY_RESPONSE';
      throw error;
    }
    const spec = core.FeatureRegistry.require(feature);
    const identity = {academyId,studentId,recordId};
    const rows = await core.ServerAdapter.write(spec, identity, patch, {operation:'patch'});
    if (String(core.AcademyContext.getCurrent()?.academyId || '').trim() !== academyId) {
      const error = new Error('피드백 수정 중 학원이 변경되어 결과를 적용하지 않았습니다.');
      error.code = 'STALE_ACADEMY_RESPONSE';
      throw error;
    }
    const checked = core.ServerAdapter.verifyReturnedRow(spec, identity, patch, rows);
    if (!checked?.verified || !checked.row) {
      const error = new Error('수정된 피드백을 서버에서 확인하지 못했습니다.');
      error.code = 'SERVER_VERIFY_FAILED';
      throw error;
    }
    return checked.row;
  }
  const result = await saveOlliData(feature, {
    academyId,
    studentId,
    recordId,
    data: patch,
    forceCommon: true
  });
  // Do not mark a feedback edit as finished until the authoritative server save
  // is verified. The pending-result helper is optional across legacy runtimes.
  const pending = (typeof isOlliPendingCommonSaveResult === 'function'
    && isOlliPendingCommonSaveResult(result)) || result?.pending === true || result?.__pending_sync === true;
  if (pending) throw new Error('수정 내용을 서버에 아직 저장하지 못했습니다. 연결 상태를 확인하고 다시 저장해 주세요.');
  if (!result || !result.serverSaved || !result.verified) {
    const error = result && result.error ? result.error : new Error('저장된 피드백 수정 서버 저장이 완료되지 않았습니다.');
    throw error;
  }
  return result.serverRow || (Array.isArray(result.serverRows) ? result.serverRows[0] : result.serverRows) || { ...patch, id: recordId, academy_id: academyId, student_id: studentId };
}
// A corrected class record must retire its previous SERVER feedback only after
// the replacement row has been verified. Never bulk-delete by student or date.
async function retireSupersededQuickNoteFeedbacks(item = {}) {
  const sources = Array.isArray(item.supersededFeedbacks) ? item.supersededFeedbacks : [];
  if (!sources.length) return true;
  const newRowId = String(item.savedRow?.id || item.savedRowId || '').trim();
  if (!/^\d+$/.test(newRowId) || item.savedRow?.__pending_sync) return false;
  const academyId = String(item.savedAcademyId || item.academyId
    || (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '') || '').trim();
  const studentId = String(item.savedStudentId || item.studentId || '').trim();
  if (!academyId || !studentId || item.savedSourceTable !== 'feedbacks') return false;

  const remaining = [];
  const processed = new Set();
  let changed = false;
  for (const source of sources) {
    const jobId = String(source?.jobId || '').trim();
    if (jobId && jobId === String(item.id || '')) continue;
    // A previous response can still be saving when the teacher corrects its record.
    try {
      const pending = typeof window.getKinderChatFeedbackLiveSavePromise === 'function'
        ? window.getKinderChatFeedbackLiveSavePromise(jobId) : null;
      if (pending) await pending;
    } catch (error) {
      console.warn('기존 피드백 저장 완료 확인 실패:', error);
    }
    const oldItem = (typeof getKinderChatFeedbackLiveItem === 'function' ? getKinderChatFeedbackLiveItem(jobId) : null)
      || getTodayFeedbackItemById(jobId);
    const rowIds = [oldItem?.savedRow?.id, oldItem?.savedRowId, source?.recordId].map(value => String(value || '').trim());
    const oldRecordId = rowIds.find(value => /^\d+$/.test(value)) || rowIds.find(Boolean) || '';
    // Unfinished/failed generation never created a server feedback to remove.
    if (!oldRecordId) continue;
    if (!/^\d+$/.test(oldRecordId)) {
      remaining.push(source);
      continue;
    }
    if (oldRecordId === newRowId || processed.has(oldRecordId)) continue;
    const oldAcademyId = String(source?.academyId || oldItem?.savedAcademyId || oldItem?.academyId || '').trim();
    const oldStudentId = String(source?.studentId || oldItem?.savedStudentId || oldItem?.studentId || '').trim();
    const sourceTable = String(source?.sourceTable || oldItem?.savedSourceTable || 'feedbacks').trim();
    if (sourceTable !== 'feedbacks' || oldAcademyId !== academyId || oldStudentId !== studentId) {
      remaining.push({ ...source, recordId: oldRecordId });
      continue;
    }
    if (typeof deleteOlliData !== 'function') {
      remaining.push({ ...source, recordId: oldRecordId });
      continue;
    }
    try {
      const result = await deleteOlliData('general_feedback_by_id_delete', {
        academyId, studentId, recordId: oldRecordId,
        reason: 'quicknote_source_record_corrected'
      });
      if (!result?.ok || !result.deleted) {
        remaining.push({ ...source, recordId: oldRecordId });
        continue;
      }
      processed.add(oldRecordId);
      changed = true;
    } catch (error) {
      console.error('잘못된 수업기록의 기존 피드백 삭제 실패:', error);
      remaining.push({ ...source, recordId: oldRecordId });
    }
  }
  item.supersededFeedbacks = remaining;
  const liveItem = typeof getKinderChatFeedbackLiveItem === 'function'
    ? getKinderChatFeedbackLiveItem(String(item.id || '')) : null;
  if (liveItem === item && typeof persistKinderChatFeedbackLiveSessionNow === 'function') {
    persistKinderChatFeedbackLiveSessionNow();
  } else if (item.id && typeof updateTodayFeedbackItem === 'function') {
    updateTodayFeedbackItem(item.id, { supersededFeedbacks: remaining });
  }
  if (changed && typeof refreshRecordsAfterFeedbackSave === 'function') {
    try { await refreshRecordsAfterFeedbackSave(); } catch (error) { console.warn('피드백 삭제 후 목록 새로고침 실패:', error); }
  }
  if (remaining.length && typeof showPushToast === 'function') {
    showPushToast('새 피드백은 저장됐지만 이전 피드백 삭제가 완료되지 않았어요. 네트워크 연결과 동기화를 확인해 주세요.');
  }
  return remaining.length === 0;
}
window.retireSupersededQuickNoteFeedbacks = retireSupersededQuickNoteFeedbacks;

async function saveTodayFeedbackItem(id, btn, selectedStudentId = '') {
  const item = getTodayFeedbackItemById(id);
  if (!item || !item.resultText) return false;
  if(item.growthObservationRef && (item.saved||item.reviewed) && item.savedRowId){
    await window.OlliGrowthObservation?.linkSavedFeedback(item.growthObservationRef,{id:item.savedRowId},item.savedStudentId||item.studentId);
    return true;
  }
  const reason = getTodayFeedbackExportBlockReason(item);
  if (reason) {
    showPushToast(reason);
    return false;
  }
  const studentName = normalizeTodayFeedbackStudentName(item.studentName || '');
  const studentDivision = item.studentDivision || 'elementary';
  let finalStudentId = String(selectedStudentId || item.studentId || item.savedStudentId || '');
  if (!finalStudentId) {
    const candidates = typeof getKinderChatFeedbackSaveStudentCandidates === 'function'
      ? getKinderChatFeedbackSaveStudentCandidates(studentName, studentDivision)
      : [];
    if (!candidates.length) {
      showPushToast(`${studentName || '입력한 이름'}로 등록된 학생 이름이 없습니다.`);
      return false;
    }
    if (candidates.length > 1 && typeof openKinderChatFeedbackSaveStudentPicker === 'function') {
      openKinderChatFeedbackSaveStudentPicker(id, candidates);
      return null;
    }
    finalStudentId = String(candidates[0]?.id || '');
  }
  try { if(item.growthObservationRef)window.OlliGrowthObservation?.ensureFeedbackScope(item.growthObservationRef,finalStudentId); }
  catch (_) { showPushToast('관찰지와 연결된 학생 또는 학원이 변경되었습니다.'); return false; }
  const savedOk = await autoSaveGeneratedFeedback(item.resultText, {
    feedbackType: item.feedbackType || 'class',
    studentDivision,
    studentName,
    studentId: finalStudentId,
    quickNoteRequestId: id,
    clientRecordId: item.growthObservationRef?.clientRecordId || 'quicknote_' + String(id)
  }, btn || null);
  if (!savedOk || savedOk.__pending_sync) {
    if (savedOk?.__pending_sync) showPushToast('서버 저장이 대기 중이에요. 피드백을 보관하고 다시 저장할 수 있습니다.');
    return false;
  }
  try {
    await linkFeedbackPhotosToStudent(item, finalStudentId);
  } catch (err) {
    showPushToast('피드백은 저장됐지만 사진 연결을 다시 확인해야 해요.');
    recordOlliStorageIssue({ feature: '수업사진', resource: 'feedback_photos', operation: 'link', student_id: finalStudentId, message: err.message || err });
  }
  const savedRow = (savedOk && typeof savedOk === 'object') ? savedOk : null;
  if (item.growthObservationRef) await window.OlliGrowthObservation?.linkSavedFeedback(item.growthObservationRef,savedRow,finalStudentId);
  const sourceTable = getFeedbackTableNameByType(item.feedbackType || 'class');
  const savedRowId = String(savedRow?.id || savedRow?.client_record_id || item.savedRowId || '').trim();
  updateTodayFeedbackItem(id, {
    saved:true,
    reviewed:true,
    savedRowId,
    savedSourceTable: sourceTable,
    savedStudentId: finalStudentId,
    savedAcademyId: (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : ''),
    savedAt: new Date().toISOString()
  });
  if (Array.isArray(item.supersededFeedbacks) && item.supersededFeedbacks.length) {
    try {
      await retireSupersededQuickNoteFeedbacks({
        ...item, saved:true, savedRow, savedRowId,
        savedSourceTable:sourceTable, savedStudentId:finalStudentId,
        savedAcademyId:typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : ''
      });
    } catch (error) {
      console.error('수업기록 재생성 이전 피드백 정리 실패:', error);
    }
  }
  const kcfCard = document.querySelector(`[data-kcf-feedback-id="${CSS.escape(id)}"]`);
  if (kcfCard) {
    kcfCard.classList.add('open');
    const textEl = kcfCard.querySelector('.kcfInboxText');
    if (textEl) textEl.textContent = textEl.dataset.kcfOpenMeta || '';
    const saveBtn = kcfCard.querySelector('.kcfInboxSaveBtn');
    if (saveBtn) saveBtn.disabled = true;
    updateKinderChatFeedbackBadge();
  }
  return true;
}
function getFeedbackMonthNumber(dateValue) {
  const d = dateValue ? new Date(dateValue) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().getMonth() + 1;
  return d.getMonth() + 1;
}
function getFeedbackMonthLabel(dateValue) {
  return `${getFeedbackMonthNumber(dateValue)}월`;
}
function buildTodayFeedbackRequestContent(userText, studentName, feedbackMonth, studentDivision) {
  const name = normalizeTodayFeedbackStudentName(studentName);
  const monthLabel = String(feedbackMonth || getFeedbackMonthLabel()).trim();
  const division = studentDivision === 'kinder' ? '유치부' : (studentDivision === 'elementary' ? '초등부' : '');
  const body = String(userText || '').trim();
  const lines = [];
  if (name && !/아이\s*이름\s*:|학생\s*이름\s*:/.test(body)) lines.push(`아이 이름: ${name}`);
  if (division && !/(학생\s*부서|부서)\s*[:：]/.test(body)) lines.push(`학생 부서: ${division}`);
  if (monthLabel && !/(피드백\s*기준\s*월|성장노트\s*월|월\s*정보)\s*[:：]/.test(body)) lines.push(`피드백 기준 월: ${monthLabel}`);
  if (body) lines.push(body);
  return lines.join('\n');
}
function notifyKcfFeedbackRequestResult(item, status, errorMessage = '') {
  if (!item || item.sourcePage !== 'kinderChatFeedback') return;
  const teacherMode = window.KcfAutoMode;
  if (!teacherMode || typeof teacherMode.onFeedbackRequestResult !== 'function') return;
  try {
    teacherMode.onFeedbackRequestResult({
      id: item.id,
      studentId: item.studentId,
      studentName: item.studentName,
      studentDivision: item.studentDivision,
      status: String(status || ''),
      errorMessage: String(errorMessage || '')
    });
  } catch (err) {
    console.warn('1분 피드백 완료 상태 반영 실패:', err?.message || err);
  }
}

function startTodayFeedbackRequest(options = {}) {
  const feedbackMonth = String(options.feedbackMonth || getFeedbackMonthLabel()).trim();
  const feedbackMonthNumber = Number(options.feedbackMonthNumber || getFeedbackMonthNumber());
  const canUseKinderChatLive =
    options.sourcePage === 'kinderChatFeedback' &&
    typeof window.getKinderChatFeedbackTopMode === 'function' &&
    window.getKinderChatFeedbackTopMode() === 'live' &&
    typeof window.startKinderChatFeedbackLiveRequest === 'function';
  if (canUseKinderChatLive) {
    return window.startKinderChatFeedbackLiveRequest({
      ...options,
      feedbackMonth,
      feedbackMonthNumber,
      requestContent: buildTodayFeedbackRequestContent(options.userText || '', options.studentName || '', feedbackMonth, options.studentDivision)
    });
  }
  const item = createTodayFeedbackItem({
    id: options.id,
    status:'generating',
    studentName: options.studentName,
    studentDivision: options.studentDivision,
    studentId: options.studentId,
    feedbackType: options.feedbackType,
    growthObservationRef: options.growthObservationRef,
    label: options.label,
    sourcePage: options.sourcePage,
    sourceText: options.userText,
    attachments: Array.isArray(options.attachments) ? options.attachments : [],
    supersededFeedbacks: options.supersededFeedbacks,
    feedbackMonth,
    feedbackMonthNumber
  });
  if (!options.silent) showFeedbackQueueNotice(`${item.studentName} 피드백을 정리하고 있어요.`, '이제 다음 아이 피드백을 작성해도 됩니다.');
  
  try { updateKinderChatFeedbackBadge(); } catch(e) {}

  fetch('/api/chat', {
    method:'POST',
    headers:{ 'Content-Type':'application/json' },
    body: JSON.stringify({
      promptType: options.promptType || 'class',
      jobId: item.id,
      studentId: item.studentId,
      studentName: item.studentName,
      studentDivision: item.studentDivision,
      feedbackMonth,
      feedbackMonthNumber,
      messages:[{ role:'user', content: buildTodayFeedbackRequestContent(options.userText || '', item.studentName, feedbackMonth, item.studentDivision) }]
    })
  })
  .then(async res => {
    const rawText = await res.text();
    let data; try { data = rawText ? JSON.parse(rawText) : {}; } catch { data = { raw: rawText }; }
    if (!res.ok) throw new Error(getApiErrorMessage(res.status, data));
    const rawReply = String(data.reply || '').trim();
    if (!rawReply) throw new Error('응답 본문이 비어 있습니다.');
    const parsed = parseReplyType(rawReply);
    const restoredText = restoreFeedbackStudentAliases(parsed.cleanText, item.studentName);
    if (item.sourcePage === 'kinderChatFeedback' && isOlliFeedbackClarificationResponse(restoredText)) {
      updateTodayFeedbackItem(item.id, {
        status:'clarification',
        resultText:restoredText,
        suspiciousSegments:[],
        errorMessage:''
      });
      notifyKcfFeedbackRequestResult(item, 'clarification');
      if (!options.silent) showPushToast('올리가 추가 정보를 요청했어요. 피드백으로 저장하지 않았습니다.');
      return;
    }
    const suspiciousSegments = getSuspiciousFeedbackSegments(restoredText);
    const completedStatus = suspiciousSegments.length ? 'review' : 'done';
    updateTodayFeedbackItem(item.id, {
      status: completedStatus,
      resultText: restoredText,
      suspiciousSegments,
      errorMessage:''
    });
    notifyKcfFeedbackRequestResult(item, completedStatus);
    if (!options.silent) {
      showPushToast(suspiciousSegments.length ? `${item.studentName} 피드백 확인이 필요해요.` : `${item.studentName} 피드백이 완성됐어요.`);
      try { showBrowserNotification(`${item.studentName} 피드백이 완성됐어요.`); } catch(e) {}
    }
  })
  .catch(err => {
    const errorMessage = err.message || '알 수 없는 오류입니다.';
    updateTodayFeedbackItem(item.id, { status:'error', errorMessage });
    notifyKcfFeedbackRequestResult(item, 'error', errorMessage);
    if (!options.silent) showPushToast(`${item.studentName} 피드백 확인이 필요해요.`);
  });

  return item;
}
function resetSceneFeedbackInputAfterQueue() {
  try { clearSceneSelections(); } catch(e) {}
  const memo = document.getElementById('sceneMemoInput');
  if (memo) {
    memo.value = '';
    try { autoResizeSceneMemoInput(memo); } catch(e) {}
    try { updateSceneMemoPlaceholder(); } catch(e) {}
  }
  const area = document.getElementById('kinderSceneResultArea');
  if (area) area.innerHTML = '';
}
function requestSceneCardFeedback(customText) {
  const memo = typeof customText === 'string' ? customText.trim() : (document.getElementById('sceneMemoInput')?.value || '').trim();
  if (!memo && selectedSceneIds.size === 0) { alert('장면카드를 선택하거나 메모를 먼저 입력해 주세요.'); return; }
  const userText = buildSceneCardUserText(memo);
  const isElementary = !!customText;
  const studentName = getCurrentFeedbackStudentNameForToday(isElementary ? 'elementary' : 'kinder');
  startTodayFeedbackRequest({ promptType:(isElementary ? 'elementary' : 'class'), userText, studentName, studentDivision:(isElementary ? 'elementary' : 'kinder'), feedbackType:'class', label:(isElementary ? '초등부 피드백' : '유치부 피드백') });
  resetSceneFeedbackInputAfterQueue();
}
window.saveTodayFeedbackItem = saveTodayFeedbackItem;
