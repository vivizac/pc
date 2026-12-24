const OLLI_ACCOUNT_SESSION_TOKEN_KEY = 'olli_account_session_token_v1';
const OLLI_ACCOUNT_LOGIN_ID_KEY = 'olli_account_login_id_v1';
const OLLI_ACCOUNT_ID_KEY = 'olli_account_id_v1';
const OLLI_ACCOUNT_NAME_KEY = 'olli_account_name_v1';
const OLLI_ACCOUNT_ACADEMIES_KEY = 'olli_account_academies_v1';
const OLLI_ACCOUNT_DEVICE_ID_KEY = 'olli_account_device_id_v1';

let olliAuthoritativeAccountSessionReady = false;

function setOlliAuthoritativeAccountSessionReady(ready) {
  const sessionToken = String(localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY) || '').trim();
  olliAuthoritativeAccountSessionReady = ready === true && !!sessionToken;
  return olliAuthoritativeAccountSessionReady;
}

function hasOlliAuthoritativeAccountSession() {
  const sessionToken = String(localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY) || '').trim();
  return olliAuthoritativeAccountSessionReady === true && !!sessionToken;
}

if (typeof window !== 'undefined') {
  window.hasOlliAuthoritativeAccountSession = hasOlliAuthoritativeAccountSession;
}

function getOlliFirstTextValue(source, keys) {
  if (!source || typeof source !== 'object') return '';
  for (const key of keys || []) {
    const value = source[key];
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return '';
}


function getOlliOwnerMemberIdFromAcademy(academy) {
  return getOlliFirstTextValue(academy, [
    'owner_member_id',
    'ownerMemberId',
    'owner_members_id',
    'ownerMembersId',
    'member_id',
    'memberId',
    'membership_id',
    'membershipId',
    'academy_member_id',
    'academyMemberId',
    'account_membership_id',
    'accountMembershipId'
  ]);
}

function normalizeOlliRoleValue(value, fallback) {
  const role = String(value || '').trim();
  return ['owner', 'manager', 'teacher', 'super_admin'].includes(role) ? role : (fallback || 'teacher');
}

function normalizeOlliAccountAcademies(list) {
  return (Array.isArray(list) ? list : []).map(item => {
    const academyId = getOlliFirstTextValue(item, ['academy_id', 'academyId', 'academy_uuid', 'academyUuid', 'id']);
    const memberId = getOlliFirstTextValue(item, [
      'member_id',
      'memberId',
      'membership_id',
      'membershipId',
      'academy_member_id',
      'academyMemberId',
      'account_membership_id',
      'accountMembershipId',
      'owner_member_id',
      'ownerMemberId',
      'owner_members_id',
      'ownerMembersId',
      'teacher_member_id',
      'teacherMemberId'
    ]);
    const roleValue = getOlliFirstTextValue(item, [
      'role',
      'member_role',
      'membership_role',
      'role_name',
      'account_role',
      'permission_role'
    ]);
    return {
      academy_id: academyId,
      academy_code: getOlliFirstTextValue(item, ['academy_code', 'academyCode', 'code']),
      academy_name: getOlliFirstTextValue(item, ['academy_name', 'academyName', 'name']),
      region: getOlliFirstTextValue(item, ['region', 'academy_region', 'academyRegion']),
      member_id: memberId,
      member_name: getOlliFirstTextValue(item, ['member_name', 'memberName', 'display_name', 'displayName', 'teacher_name', 'teacherName', 'owner_name', 'ownerName', 'account_name', 'accountName']),
      role: normalizeOlliRoleValue(roleValue, 'teacher'),
      membership_status: getOlliFirstTextValue(item, ['membership_status', 'member_status', 'membershipStatus', 'memberStatus']) || 'active',
      plan_type: getOlliFirstTextValue(item, ['plan_type', 'academy_plan_type', 'planType', 'academyPlanType']),
      access_status: getOlliFirstTextValue(item, ['access_status', 'academy_access_status', 'accessStatus', 'academyAccessStatus', 'status']) || 'active',
      trial_started_at: getOlliFirstTextValue(item, ['trial_started_at', 'academy_trial_started_at', 'trialStartedAt', 'academyTrialStartedAt']),
      trial_expires_at: getOlliFirstTextValue(item, ['trial_expires_at', 'academy_trial_expires_at', 'trialExpiresAt', 'academyTrialExpiresAt']),
      default_start_page: getOlliFirstTextValue(item, ['default_start_page', 'defaultStartPage', 'member_default_start_page', 'start_page', 'startPage'])
    };
  }).filter(item => item.academy_id && String(item.membership_status || 'active').trim() === 'active');
}

function readOlliCachedAccountAcademies() {
  try {
    return normalizeOlliAccountAcademies(JSON.parse(localStorage.getItem(OLLI_ACCOUNT_ACADEMIES_KEY) || '[]'));
  } catch (error) {
    console.warn('다학원 목록 캐시를 읽지 못했습니다.', error);
    return [];
  }
}

function isOlliDeletedAcademyStatus(value) {
  return ['deleted', 'removed', 'inactive', 'disabled', 'archived', '삭제', '삭제됨', '비활성'].includes(String(value || '').trim().toLowerCase());
}

function isOlliAcademyDeletedLikeInfo(academy = {}) {
  return isOlliDeletedAcademyStatus(academy.access_status || academy.accessStatus)
    || isOlliDeletedAcademyStatus(academy.academy_access_status)
    || isOlliDeletedAcademyStatus(academy.status || academy.academy_status);
}

function mergeOlliAcademyServerInfo(localAcademy = {}, serverAcademy = {}) {
  if (!serverAcademy || typeof serverAcademy !== 'object') return localAcademy || {};
  return {
    ...localAcademy,
    ...serverAcademy,
    academy_id: String(localAcademy.academy_id || localAcademy.academyId || serverAcademy.id || serverAcademy.academy_id || '').trim(),
    academyId: String(localAcademy.academyId || localAcademy.academy_id || serverAcademy.id || serverAcademy.academy_id || '').trim(),
    academy_code: String(serverAcademy.academy_code || localAcademy.academy_code || localAcademy.academyCode || '').trim(),
    academyCode: String(serverAcademy.academy_code || localAcademy.academyCode || localAcademy.academy_code || '').trim(),
    academy_name: String(serverAcademy.academy_name || localAcademy.academy_name || localAcademy.academyName || '').trim(),
    academyName: String(serverAcademy.academy_name || localAcademy.academyName || localAcademy.academy_name || '').trim(),
    region: String(serverAcademy.region || serverAcademy.academy_region || localAcademy.region || '').trim(),
    plan_type: String(serverAcademy.plan_type || localAcademy.plan_type || localAcademy.academy_plan_type || '').trim(),
    access_status: String(serverAcademy.access_status || localAcademy.access_status || localAcademy.accessStatus || 'active').trim(),
    trial_started_at: String(serverAcademy.trial_started_at || localAcademy.trial_started_at || '').trim(),
    trial_expires_at: String(serverAcademy.trial_expires_at || localAcademy.trial_expires_at || '').trim()
  };
}

async function fetchOlliAcademyRowByIdentity(academy = {}) {
  const academyId = String(academy?.academy_id || academy?.academyId || academy?.id || '').trim();
  const academyCode = String(academy?.academy_code || academy?.academyCode || '').trim().toUpperCase();
  if (!isSupabaseConfigured()) return { exists: true, unchecked: true, row: academy };

  const sessionToken = String(localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY) || '').trim();
  if (!sessionToken) {
    return { exists: true, unchecked: true, row: academy, reason: 'NO_ACCOUNT_SESSION' };
  }

  try {
    const result = await callOlliTestRpc('olli_get_my_academies', {
      p_session_token: sessionToken
    });
    const rows = normalizeOlliAccountAcademies(result?.academies || []);
    const row = rows.find(item => academyId && String(item.academy_id || item.academyId || '').trim() === academyId)
      || rows.find(item => academyCode && String(item.academy_code || item.academyCode || '').trim().toUpperCase() === academyCode)
      || null;

    if (!row) {
      return {
        exists: false,
        row: null,
        authoritative: true,
        reason: 'ACADEMY_NOT_ACCESSIBLE'
      };
    }
    if (isOlliAcademyDeletedLikeInfo(row)) {
      return { exists: false, row, authoritative: true, deletedStatus: true };
    }
    return { exists: true, row, authoritative: true };
  } catch (error) {
    console.warn('학원 접근 상태 확인 실패:', error);
    return { exists: true, unchecked: true, row: academy, error };
  }
}

