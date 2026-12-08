(function initializeOlliTeamTalkMaterialOrders(global) {
  'use strict';

  if (global.OlliTeamTalkMaterialOrders?.version) return;

  const VERSION = '1.6.3';
  const ACCOUNT_SESSION_TOKEN_KEY = 'olli_account_session_token_v1';

  const state = {
    root: null,
    items: [],
    summary: { requested: 0, on_hold: 0, ordered: 0, arrived: 0 },
    selectedId: '',
    currentRole: '',
    canProcess: false,
    loading: false,
    creating: false,
    processing: false,
    sequence: 0,
    filter: 'all',
    search: '',
    realtimeWatcher: null,
    started: false,
    archiveMode: false,
    archiveYears: [],
    archiveYear: 0,
    archiveItems: [],
    archiveLoading: false,
    archiveSequence: 0
  };

  const clean = value => String(value == null ? '' : value).trim();

  const OLLI_COFFEE_THUMBS = Object.freeze([
    '/assets/olli-coffee/coffee-1.webp',
    '/assets/olli-coffee/coffee-2.webp',
    '/assets/olli-coffee/coffee-3.webp',
    '/assets/olli-coffee/coffee-4.webp',
    '/assets/olli-coffee/coffee-5.webp',
    '/assets/olli-coffee/coffee-6.webp',
    '/assets/olli-coffee/coffee-7.webp'
  ]);

  const COFFEE_ITEM_KEYWORDS = Object.freeze([
    '커피', '아메리카노', '아이스아메리카노', '아이스 아메리카노',
    '라떼', '카페라떼', '카페 라떼', '카라멜라떼', '카라멜 라떼',
    '바닐라라떼', '바닐라 라떼', '카푸치노', '모카', '마키아토',
    '에스프레소', '콜드브루', '콜드 브루', '프라푸치노',
    '쥬스', '주스', '스무디', '아이스티', '아이스 티', '밀크티', '밀크 티',
    '에이드', '당이 떨어 졌어요.', '당이 떨어졌어요.'
  ]);

  const MATERIAL_QUICK_WORDS = Object.freeze([
    'A3도화지',
    'A3용지',
    'A4용지',
    'A4도화지',
    '아크릴물감',
    '크라프트지',
    '물',
    '커피',
    '당이 떨어 졌어요.'
  ]);

  function context() {
    let academyContext = null;
    try { academyContext = global.OlliStorageCore?.AcademyContext?.getCurrent?.() || null; } catch (_) {}
    let academyId = '';
    let memberId = '';
    let sessionToken = '';
    try {
      academyId = clean(localStorage.getItem('olli_current_academy_id'));
      memberId = clean(localStorage.getItem('olli_current_member_id'));
      sessionToken = clean(localStorage.getItem(ACCOUNT_SESSION_TOKEN_KEY));
    } catch (_) {}
    return {
      academyId: clean(academyContext?.academyId || academyContext?.academy_id || academyId),
      memberId: clean(academyContext?.memberId || academyContext?.member_id || memberId),
      sessionToken
    };
  }

  async function rpc(name, params) {
    const call = typeof global.supabase === 'function'
      ? global.supabase
      : (typeof supabase === 'function' ? supabase : null);
    if (!call) throw new Error('Supabase 연결이 준비되지 않았습니다.');
    return call('POST', `rpc/${name}`, params);
  }

  function create(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function statusMeta(status) {
    const map = {
      requested: { label: '요청', className: 'requested' },
      on_hold: { label: '보류', className: 'hold' },
      ordered: { label: '주문완료', className: 'ordered' },
      arrived: { label: '도착', className: 'arrived' }
    };
    return map[clean(status)] || map.requested;
  }

  function formatDate(value) {
    const text = clean(value);
    if (!text) return '미지정';
    const date = new Date(text + (text.length === 10 ? 'T00:00:00' : ''));
    if (!Number.isFinite(date.getTime())) return text;
    return `${date.getMonth() + 1}월 ${date.getDate()}일`;
  }

  function formatDateTime(value) {
    const date = new Date(value || 0);
    if (!Number.isFinite(date.getTime())) return '';
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return `${y}.${m}.${d} ${hh}:${mm}`;
  }

  function isMaterialArchiveEligible(item, now = new Date()) {
    const neededOn = clean(item?.needed_on);
    return /^\d{4}-\d{2}-\d{2}$/.test(neededOn) && neededOn < localDateKey(now);
  }

  function currentMaterialItems() {
    return state.items.filter(item => !isMaterialArchiveEligible(item));
  }

  function localDateKey(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function mondayKey(date = new Date()) {
    const day = date.getDay();
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    monday.setDate(monday.getDate() - (day === 0 ? 6 : day - 1));
    return localDateKey(monday);
  }

  function isCoffeeQuickWord(value) {
    const name = clean(value).replace(/\s+/g, ' ');
    return name === '커피' || name === '당이 떨어 졌어요.' || name === '당이 떨어졌어요.';
  }

  async function todayTeachingTeacherCount() {
    const current = context();
    if (!current.sessionToken || !current.academyId) throw new Error('로그인 정보를 찾지 못했습니다.');

    const now = new Date();
    const weekday = now.getDay();
    if (weekday === 0) return 0;

    const today = localDateKey(now);
    const weekStart = mondayKey(now);
    const common = {
      p_session_token: current.sessionToken,
      p_academy_id: current.academyId
    };

    const [week, teacherContext, overrideContext] = await Promise.all([
      rpc('olli_schedule_week', { ...common, p_week_start: weekStart }),
      rpc('olli_schedule_class_teacher_context', common),
      rpc('olli_schedule_teacher_overrides_range', { ...common, p_start_date: today, p_end_date: today })
    ]);

    if (week?.ok === false) throw new Error(week.message || '오늘 시간표를 불러오지 못했습니다.');
    if (teacherContext?.ok === false) throw new Error(teacherContext.message || '담임 정보를 불러오지 못했습니다.');
    if (overrideContext?.ok === false) throw new Error(overrideContext.message || '당일 담당 정보를 불러오지 못했습니다.');

    const activeSlots = new Set();
    (Array.isArray(week?.enrollments) ? week.enrollments : []).forEach(item => {
      const from = clean(item?.effective_from);
      const to = clean(item?.effective_to);
      if (Number(item?.weekday) !== weekday) return;
      if (from && from > today) return;
      if (to && to < today) return;
      activeSlots.add([
        clean(item?.division),
        Number(item?.time_slot),
        clean(item?.class_group || 'A').toUpperCase()
      ].join('|'));
    });
    (Array.isArray(week?.one_time_sessions) ? week.one_time_sessions : []).forEach(item => {
      if (clean(item?.session_date) !== today || clean(item?.status) === 'cancelled') return;
      activeSlots.add([
        clean(item?.division),
        Number(item?.time_slot),
        clean(item?.class_group || 'A').toUpperCase()
      ].join('|'));
    });

    const assignments = Array.isArray(teacherContext?.assignments) ? teacherContext.assignments : [];
    const overrides = Array.isArray(overrideContext?.overrides) ? overrideContext.overrides : [];
    const teachers = new Set();

    activeSlots.forEach(slot => {
      const [division, timeText, group] = slot.split('|');
      const time = Number(timeText);
      const override = overrides.find(item =>
        clean(item?.session_date) === today
        && clean(item?.division) === division
        && Number(item?.time_slot) === time
        && clean(item?.class_group || 'A').toUpperCase() === group
      );
      const regular = assignments.find(item =>
        clean(item?.division) === division
        && Number(item?.weekday) === weekday
        && Number(item?.time_slot) === time
        && clean(item?.class_group || 'A').toUpperCase() === group
      );
      const teacherId = clean(override?.teacher_member_id || regular?.teacher_member_id);
      const teacherName = clean(override?.teacher_name || regular?.teacher_name);
      const key = teacherId || (teacherName ? `name:${teacherName}` : '');
      if (key) teachers.add(key);
    });

    return teachers.size;
  }

  async function autofillCoffeeRequest(form, selectedWord) {
    if (!form || !isCoffeeQuickWord(selectedWord)) return;
    const quantity = form.elements.quantity_text;
    const neededOn = form.elements.needed_on;
    const useContext = form.elements.use_context;

    const today = localDateKey(new Date());
    if (neededOn) neededOn.value = today;
    if (useContext) useContext.value = '초등부 유치부';

    const quantitySnapshot = quantity ? quantity.value : '';
    try {
      const count = await todayTeachingTeacherCount();
      if (quantity && quantity.value === quantitySnapshot) quantity.value = String(count);
    } catch (error) {
      console.warn('커피 요청 자동 수량 계산 실패:', error?.message || error);
      showToast('오늘 수업 선생님 수를 자동으로 불러오지 못했습니다. 수량은 직접 입력해 주세요.', 'error');
    }
  }

  function clientMutationId() {
    if (global.crypto?.randomUUID) return global.crypto.randomUUID();
    return `material-${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
  }

  function rootQuery(selector) {
    return state.root?.querySelector(selector) || null;
  }

  function shellHtml() {
    return `
      <section class="olliMatRoot" aria-label="팀톡 재료주문">
        <div class="olliMatCurrent" data-material-current>
        <div class="olliMatSummary" aria-label="재료 주문 현황">
          <button class="olliMatSummaryCard requested" type="button" data-material-filter="requested">
            <span class="olliMatSummaryIcon" aria-hidden="true">＋</span>
            <span class="olliMatSummaryLabel">요청</span>
            <strong data-material-count="requested">0</strong>
          </button>
          <button class="olliMatSummaryCard ordered" type="button" data-material-filter="ordered">
            <span class="olliMatSummaryIcon" aria-hidden="true">✓</span>
            <span class="olliMatSummaryLabel">주문완료</span>
            <strong data-material-count="ordered">0</strong>
          </button>
          <button class="olliMatSummaryCard arrived" type="button" data-material-filter="arrived">
            <span class="olliMatSummaryIcon" aria-hidden="true">□</span>
            <span class="olliMatSummaryLabel">도착</span>
            <strong data-material-count="arrived">0</strong>
          </button>
          <button class="olliMatSummaryCard archive" type="button" data-material-action="open-archive">
            <span class="olliMatSummaryIcon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M4 7.5h16v11H4z"></path><path d="M7 7.5V5h10v2.5"></path></svg>
            </span>
            <span class="olliMatSummaryLabel">지난 주문내역</span>
          </button>
        </div>

        <div class="olliMatWorkspace">
          <section class="olliMatListPane" aria-label="재료 요청 목록">
            <div class="olliMatListHead">
              <div class="olliMatPaneTitle">요청 목록</div>
              <div class="olliMatListTools">
                <label class="olliMatSearch">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"></circle><path d="m16 16 4 4"></path></svg>
                  <input type="search" data-material-search placeholder="품목명, 요청자로 검색" aria-label="재료 요청 검색">
                </label>
                <select class="olliMatFilterSelect" data-material-filter-select aria-label="재료 주문 상태 필터">
                  <option value="all">전체</option>
                  <option value="requested">요청</option>
                  <option value="on_hold">보류</option>
                  <option value="ordered">주문완료</option>
                  <option value="arrived">도착</option>
                </select>
              </div>
            </div>
            <div class="olliMatList" data-material-list></div>
          </section>

          <aside class="olliMatDetailPane" aria-label="재료 주문 상세">
            <div class="olliMatDetailHead">
              <div class="olliMatPaneTitle">상세 정보 / 처리</div>
              <span class="olliMatStatusTag requested" data-material-detail-status>요청</span>
            </div>
            <div class="olliMatDetailBody" data-material-detail></div>
          </aside>
        </div>
        </div>

        <section class="olliMatArchiveView" data-material-archive hidden aria-label="지난 주문내역">
          <header class="olliMatArchiveHeader">
            <button class="olliMatArchiveBackBtn" type="button" data-material-action="close-archive" aria-label="재료주문 목록으로 돌아가기">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"></path></svg>
            </button>
            <div class="olliMatArchiveHeaderCopy">
              <strong>지난 주문내역</strong>
              <span>필요일이 지난 재료 요청을 연도별로 정리합니다.</span>
            </div>
          </header>
          <div class="olliMatArchiveWorkspace">
            <aside class="olliMatArchiveYearsPane" aria-label="보관 연도">
              <div class="olliMatArchivePaneTitle">연도</div>
              <div class="olliMatArchiveYears" data-material-archive-years></div>
            </aside>
            <section class="olliMatArchiveRecordsPane" aria-label="보관 주문 기록">
              <div class="olliMatArchiveRecordsHead">
                <div>
                  <strong data-material-archive-title>보관 기록</strong>
                  <span data-material-archive-meta></span>
                </div>
              </div>
              <div class="olliMatArchiveRecords" data-material-archive-list></div>
            </section>
          </div>
        </section>

        <div class="olliMatToast" data-material-toast hidden></div>

        <div class="olliMatModalBackdrop" data-material-modal hidden>
          <div class="olliMatModal" role="dialog" aria-modal="true" aria-labelledby="olliMatCreateTitle">
            <div class="olliMatModalHead">
              <div>
                <div class="olliMatModalTitle" id="olliMatCreateTitle">재료 요청 등록</div>
                <div class="olliMatModalSub">필요한 재료와 필요한 날짜를 적어 주세요.</div>
              </div>
              <button class="olliMatIconBtn" type="button" data-material-action="close-create" aria-label="닫기">×</button>
            </div>
            <form class="olliMatForm" data-material-form>
              <label class="olliMatField olliMatFieldWide olliMatItemNameField">
                <span>재료명 <b>*</b></span>
                <div class="olliMatQuickInputWrap">
                  <input name="item_name" maxlength="120" required placeholder="예: 아크릴 물감 12색" autocomplete="off" data-material-item-name>
                  <div class="olliMatQuickWords" data-material-quick-words hidden>
                    <div class="olliMatQuickWordsLabel">자주 사용하는 단어</div>
                    <div class="olliMatQuickWordsGrid">
                      ${MATERIAL_QUICK_WORDS.map(word => `<button type="button" data-material-quick-word="${word}">${word}</button>`).join('')}
                    </div>
                  </div>
                </div>
              </label>
              <label class="olliMatField">
                <span>수량 <b>*</b></span>
                <input name="quantity_text" maxlength="60" required placeholder="예: 2세트">
              </label>
              <label class="olliMatField">
                <span>필요일</span>
                <input name="needed_on" type="date">
              </label>
              <label class="olliMatField olliMatFieldWide">
                <span>사용수업</span>
                <input name="use_context" maxlength="160" placeholder="예: 초등부 수요일 3시">
              </label>
              <label class="olliMatField olliMatFieldWide">
                <span>구매링크</span>
                <input name="purchase_url" type="url" maxlength="2000" placeholder="https://">
              </label>
              <label class="olliMatField olliMatFieldWide">
                <span>메모</span>
                <textarea name="memo" maxlength="1000" rows="4" placeholder="색상, 규격 등 주문할 때 참고할 내용을 적어 주세요."></textarea>
              </label>
              <div class="olliMatFormActions">
                <button class="olliMatSecondaryBtn" type="button" data-material-action="close-create">취소</button>
                <button class="olliMatPrimaryBtn" type="submit" data-material-submit>요청 등록</button>
              </div>
            </form>
          </div>
        </div>
      </section>`;
  }

  function showToast(message, tone) {
    const toast = rootQuery('[data-material-toast]');
    if (!toast) return;
    toast.textContent = clean(message);
    toast.className = `olliMatToast ${tone === 'error' ? 'error' : 'ok'}`;
    toast.hidden = !toast.textContent;
    if (toast.hidden) return;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => {
      if (toast.isConnected) toast.hidden = true;
    }, 2800);
  }

  function renderSummary() {
    global.OlliMaterialPurchaseCommon?.bindExpenseButton({createId:'olliPcTeamTalkMaterialCreate',canProcess:state.canProcess,onClick:openExpense});
    const currentItems = currentMaterialItems();
    const counts = {
      requested: currentItems.filter(item => clean(item?.status) === 'requested').length,
      ordered: currentItems.filter(item => clean(item?.status) === 'ordered').length,
      arrived: currentItems.filter(item => clean(item?.status) === 'arrived').length
    };
    ['requested', 'ordered', 'arrived'].forEach(key => {
      const node = rootQuery(`[data-material-count="${key}"]`);
      if (node) node.textContent = String(Math.max(0, Number(counts[key] || 0)));
    });
    state.root?.querySelectorAll('[data-material-filter]').forEach(button => {
      button.classList.toggle('active', button.dataset.materialFilter === state.filter);
    });
    const select = rootQuery('[data-material-filter-select]');
    if (select && select.value !== state.filter) select.value = state.filter;
  }

  function matchesFilter(item) {
    if (isMaterialArchiveEligible(item)) return false;
    if (state.filter !== 'all' && clean(item?.status) !== state.filter) return false;
    const q = state.search.toLowerCase();
    if (!q) return true;
    return [
      item?.item_name,
      item?.quantity_text,
      item?.requested_by_name,
      item?.use_context,
      item?.memo
    ].some(value => clean(value).toLowerCase().includes(q));
  }

  function filteredItems() {
    return state.items.filter(matchesFilter);
  }

  // Keep the existing status/category positions, sorting only each requested status
  // by the original request creation time (not status change or delivery time).
  function sortLatestRequestsWithinStatus(items) {
    const byStatus = new Map();
    ['requested', 'ordered', 'arrived'].forEach(status => {
      const rows = items.filter(item => clean(item?.status) === status);
      rows.sort((a, b) => {
        const aTime = Date.parse(clean(a?.created_at)) || 0;
        const bTime = Date.parse(clean(b?.created_at)) || 0;
        return bTime - aTime;
      });
      byStatus.set(status, rows);
    });
    const nextIndex = new Map();
    return items.map(item => {
      const status = clean(item?.status);
      const rows = byStatus.get(status);
      if (!rows) return item;
      const index = nextIndex.get(status) || 0;
      nextIndex.set(status, index + 1);
      return rows[index];
    });
  }

  function ensureSelection(items) {
    if (!items.length) {
      state.selectedId = '';
      return;
    }
    if (!items.some(item => clean(item?.id) === state.selectedId)) {
      state.selectedId = clean(items[0]?.id);
    }
  }

  function isCoffeeItem(itemName) {
    const name = clean(itemName).toLowerCase().replace(/\s+/g, ' ');
    return !!name && COFFEE_ITEM_KEYWORDS.some(keyword => name.includes(keyword));
  }

  function coffeeThumbIndex(value) {
    const text = String(value || '');
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0) % OLLI_COFFEE_THUMBS.length;
  }

  function materialIcon(item) {
    const wrap = create('span', 'olliMatItemIcon');
    if (isCoffeeItem(item?.item_name)) {
      const stableSeed = clean(item?.id) || [item?.created_at, item?.item_name, item?.requested_by_name].filter(Boolean).join('|');
      const image = document.createElement('img');
      image.src = OLLI_COFFEE_THUMBS[coffeeThumbIndex(stableSeed)];
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      wrap.classList.add('coffee-image');
      wrap.appendChild(image);
      return wrap;
    }

    wrap.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14v11H5z"></path><path d="M8 8V5h8v3M9 13h6"></path></svg>';
    return wrap;
  }

  function renderList() {
    const body = rootQuery('[data-material-list]');
    if (!body) return;
    const items = sortLatestRequestsWithinStatus(filteredItems());
    ensureSelection(items);
    body.replaceChildren();

    if (state.loading && !state.items.length) {
      const empty = create('div', 'olliMatEmpty');
      empty.append(create('strong', '', '재료 요청을 불러오는 중이에요.'), create('span', '', '잠시만 기다려 주세요.'));
      body.appendChild(empty);
      renderDetail();
      return;
    }

    if (!items.length) {
      const empty = create('div', 'olliMatEmpty');
      empty.append(
        create('strong', '', state.search || state.filter !== 'all' ? '조건에 맞는 요청이 없어요.' : '등록된 재료 요청이 없어요.'),
        create('span', '', state.search || state.filter !== 'all' ? '검색어나 상태 필터를 바꿔 보세요.' : '필요한 재료가 생기면 요청 등록을 눌러 주세요.')
      );
      body.appendChild(empty);
      renderDetail();
      return;
    }

    const fragment = document.createDocumentFragment();
    items.forEach(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'olliMatItemCard';
      button.dataset.materialId = clean(item?.id);
      button.classList.toggle('selected', clean(item?.id) === state.selectedId);

      const icon = materialIcon(item);
      const copy = create('span', 'olliMatItemCopy');
      copy.appendChild(create('strong', 'olliMatItemName', clean(item?.item_name) || '재료'));

      const meta = create('span', 'olliMatItemMeta');
      [
        `수량 ${clean(item?.quantity_text) || '-'}`,
        `필요일 ${formatDate(item?.needed_on)}`,
        `요청자 ${clean(item?.requested_by_name) || '-'}`
      ].forEach(text => meta.appendChild(create('span', '', text)));
      copy.appendChild(meta);

      const status = statusMeta(item?.status);
      const tag = create('span', `olliMatStatusTag ${status.className}`, status.label);
      const arrow = create('span', 'olliMatChevron', '›');
      button.append(icon, copy, tag, arrow);
      fragment.appendChild(button);
    });
    body.appendChild(fragment);
    renderDetail();
  }

  function archiveYearNumber(value) {
    const year = Math.trunc(Number(value || 0));
    return year >= 2000 && year <= 2100 ? year : 0;
  }

  function renderArchiveVisibility() {
    const current = rootQuery('[data-material-current]');
    const archive = rootQuery('[data-material-archive]');
    if (current) current.hidden = state.archiveMode;
    if (archive) archive.hidden = !state.archiveMode;
  }

  function renderArchiveYears() {
    const host = rootQuery('[data-material-archive-years]');
    if (!host) return;
    host.replaceChildren();
    const years = Array.isArray(state.archiveYears) ? state.archiveYears : [];
    if (!years.length) {
      const empty = create('div', 'olliMatArchiveYearsEmpty', '보관된 기록이 없습니다.');
      host.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    years.forEach(entry => {
      const year = archiveYearNumber(entry?.year);
      if (!year) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'olliMatArchiveYearCard';
      button.dataset.materialArchiveYear = String(year);
      button.classList.toggle('active', year === state.archiveYear);
      button.innerHTML = '<span class="olliMatArchiveFolderIcon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3.5 7h6l1.8 2H20v9.5H3.5z"></path><path d="M3.5 7V5.5h5.2L10 7"></path></svg></span>';
      const copy = create('span', 'olliMatArchiveYearCopy');
      copy.append(create('strong', '', year + '년'), create('small', '', Math.max(0, Number(entry?.count || 0)) + '건'));
      button.appendChild(copy);
      fragment.appendChild(button);
    });
    host.appendChild(fragment);
  }

  function renderArchiveList() {
    const host = rootQuery('[data-material-archive-list]');
    const title = rootQuery('[data-material-archive-title]');
    const meta = rootQuery('[data-material-archive-meta]');
    if (!host || !title || !meta) return;
    host.replaceChildren();

    if (state.archiveLoading) {
      title.textContent = state.archiveYear ? state.archiveYear + '년' : '보관 기록';
      meta.textContent = '';
      const empty = create('div', 'olliMatArchiveEmpty');
      empty.append(create('strong', '', '보관함을 불러오는 중이에요.'), create('span', '', '기록을 정리하고 있습니다.'));
      host.appendChild(empty);
      return;
    }

    if (!state.archiveYears.length) {
      title.textContent = '보관 기록';
      meta.textContent = '';
      const empty = create('div', 'olliMatArchiveEmpty');
      empty.append(
        create('strong', '', '아직 보관된 주문이 없어요.'),
        create('span', '', '필요일이 지난 요청은 자동으로 이곳에 정리됩니다.')
      );
      host.appendChild(empty);
      return;
    }

    if (!state.archiveYear) {
      title.textContent = '보관 기록';
      meta.textContent = '왼쪽에서 연도를 선택해 주세요.';
      return;
    }

    const items = Array.isArray(state.archiveItems) ? state.archiveItems : [];
    title.textContent = state.archiveYear + '년';
    meta.textContent = items.length + '건';

    if (!items.length) {
      const empty = create('div', 'olliMatArchiveEmpty');
      empty.append(create('strong', '', '이 연도에는 보관된 주문이 없어요.'), create('span', '', '다른 연도 폴더를 선택해 주세요.'));
      host.appendChild(empty);
      return;
    }

    const byMonth = new Map();
    items.forEach(item => {
      const archiveDate = clean(item?.archive_date || item?.needed_on);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(archiveDate)) return;
      const month = Number(archiveDate.slice(5, 7));
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month).push(item);
    });

    Array.from(byMonth.keys()).sort((a, b) => b - a).forEach(month => {
      const section = create('section', 'olliMatArchiveMonth');
      const head = create('div', 'olliMatArchiveMonthHead');
      head.append(create('strong', '', month + '월'), create('span', '', byMonth.get(month).length + '건'));
      section.appendChild(head);

      const grid = create('div', 'olliMatArchiveMonthGrid');
      byMonth.get(month).forEach(item => {
        const card = create('article', 'olliMatArchiveOrderCard');
        const top = create('div', 'olliMatArchiveOrderTop');
        const copy = create('div', 'olliMatArchiveOrderCopy');
        copy.append(
          create('strong', '', clean(item?.item_name) || '재료'),
          create('span', '', [
            '수량 ' + (item.direct_expense&&item.purchase_quantity!=null?item.purchase_quantity+'개':clean(item?.quantity_text)||'-'),
            ...(item.direct_expense?['지출일 '+formatDate(item.archive_date)]:[
              '필요일 ' + formatDate(item?.needed_on),
              ...(item?.ordered_at ? ['주문 ' + formatDate(item.ordered_at)] : []),
              ...(item?.arrived_at ? ['도착 ' + formatDate(item.arrived_at)] : [])
            ])
          ].join(' · '))
        );
        const meta = statusMeta(item?.status);
        top.append(materialIcon(item), copy, create('span', `olliMatStatusTag ${meta.className}`, item.direct_expense?'직접 지출':meta.label));
        card.appendChild(top);

        const detail = create('div', 'olliMatArchiveOrderDetail');
        [
          ['요청자', clean(item?.requested_by_name) || '-'],
          ['상태', item.direct_expense?'직접 지출':statusMeta(item?.status).label],
          ['사용수업', clean(item?.use_context) || '미지정'],
          ['필요일', item?.needed_on ? formatDate(item.needed_on) : '미지정']
        ].forEach(([label, value]) => {
          const row = create('div', 'olliMatArchiveOrderRow');
          row.append(create('span', '', label), create('strong', '', value));
          detail.appendChild(row);
        });

        if (clean(item?.memo)) {
          const memo = create('div', 'olliMatArchiveOrderMemo');
          memo.append(create('span', '', '메모'), create('p', '', clean(item.memo)));
          detail.appendChild(memo);
        }

        if (clean(item?.purchase_url)) {
          const link = document.createElement('a');
          link.href = item.purchase_url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.className = 'olliMatArchiveOrderLink';
          link.textContent = '구매링크 열기 ↗';
          detail.appendChild(link);
        }
        const purchase = purchaseEditor(item, true);
        if (purchase) detail.appendChild(purchase);
        card.appendChild(detail);
        grid.appendChild(card);
      });
      section.appendChild(grid);
      host.appendChild(section);
    });
  }

  function renderArchive() {
    renderArchiveVisibility();
    renderArchiveYears();
    renderArchiveList();
  }

  async function loadArchive(year = 0, options = {}) {
    const sequence = ++state.archiveSequence;
    const current = context();
    const selectedYear = archiveYearNumber(year);
    if (!current.sessionToken || !current.academyId) return false;

    if (options.showLoading !== false) {
      state.archiveLoading = true;
      renderArchive();
    }

    try {
      const payload = await rpc('olli_team_material_requests_archive', {
        p_session_token: current.sessionToken,
        p_academy_id: current.academyId,
        p_year: selectedYear || null
      });
      if (sequence !== state.archiveSequence) return true;
      if (!payload?.ok) throw new Error(payload?.message || '재료주문 보관함을 불러오지 못했습니다.');
      state.canProcess = payload.can_process === true;
      state.archiveYears = Array.isArray(payload.years) ? payload.years : [];
      state.archiveYear = selectedYear;
      state.archiveItems = selectedYear && Array.isArray(payload.items) ? payload.items : [];
      return true;
    } catch (error) {
      if (sequence !== state.archiveSequence) return true;
      console.warn('재료주문 보관함 조회 실패:', error?.message || error);
      showToast(error?.message || '재료주문 보관함을 불러오지 못했습니다.', 'error');
      return false;
    } finally {
      if (sequence === state.archiveSequence) {
        state.archiveLoading = false;
        renderArchive();
      }
    }
  }

  async function openArchive() {
    state.archiveMode = true;
    state.selectedId = '';
    renderArchive();
    const loaded = await loadArchive(0);
    if (!loaded) return false;
    const preferredYear = state.archiveYears
      .map(entry => archiveYearNumber(entry?.year))
      .find(Boolean) || 0;
    if (preferredYear) await loadArchive(preferredYear);
    return true;
  }

  function closeArchive() {
    state.archiveMode = false;
    state.archiveYear = 0;
    state.archiveItems = [];
    renderArchiveVisibility();
    renderSummary();
    renderList();
  }

  async function selectArchiveYear(year) {
    const selectedYear = archiveYearNumber(year);
    if (!selectedYear || selectedYear === state.archiveYear) return false;
    return loadArchive(selectedYear);
  }

  function detailRow(label, valueNode) {
    const row = create('div', 'olliMatDetailRow');
    row.appendChild(create('dt', '', label));
    const dd = create('dd');
    if (valueNode instanceof Node) dd.appendChild(valueNode);
    else dd.textContent = clean(valueNode) || '-';
    row.appendChild(dd);
    return row;
  }

  function selectedItem() {
    return state.items.find(item => clean(item?.id) === state.selectedId) || null;
  }

  function actionButton(label, nextStatus, className) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.dataset.materialSetStatus = nextStatus;
    button.textContent = label;
    button.disabled = state.processing;
    return button;
  }

  function deleteButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'olliMatDeleteBtn';
    button.dataset.materialDelete = '1';
    button.textContent = '삭제';
    button.disabled = state.processing;
    return button;
  }

  function openExpense() {
    if(!state.canProcess||state.processing||!state.root?.isConnected)return;
    const current=context(),root=state.root;
    global.OlliMaterialPurchaseCommon?.openExpense({
      academyId:current.academyId,
      onSave:async values=>{
        const active=context();
        if(!state.canProcess||state.processing||state.root!==root||!root.isConnected||!active.sessionToken||active.academyId!==current.academyId||active.sessionToken!==current.sessionToken)throw Error('현재 학원과 로그인 정보를 확인해 주세요.');
        state.processing=true;
        try{
          const payload=await rpc('olli_team_material_expense_register',{
            p_session_token:active.sessionToken,p_academy_id:active.academyId,p_item_name:values.name,p_expense_date:values.date,p_purchase_quantity:values.quantity,p_purchase_total_amount:values.amount,p_memo:values.memo,p_client_mutation_id:values.mutationId
          });
          if(!payload?.ok)throw Error(payload?.message||'지출 저장 실패');
          return payload;
        }finally{state.processing=false;}
      },
      onSaved:async (_result,date)=>{
        const active=context();if(active.academyId!==current.academyId||active.sessionToken!==current.sessionToken||!state.root?.isConnected)return;
        await refresh({showLoading:false});
        if(state.root!==root||!root.isConnected||context().academyId!==current.academyId||context().sessionToken!==current.sessionToken)return;
        state.archiveMode=true;
        state.selectedId='';
        renderArchive();
        const loaded=await loadArchive(Number(date.slice(0,4)));
        showToast(loaded?'지출을 저장했습니다.':'지출은 저장되었습니다. 지난 주문내역을 새로고침해 주세요.','ok');
      }
    });
  }

  function purchaseEditor(item, archived = false) {
    const current = context();
    return global.OlliMaterialPurchaseCommon?.createEditor({
      item, academyId: current.academyId, canProcess: state.canProcess,
      onSave: async ({quantity,amount,revision,discardDraft}) => {
        if (state.processing) throw new Error('다른 주문 작업이 진행 중입니다.');
        const active = context();
        if (!active.sessionToken || !active.academyId || active.academyId !== current.academyId || active.sessionToken !== current.sessionToken) throw new Error('학원이 변경되었습니다. 다시 열어 주세요.');
        state.processing = true;
        let saved;
        try {
          const payload = await rpc('olli_team_material_request_save_purchase', {
            p_session_token: active.sessionToken, p_academy_id: active.academyId,
            p_request_id: item.id, p_expected_revision: revision,
            p_purchase_quantity: quantity, p_purchase_total_amount: amount
          });
          if (!payload?.ok) throw new Error(payload?.message || '구매 내역 저장 실패');
          saved=payload;
          Object.assign(item,{purchase_quantity:payload.purchase_quantity,purchase_total_amount:payload.purchase_total_amount,revision:payload.revision});
          discardDraft();
        } finally { state.processing = false; }
        if (context().academyId !== active.academyId || context().sessionToken !== active.sessionToken) return saved;
        const refreshed = archived ? await loadArchive(state.archiveYear, { showLoading: false }) : await refresh({ showLoading: false });
        showToast(refreshed === false ? '구매 내역은 저장했습니다. 목록을 새로고침해 주세요.' : '구매 내역을 저장했습니다.', 'ok');
        return saved;
      }
    }) || null;
  }

  function renderDetail() {
    const body = rootQuery('[data-material-detail]');
    const statusNode = rootQuery('[data-material-detail-status]');
    if (!body || !statusNode) return;

    const item = selectedItem();
    if (!item) {
      statusNode.hidden = true;
      body.replaceChildren();
      const empty = create('div', 'olliMatDetailEmpty');
      empty.append(create('strong', '', '요청을 선택해 주세요.'), create('span', '', '왼쪽 목록에서 재료 요청을 선택하면 상세 내용이 표시됩니다.'));
      body.appendChild(empty);
      return;
    }

    const meta = statusMeta(item.status);
    statusNode.hidden = false;
    statusNode.className = `olliMatStatusTag ${meta.className}`;
    statusNode.textContent = meta.label;
    body.replaceChildren();

    const hero = create('div', 'olliMatDetailHero');
    hero.append(materialIcon(item), create('div', 'olliMatDetailHeroCopy'));
    const heroCopy = hero.lastElementChild;
    heroCopy.append(
      create('strong', '', clean(item.item_name) || '재료'),
      create('span', '', `${clean(item.quantity_text) || '-'} · ${clean(item.requested_by_name) || '요청자 미확인'}`)
    );
    body.appendChild(hero);

    const dl = create('dl', 'olliMatDetailGrid');
    dl.append(
      detailRow('품목명', item.item_name),
      detailRow('수량', item.quantity_text),
      detailRow('필요일', item.needed_on ? formatDate(item.needed_on) : '미지정'),
      detailRow('사용수업', item.use_context || '미지정'),
      detailRow('요청자', item.requested_by_name || '-')
    );

    if (item.purchase_url) {
      const link = document.createElement('a');
      link.href = item.purchase_url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'olliMatPurchaseLink';
      link.textContent = '구매링크 열기 ↗';
      dl.appendChild(detailRow('구매링크', link));
    } else {
      dl.appendChild(detailRow('구매링크', '없음'));
    }
    body.appendChild(dl);
    const purchase = purchaseEditor(item);
    if (purchase) body.appendChild(purchase);

    const memo = create('section', 'olliMatMemo');
    memo.append(
      create('div', 'olliMatMemoLabel', '메모'),
      create('div', 'olliMatMemoText', clean(item.memo) || '등록된 메모가 없습니다.')
    );
    body.appendChild(memo);

    if (item.status === 'on_hold' && clean(item.hold_reason)) {
      const hold = create('section', 'olliMatHoldReason');
      hold.append(create('strong', '', '보류 사유'), create('span', '', item.hold_reason));
      body.appendChild(hold);
    }

    const audit = create('div', 'olliMatAudit');
    const statusBy = clean(item.status_changed_by_name);
    const changedAt = formatDateTime(item.status_changed_at);
    if (statusBy || changedAt) audit.textContent = [statusBy, changedAt].filter(Boolean).join(' · ');
    body.appendChild(audit);

    const actions = create('div', 'olliMatActions');
    if (!state.canProcess) {
      actions.appendChild(create('div', 'olliMatReadOnlyNote', '주문 상태는 원장 또는 관리자가 변경합니다.'));
    } else if (item.status === 'requested') {
      actions.append(
        deleteButton(),
        actionButton('보류', 'on_hold', 'olliMatSecondaryBtn'),
        actionButton('주문완료', 'ordered', 'olliMatDarkBtn')
      );
    } else if (item.status === 'on_hold') {
      actions.append(
        deleteButton(),
        actionButton('요청으로', 'requested', 'olliMatSecondaryBtn'),
        actionButton('주문완료', 'ordered', 'olliMatDarkBtn')
      );
    } else if (item.status === 'ordered') {
      actions.appendChild(actionButton('도착처리', 'arrived', 'olliMatPrimaryBtn'));
    } else if (item.status === 'arrived') {
      const archiveButton = create('button', 'olliMatDoneNote', state.processing ? '보관 중...' : '지난 주문 내역으로 이동');
      archiveButton.type = 'button';
      archiveButton.dataset.materialAction = 'archive-item';
      archiveButton.disabled = state.processing;
      actions.appendChild(archiveButton);
    }
    body.appendChild(actions);
  }

  function setFilter(filter) {
    if (!['all', 'requested', 'on_hold', 'ordered', 'arrived'].includes(filter)) filter = 'all';
    state.filter = filter;
    renderSummary();
    renderList();
  }

  function setSearch(value) {
    state.search = clean(value);
    renderList();
  }

  function renderPayload(payload) {
    state.items = Array.isArray(payload?.items) ? payload.items : [];
    state.summary = {
      requested: Number(payload?.summary?.requested || 0),
      on_hold: Number(payload?.summary?.on_hold || 0),
      ordered: Number(payload?.summary?.ordered || 0),
      arrived: Number(payload?.summary?.arrived || 0)
    };
    state.currentRole = clean(payload?.current_role);
    state.canProcess = payload?.can_process === true;
    if (state.selectedId && !state.items.some(item => clean(item?.id) === state.selectedId)) state.selectedId = '';
    renderSummary();
    renderList();
  }

  async function refresh(options = {}) {
    const sequence = ++state.sequence;
    const current = context();
    if (!state.root?.isConnected) return true;
    if (!current.sessionToken || !current.academyId) {
      state.items = [];
      state.summary = { requested: 0, on_hold: 0, ordered: 0, arrived: 0 };
      renderSummary();
      renderList();
      showToast('팀톡을 사용하려면 계정 로그인이 필요합니다.', 'error');
      return true;
    }

    if (options.showLoading !== false) {
      state.loading = true;
      renderList();
    }

    try {
      const payload = await rpc('olli_team_material_requests_list', {
        p_session_token: current.sessionToken,
        p_academy_id: current.academyId,
        p_limit: 300
      });
      if (sequence !== state.sequence) return true;
      if (!payload?.ok) throw new Error(payload?.message || '재료 요청을 불러오지 못했습니다.');
      renderPayload(payload);
      return true;
    } catch (error) {
      if (sequence !== state.sequence) return true;
      console.warn('팀톡 재료주문 조회 실패:', error?.message || error);
      showToast(error?.message || '재료 요청을 불러오지 못했습니다.', 'error');
      return false;
    } finally {
      if (sequence === state.sequence) {
        state.loading = false;
        renderList();
      }
    }
  }

  function openCreate() {
    const modal = rootQuery('[data-material-modal]');
    const form = rootQuery('[data-material-form]');
    if (!modal || !form) return;
    form.reset();
    modal.hidden = false;
    requestAnimationFrame(() => form.elements.item_name?.focus());
  }

  function setQuickWordsVisible(visible) {
    const panel = rootQuery('[data-material-quick-words]');
    if (panel) panel.hidden = !visible;
  }

  function closeCreate() {
    const modal = rootQuery('[data-material-modal]');
    setQuickWordsVisible(false);
    if (modal) modal.hidden = true;
  }

  async function submitCreate(event) {
    event.preventDefault();
    if (state.creating) return;
    const form = event.currentTarget;
    const submit = rootQuery('[data-material-submit]');
    const current = context();
    if (!current.sessionToken || !current.academyId) {
      showToast('팀톡을 사용하려면 계정 로그인이 필요합니다.', 'error');
      return;
    }

    const data = new FormData(form);
    const itemName = clean(data.get('item_name'));
    const quantityText = clean(data.get('quantity_text'));
    if (!itemName || !quantityText) {
      showToast('재료명과 수량을 입력해 주세요.', 'error');
      return;
    }

    state.creating = true;
    if (submit) {
      submit.disabled = true;
      submit.textContent = '등록 중...';
    }

    try {
      const payload = await rpc('olli_team_material_request_create', {
        p_session_token: current.sessionToken,
        p_academy_id: current.academyId,
        p_item_name: itemName,
        p_quantity_text: quantityText,
        p_needed_on: clean(data.get('needed_on')) || null,
        p_use_context: clean(data.get('use_context')) || null,
        p_purchase_url: clean(data.get('purchase_url')) || null,
        p_memo: clean(data.get('memo')) || null,
        p_client_mutation_id: clientMutationId()
      });
      if (!payload?.ok) throw new Error(payload?.message || '재료 요청을 등록하지 못했습니다.');
      state.selectedId = clean(payload.request_id);
      closeCreate();
      await refresh({ showLoading: false });
      showToast('재료 요청을 등록했습니다.', 'ok');
    } catch (error) {
      showToast(error?.message || '재료 요청을 등록하지 못했습니다.', 'error');
    } finally {
      state.creating = false;
      if (submit) {
        submit.disabled = false;
        submit.textContent = '요청 등록';
      }
    }
  }

  async function setStatus(nextStatus) {
    if (state.processing || !state.canProcess) return;
    const item = selectedItem();
    if (!item) return;
    const current = context();
    if (!current.sessionToken || !current.academyId) return;

    const holdReason = null;

    state.processing = true;
    renderDetail();
    try {
      const payload = await rpc('olli_team_material_request_set_status', {
        p_session_token: current.sessionToken,
        p_academy_id: current.academyId,
        p_request_id: item.id,
        p_status: nextStatus,
        p_expected_revision: Number(item.revision || 0),
        p_hold_reason: holdReason
      });
      if (!payload?.ok) throw new Error(payload?.message || '주문 상태를 변경하지 못했습니다.');
      await refresh({ showLoading: false });
      showToast(`${statusMeta(nextStatus).label} 상태로 변경했습니다.`, 'ok');
    } catch (error) {
      await refresh({ showLoading: false });
      showToast(error?.message || '주문 상태를 변경하지 못했습니다.', 'error');
    } finally {
      state.processing = false;
      renderDetail();
    }
  }

  async function archiveRequest() {
    if (state.processing || !state.canProcess) return;
    const item = selectedItem();
    if (!item || item.status !== 'arrived') return;
    const current = context();
    if (!current.sessionToken || !current.academyId) return;

    state.processing = true;
    renderDetail();
    try {
      const payload = await rpc('olli_team_material_request_archive', {
        p_session_token: current.sessionToken,
        p_academy_id: current.academyId,
        p_request_id: item.id,
        p_expected_revision: Number(item.revision || 0)
      });
      if (!payload?.ok) throw new Error(payload?.message || '주문내역 보관에 실패했습니다.');
      // 서버에 보관이 확정된 뒤에만 화면에서 카드를 제거합니다.
      state.items = state.items.filter(entry => clean(entry?.id) !== clean(item.id));
      state.summary.arrived = Math.max(0, Number(state.summary.arrived || 0) - 1);
      state.selectedId = '';
      renderSummary();
      renderList();
      await refresh({ showLoading: false });
      showToast('지난 주문내역에 보관했습니다.', 'ok');
    } catch (error) {
      await refresh({ showLoading: false });
      showToast(error?.message || '주문내역 보관에 실패했습니다.', 'error');
    } finally {
      state.processing = false;
      renderDetail();
    }
  }

  async function deleteRequest() {
    if (state.processing || !state.canProcess) return;
    const item = selectedItem();
    if (!item) return;
    if (!global.confirm(`${clean(item.item_name) || '이 요청'}을 삭제할까요?\n삭제한 요청은 주문 목록에서 사라집니다.`)) return;

    const current = context();
    if (!current.sessionToken || !current.academyId) return;

    state.processing = true;
    renderDetail();
    try {
      const payload = await rpc('olli_team_material_request_delete', {
        p_session_token: current.sessionToken,
        p_academy_id: current.academyId,
        p_request_id: item.id,
        p_expected_revision: Number(item.revision || 0)
      });
      if (!payload?.ok) throw new Error(payload?.message || '재료 요청을 삭제하지 못했습니다.');
      state.selectedId = '';
      await refresh({ showLoading: false });
      showToast('재료 요청을 삭제했습니다.', 'ok');
    } catch (error) {
      await refresh({ showLoading: false });
      showToast(error?.message || '재료 요청을 삭제하지 못했습니다.', 'error');
    } finally {
      state.processing = false;
      renderDetail();
    }
  }

  function bindEvents() {
    if (!state.root || state.root.dataset.olliMaterialBound) return;
    state.root.dataset.olliMaterialBound = '1';

    state.root.addEventListener('click', event => {
      const action = event.target.closest('[data-material-action]')?.dataset.materialAction;
      if (action === 'open-create') {
        openCreate();
        return;
      }
      if (action === 'close-create') {
        closeCreate();
        return;
      }
      if (action === 'open-archive') {
        openArchive().catch(() => {});
        return;
      }
      if (action === 'archive-item') {
        archiveRequest().catch(() => {});
        return;
      }
      if (action === 'close-archive') {
        closeArchive();
        return;
      }

      const archiveYear = event.target.closest('[data-material-archive-year]');
      if (archiveYear) {
        selectArchiveYear(archiveYear.dataset.materialArchiveYear).catch(() => {});
        return;
      }

      const quickWord = event.target.closest('[data-material-quick-word]');
      if (quickWord) {
        const input = rootQuery('[data-material-item-name]');
        const selectedWord = clean(quickWord.dataset.materialQuickWord);
        if (input) {
          input.value = selectedWord;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
        }
        setQuickWordsVisible(false);
        const form = rootQuery('[data-material-form]');
        if (form && isCoffeeQuickWord(selectedWord)) autofillCoffeeRequest(form, selectedWord);
        return;
      }

      if (event.target.closest('[data-material-item-name]')) {
        setQuickWordsVisible(true);
        return;
      }

      if (!event.target.closest('.olliMatItemNameField')) setQuickWordsVisible(false);

      const filterButton = event.target.closest('[data-material-filter]');
      if (filterButton) {
        const next = clean(filterButton.dataset.materialFilter);
        setFilter(state.filter === next ? 'all' : next);
        return;
      }

      const itemButton = event.target.closest('[data-material-id]');
      if (itemButton) {
        state.selectedId = clean(itemButton.dataset.materialId);
        renderList();
        return;
      }

      const deleteRequestButton = event.target.closest('[data-material-delete]');
      if (deleteRequestButton) {
        deleteRequest();
        return;
      }

      const statusButton = event.target.closest('[data-material-set-status]');
      if (statusButton) setStatus(clean(statusButton.dataset.materialSetStatus));
    });

    state.root.addEventListener('input', event => {
      if (event.target.matches('[data-material-search]')) setSearch(event.target.value);
    });

    state.root.addEventListener('focusin', event => {
      if (event.target.matches('[data-material-item-name]')) setQuickWordsVisible(true);
    });

    state.root.addEventListener('change', event => {
      if (event.target.matches('[data-material-filter-select]')) setFilter(event.target.value);
    });

    const form = rootQuery('[data-material-form]');
    form?.addEventListener('submit', submitCreate);

    const modal = rootQuery('[data-material-modal]');
    modal?.addEventListener('click', event => {
      if (event.target === modal) closeCreate();
    });

    state.root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !rootQuery('[data-material-modal]')?.hidden) closeCreate();
    });
  }

  function bindRealtime() {
    if (state.realtimeWatcher || !global.OlliRealtime?.watchDomain) return;
    try {
      state.realtimeWatcher = global.OlliRealtime.watchDomain('chat', async () => {
        if (!state.root?.isConnected) return true;
        const refreshed = await refresh({ showLoading: false });
        if (state.archiveMode) {
          await loadArchive(state.archiveYear, { showLoading: false });
        }
        return refreshed;
      });
      global.OlliRealtime.ensureConnected?.({ reason: 'team_material_orders_start' }).catch(() => {});
    } catch (error) {
      console.warn('팀톡 재료주문 Realtime 연결 실패:', error?.message || error);
    }
  }

  async function mount(target, options = {}) {
    const root = typeof target === 'string' ? document.querySelector(target) : target;
    if (!(root instanceof Element)) return false;

    if (state.root && state.root !== root) {
      state.root.removeAttribute('data-olli-material-mounted');
    }
    state.root = root;
    state.root.setAttribute('data-olli-material-mounted', '1');
    state.root.innerHTML = shellHtml();
    bindEvents();
    bindRealtime();

    state.archiveMode = false;
    state.archiveYears = [];
    state.archiveYear = 0;
    state.archiveItems = [];
    state.archiveLoading = false;
    state.archiveSequence = 0;
    renderArchiveVisibility();

    if (options.filter) state.filter = clean(options.filter);
    renderSummary();
    renderList();
    await refresh({ showLoading: true });
    return true;
  }

  async function activate() {
    if (!state.root?.isConnected) {
      const auto = document.querySelector('[data-olli-team-material-orders]');
      if (auto) await mount(auto);
      return !!auto;
    }
    await refresh({ showLoading: false });
    return true;
  }

  function destroy() {
    state.realtimeWatcher?.dispose?.();
    state.realtimeWatcher = null;
    if (state.root) {
      state.root.replaceChildren();
      state.root.removeAttribute('data-olli-material-mounted');
    }
    state.root = null;
    state.items = [];
    state.selectedId = '';
    state.archiveMode = false;
    state.archiveYears = [];
    state.archiveYear = 0;
    state.archiveItems = [];
    state.archiveLoading = false;
    state.archiveSequence = 0;
  }

  function start() {
    if (state.started) return;
    state.started = true;
    const auto = document.querySelector('[data-olli-team-material-orders]');
    if (auto) mount(auto).catch(error => console.warn('팀톡 재료주문 시작 실패:', error));
    global.addEventListener('storage', event => {
      if (!event || [ACCOUNT_SESSION_TOKEN_KEY, 'olli_current_academy_id'].includes(event.key)) {
        if (state.root?.isConnected) refresh({ showLoading: false });
      }
    });
  }

  global.OlliTeamTalkMaterialOrders = Object.freeze({
    version: VERSION,
    mount,
    activate,
    refresh,
    openCreate,
    destroy
  });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})(window);
