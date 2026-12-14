(function pcStudentManagementModule(global) {
  'use strict';

  const consultationStatusCache = new Map();
  const consultationStatusInFlight = new Map();
  let serverTodoItems = [];
  let serverTodoAcademyId = '';
  let serverTodoLoadPromise = null;
  let serverTodoRealtimeWatcher = null;
  let materialOrderItems = [];
  let materialOrderAcademyId = '';
  let materialOrderSessionToken = '';
  let materialOrderLoadPromise = null;
  let materialOrderError = false;
  let materialOrderCanProcess = false;
  const pendingMaterialOrderIds = new Set();
  // 통계는 로컬 학생 캐시와 독립적으로 서버 응답을 사용합니다.
  let serverStats = { academyId: '', students: null, error: '' };
  let statsRequestSerial = 0;
  let selectedConsultationMonth = null;
  let consultationMonthAcademyId = '';
  const renderedMarkup = new WeakMap();
  let renderedAcademyId = null;

  function updateMarkup(element, html, { preserveScroll = false } = {}) {
    if (!element || renderedMarkup.get(element) === html) return false;
    const top = preserveScroll ? element.scrollTop : 0;
    element.innerHTML = html;
    renderedMarkup.set(element, html);
    if (preserveScroll) element.scrollTop = top;
    return true;
  }

  function consultationViewDate() {
    const academyId = typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '';
    if (consultationMonthAcademyId !== academyId) {
      consultationMonthAcademyId = academyId;
      selectedConsultationMonth = null;
    }
    return selectedConsultationMonth || new Date();
  }
  function consultationViewMonthKey(date) {
    return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
  }
  function isCurrentConsultationMonth(date) {
    return consultationViewMonthKey(date) === consultationViewMonthKey(new Date());
  }
  function changeConsultationMonth(delta) {
    const date = consultationViewDate();
    selectedConsultationMonth = delta === 0 ? null : new Date(date.getFullYear(), date.getMonth()+delta, 1);
    renderConsultationPanel(undefined, { resetScroll: true, refreshStatuses: true });
    bindRows();
  }

  async function refreshServerStats() {
    const academyId = typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '';
    const requestId = ++statsRequestSerial;
    if (!academyId) return;
    const storage = global.OlliStorageCore;
    try {
      if (!storage?.FeatureRegistry || !storage?.ServerAdapter) throw new Error('학생 통계 서버 모듈이 준비되지 않았습니다.');
      const spec = storage.FeatureRegistry.require('students_list');
      const rows = await storage.ServerAdapter.read(spec, { academyId }, { limit: 5000 });
      if (requestId !== statsRequestSerial || getOlliCurrentAcademyId() !== academyId) return;
      if (!Array.isArray(rows)) throw new Error('학생 통계 서버 응답 형식이 올바르지 않습니다.');
      const normalized = rows
        .filter(row => row && (row.division === 'elementary' || row.division === 'kinder'))
        .filter(row => row.is_deleted !== true)
        .map(row => normalizeStudentObject({
          ...row, type: row.division, academy_id: row.academy_id || academyId
        }, row.division));
      serverStats = { academyId, students: normalized, error: '' };
    } catch (error) {
      if (requestId !== statsRequestSerial || getOlliCurrentAcademyId() !== academyId) return;
      serverStats = { academyId, students: null, error: String(error?.message || error) };
      console.warn('학생관리 서버 통계 조회 실패:', error);
    }
    if (core()?.state?.section === 'academy') renderDashboard();
  }

  function core() { return global.OlliPcCore; }
  function escape(value) {
    if (typeof global.escapeHtml === 'function') return global.escapeHtml(String(value ?? ''));
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  }
  function jsSingleQuote(value) {
    if (typeof global.escapeJsSingleQuote === 'function') return global.escapeJsSingleQuote(String(value ?? ''));
    return String(value ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n]/g, ' ');
  }
  function students() {
    try { return typeof getAcademyManagementStudentsForStats === 'function' ? getAcademyManagementStudentsForStats() : []; }
    catch (_) { return []; }
  }
  function consultationStudents(list = students(), referenceDate = new Date()) {
    try {
      if (isCurrentConsultationMonth(referenceDate))
        return typeof getThisMonthConsultationDueStudents === 'function' ? getThisMonthConsultationDueStudents(list) : [];
      return list.filter(student => (student.type === 'elementary' || student.type === 'kinder')
        && student.is_stat_only !== true && getConsultationDueTasksForStudent(student, referenceDate).length > 0);
    } catch (_) { return []; }
  }
  function legacyTodos() {
    try {
      const progress = typeof getOlliConsultationProgress === 'function' ? getOlliConsultationProgress() : {};
      return Array.isArray(progress?.todos) ? progress.todos : [];
    } catch (_) { return []; }
  }

  function todoServerContext() {
    let academyId = '';
    try {
      academyId = String(global.OlliStorageCore?.AcademyContext?.getCurrent?.()?.academyId || '').trim();
    } catch (_) {}
    if (!academyId) {
      try { academyId = String(localStorage.getItem('olli_current_academy_id') || '').trim(); } catch (_) {}
    }
    let sessionToken = '';
    try { sessionToken = String(localStorage.getItem('olli_account_session_token_v1') || '').trim(); } catch (_) {}
    return { academyId, sessionToken };
  }

  async function callTodoRpc(name, params) {
    if (typeof global.supabase !== 'function' && typeof supabase !== 'function') {
      throw new Error('Supabase 연결 함수를 찾지 못했습니다.');
    }
    const call = typeof global.supabase === 'function' ? global.supabase : supabase;
    return call('POST', 'rpc/' + name, params);
  }

  function serverTodosForCurrentAcademy() {
    const academyId = todoServerContext().academyId;
    if (!academyId || academyId !== serverTodoAcademyId) return [];
    return serverTodoItems;
  }

  function todos() {
    const serverItems = serverTodosForCurrentAcademy().map((item) => ({ ...item, _source: 'server' }));
    const legacyItems = legacyTodos().map((item) => ({ ...item, _source: 'legacy' }));
    return [...serverItems, ...legacyItems];
  }

  async function loadServerTodos(options = {}) {
    const opts = { render: true, ...options };
    const context = todoServerContext();
    if (!context.academyId || !context.sessionToken) {
      serverTodoItems = [];
      serverTodoAcademyId = '';
      if (opts.render && core()?.state?.section === 'academy') renderTodoCard();
      return false;
    }

    if (serverTodoLoadPromise && serverTodoAcademyId === context.academyId) return serverTodoLoadPromise;

    const requestedAcademyId = context.academyId;
    serverTodoLoadPromise = (async () => {
      const payload = await callTodoRpc('olli_academy_tasks_list', {
        p_session_token: context.sessionToken,
        p_academy_id: requestedAcademyId,
        p_limit: 200
      });
      if (!payload || payload.ok !== true) throw new Error(payload?.message || '할 일 목록을 불러오지 못했습니다.');

      const current = todoServerContext();
      if (current.academyId !== requestedAcademyId || current.sessionToken !== context.sessionToken) return false;

      serverTodoAcademyId = requestedAcademyId;
      serverTodoItems = Array.isArray(payload.tasks) ? payload.tasks : [];
      if (opts.render && core()?.state?.section === 'academy') renderTodoCard();
      return true;
    })().catch((error) => {
      console.warn('PC 공유 할 일 조회 실패:', error?.message || error);
      return false;
    }).finally(() => {
      serverTodoLoadPromise = null;
    });

    return serverTodoLoadPromise;
  }

  function materialsForCurrentAcademy() {
    const context = todoServerContext();
    return context.academyId === materialOrderAcademyId
      && context.sessionToken === materialOrderSessionToken ? materialOrderItems : [];
  }

  async function loadMaterialOrders(options = {}) {
    const opts = { render: true, ...options };
    const context = todoServerContext();
    if (!context.academyId || !context.sessionToken) {
      materialOrderItems = [];
      materialOrderAcademyId = '';
      materialOrderSessionToken = '';
      materialOrderError = false;
      materialOrderCanProcess = false;
      if (opts.render && core()?.state?.section === 'academy') renderMaterialOrders();
      return false;
    }
    if (materialOrderLoadPromise && materialOrderAcademyId === context.academyId
        && materialOrderSessionToken === context.sessionToken) return materialOrderLoadPromise;

    const academyId = context.academyId;
    const sessionToken = context.sessionToken;
    materialOrderAcademyId = academyId;
    materialOrderSessionToken = sessionToken;
    materialOrderLoadPromise = (async () => {
      const result = await callTodoRpc('olli_team_material_requests_list', {
        p_session_token: sessionToken,
        p_academy_id: academyId,
        p_limit: 300
      });
      if (result?.ok !== true) throw new Error(result?.message || '재료주문 목록을 불러오지 못했습니다.');
      const current = todoServerContext();
      if (current.academyId !== academyId || current.sessionToken !== sessionToken) return false;
      materialOrderItems = Array.isArray(result.items) ? result.items : [];
      materialOrderCanProcess = result.can_process === true;
      materialOrderError = false;
      if (opts.render && core()?.state?.section === 'academy') renderMaterialOrders();
      return true;
    })().catch((error) => {
      const current = todoServerContext();
      if (current.academyId === academyId && current.sessionToken === sessionToken) {
        materialOrderError = true;
        materialOrderCanProcess = false;
        if (opts.render && core()?.state?.section === 'academy') renderMaterialOrders();
      }
      console.warn('PC 학생관리 재료주문 조회 실패:', error?.message || error);
      return false;
    }).finally(() => { materialOrderLoadPromise = null; });
    return materialOrderLoadPromise;
  }

  function materialOrderCardsHtml() {
    const ranking = { requested: 0, on_hold: 1, ordered: 2, arrived: 3 };
    const items = materialsForCurrentAcademy().slice().sort((a, b) => {
      const rankA = ranking[a?.status] ?? 4;
      const rankB = ranking[b?.status] ?? 4;
      return rankA - rankB || String(b?.created_at || '').localeCompare(String(a?.created_at || ''));
    });
    const statusLabels = { requested: '요청', on_hold: '보류', ordered: '주문완료', arrived: '도착' };
    const rows = items.map((item) => {
      const status = String(item?.status || 'requested');
      const id = String(item?.id || '');
      const arrived = status === 'arrived';
      const disabled = !materialOrderCanProcess || !id || pendingMaterialOrderIds.has(id);
      const date = String(item?.needed_on || '').trim();
      const neededText = date ? '필요일 ' + escape(date) : '필요일 미설정';
      const name = escape(item?.item_name || '재료');
      return '<div class="pcAcademyMaterialRow'+(arrived ? ' completed' : '')+'">'
        + '<button type="button" class="pcAcademyTodoCheck pcAcademyMaterialCheck" aria-label="'+(arrived ? '도착 취소: ' : '도착 처리: ')+name+'"'
        + ' aria-pressed="'+(arrived ? 'true' : 'false')+'"'
        + ' title="'+(!materialOrderCanProcess ? '원장 또는 관리자만 변경할 수 있습니다.' : (arrived ? '도착 취소' : '도착 처리'))+'"'
        + (disabled ? ' disabled' : '')+' onclick="pcToggleAcademyMaterial(\''+jsSingleQuote(id)+'\')"><span></span></button>'
        + '<button type="button" class="pcAcademyMaterialOpen" onclick="pcOpenAcademyMaterials()" title="업무의 재료주문 화면에서 확인">'
        + '<span class="pcAcademyMaterialMain"><span class="pcAcademyTodoText">'+name+'</span>'
        + '<span class="pcAcademyTodoGuide">'+escape(item?.quantity_text || '수량 미지정')+' · '+neededText+'</span></span>'
        + '<span class="pcAcademyMaterialStatus '+escape(status)+'">'+escape(statusLabels[status] || status)+'</span>'
        + '</button></div>';
    }).join('');
    return rows || (materialOrderError
      ? '<div class="pcAcademyTodoGuide pcAcademyMaterialLoadError" role="status">재료주문을 불러오지 못했습니다.</div>'
      : '');
  }

  async function toggleMaterialOrder(id) {
    const key = String(id || '');
    const context = todoServerContext();
    const item = materialsForCurrentAcademy().find((entry) => String(entry?.id || '') === key);
    if (!item || !materialOrderCanProcess || !context.academyId || !context.sessionToken
        || pendingMaterialOrderIds.has(key)) return;
    const nextStatus = String(item.status) === 'arrived' ? 'ordered' : 'arrived';
    pendingMaterialOrderIds.add(key);
    const check = [...document.querySelectorAll('.pcAcademyMaterialCheck')]
      .find((button) => button.getAttribute('onclick')?.includes(key));
    if (check) check.disabled = true;
    try {
      const payload = await callTodoRpc('olli_team_material_request_set_status', {
        p_session_token: context.sessionToken,
        p_academy_id: context.academyId,
        p_request_id: key,
        p_status: nextStatus,
        p_expected_revision: Number(item.revision || 0),
        p_hold_reason: null
      });
      if (payload?.ok !== true) throw new Error(payload?.message || '재료주문 상태 저장에 실패했습니다.');
      const current = todoServerContext();
      if (current.academyId === context.academyId && current.sessionToken === context.sessionToken) {
        const refreshed = await loadMaterialOrders({ render: true });
        if (!refreshed) global.alert?.('재료주문 상태는 저장되었지만 목록을 새로고침하지 못했습니다.');
      }
    } catch (error) {
      console.warn('PC 재료주문 도착 상태 변경 실패:', error?.message || error);
      const current = todoServerContext();
      if (current.academyId === context.academyId && current.sessionToken === context.sessionToken) {
        await loadMaterialOrders({ render: true }).catch(() => {});
        global.alert?.('재료주문 상태를 변경하지 못했습니다. '+String(error?.message || error));
      }
    } finally {
      pendingMaterialOrderIds.delete(key);
      const current = todoServerContext();
      if (current.academyId === context.academyId && current.sessionToken === context.sessionToken
          && core()?.state?.section === 'academy') renderTodoCard();
    }
  }

  function renderMaterialOrders() {
    renderTodoCard();
  }

  async function openMaterials() {
    if (typeof global.pcOpenSection !== 'function') return;
    await Promise.resolve(global.pcOpenSection('talk'));
    const tab = document.querySelector('#olliPcTeamTalkScreen [data-team-talk-workspace-tab="materials"]');
    if (tab) tab.click();
  }

  function dueLabelsForStudent(student, referenceDate) {
    try {
      if (referenceDate && !isCurrentConsultationMonth(referenceDate))
        return Array.from(new Set(getConsultationDueTasksForStudent(student, referenceDate).map(task => task.label).filter(Boolean)));
      return typeof getDueConsultationRuleLabelsForStudent === 'function' ? getDueConsultationRuleLabelsForStudent(student) : [];
    }
    catch (_) { return []; }
  }

  function consultationStudentRef(student) {
    return student?.id ? 'id:'+student.id : 'name:'+String(student?.name || '').trim();
  }

  function consultationStatusKey(student, labels, referenceDate) {
    const months=typeof getConsultationSummaryMonthsFromLabels==='function'
      ?getConsultationSummaryMonthsFromLabels(labels):0;
    const task=global.OlliConsultationServer?.getPrimaryTask?.(student,months,referenceDate);
    const academyId=typeof global.getOlliCurrentAcademyId==='function'
      ?global.getOlliCurrentAcademyId():'';
    return global.OlliConsultationServer?.getCacheKey?.(academyId,task)
      || 'unbound|'+String(academyId)+'|'+consultationStudentRef(student);
  }

  function consultationStatusChipHtml(student, labels, referenceDate) {
    const key=consultationStatusKey(student,labels,referenceDate);
    const cached=consultationStatusCache.get(key)
      || global.OlliConsultationServer?.readCachedStatus?.(key);
    // PC도 로컬 캐시를 먼저 그리고, 서버 응답이 오면 조용히 갱신합니다.
    const status = cached?.status === 'ready' ? 'ready' : (cached?.status === 'error' ? 'error' : (consultationStatusCache.get(key)?.status === 'insufficient' ? 'insufficient' : 'checking'));
    const label = status === 'ready' ? '준비완료' : (status === 'error' ? '확인오류' : (status === 'insufficient' ? '자료부족' : '확인중'));
    const reviewNeeded=cached?.status==='insufficient'&&cached?.hasLegacyCandidate===true;
    return '<span class="recordAcademyConsultStatusChip '+status+'" data-pc-consult-material-status="'+status+'"'
      +(reviewNeeded?' hidden':'')+'>'+label+'</span>';
  }

  function updateConsultationStatusChip(student, labels, status, reason = '', hasLegacyCandidate = false, referenceDate, requestKey) {
    const ref = consultationStudentRef(student);
    const normalizedStatus = status === 'ready' ? 'ready' : (status === 'insufficient' ? 'insufficient' : 'error');
    const label = normalizedStatus === 'ready' ? '준비완료' : (normalizedStatus === 'insufficient' ? '자료부족' : '확인오류');
    const key=requestKey || consultationStatusKey(student,labels,referenceDate);
    if (requestKey && requestKey !== consultationStatusKey(student,labels,referenceDate)) return;
    const reviewNeeded=normalizedStatus==='insufficient'&&hasLegacyCandidate===true;
    // Candidate information is kept only in memory; never treat a previous
    // candidate match as proof that the summary itself is ready.
    consultationStatusCache.set(key,{status:normalizedStatus,reason:String(reason||''),
      hasLegacyCandidate:reviewNeeded,checkedAt:Date.now()});
    if(normalizedStatus!=='error')
      global.OlliConsultationServer?.writeCachedStatus?.(key,{status:normalizedStatus});
    document.querySelectorAll('#pcAcademyDetailPanel .recordAcademyConsultListItem').forEach((row) => {
      if (String(row.dataset.pcStudentRef || '') !== ref) return;
      if (referenceDate && row.dataset.pcConsultationMonth !== consultationViewMonthKey(referenceDate)) return;
      if (row.dataset.pcConsultationTask && row.dataset.pcConsultationTask !== key) return;
      const chip = row.querySelector('.recordAcademyConsultStatusChip');
      if (!chip) return;
      chip.classList.remove('ready', 'insufficient', 'checking', 'generating', 'error');
      chip.classList.add(normalizedStatus);
      chip.dataset.pcConsultMaterialStatus = normalizedStatus;
      chip.textContent = label;
      chip.hidden = reviewNeeded;
      if (reason) chip.title = String(reason);
      else chip.removeAttribute('title');
      const legacyButton = row.querySelector('.recordAcademyConsultLegacyReviewBtn');
      if(legacyButton) legacyButton.hidden = !reviewNeeded;
    });
  }

  async function resolveConsultationStatus(student, labels, referenceDate, inspectedMaterial) {
    const key = consultationStatusKey(student, labels, referenceDate);
    if (consultationStatusInFlight.has(key)) return consultationStatusInFlight.get(key);
    const promise = (async () => {
      try {
        const core=global.OlliConsultationServer;
        const months=typeof getConsultationSummaryMonthsFromLabels==='function'
          ?getConsultationSummaryMonthsFromLabels(labels):0;
        const task=core?.getPrimaryTask?.(student,months,referenceDate);
        if(!task?.key||!core?.checkSummaryStatus)
          throw new Error('상담 공통 서버 조회를 준비하지 못했습니다.');
        const material=inspectedMaterial || await core.checkSummaryStatus(student,task);
        const status=material.status === 'generating' ? 'insufficient' : material.status;
        if (material.status === 'generating' && (consultationStatusCache.get(key)||global.OlliConsultationServer?.readCachedStatus?.(key))?.status === 'ready') return material;
        let hasLegacyCandidate=false;
        // Inspecting a consultation only verifies whether its summary was linked.
        // The status "insufficient" does NOT imply a linkable historical record.
        // Only the owner-authorized, read-only exact-candidate RPC can show
        // "기존 기록 연결 필요" in place of the ordinary status chip.
        const canReview=(!referenceDate||isCurrentConsultationMonth(referenceDate))&&['owner','super_admin'].includes(
          typeof global.getOlliCurrentRole==='function'?global.getOlliCurrentRole():'');
        if(status==='insufficient'&&canReview&&core?.listLegacyCandidates){
          try {
            const review=await core.listLegacyCandidates(student.id,task.key);
            hasLegacyCandidate=review?.status!=='ready'
              &&Array.isArray(review?.candidates)&&review.candidates.length>0;
          }catch(error){
            console.warn('기존 종합피드백 연결 후보 확인 실패:',error?.message||error);
          }
        }
        updateConsultationStatusChip(student,labels,status,material?.reason||'',hasLegacyCandidate,referenceDate,key);
        return material;
      } catch (error) {
        console.warn('PC 상담 자료 상태 확인 실패:', student?.name || '', error?.message || error);
        if (key !== consultationStatusKey(student,labels,referenceDate)) return;
        const cached=consultationStatusCache.get(key)||global.OlliConsultationServer?.readCachedStatus?.(key);
        if(cached?.status!=='ready')
          updateConsultationStatusChip(student, labels, 'error', error?.message || '상담 자료 상태를 확인하지 못했습니다.', false, referenceDate,key);
      }
    })().finally(() => consultationStatusInFlight.delete(key));
    consultationStatusInFlight.set(key, promise);
    return promise;
  }

  function refreshConsultationMaterialStatuses(due, referenceDate) {
    if (referenceDate && consultationViewMonthKey(referenceDate) > consultationViewMonthKey(new Date())) return;
    return Promise.all((Array.isArray(due) ? due : []).map((student) => {
      const labels = dueLabelsForStudent(student, referenceDate);
      return resolveConsultationStatus(student, labels, referenceDate);
    }));
  }

  function refreshVisibleConsultationStatuses() {
    const referenceDate = consultationViewDate();
    return refreshConsultationMaterialStatuses(consultationStudents(students(), referenceDate), referenceDate);
  }

  function applyConsultationInspection(student, task, material, academyId) {
    if (academyId !== (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '')) return;
    const referenceDate = consultationViewDate();
    const labels = dueLabelsForStudent(student, referenceDate);
    const months = typeof getConsultationSummaryMonthsFromLabels === 'function' ? getConsultationSummaryMonthsFromLabels(labels) : 0;
    const visibleTask = global.OlliConsultationServer?.getPrimaryTask?.(student, months, referenceDate);
    if (!task?.key || visibleTask?.key !== task.key || !isCurrentConsultationMonth(referenceDate)) return;
    const key = consultationStatusKey(student, labels, referenceDate);
    const previous = consultationStatusCache.get(key);
    if (material.status === 'generating' && previous?.status === 'ready') return;
    if (material.status === 'ready') {
      if (previous?.status !== 'ready') updateConsultationStatusChip(student, labels, 'ready', material.reason || '', false, referenceDate, key);
    } else if (previous?.status !== 'insufficient') {
      // Reuse the inspected result; legacy-candidate checks remain owner-only.
      return resolveConsultationStatus(student, labels, referenceDate, material);
    }
  }

  function renderContext(elementary, kinder) {
    const title = document.getElementById('olliPcContextTitle');
    const body = document.getElementById('olliPcContextBody');
    if (!title || !body) return;
    const due = consultationStudents(typeof getAcademyManagementStudentsForStats === 'function' ? students() : [...elementary, ...kinder], consultationViewDate());
    const elementaryCount = due.filter((student) => student.type === 'elementary').length;
    const kinderCount = due.filter((student) => student.type === 'kinder').length;
    const filter = core().state.academyFilter;
    title.textContent = '상담 보기';
    body.innerHTML =
      '<button class="olliPcQuickBtn '+(filter === 'all' ? 'active' : '')+'" onclick="pcFilterAcademy(\'all\')"><span>전체</span><span>'+due.length+'</span></button>'+
      '<button class="olliPcQuickBtn '+(filter === 'elementary' ? 'active' : '')+'" onclick="pcFilterAcademy(\'elementary\')"><span>초등부</span><span>'+elementaryCount+'</span></button>'+
      '<button class="olliPcQuickBtn '+(filter === 'kinder' ? 'active' : '')+'" onclick="pcFilterAcademy(\'kinder\')"><span>유치부</span><span>'+kinderCount+'</span></button>';
  }

  function buildStatCard(label, value, subText = '') {
    const subHtml = String(subText || '').split(' · ').filter(Boolean).map((part) => escape(part)).join('<br>');
    return '<div class="recordAcademyStatCard"><div class="recordAcademyStatLabel">'+escape(label)+'</div>'+
      '<div class="recordAcademyStatBody"><div class="recordAcademyStatValue">'+escape(value ?? 0)+'</div>'+
      (subHtml ? '<div class="recordAcademyStatSub">'+subHtml+'</div>' : '')+'</div></div>';
  }

  function renderDashboard() {
    const dashboard = document.getElementById('recordAcademyDashboard');
    if (!dashboard) return;
    const academyId = typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '';
    const academyChanged = renderedAcademyId !== academyId;
    renderedAcademyId = academyId;
    if (academyChanged || !document.getElementById('pcAcademyTodoSection')) {
      dashboard.innerHTML = '<div class="recordAcademyStatGrid"></div><div class="pcAcademyWorkOrderGrid"><section class="recordAcademyConsultSection pcAcademyTodoSection" id="pcAcademyTodoSection"></section></div>';
      if (academyChanged) {
        const panel = document.getElementById('pcAcademyDetailPanel');
        if (panel) panel.innerHTML = '';
      }
    }
    const currentServerStats = serverStats.academyId === academyId ? serverStats : null;
    const allStudents = currentServerStats?.students || students();
    const active = allStudents.filter((student) => typeof isAcademyManagementActiveStudent !== 'function' || isAcademyManagementActiveStudent(student));
    const thisYearRegistered = allStudents.filter((student) => {
      const enrolled = typeof getStudentEnrollmentDateForStats === 'function' ? getStudentEnrollmentDateForStats(student) : null;
      return typeof isCurrentYearDate === 'function' && isCurrentYearDate(enrolled) && (typeof getStudentStatus !== 'function' || getStudentStatus(student) !== 'inactive');
    });
    const thisMonthRegistered = allStudents.filter((student) => {
      const enrolled = typeof getStudentEnrollmentDateForStats === 'function' ? getStudentEnrollmentDateForStats(student) : null;
      return typeof isCurrentMonthYear === 'function' && isCurrentMonthYear(enrolled) && (typeof getStudentStatus !== 'function' || getStudentStatus(student) !== 'inactive');
    });
    const thisMonthWithdrawn = allStudents.filter((student) => {
      if (typeof getStudentStatus === 'function' && getStudentStatus(student) !== 'withdrawn') return false;
      const date = typeof getStudentWithdrawalDateForStats === 'function' ? getStudentWithdrawalDateForStats(student) : null;
      return date && typeof isCurrentMonthYear === 'function' ? isCurrentMonthYear(date) : false;
    });
    const thisYearWithdrawn = allStudents.filter((student) => {
      if (typeof getStudentStatus === 'function' && getStudentStatus(student) !== 'withdrawn') return false;
      const date = typeof getStudentWithdrawalDateForStats === 'function' ? getStudentWithdrawalDateForStats(student) : null;
      return date && typeof isCurrentYearDate === 'function' ? isCurrentYearDate(date) : true;
    });
    const paused = allStudents.filter((student) => typeof getStudentStatus === 'function' && getStudentStatus(student) === 'paused');
    // 상담 대상은 기존 운영 학생 목록을 사용해 통계 전용 학생이 상담에 나타나지 않도록 합니다.
    const due = consultationStudents(students());
    const activeElementary = active.filter((student) => student.type === 'elementary').length;
    const activeKinder = active.filter((student) => student.type === 'kinder').length;
    const consultationElementary = due.filter((student) => student.type === 'elementary').length;
    const consultationKinder = due.filter((student) => student.type === 'kinder').length;
    const month = new Date().getMonth() + 1;

    const statsNotice = !currentServerStats?.students
      ? '<div class="recordAcademyStatNotice" role="status">'+escape(currentServerStats?.error ? '서버 통계 조회 실패 · 현재 로컬 수치를 표시 중입니다.' : '서버 통계 확인 중 · 현재 로컬 수치를 표시 중입니다.')+'</div>'
      : '';
    const statsGrid = dashboard.querySelector('.recordAcademyStatGrid');
    updateMarkup(statsGrid, (statsNotice ? statsNotice.replace('role="status"', 'role="status" style="grid-column:1/-1"') : '')
      + buildStatCard('원생수', active.length, '초등부 '+activeElementary+'명 · 유치부 '+activeKinder+'명')
      + buildStatCard(month+'월 상담', due.length, '초등부 '+consultationElementary+'명 · 유치부 '+consultationKinder+'명')
      + buildStatCard('올해 등록', thisYearRegistered.length, '이달 등록 '+thisMonthRegistered.length+'명 · 이달 퇴원 '+thisMonthWithdrawn.length+'명')
      + buildStatCard('올해 퇴원', thisYearWithdrawn.length, '휴원 '+paused.length+'명 · 퇴원 '+thisYearWithdrawn.length+'명')
    );
    renderTodoCard();
    renderConsultationPanel(due);
    bindRows();
    // A new academy needs its own work data even when it is opened via cached-view navigation.
    if (academyChanged) {
      loadServerTodos({ render:true }).catch(() => {});
      loadMaterialOrders({ render:true }).catch(() => {});
    }
  }

  // Completed items remain reversible for 24 hours; historical records stay on the server.
  const TODO_COMPLETED_VISIBILITY_MS = 24 * 60 * 60 * 1000;
  let todoExpiryTimer = null;

  function todoCompletedAtMs(item) {
    const timestamp = String(item?.completed_at || item?.created_at || '');
    const parsed = Date.parse(timestamp);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function isVisibleTodo(item, nowMs) {
    if (!item.completed) return true;
    const completedAt = todoCompletedAtMs(item);
    return completedAt > 0 && completedAt + TODO_COMPLETED_VISIBILITY_MS > nowMs;
  }

  function scheduleTodoExpiry(items, nowMs) {
    if (todoExpiryTimer !== null) clearTimeout(todoExpiryTimer);
    todoExpiryTimer = null;
    const nextExpiry = items.reduce((earliest, item) => {
      if (!item.completed) return earliest;
      const expiresAt = todoCompletedAtMs(item) + TODO_COMPLETED_VISIBILITY_MS;
      return expiresAt > nowMs ? Math.min(earliest, expiresAt) : earliest;
    }, Infinity);
    if (!Number.isFinite(nextExpiry)) return;
    todoExpiryTimer = setTimeout(() => {
      todoExpiryTimer = null;
      if (core()?.state?.section === 'academy') renderTodoCard();
    }, Math.max(1, Math.min(nextExpiry - nowMs + 1, 2147483647)));
  }

  function renderTodoCard() {
    const host = document.getElementById('pcAcademyTodoSection');
    if (!host) return;
    const nowMs = Date.now();
    const items = todos().filter((item) => isVisibleTodo(item, nowMs)).sort((a, b) => Number(a.completed) - Number(b.completed) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
    scheduleTodoExpiry(items, nowMs);
    const remaining = items.filter((item) => !item.completed).length;
    const todoRows = items.map((item) => {
      const id = escape(item.id);
      const origin = item._source === 'server' && item.origin === 'chat'
        ? '<span class="pcAcademyTodoOrigin">올리톡</span>'
        : '';
      return '<div class="pcAcademyTodoItem'+(item.completed ? ' completed' : '')+'" data-todo-source="'+escape(item._source || 'legacy')+'">'
        + '<button type="button" class="pcAcademyTodoCheck" aria-label="'+(item.completed ? '완료 취소' : '완료')+'" aria-pressed="'+(item.completed ? 'true' : 'false')+'" onclick="pcToggleAcademyTodo(\''+id+'\')"><span></span></button>'
        + '<div class="pcAcademyTodoTextWrap"><div class="pcAcademyTodoText">'+escape(item.text)+'</div>'+origin+'</div>'
        + '<button type="button" class="pcAcademyTodoDelete" aria-label="할 일 삭제" title="삭제" onclick="pcDeleteAcademyTodo(\''+id+'\')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button>'
        + '</div>';
    }).join('');
    const materialRows = materialOrderCardsHtml();
    const rows = todoRows + materialRows || '<div class="pcAcademyTodoEmpty"><span>오늘 처리할 일을 적어보세요.</span><small>추가한 할 일은 학원 구성원에게 함께 표시됩니다.</small></div>';
    const canManageRecurringTasks = (typeof global.getOlliCurrentRole === 'function'
      ? global.getOlliCurrentRole() : String(global.localStorage?.getItem?.('olli_current_member_role') || '')) === 'owner';
    const recurringButton = canManageRecurringTasks
      ? '<button type="button" class="pcAcademyRecurringManageBtn" onclick="pcOpenAcademyRecurringTasks()" aria-haspopup="dialog" aria-controls="pcRoutineModal"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 7a8 8 0 0 0-14-2L4 7m0-4v4h4M4 17a8 8 0 0 0 14 2l2-2m0 4v-4h-4"></path></svg>반복 업무 관리</button>' : '';
    const header = '<div class="pcAcademySectionHeader pcAcademyTodoHeader"><div><div class="pcAcademySectionTitle">학원 업무</div><div class="pcAcademySectionSub">업무와 메모를 한곳에서 관리해요.</div></div><div class="pcAcademyTodoHeaderActions">'+recurringButton+'<span class="pcAcademySectionCount">'+remaining+'개 남음</span></div></div>'
    ;
    const form = '<form class="pcAcademyTodoForm" onsubmit="pcAddAcademyTodo(event)"><input id="pcAcademyTodoInput" type="text" maxlength="80" autocomplete="off" placeholder="할 일을 입력해 주세요"><button type="submit">추가</button></form>';
    const existingList = host.querySelector?.('.pcAcademyTodoList');
    if (!existingList) {
      host.innerHTML = header + form + '<div class="pcAcademyTodoList">'+rows+'</div>';
      const newList = host.querySelector?.('.pcAcademyTodoList');
      if (newList) renderedMarkup.set(newList, rows);
    } else {
      const existingHeader = host.querySelector('.pcAcademyTodoHeader');
      const headerKey = recurringButton+'|'+remaining;
      if (existingHeader && existingHeader.dataset.renderKey !== headerKey) {
        const count = existingHeader.querySelector('.pcAcademySectionCount');
        const actions = existingHeader.querySelector('.pcAcademyTodoHeaderActions');
        if (actions && count) {
          if (Boolean(actions.querySelector('.pcAcademyRecurringManageBtn')) !== Boolean(recurringButton)) {
            updateMarkup(actions, recurringButton+'<span class="pcAcademySectionCount">'+remaining+'개 남음</span>');
          } else if (count.textContent !== remaining+'개 남음') count.textContent = remaining+'개 남음';
        }
        existingHeader.dataset.renderKey = headerKey;
      }
      updateMarkup(existingList, rows, { preserveScroll: true });
    }
  }

  // 상담 대상 여부와 상담 피드백 범위는 규칙을 따르되, 학생 카드에는 실제 재원 개월 수를 표시합니다.
  function consultationTenureChips(student, dueLabels, referenceDate = new Date()) {
    try {
      const enrolled = typeof getOlliConsultationBasisDate === 'function'
        ? getOlliConsultationBasisDate(student)
        : (typeof getStudentEnrollmentDateForStats === 'function' ? getStudentEnrollmentDateForStats(student) : null);
      const elapsedMonths = typeof monthsBetweenByCalendar === 'function'
        ? monthsBetweenByCalendar(enrolled, referenceDate)
        : NaN;
      if (Number.isInteger(elapsedMonths) && elapsedMonths >= 0) {
        return [elapsedMonths + '개월'];
      }
    } catch (_) {}
    return dueLabels.length
      ? dueLabels.map((label) => typeof getOlliConsultationRuleShortLabel === 'function' ? getOlliConsultationRuleShortLabel(label) : label)
      : ['상담 예정'];
  }

  function consultationListHtml(due, referenceDate) {
    const monthKey = consultationViewMonthKey(referenceDate);
    const current = isCurrentConsultationMonth(referenceDate);
    const future = monthKey > consultationViewMonthKey(new Date());
    if (!due.length) return '<div class="pcAcademyConsultEmpty">'+(referenceDate.getMonth()+1)+'월 상담 예정 학생이 없습니다.</div>';
    const groups = [
      { type: 'elementary', label: '초등부', students: due.filter((student) => student.type === 'elementary') },
      { type: 'kinder', label: '유치부', students: due.filter((student) => student.type === 'kinder') }
    ];
    return groups.map((group) => {
      const rows = group.students.length ? group.students.map((student) => {
        const dueLabels = dueLabelsForStudent(student, referenceDate);
        const chips = consultationTenureChips(student, dueLabels, referenceDate);
        const ref = consultationStudentRef(student);
        return '<div class="recordAcademyConsultListItem" data-pc-student-ref="'+escape(ref)+'" data-pc-consultation-month="'+monthKey+'" data-pc-consultation-task="'+escape(consultationStatusKey(student,dueLabels,referenceDate))+'">'
          + '<div class="recordAcademyConsultStudentMain"><div class="recordAcademyListName">'+escape(student.name)+'</div><div class="recordAcademyChipRow">'+chips.map((label) => '<span class="recordAcademyInfoChip recordAcademyRuleChip">'+escape(label)+'</span>').join('')+'</div></div>'
          + '<div class="recordAcademyConsultActions">'
          + (future ? '<span class="recordAcademyConsultStatusChip pcAcademyConsultFuture">예정</span>' : consultationStatusChipHtml(student, dueLabels, referenceDate))
          + (current && ['owner','super_admin'].includes(typeof global.getOlliCurrentRole==='function'?global.getOlliCurrentRole():'')
            ? '<button type="button" class="recordAcademyConsultLegacyReviewBtn"'
              +' onclick="OlliPcStudentManagement.openLegacyReview(\''+jsSingleQuote(student.id)+'\')"'
              +(consultationStatusCache.get(consultationStatusKey(student,dueLabels,referenceDate))?.hasLegacyCandidate===true?'':' hidden')
              +'>기존 기록 연결 필요</button>' : '')
          + '</div></div>';
      }).join('') : '<div class="recordAcademyConsultGroupEmpty">예정 학생 없음</div>';
      return '<div class="recordAcademyConsultGroup" data-pc-division="'+group.type+'"><div class="recordAcademyConsultGroupTitle"><span>'+group.label+'</span><span>'+group.students.length+'명</span></div><div class="recordAcademyList">'+rows+'</div></div>';
    }).join('');
  }

  async function openLegacyReview(studentId){
    if(!['owner','super_admin'].includes(typeof global.getOlliCurrentRole==='function'?global.getOlliCurrentRole():''))return;
    const student=consultationStudents().find(s=>String(s.id||'')===String(studentId||''));
    const task=global.OlliConsultationServer?.getPrimaryTask?.(student);
    if(!student||!task||!global.OlliConsultationManualUI?.openLegacyReview){
      alert('학생 또는 기존 피드백 연결 화면을 확인해 주세요.');return;
    }
    await global.OlliConsultationManualUI.openLegacyReview({
      studentId:student.id,studentName:student.name,taskKey:task.key,
      onLinked:async()=>{renderConsultationPanel();await resolveConsultationStatus(student,dueLabelsForStudent(student));}
    });
  }
  let consultationBatchInProgress=false;
  async function generateConsultationBatch(){
    if(consultationBatchInProgress)return;
    if(!['owner','manager','super_admin'].includes(typeof global.getOlliCurrentRole==='function'?global.getOlliCurrentRole():'')){
      alert('원장 또는 관리자 계정으로 진행해 주세요.');return;
    }
    consultationBatchInProgress=true;
    try{
      // Verify access to the server registration-date data before the batch.
      if(typeof global.loadOlliConsultationFirstLessonsFromServer!=='function'
        || !await global.loadOlliConsultationFirstLessonsFromServer())
        throw new Error('상담 기준일을 서버에서 확인할 수 없습니다.');
      const due=consultationStudents();
      if(!due.length){alert('이번 달 상담예정학생이 없습니다.');return;}
      if(!global.OlliConsultationServer?.generateDueSummaries)
        throw new Error('올리 공통 서버가 준비되지 않았습니다. 새로고침해 주세요.');
      const button=document.getElementById('pcAcademyConsultBatchGenerateBtn');
      if(button){button.disabled=true;button.textContent='생성 진행 중 (0/'+due.length+')';}
      const result=await global.OlliConsultationServer.generateDueSummaries(due,progress=>{
        const current=document.getElementById('pcAcademyConsultBatchGenerateBtn');
        if(current){current.disabled=true;current.textContent='생성 진행 중 ('+progress.processed+'/'+progress.total+')';}
      });
      alert('이번 달 종합 피드백 생성 결과\n새로 저장: '+result.created+'명\n기존 준비완료: '+result.existing+
        '명\n자료 부족: '+result.insufficient+'명\n기존 기록 연결 확인: '+result.reviewRequired+
        '명\n서버 생성 중: '+result.generating+'명\n오류: '+result.error+'명'+
        (result.failedNames.length?'\n\n'+result.failedNames.slice(0,5).join('\n'):''));
    }catch(error){
      alert('종합 피드백 일괄 생성 실패: '+String(error?.message||error));
    }finally{
      consultationBatchInProgress=false;
      renderConsultationPanel();
      if(typeof global.runAcademyConsultationSummaryAutoCheck==='function')
        global.runAcademyConsultationSummaryAutoCheck();
    }
  }
  function renderConsultationPanel(due, { resetScroll = false, refreshStatuses = false } = {}) {
    const panel = document.getElementById('pcAcademyDetailPanel');
    if (!panel) return;
    const referenceDate = consultationViewDate();
    const current = isCurrentConsultationMonth(referenceDate);
    const yearMonth = referenceDate.getFullYear()+'년 '+(referenceDate.getMonth()+1)+'월';
    if (!current || !Array.isArray(due)) due = consultationStudents(students(), referenceDate);
    const header = '<div class="pcAcademySectionHeader pcAcademyConsultHeader"><div><div class="pcAcademyDetailName">상담예정 학생</div><div class="pcAcademyDetailSub">'+(current?'이번 달 상담이 필요한 학생':'현재 재원생 기준 상담 일정')+'</div></div><div class="pcAcademyConsultBatchActions">'
      + '<div class="pcAcademyConsultMonthNav" role="group" aria-label="상담 조회 월"><button type="button" class="pcAcademyConsultMonthBtn" aria-label="이전 달" title="이전 달" onclick="OlliPcStudentManagement.changeConsultationMonth(-1)">‹</button>'
      + '<button type="button" class="pcAcademyConsultMonthLabel" title="이번 달로 돌아가기" aria-label="'+yearMonth+' · 이번 달로 돌아가기" onclick="OlliPcStudentManagement.changeConsultationMonth(0)">'+yearMonth+'</button>'
      + '<button type="button" class="pcAcademyConsultMonthBtn" aria-label="다음 달" title="다음 달" onclick="OlliPcStudentManagement.changeConsultationMonth(1)">›</button></div>'
      + '<span class="pcAcademySectionCount">'+due.length+'명</span></div></div>';
    const monthKey = consultationViewMonthKey(referenceDate);
    const role = typeof global.getOlliCurrentRole === 'function' ? global.getOlliCurrentRole() : '';
    const signature = JSON.stringify([monthKey, role, due.map(student => {
      const labels = dueLabelsForStudent(student, referenceDate);
      return [consultationStudentRef(student), student.name, student.type, consultationTenureChips(student, labels, referenceDate), consultationStatusKey(student, labels, referenceDate)];
    })]);
    const list = panel.querySelector?.('.pcAcademyConsultationList');
    const monthChanged = panel.__olliConsultMonth !== monthKey;
    const changed = !list || panel.__olliConsultSignature !== signature;
    if (!list) {
      panel.innerHTML = header + '<div class="pcAcademyConsultationList">'+consultationListHtml(due, referenceDate)+'</div>';
    } else if (changed) {
      const top = list.scrollTop;
      const oldHeader = panel.querySelector('.pcAcademyConsultHeader');
      if (oldHeader && panel.__olliConsultHeader !== header) oldHeader.outerHTML = header;
      list.innerHTML = consultationListHtml(due, referenceDate);
      // Reapply filter/search BEFORE restoring the scroll position.
      if (core()?.state?.section === 'academy') {
        const state = core().state;
        filter(state.academyFilter);
        handleSearch(state.searchValues.academy);
      }
      list.scrollTop = resetScroll || monthChanged ? 0 : top;
    } else if (resetScroll) {
      list.scrollTop = 0;
    }
    panel.__olliConsultSignature = signature;
    panel.__olliConsultMonth = monthKey;
    panel.__olliConsultHeader = header;
    if (changed || refreshStatuses) refreshConsultationMaterialStatuses(due, referenceDate);
  }

  async function persistTodos(nextTodos) {
    if (typeof getOlliConsultationProgress !== 'function' || typeof saveOlliConsultationProgressShared !== 'function') return;
    const progress = getOlliConsultationProgress();
    await saveOlliConsultationProgressShared({ ...progress, todos: nextTodos });
  }

  async function addTodo(event) {
    event?.preventDefault();
    const input = document.getElementById('pcAcademyTodoInput');
    const text = String(input?.value || '').trim();
    if (!text) { input?.focus(); return; }

    const context = todoServerContext();
    if (!context.academyId || !context.sessionToken) {
      const now = new Date().toISOString();
      const next = [{ id: 'todo_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2, 7), text, completed: false, created_at: now, completed_at: '' }, ...legacyTodos()];
      await persistTodos(next);
      if (input) input.value = '';
      renderTodoCard();
      setTimeout(() => document.getElementById('pcAcademyTodoInput')?.focus(), 0);
      return;
    }

    try {
      if (input) input.disabled = true;
      await callTodoRpc('olli_academy_task_create', {
        p_session_token: context.sessionToken,
        p_academy_id: context.academyId,
        p_text: text,
        p_assigned_to_member_id: null
      });
      if (input) input.value = '';
      await loadServerTodos({ render:true });
    } catch (error) {
      console.warn('PC 공유 할 일 추가 실패:', error);
      if (typeof global.showPushToast === 'function') global.showPushToast('할 일을 추가하지 못했습니다.');
      else alert('할 일을 추가하지 못했습니다.\n' + (error?.message || error));
    } finally {
      if (input) input.disabled = false;
      setTimeout(() => document.getElementById('pcAcademyTodoInput')?.focus(), 0);
    }
  }

  async function toggleTodo(id) {
    const item = todos().find((entry) => String(entry.id) === String(id));
    if (!item) return;

    if (item._source === 'server') {
      const context = todoServerContext();
      if (!context.academyId || !context.sessionToken) return;
      try {
        await callTodoRpc('olli_academy_task_set_completed', {
          p_session_token: context.sessionToken,
          p_academy_id: context.academyId,
          p_task_id: String(item.id),
          p_completed: !item.completed
        });
        await loadServerTodos({ render:true });
      } catch (error) {
        console.warn('PC 공유 할 일 완료 변경 실패:', error);
      }
      return;
    }

    const now = new Date().toISOString();
    const next = legacyTodos().map((entry) => String(entry.id) === String(id)
      ? { ...entry, completed: !entry.completed, completed_at: entry.completed ? '' : now }
      : entry);
    await persistTodos(next);
    renderTodoCard();
  }

  async function deleteTodo(id) {
    const item = todos().find((entry) => String(entry.id) === String(id));
    if (!item) return;

    if (item._source === 'server') {
      const context = todoServerContext();
      if (!context.academyId || !context.sessionToken) return;
      try {
        await callTodoRpc('olli_academy_task_delete', {
          p_session_token: context.sessionToken,
          p_academy_id: context.academyId,
          p_task_id: String(item.id)
        });
        await loadServerTodos({ render:true });
      } catch (error) {
        console.warn('PC 공유 할 일 삭제 실패:', error);
      }
      return;
    }

    const next = legacyTodos().filter((entry) => String(entry.id) !== String(id));
    await persistTodos(next);
    renderTodoCard();
  }

  function open() {
    bindTodoRealtime();
    const app = core();
    selectedConsultationMonth = null;
    app.showRecordRoomImmediately('academy');
    app.updateRecordLayout();
    const sameAcademy = renderedAcademyId === (typeof getOlliCurrentAcademyId === 'function' ? getOlliCurrentAcademyId() : '');
    renderDashboard();
    if (sameAcademy) {
      loadServerTodos({ render:true }).catch(() => {});
      loadMaterialOrders({ render:true }).catch(() => {});
    }
    refreshVisibleConsultationStatuses();
    // 통계는 서버를 직접 조회하며 학생 목록 로컬 캐시를 수정하지 않습니다.
    refreshServerStats();
    if (typeof loadRecords === 'function') Promise.resolve(loadRecords('')).catch((error) => console.warn('학생관리 백그라운드 동기화 실패:', error));
    setTimeout(bindRows, 50);
  }

  function filter(type) {
    const app = core();
    app.state.academyFilter = type || 'all';
    document.querySelectorAll('#pcAcademyDetailPanel .recordAcademyConsultGroup').forEach((group) => {
      group.style.display = app.state.academyFilter === 'all' || group.dataset.pcDivision === app.state.academyFilter ? '' : 'none';
    });
    app.renderContext();
  }

  function handleSearch(value) {
    const query = String(value || '').trim();
    document.querySelectorAll('#pcAcademyDetailPanel .recordAcademyConsultListItem').forEach((row) => {
      const name = row.querySelector('.recordAcademyListName')?.textContent || '';
      row.style.display = !query || name.includes(query) ? '' : 'none';
    });
  }

  function resolveStudent(studentRef) {
    const ref = String(studentRef || '');
    const list = students();
    if (ref.startsWith('id:')) return list.find((student) => String(student.id || '') === ref.slice(3)) || null;
    if (ref.startsWith('name:')) return list.find((student) => String(student.name || '').trim() === ref.slice(5).trim()) || null;
    return null;
  }

  function bindRows() {
    const app = core();
    if (app.state.section !== 'academy') return;
    filter(app.state.academyFilter);
    handleSearch(app.state.searchValues.academy);
  }

  function bindTodoRealtime() {
    if (serverTodoRealtimeWatcher || typeof global.OlliRealtime?.watchDomain !== 'function') return;
    serverTodoRealtimeWatcher = global.OlliRealtime.watchDomain('chat', async (context) => {
      if (!context?.isCurrent?.()) return false;
      const visible = core()?.state?.section === 'academy';
      const [tasksOk, ordersOk] = await Promise.all([
        loadServerTodos({ render: visible }),
        loadMaterialOrders({ render: visible })
      ]);
      return tasksOk || ordersOk;
    });
  }

  function start() {
    const dashboard = document.getElementById('recordAcademyDashboard');
    if (!dashboard) return;
    bindTodoRealtime();
    if (dashboard.__olliPcStudentManagementObserver) return;
    dashboard.__olliPcStudentManagementObserver = new MutationObserver(() => {
      if (core().state.section === 'academy') setTimeout(bindRows, 0);
    });
    dashboard.__olliPcStudentManagementObserver.observe(dashboard, { childList: true, subtree: true });
    if (typeof currentRecordView !== 'undefined' && currentRecordView === 'academy') {
      renderDashboard();
    }
  }

  global.OlliPcStudentManagement = { renderContext, renderDashboard, renderTodoCard, renderMaterialOrders, renderConsultationPanel, changeConsultationMonth, generateConsultationBatch, openLegacyReview, refreshVisibleConsultationStatuses, applyConsultationInspection, loadServerTodos, loadMaterialOrders, open, filter, handleSearch, resolveStudent, bindRows, start };
  global.pcOpenAcademyMaterials = openMaterials;
  global.pcToggleAcademyMaterial = toggleMaterialOrder;
  global.pcAddAcademyTodo = addTodo;
  global.pcToggleAcademyTodo = toggleTodo;
  global.pcDeleteAcademyTodo = deleteTodo;
})(window);