async function filterOlliExistingAcademies(list) {
  // 로그인/세션 RPC가 이미 active membership + active academy만 반환하므로
  // 다시 academies 테이블을 직접 조회하지 않습니다.
  return normalizeOlliAccountAcademies(list).filter(item => !isOlliAcademyDeletedLikeInfo(item));
}


function purgeOlliAcademyFromLocalState(academyId, academyCode) {
  const targetId = String(academyId || '').trim();
  const targetCode = String(academyCode || '').trim().toUpperCase();
  const core = window.OlliStorageCore;
  let context = null;
  try { context = core?.AcademyContext?.getCurrent ? core.AcademyContext.getCurrent() : null; } catch (_) { context = null; }

  const currentId = String(localStorage.getItem('olli_current_academy_id') || context?.academyId || '').trim();
  const currentCode = String(localStorage.getItem('olli_current_academy_code') || context?.academyCode || '').trim().toUpperCase();
  const isCurrent = (targetId && currentId === targetId) || (targetCode && currentCode === targetCode);

  const filtered = readOlliCachedAccountAcademies().filter(item => {
    const id = String(item.academy_id || item.academyId || '').trim();
    const code = String(item.academy_code || item.academyCode || '').trim().toUpperCase();
    return !((targetId && id === targetId) || (targetCode && code === targetCode));
  });
  applyOlliAccessibleAcademies(filtered);

  if (isCurrent) {
    [
      'olli_owner_logged_in',
      'olli_teacher_logged_in',
      'olli_current_member_role',
      'olli_current_member_name',
      'olli_current_member_id',
      'olli_owner_login_at',
      'olli_teacher_login_at',
      'olli_current_academy_id',
      'olli_current_academy_code',
      'olli_current_academy_name',
      'olli_current_academy_region',
      'olli_current_academy_plan_type',
      'olli_current_academy_access_status',
      'olli_current_academy_trial_started_at',
      'olli_current_academy_trial_expires_at'
    ].forEach(key => localStorage.removeItem(key));

    // AcademyContext.setCurrent()는 academyId가 비어 있으면 예외를 던진다.
    // 삭제 직후에는 현재 학원이 없는 상태가 정상일 수 있으므로 빈 컨텍스트를 setCurrent로 넣지 않는다.
    try { if (core?.AcademyContext?.clearRuntime) core.AcademyContext.clearRuntime('academy_deleted'); } catch (_) {}

    const next = filtered[0];
    if (next && core?.AcademyContext?.setCurrent) {
      try {
        core.AcademyContext.setCurrent({
          academyId: next.academy_id || next.academyId || next.id || '',
          academyCode: next.academy_code || next.academyCode || '',
          academyName: next.academy_name || next.academyName || next.name || '',
          memberId: next.member_id || next.memberId || '',
          memberName: next.member_name || next.memberName || '',
          role: next.role || next.member_role || ''
        });
      } catch (err) {
        console.warn('deleted academy context fallback failed:', err);
      }
    }
  }
}

async function validateOlliCurrentAcademyStillExists(options = {}) {
  const opts = Object.assign({ silent: false }, options || {});
  const academyId = String(localStorage.getItem('olli_current_academy_id') || '').trim();
  const academyCode = String(localStorage.getItem('olli_current_academy_code') || '').trim();
  if (!academyId && !academyCode) return { ok: true, reason: 'NO_CURRENT_ACADEMY' };

  const check = await fetchOlliAcademyRowByIdentity({ academy_id: academyId, academy_code: academyCode });
  if (check.exists) {
    if (check.row && !check.unchecked) {
      const merged = mergeOlliAcademyServerInfo({
        academy_id: academyId,
        academy_code: academyCode,
        academy_name: localStorage.getItem('olli_current_academy_name') || '',
        region: localStorage.getItem('olli_current_academy_region') || '',
        role: localStorage.getItem('olli_current_member_role') || 'owner',
        member_id: localStorage.getItem('olli_current_member_id') || '',
        member_name: localStorage.getItem('olli_current_member_name') || ''
      }, check.row);
      saveOlliAcademyLoginState(merged, { accountLogin: !!localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY) });
    }
    return { ok: true, academy: check.row || null };
  }

  purgeOlliAcademyFromLocalState(academyId, academyCode);

  if (localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY)) {
    try {
      const restored = await restoreOlliAccountSession({ silent: true });
      if (restored?.restored) return { ok: true, restored: true };
    } catch (restoreError) {
      console.warn('삭제된 학원 제거 후 계정 세션 복구 실패:', restoreError);
    }
  }

  if (!opts.silent) {
    alert('삭제되었거나 사용할 수 없는 학원입니다. 로그인 정보를 정리했습니다.');
  }
  if (typeof showOlliLoginEntry === 'function') showOlliLoginEntry();
  return { ok: false, blocked: true, reason: 'ACADEMY_NOT_FOUND' };
}

function applyOlliAccessibleAcademies(list) {
  const academies = normalizeOlliAccountAcademies(list).filter(item => !isOlliAcademyDeletedLikeInfo(item));
  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_ACADEMIES_KEY, JSON.stringify(academies));
  const core = window.OlliStorageCore;
  if (core?.AcademyContext?.setAccessible) {
    core.AcademyContext.setAccessible(academies);
  }
  return academies;
}

function chooseOlliCurrentAcademy(academies, preferredAcademyCode) {
  const list = normalizeOlliAccountAcademies(academies);
  if (!list.length) return null;

  const preferredCode = String(preferredAcademyCode || '').trim().toUpperCase();
  const storedAcademyId = String(localStorage.getItem('olli_current_academy_id') || '').trim();

  const available = list.filter(item => !isOlliAcademyAccessBlockedInfo(item));
  const searchList = available.length ? available : list;
  return searchList.find(item => preferredCode && item.academy_code.toUpperCase() === preferredCode)
    || searchList.find(item => storedAcademyId && item.academy_id === storedAcademyId)
    || searchList[0];
}

function recoverOlliCurrentAcademyFromCachedList(reason) {
  const currentId = String(localStorage.getItem('olli_current_academy_id') || '').trim();
  const currentCode = String(localStorage.getItem('olli_current_academy_code') || '').trim();
  const cached = readOlliCachedAccountAcademies();
  if (!cached.length) return null;

  const matched = cached.find(item => currentId && String(item.academy_id || item.academyId || '').trim() === currentId)
    || cached.find(item => currentCode && String(item.academy_code || item.academyCode || '').trim().toUpperCase() === currentCode.toUpperCase())
    || (!currentId && !currentCode ? cached[0] : null);
  if (!matched) return null;

  const restored = saveOlliAcademyLoginState(matched, { accountLogin: !!localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY), restoreReason: reason || 'cached_recovery' });
  if (restored && typeof updateOlliAcademySwitchUI === 'function') updateOlliAcademySwitchUI();
  return restored;
}

function recoverOlliCurrentMemberContextFromCache() {
  const academyId = String(localStorage.getItem('olli_current_academy_id') || '').trim();
  const academyCode = String(localStorage.getItem('olli_current_academy_code') || '').trim().toUpperCase();
  if (!academyId && !academyCode) return null;
  const cached = readOlliCachedAccountAcademies();
  const matched = cached.find(item => academyId && String(item.academy_id || item.academyId || '').trim() === academyId)
    || cached.find(item => academyCode && String(item.academy_code || item.academyCode || '').trim().toUpperCase() === academyCode);
  if (!matched) return null;

  const memberId = String(matched.member_id || matched.memberId || '').trim();
  const role = normalizeOlliRoleValue(matched.role, localStorage.getItem('olli_current_member_role') || 'teacher');
  if (memberId) localStorage.setItem('olli_current_member_id', memberId);
  if (role) localStorage.setItem('olli_current_member_role', role);
  if (matched.member_name || matched.memberName) localStorage.setItem('olli_current_member_name', String(matched.member_name || matched.memberName || '').trim());
  localStorage.setItem('olli_owner_logged_in', (role === 'owner' || role === 'super_admin' || role === 'manager') ? 'true' : 'false');
  localStorage.setItem('olli_teacher_logged_in', role === 'teacher' ? 'true' : 'false');
  return matched;
}

function isOlliHardMemberBlockReason(reason) {
  const text = String(reason || '').trim().toUpperCase();
  return [
    'MEMBER_DISABLED',
    'MEMBER_REMOVED',
    'MEMBERSHIP_REMOVED',
    'MEMBER_REJECTED',
    'APPROVAL_REVOKED',
    'ACCESS_REVOKED',
    'REMOVED',
    'REJECTED',
    'DISABLED',
    'INACTIVE'
  ].includes(text);
}

// Only explicit, validated server-read snapshots and expired verified feedback copies.
// Unknown keys, malformed payloads and local-only data are never eviction candidates.
function listOlliAttendanceReadCaches() {
  return listOlliManagedReadCaches().filter(row=>row.kind === 'week' || row.kind === 'month');
}

function isOlliVerifiedFeedbackCopy(value, academyId, studentId, recordId, feature) {
  const data = value?.data;
  const serverId = String(data?.id || '');
  if (value?.schema_version !== 1 || value.feature !== feature ||
      value.academy_id !== academyId || value.student_id !== studentId || value.record_id !== recordId ||
      value.sync_status !== 'synced' || value.retry_count !== 0 ||
      !data || data.academy_id !== academyId || data.student_id !== studentId ||
      String(data.client_record_id || '') !== recordId || typeof data.content !== 'string' ||
      data.__pending_sync || data.pending || data.conflict || data.blocked ||
      !/^(?:[1-9]\d*|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(serverId)) return false;
  // Fail closed for any nonempty or unreadable queue in this academy.
  try {
    const queue = localStorage.getItem('olli:v1:academy:'+academyId+':sync_queue');
    if (queue !== null) {
      const rows = JSON.parse(queue);
      if (!Array.isArray(rows) || rows.length) return false;
    }
  } catch (_) { return false; }
  const synced = Date.parse(value.last_synced_at || '');
  const updated = Date.parse(value.local_updated_at || '');
  return Number.isFinite(synced) && Number.isFinite(updated) && updated <= synced + 60000;
}

function listOlliManagedReadCaches(now = Date.now()) {
  const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
  const date = '\\d{4}-\\d{2}(?:-\\d{2})?';
  const re = (pattern,key)=>new RegExp('^'+pattern+'$','i').exec(key || '');
  const obj = value=>!!value && typeof value === 'object' && !Array.isArray(value);
  const positiveId = id=>/^[1-9]\d*$/.test(String(id || '')) || !!re(uuid,String(id || ''));
  const keys = Array.from({length:localStorage.length},(_,i)=>localStorage.key(i));
  return keys.flatMap(key=>{
    if (!key || !/^(?:olli_(?:attendance|schedule|booking_owner_month_snapshot|consultation|pc_student_info_schedule|phone_student_info_local|team_chat|team_material_requests)|olli:v1:record:)/.test(key)) return [];
    try {
      const raw = localStorage.getItem(key);
      const v = JSON.parse(raw || 'null');
      let m, kind, academyId, at, days=30, cap=Infinity, feedback=false;
      if ((m=re('olli_attendance_(week|month)_cache_v1_('+uuid+')_('+date+')',key))) {
        kind=m[1]; academyId=m[2]; at=Date.parse(v?.cached_at || '');
        if (v?.academy_id !== academyId || (kind==='week'
          ? m[3].length!==10 || v.week_start!==m[3] || !obj(v.week)
          : m[3].length!==7 || v.year_month!==m[3] || !Array.isArray(v.attendance))) return [];
        days=kind==='week'?14:30; cap=kind==='week'?6:3;
      } else if ((m=re('olli_schedule_(week|attendance_month|attendance_calendar)_cache_v1_('+uuid+')_('+date+')',key))) {
        kind='schedule_'+m[1]; academyId=m[2]; at=Date.parse(v?.cached_at || '');
        if (m[1]==='week') {
          if (m[3].length!==10 || v?.academy_id!==academyId || v.week_start!==m[3] || !obj(v.data)) return [];
          days=14; cap=6;
        } else {
          if (m[3].length!==7 || (v?.academy_id && v.academy_id!==academyId)) return [];
          if (m[1]==='attendance_month' ? !Array.isArray(v?.attendance)
            : v?.academy_id!==academyId || v.year_month!==m[3] || !Array.isArray(v.days)) return [];
          cap=3;
        }
      } else if ((m=re('olli_booking_owner_month_snapshot_v1:('+uuid+'):(\\d{4}-\\d{2})',key))) {
        kind='booking_month'; academyId=m[1]; at=v?.savedAt; cap=3;
        if (v?.version!==1 || v.academyId!==academyId || v.month!==m[2] || !obj(v.settings) ||
          !Array.isArray(v.rows) || !v.rows.every(r=>r && typeof r.id==='string' && r.id &&
          Number.isFinite(Date.parse(r.start_at)) && ['confirmed','cancelled'].includes(r.status))) return [];
      } else if ((m=re('olli_consultation_verified_status_v2_('+uuid+')\\|id:'+uuid+'\\|[^\\n]+',key))) {
        kind='consultation_status'; academyId=m[1]; at=Date.parse(v?.checkedAt || '');
        if (!['ready','insufficient'].includes(v?.status) || (v.status==='ready' && !positiveId(v.feedbackId))) return [];
      } else if ((m=re('olli_consultation_rows_cache_v1_('+uuid+')',key))) {
        kind='consultation_rows'; academyId=m[1];
        if (Array.isArray(v)) { at=0; } // legacy read-only RPC response; age unknown
        else {
          if (v?.academy_id!==academyId || !Array.isArray(v.rows)) return [];
          at=Date.parse(v.cached_at || '');
        }
      } else if ((m=re('olli_pc_student_info_schedule_v1:('+uuid+'):[^:]+:([^:]+)',key))) {
        kind='pc_student_schedule'; academyId=m[1]; days=14;
        if (v?.student_id!==m[2] || !Array.isArray(v.enrollments) || !Array.isArray(v.pickups)) return [];
        at=v.cached_at ? Date.parse(v.cached_at) : 0;
      } else if ((m=re('olli_phone_student_info_local_v1:('+uuid+'):(kinder|elementary):([^:]+)',key))) {
        kind='phone_student_schedule'; academyId=m[1]; days=14;
        if (v?.academyId!==academyId || v.division!==m[2] || v.studentId!==m[3] || v.loaded!==true ||
          !Array.isArray(v.enrollments) || !Array.isArray(v.pickups) || !Array.isArray(v.assignments) || !Array.isArray(v.teachers)) return [];
        at=Date.parse(v.cachedAt || '');
      } else if ((m=re('olli_team_chat_(cache|archive_cache)_v1:('+uuid+')',key))) {
        kind='talk_'+m[1]; academyId=m[2]; at=Date.parse(v?.cached_at || '');
        if (v?.academy_id!==academyId || !v.account_id || (m[1]==='cache' && v.schema_version!==1) ||
          !Array.isArray(v.messages) || !v.messages.every(r=>obj(r) && positiveId(r.id) &&
            !r.pending && !r.__pending_sync && !r.optimistic && !r.localOnly &&
            !['pending','blocked','conflict','failed','sending'].includes(r.status) &&
            !['pending','blocked','conflict','failed'].includes(r.sync_status))) return [];
      } else if ((m=re('olli_team_material_requests_cache_v1:('+uuid+')',key))) {
        kind='material_requests'; academyId=m[1]; at=Date.parse(v?.cached_at || '');
        if (v?.academy_id!==academyId || !v.account_id || !Array.isArray(v.items) || !obj(v.summary)) return [];
      } else if ((m=re('olli:v1:record:('+uuid+'):('+uuid+'):([^:]+):(general_feedback|growth_feedback|summary_feedback)',key))) {
        academyId=m[1]; kind=m[4]; feedback=true;
        if (!isOlliVerifiedFeedbackCopy(v,academyId,m[2],m[3],kind)) return [];
        at=Math.max(Date.parse(v.last_synced_at),Date.parse(v.local_updated_at));
        days=kind==='growth_feedback'?60:kind==='summary_feedback'?30:
          ['growth','fail'].includes(v.data.feedback_type)?60:v.data.feedback_type==='class'?14:30;
        // Quota pressure must not shorten the agreed feedback retention.
        if (now-at<days*86400000) return [];
      } else return [];
      if (!Number.isFinite(at) || at<0 || at>now+60000) return [];
      return [{key,raw,at,kind,academyId,days,cap,feedback}];
    } catch (_) { return []; }
  }).sort((a,b)=>a.at-b.at || a.key.localeCompare(b.key));
}

function removeOlliAttendanceReadCache(snapshot) {
  // A different tab may have refreshed a snapshot or queued a mutation.
  if (localStorage.getItem(snapshot.key) !== snapshot.raw) return false;
  if (snapshot.feedback) {
    const v=JSON.parse(snapshot.raw);
    if (!isOlliVerifiedFeedbackCopy(v,snapshot.academyId,v.student_id,v.record_id,v.feature)) return false;
  }
  localStorage.removeItem(snapshot.key);
  return true;
}

function pruneOlliAttendanceReadCaches(now = Date.now()) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  let removed = 0;
  const retained = new Map();
  for (const snapshot of listOlliManagedReadCaches(now).reverse()) {
    const group = snapshot.academyId + ':' + snapshot.kind;
    const count = retained.get(group) || 0;
    // Timestamp-less legacy server-read snapshots may be evicted under quota
    // pressure, but cannot be assigned a fabricated age.
    if ((snapshot.at>0 && now-snapshot.at>=snapshot.days*86400000) || count>=snapshot.cap) {
      if (removeOlliAttendanceReadCache(snapshot)) removed++;
    } else retained.set(group,count+1);
  }
  return removed;
}

function isOlliLocalStorageQuotaError(error) {
  return error?.name === 'QuotaExceededError' || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error?.code === 22 || error?.code === 1014 ||
    /exceeded the quota|quota has been exceeded|quota exceeded/i.test(String(error?.message || ''));
}

function runOlliLocalStorageWithQuotaRecovery(write) {
  try { return write(); }
  catch (error) { if (!isOlliLocalStorageQuotaError(error)) throw error; }
  // Only trim diagnostic history; keep the newest 20 entries.
  const keys = Array.from({length:localStorage.length},(_,i)=>localStorage.key(i))
    .filter(key=>/^olli:v\d+:(?:device|academy:[^:]+):storage_diagnostics$/.test(key || ''));
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      const data = JSON.parse(raw || 'null');
      if (Array.isArray(data) && data.length > 20 && data.every(row=>row && typeof row.issue_id === 'string' && typeof row.error_code === 'string') &&
          localStorage.getItem(key) === raw) {
        localStorage.setItem(key,JSON.stringify(data.slice(0,20)));
      }
    } catch (_) {}
  }
  let lastError;
  try { return write(); }
  catch (error) {
    if (!isOlliLocalStorageQuotaError(error)) throw error;
    lastError = error;
  }
  // Free only as much verified disposable cache as needed. Never delete a memo,
  // student master record, draft, unexpired feedback, pending mutation, conflict or unknown key.
  for (const snapshot of listOlliManagedReadCaches()) {
    if (!removeOlliAttendanceReadCache(snapshot)) continue;
    try { return write(); }
    catch (error) {
      if (!isOlliLocalStorageQuotaError(error)) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

function writeOlliLocalStorageWithQuotaRecovery(key,value) {
  return runOlliLocalStorageWithQuotaRecovery(()=>localStorage.setItem(key,value));
}

// Metadata only; no student IDs, record contents or session tokens are returned.
function getOlliLocalStorageUsageSummary() {
  let estimatedBytes = 0;
  let keyCount = 0;
  for (let i=0;i<localStorage.length;i++) {
    const key = localStorage.key(i);
    if (key === null) continue;
    keyCount++;
    estimatedBytes += 2 * (key.length + (localStorage.getItem(key) || '').length);
  }
  const snapshots = listOlliAttendanceReadCaches();
  return {keyCount,estimatedBytes,attendanceCacheCount:snapshots.length,
    attendanceCacheEstimatedBytes:snapshots.reduce((sum,row)=>sum+2*(row.key.length+row.raw.length),0),
    managedCacheCount:listOlliManagedReadCaches().length};
}

if (typeof window !== 'undefined') {
  window.writeOlliLocalStorageWithQuotaRecovery = writeOlliLocalStorageWithQuotaRecovery;
  window.pruneOlliAttendanceReadCaches = pruneOlliAttendanceReadCaches;
  window.getOlliLocalStorageUsageSummary = getOlliLocalStorageUsageSummary;
  const maintain = () => { try { pruneOlliAttendanceReadCaches(); } catch (_) {} };
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pageshow',maintain);
    window.addEventListener('online',maintain);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function')
      document.addEventListener('visibilitychange',()=>{ if (!document.hidden) maintain(); });
  }
  if (typeof window.setInterval === 'function') window.setInterval(maintain,5*60*1000);
}

// Only academy metadata is transactional. Never clear student data or sync queues.
function writeOlliAcademyContextKeys(values) {
  const entries = Object.entries(values).map(([key,value]) => [key,String(value ?? '')]);
  const before = new Map(entries.map(([key]) => [key,localStorage.getItem(key)]));
  const changes = entries.filter(([key,value]) => before.get(key) !== value)
    .sort(([a,av],[b,bv]) => (av.length-(before.get(a)?.length || 0))-(bv.length-(before.get(b)?.length || 0)));
  function restore() {
    try {
      for (const [key] of changes) if (localStorage.getItem(key) !== before.get(key)) localStorage.removeItem(key);
      for (const [key] of changes) {
        const value = before.get(key);
        if (value !== null && localStorage.getItem(key) !== value) localStorage.setItem(key,value);
      }
      if (entries.some(([key]) => localStorage.getItem(key) !== before.get(key))) throw new Error('rollback verification failed');
    } catch (cause) {
      const error = new Error('학원 정보 복구에 실패했습니다. 데이터 보호를 위해 화면을 잠급니다.');
      error.code = 'ACADEMY_CONTEXT_ROLLBACK_FAILED';
      error.cause = cause;
      throw error;
    }
  }
  function write() {
    try {
      for (const [key,value] of changes) localStorage.setItem(key,value);
      if (entries.some(([key,value]) => localStorage.getItem(key) !== value)) throw new Error('학원 정보 저장 검증에 실패했습니다.');
    } catch (error) {
      restore();
      throw error;
    }
  }
  return runOlliLocalStorageWithQuotaRecovery(write);
}

function isOlliAcademyIdentityConsistent(academyId, expected) {
  const id = String(localStorage.getItem('olli_current_academy_id') || '').trim();
  if (!id || (academyId && id !== String(academyId))) return false;
  const code = String(localStorage.getItem('olli_current_academy_code') || '').trim();
  const name = String(localStorage.getItem('olli_current_academy_name') || '').trim();
  const core = window.OlliStorageCore?.AcademyContext?.getCurrent?.();
  if (core && (core.academyId !== id || core.academyCode !== code || core.academyName !== name)) return false;
  if (expected) {
    const memberId=String(localStorage.getItem('olli_current_member_id') || '').trim();
    const role=String(localStorage.getItem('olli_current_member_role') || '').trim();
    return id===String(expected.academy_id || '') &&
      code===String(expected.academy_code || '') && name===String(expected.academy_name || '') &&
      memberId===String(expected.member_id || '') &&
      (!expected.role || role===expected.role) &&
      (!core || (String(core.memberId || '')===memberId && core.role===role));
  }
  const cached = readOlliCachedAccountAcademies().find(item=>String(item.academy_id || item.academyId || '') === id);
  const memberId=String(localStorage.getItem('olli_current_member_id') || '').trim();
  const role=String(localStorage.getItem('olli_current_member_role') || '').trim();
  if (core && (String(core.memberId || '') !== memberId || core.role !== role)) return false;
  return !cached || (String(cached.academy_code || cached.academyCode || '').trim() === code &&
    String(cached.academy_name || cached.academyName || '').trim() === name &&
    (!cached.member_id || String(cached.member_id) === memberId) &&
    (!cached.role || cached.role === role));
}

function saveOlliAcademyLoginState(academy, options) {
  if (!academy) return null;
  const opts = Object.assign({ accountLogin: false }, options || {});
  let normalized = normalizeOlliAccountAcademies([academy])[0] || {
    academy_id: String(academy.id || '').trim(),
    academy_code: String(academy.academy_code || '').trim(),
    academy_name: String(academy.academy_name || '').trim(),
    region: String(academy.region || academy.academy_region || '').trim(),
    plan_type: String(academy.plan_type || '').trim(),
    access_status: String(academy.access_status || 'active').trim(),
    trial_started_at: String(academy.trial_started_at || '').trim(),
    trial_expires_at: String(academy.trial_expires_at || '').trim(),
    member_id: getOlliFirstTextValue(academy, ['member_id', 'memberId', 'membership_id', 'membershipId', 'academy_member_id', 'academyMemberId', 'account_membership_id', 'accountMembershipId', 'owner_member_id', 'ownerMemberId', 'owner_members_id', 'ownerMembersId']),
    member_name: getOlliFirstTextValue(academy, ['member_name', 'memberName', 'display_name', 'displayName', 'teacher_name', 'teacherName', 'owner_name', 'ownerName', 'account_name', 'accountName']),
    role: getOlliFirstTextValue(academy, ['role', 'member_role', 'membership_role', 'role_name', 'account_role']) || 'owner',
    membership_status: 'active'
  };
  const explicitAcademyRole = getOlliFirstTextValue(academy, ['role', 'member_role', 'membership_role', 'role_name', 'account_role', 'permission_role']);
  if (explicitAcademyRole && ['owner', 'manager', 'teacher', 'super_admin'].includes(explicitAcademyRole)) {
    normalized = { ...normalized, role: explicitAcademyRole };
  }
  if (!normalized.academy_id) return null;

  const role = ['owner', 'manager', 'teacher', 'super_admin'].includes(normalized.role)
    ? normalized.role
    : 'owner';
  const memberName = normalized.member_name || (role === 'owner' ? '원장' : (role === 'manager' ? '관리자' : '선생님'));

  writeOlliAcademyContextKeys({
    'olli_current_academy_id': normalized.academy_id,
    'olli_current_academy_code': normalized.academy_code,
    'olli_current_academy_name': normalized.academy_name,
    'olli_current_academy_region': normalized.region,
    'olli_current_academy_plan_type': normalized.plan_type || '',
    'olli_current_academy_access_status': normalized.access_status || 'active',
    'olli_current_academy_trial_started_at': normalized.trial_started_at || '',
    'olli_current_academy_trial_expires_at': normalized.trial_expires_at || '',
    'olli_current_member_id': normalized.member_id,
    'olli_current_member_role': role,
    'olli_current_member_name': memberName,
    'olli_owner_logged_in': (role === 'owner' || role === 'super_admin' || role === 'manager') ? 'true' : 'false',
    'olli_teacher_logged_in': role === 'teacher' ? 'true' : 'false',
    'olli_owner_login_at': new Date().toISOString()
  });

  const core = window.OlliStorageCore;
  if (core?.AcademyContext?.setCurrent) {
    core.AcademyContext.setCurrent({
      academyId: normalized.academy_id,
      academyCode: normalized.academy_code,
      academyName: normalized.academy_name,
      planType: normalized.plan_type || '',
      accessStatus: normalized.access_status || 'active',
      trialStartedAt: normalized.trial_started_at || '',
      trialExpiresAt: normalized.trial_expires_at || '',
      memberId: normalized.member_id,
      memberName,
      role
    }, { persistLegacyKeys: false });
  }
  if (typeof refreshOlliRoleBasedVisibilityUI === 'function') refreshOlliRoleBasedVisibilityUI();
  if (typeof applySettingsPermissionUI === 'function') applySettingsPermissionUI();
  if (typeof updateOlliStartPageSettingUI === 'function') updateOlliStartPageSettingUI();
  return normalized;
}

function saveOlliAccountLoginState(result, preferredAcademyCode) {
  const sessionToken = String(result?.session_token || '').trim();
  const accountId = String(result?.account_id || '').trim();
  const accountName = String(result?.account_name || '').trim();
  const deviceId = String(result?.device_id || getOlliLoginDeviceId() || '').trim();
  const academies = applyOlliAccessibleAcademies(result?.academies || []);

  if (!sessionToken || !accountId || !academies.length) {
    throw new Error('다학원 로그인 결과에 필요한 계정 또는 학원 정보가 없습니다.');
  }

  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_SESSION_TOKEN_KEY, sessionToken);
  const accountLoginId = String(
    result?.login_id ||
    result?.account_login_id ||
    result?.owner_login_id ||
    result?.username ||
    preferredAcademyCode ||
    localStorage.getItem(OLLI_ACCOUNT_LOGIN_ID_KEY) ||
    ''
  ).trim();
  if (accountLoginId) writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_LOGIN_ID_KEY, accountLoginId);
  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_ID_KEY, accountId);
  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_NAME_KEY, accountName);
  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_DEVICE_ID_KEY, deviceId);

  const selected = chooseOlliCurrentAcademy(academies, preferredAcademyCode);
  if (!selected) throw new Error('사용 가능한 학원을 선택하지 못했습니다.');
  const savedAcademy = saveOlliAcademyLoginState(selected, { accountLogin: true });
  setOlliAuthoritativeAccountSessionReady(true);
  return savedAcademy;
}

async function loginOlliAccount(loginId, password) {
  return callOlliTestRpc('olli_account_login', {
    p_login_id: loginId,
    p_password: password,
    p_device_id: getOlliLoginDeviceId(),
    p_device_name: getOlliDeviceName()
  });
}


function saveOlliAccountOnlyLoginState(result, preferredLoginId) {
  const sessionToken = String(result?.session_token || '').trim();
  const accountId = String(result?.account_id || result?.id || '').trim();
  const accountName = String(result?.account_name || result?.display_name || result?.name || '').trim();
  const deviceId = String(result?.device_id || getOlliLoginDeviceId() || '').trim();
  if (!sessionToken || !accountId) {
    throw new Error('계정 로그인 결과에 필요한 세션 또는 계정 정보를 확인하지 못했습니다.');
  }
  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_SESSION_TOKEN_KEY, sessionToken);
  const accountLoginId = String(
    result?.login_id || result?.account_login_id || result?.username || preferredLoginId || localStorage.getItem(OLLI_ACCOUNT_LOGIN_ID_KEY) || ''
  ).trim();
  if (accountLoginId) writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_LOGIN_ID_KEY, accountLoginId);
  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_ID_KEY, accountId);
  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_NAME_KEY, accountName || accountLoginId || '계정');
  writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_DEVICE_ID_KEY, deviceId);
  applyOlliAccessibleAcademies(result?.academies || []);
  setOlliAuthoritativeAccountSessionReady(true);
  return { sessionToken, accountId, accountName, accountLoginId };
}

function getOlliAccountAcademyListFromResult(result) {
  return normalizeOlliAccountAcademies(result?.academies || []);
}

async function handleOlliAccountLoginResult(result, loginId) {
  const academies = await filterOlliExistingAcademies(result?.academies || []);
  result = { ...result, academies };
  if (academies.length) {
    return saveOlliAccountLoginState(result, '');
  }
  saveOlliAccountOnlyLoginState(result, loginId);
  return null;
}

async function createOlliAccount(loginId, password, accountName) {
  const payload = {
    p_login_id: loginId,
    p_password: password,
    p_account_name: accountName || loginId,
    p_device_id: getOlliLoginDeviceId(),
    p_device_name: getOlliDeviceName()
  };
  const rpcNames = ['olli_create_account', 'olli_account_create', 'olli_register_account'];
  let lastError = null;
  for (const name of rpcNames) {
    try {
      return await callOlliTestRpc(name, payload);
    } catch (error) {
      lastError = error;
      const message = String(error?.message || error || '');
      const missingRpc = /could not find|not found|schema cache|undefined|404|PGRST202/i.test(message);
      if (!missingRpc) throw error;
    }
  }
  throw new Error('계정 생성 RPC가 Supabase에 없습니다. olli_create_account 또는 olli_account_create SQL이 필요합니다.\n' + (lastError?.message || lastError || ''));
}

async function submitOlliAccountCreate() {
  const loginId = String(document.getElementById('olliAccountCreateLoginIdInput')?.value || '').trim();
  const accountName = String(document.getElementById('olliAccountCreateNameInput')?.value || '').trim();
  const password = String(document.getElementById('olliAccountCreatePasswordInput')?.value || '').trim();
  const passwordConfirm = String(document.getElementById('olliAccountCreatePasswordConfirmInput')?.value || '').trim();
  const btn = document.getElementById('olliAccountCreateBtn');
  const resultBox = document.getElementById('olliAccountCreateResult');

  if (!loginId) { alert('개인계정 아이디를 입력해 주세요.'); return; }
  if (!accountName) { alert('이름을 입력해 주세요.'); return; }
  if (!password || password.length < 4) { alert('비밀번호를 4자 이상 입력해 주세요.'); return; }
  if (password !== passwordConfirm) { alert('비밀번호 확인이 일치하지 않습니다.'); return; }

  try {
    if (btn) { btn.disabled = true; btn.textContent = '계정 생성 중...'; }
    if (resultBox) {
      resultBox.style.display = 'block';
      resultBox.innerHTML = '<div class="olliInfoHead">계정을 생성하는 중입니다...</div>';
    }
    const created = await createOlliAccount(loginId, password, accountName);
    const loginResult = created && created.session_token ? created : await loginOlliAccount(loginId, password);
    const academy = await handleOlliAccountLoginResult(loginResult, loginId);
    if (resultBox) {
      resultBox.style.display = 'block';
      resultBox.innerHTML = '<div class="olliInfoHead">계정 생성 완료</div>'
        + '<div class="olliInfoItem">개인계정: <strong>' + settingsEscapeHtml(loginId) + '</strong></div>'
        + '<div class="olliSuccessBox">이제 학원을 만들거나 연결 요청할 수 있습니다.</div>';
    }
    if (academy) {
      await enterOlliAfterLoginOrSetup();
    } else {
      setTimeout(showOlliAcademyConnectChoice, 350);
    }
  } catch (error) {
    if (resultBox) {
      resultBox.style.display = 'block';
      resultBox.innerHTML = '<div class="olliErrorBox">' + settingsEscapeHtml(error?.message || error) + '</div>';
    } else {
      alert('계정 생성 실패\n' + (error?.message || error));
    }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '계정 만들기'; }
  }
}

async function createOlliAcademyForCurrentAccount(name, region) {
  const sessionToken = String(localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY) || '').trim();
  if (!sessionToken) throw new Error('개인계정 세션이 없습니다. 계정으로 다시 로그인해 주세요.');

  const sourceAcademyId = String(localStorage.getItem('olli_current_academy_id') || '').trim();
  const payload = {
    p_session_token: sessionToken,
    p_academy_name: name,
    p_region: region || null
  };

  let result = null;
  if (sourceAcademyId) {
    result = await callOlliRpc('olli_create_academy_for_account', {
      ...payload,
      p_source_academy_id: sourceAcademyId
    });
  } else {
    result = await callOlliRpc('olli_create_first_academy_for_account', payload);
  }

  if (!result || result.ok !== true || !result.academy?.academy_id) {
    const message = (result && (result.message || result.details)) || '계정 기반 학원 생성 결과를 확인하지 못했습니다.';
    throw new Error(message);
  }

  let academy = result.academy;
  let ownerMemberId = getOlliOwnerMemberIdFromAcademy(academy);
  if (!ownerMemberId) {
    academy = await ensureOlliOwnerMemberAfterLegacyAcademyCreate(academy);
    ownerMemberId = getOlliOwnerMemberIdFromAcademy(academy);
  }
  if (!ownerMemberId) {
    throw new Error('학원은 생성됐지만 owner member id를 확인하지 못해 성공 처리하지 않았습니다.');
  }
  academy = {
    ...academy,
    member_id: ownerMemberId,
    owner_member_id: ownerMemberId,
    owner_members_id: ownerMemberId,
    role: 'owner',
    member_name: academy.member_name || localStorage.getItem(OLLI_ACCOUNT_NAME_KEY) || '원장',
    membership_status: 'active'
  };
  await restoreOlliAccountSession({ silent: true });
  const academies = readOlliCachedAccountAcademies();
  const exists = academies.some(item => String(item.academy_id) === String(academy.academy_id));
  if (!exists) applyOlliAccessibleAcademies([ ...academies, academy ]);
  saveOlliAcademyLoginState(academy, { accountLogin: true });
  return academy;
}

function isOlliTemporaryAccountSessionRestoreError(error) {
  const status = Number(error?.httpStatus || 0);
  const message = String(error?.message || error || '');
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  } catch (_) {}
  if ([408, 425, 429].includes(status) || status >= 500) return true;
  if (!status && /failed to fetch|networkerror|network request failed|load failed|timeout|timed out|internet connection/i.test(message)) return true;
  return false;
}

function isOlliAuthoritativeAccountSessionFailure(error) {
  const code = String(error?.code || '').trim();
  const message = String(error?.message || error || '');
  if (code === 'NO_ACCESSIBLE_ACADEMY') return true;
  return /로그인 세션이 만료되었거나 올바르지 않습니다|계정 세션이 만료되었거나 올바르지 않습니다|현재 계정에서 사용할 수 있는 학원이 없습니다/.test(message);
}

function clearOlliInvalidAccountSessionAccessState(reason = '') {
  setOlliAuthoritativeAccountSessionReady(false);
  [
    OLLI_ACCOUNT_SESSION_TOKEN_KEY,
    'olli_owner_logged_in',
    'olli_teacher_logged_in',
    'olli_current_member_role',
    'olli_current_member_name',
    'olli_current_member_id',
    'olli_owner_login_at',
    'olli_teacher_login_at',
    'olli_current_academy_id',
    'olli_current_academy_code',
    'olli_current_academy_name',
    'olli_current_academy_region',
    'olli_current_academy_plan_type',
    'olli_current_academy_access_status',
    'olli_current_academy_trial_started_at',
    'olli_current_academy_trial_expires_at'
  ].forEach(key => {
    try { localStorage.removeItem(key); } catch (_) {}
  });

  try {
    const core = window.OlliStorageCore;
    if (core?.AcademyContext?.clearRuntime) core.AcademyContext.clearRuntime(reason || 'account_session_invalid');
  } catch (_) {}

  try {
    window.dispatchEvent(new CustomEvent('olli:account-session-invalidated', {
      detail: { reason: reason || 'account_session_invalid' }
    }));
  } catch (_) {}
}

function recoverOlliCachedAccountSessionContext(reason) {
  setOlliAuthoritativeAccountSessionReady(false);
  const academies = applyOlliAccessibleAcademies(readOlliCachedAccountAcademies());
  const recovered = recoverOlliCurrentAcademyFromCachedList(reason || 'temporary_restore_failure');
  return {
    restored: !!recovered,
    authoritative: false,
    degraded: !!recovered,
    reason: reason || 'TEMPORARY_RESTORE_FAILURE',
    academies,
    selected: recovered
  };
}

async function establishOlliTeacherAccountSession(context) {
  const sessionToken = String(localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY) || '').trim();
  if (!sessionToken) {
    throw new Error('개인계정 세션이 없습니다. 계정으로 다시 로그인해 주세요.');
  }
  const restored = await restoreOlliAccountSession({ silent: true, allowCachedFallback: false });
  if (restored && restored.restored && restored.authoritative === true) return restored.selected || restored;
  throw new Error('개인계정에 연결된 학원을 확인하지 못했습니다. 승인 요청 상태를 다시 확인해 주세요.');
}

async function refreshOlliTeacherAcademyAccessAfterValidation(result) {
  return restoreOlliAccountSession({ silent: true, allowCachedFallback: false });
}

async function restoreOlliAccountSession(options) {
  const opts = Object.assign({ silent: false, allowCachedFallback: true }, options || {});
  const sessionToken = String(localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY) || '').trim();

  if (!sessionToken) {
    setOlliAuthoritativeAccountSessionReady(false);
    const offline = (() => {
      try { return typeof navigator !== 'undefined' && navigator.onLine === false; } catch (_) { return false; }
    })();
    if (opts.allowCachedFallback && offline) {
      return recoverOlliCachedAccountSessionContext('NO_ACCOUNT_SESSION_OFFLINE');
    }
    return {
      restored: false,
      authoritative: false,
      degraded: false,
      reason: 'NO_ACCOUNT_SESSION',
      academies: readOlliCachedAccountAcademies(),
      selected: null
    };
  }

  if (!isSupabaseConfigured()) {
    setOlliAuthoritativeAccountSessionReady(false);
    if (opts.allowCachedFallback) {
      return recoverOlliCachedAccountSessionContext('SUPABASE_UNAVAILABLE');
    }
    return {
      restored: false,
      authoritative: false,
      degraded: false,
      reason: 'SUPABASE_UNAVAILABLE',
      academies: readOlliCachedAccountAcademies(),
      selected: null
    };
  }

  try {
    const result = await callOlliTestRpc('olli_get_my_academies', {
      p_session_token: sessionToken
    });
    const existingAcademies = await filterOlliExistingAcademies(result?.academies || []);
    const academies = applyOlliAccessibleAcademies(existingAcademies);
    if (!academies.length) {
      const noAcademyError = new Error('현재 계정에서 사용할 수 있는 학원이 없습니다.');
      noAcademyError.code = 'NO_ACCESSIBLE_ACADEMY';
      throw noAcademyError;
    }

    writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_ID_KEY, String(result?.account_id || '').trim());
    writeOlliLocalStorageWithQuotaRecovery(OLLI_ACCOUNT_NAME_KEY, String(result?.account_name || '').trim());
    const selected = chooseOlliCurrentAcademy(academies, '');
    saveOlliAcademyLoginState(selected, { accountLogin: true });
    setOlliAuthoritativeAccountSessionReady(true);
    if (typeof updateOlliAcademySwitchUI === 'function') updateOlliAcademySwitchUI();
    return {
      restored: true,
      authoritative: true,
      degraded: false,
      reason: 'SERVER_RESTORED',
      academies,
      selected
    };
  } catch (error) {
    setOlliAuthoritativeAccountSessionReady(false);
    if (isOlliAuthoritativeAccountSessionFailure(error)) {
      clearOlliInvalidAccountSessionAccessState(error?.code || 'SESSION_INVALID');
      if (!opts.silent) throw error;
      return {
        restored: false,
        authoritative: false,
        degraded: false,
        blocked: true,
        reason: error?.code || 'SESSION_INVALID',
        error,
        academies: readOlliCachedAccountAcademies(),
        selected: null
      };
    }

    if (opts.allowCachedFallback && isOlliTemporaryAccountSessionRestoreError(error)) {
      console.warn('계정 세션 서버 확인 일시 실패. 캐시 컨텍스트로 제한 복구합니다:', error);
      return {
        ...recoverOlliCachedAccountSessionContext('TEMPORARY_RESTORE_FAILURE'),
        error
      };
    }

    if (!opts.silent) throw error;
    console.warn('계정 세션 복구 실패:', error);
    return {
      restored: false,
      authoritative: false,
      degraded: false,
      reason: 'SESSION_RESTORE_FAILED',
      error,
      academies: readOlliCachedAccountAcademies(),
      selected: null
    };
  }
}

async function revokeOlliAccountSessionBestEffort() {
  const sessionToken = String(localStorage.getItem(OLLI_ACCOUNT_SESSION_TOKEN_KEY) || '').trim();
  if (!sessionToken || !isSupabaseConfigured()) return false;
  try {
    const rpcCaller = (typeof callOlliRpc === 'function') ? callOlliRpc : callOlliTestRpc;
    await rpcCaller('olli_account_logout', { p_session_token: sessionToken });
    return true;
  } catch (error) {
    console.warn('계정 세션 해제 실패:', error);
    return false;
  }
}
