
/* 2026-06-27: 1분 피드백 초등부 사용 + 전송 전 등록 학생 검증 + 동명이인 선택 연결 */
(function(){
  function getKcfAllActiveStudents(){
    try {
      var list = (typeof getAllStudents === 'function') ? getAllStudents() : [];
      return (Array.isArray(list) ? list : []).filter(function(student){
        if (!student || !String(student.name || '').trim()) return false;
        var status = (typeof getStudentStatus === 'function') ? getStudentStatus(student) : String(student.status || 'active');
        return status !== 'withdrawn' && status !== 'inactive';
      });
    } catch (err) {
      console.warn('1분 피드백 학생 목록 확인 실패:', err);
      return [];
    }
  }

  function normalizeKcfStudentType(student){
    return (student && String(student.type || student.division || '').trim() === 'kinder') ? 'kinder' : 'elementary';
  }

  function getKcfStudentGradeLabel(student){
    var type = normalizeKcfStudentType(student);
    if (type === 'kinder') {
      var age = String(student.age || student.studentAge || student.birthAge || '').replace(/[^0-9]/g, '');
      return age ? age + '세' : '유치부';
    }
    var grade = String(student.grade || '').replace(/[^0-9]/g, '');
    return grade ? grade + '학년' : '초등부';
  }

  function getKcfStudentDivisionLabel(student){
    return normalizeKcfStudentType(student) === 'kinder' ? '유치부' : '초등부';
  }

  function getKcfStudentPickerName(student){
    var prefix = getKcfStudentGradeLabel(student);
    var name = String(student && student.name || '').trim() || '이름 없음';
    return prefix ? prefix + ' ' + name : name;
  }

  function getKcfStudentPromptType(student, feedbackType){
    if (String(feedbackType || 'class') === 'fail') return 'fail';
    return 'class';
  }

  function getKcfStudentFeedbackLabel(student, feedbackType){
    var division = getKcfStudentDivisionLabel(student);
    if (String(feedbackType || 'class') === 'fail') return division + ' 성장 피드백';
    return division + ' 1분 피드백';
  }

  function findKcfStudentsByName(studentName){
    var name = String(studentName || '').trim();
    if (!name) return [];
    return getKcfAllActiveStudents().filter(function(student){
      return String(student.name || '').trim() === name;
    });
  }

  function resolveKcfInlineFeedbackTarget(text){
    var raw = String(text || '').trim();
    if (!raw) return { matched:false, ambiguous:false, student:null, body:'', name:'' };

    var names = [];
    getKcfAllActiveStudents().forEach(function(student){
      var name = String(student && student.name || '').trim();
      if (name && names.indexOf(name) === -1) names.push(name);
    });
    names.sort(function(a, b){ return b.length - a.length; });

    var matchedName = '';
    for (var i = 0; i < names.length; i += 1) {
      var name = names[i];
      if (raw === name) {
        matchedName = name;
        break;
      }
      if (raw.indexOf(name) !== 0) continue;
      var next = raw.charAt(name.length);
      if (!next || /\s/.test(next) || /[,:;.!?()\-–—\/]/.test(next)) {
        matchedName = name;
        break;
      }
    }

    if (!matchedName) return { matched:false, ambiguous:false, student:null, body:raw, name:'' };

    var body = raw.slice(matchedName.length).trim();
    body = body.replace(/^[,:;.!?()\-–—\/]+/, '').trim();
    var candidates = findKcfStudentsByName(matchedName);
    return {
      matched:true,
      ambiguous:candidates.length > 1,
      student:candidates.length === 1 ? candidates[0] : null,
      body:body,
      name:matchedName,
      candidates:candidates
    };
  }

  // A first-line name that is not in the academy roster should never be
  // reported as an unrecognized Team Chat command.
  function getKcfUnregisteredInlineStudentName(text){
    var lines = String(text || '').trim().split(/\r?\n/);
    if (lines.length < 2) return '';
    var name = String(lines[0] || '').trim().replace(/\s*학생$/, '').trim();
    if (!/^[가-힣]{2,6}$/.test(name)) return '';
    if (/^(?:오늘|어제|내일|수업|기록|활동|관찰|내용|학생|아이|재료|처음|마지막)$/.test(name)) return '';
    return name;
  }

  function getKcfSelectedStudent(){
    var selectedId = '';
    try {
      var autoSelection = window.KcfAutoMode && typeof window.KcfAutoMode.getSelection === 'function'
        ? window.KcfAutoMode.getSelection()
        : null;
      if (autoSelection && autoSelection.trialSessionId) {
        return {
          id:'', name:String(autoSelection.studentName || '').trim(),
          type:autoSelection.studentDivision === 'kinder' ? 'kinder' : 'elementary',
          __olliTrialSessionId:String(autoSelection.trialSessionId)
        };
      }
      if (autoSelection && autoSelection.studentId) selectedId = String(autoSelection.studentId || '').trim();
    } catch (err) {}
    if (!selectedId) {
      try {
        var manualSelection = typeof window.getKinderChatFeedbackManualSelection === 'function'
          ? window.getKinderChatFeedbackManualSelection()
          : null;
        if (manualSelection && manualSelection.studentId) selectedId = String(manualSelection.studentId || '').trim();
      } catch (err) {}
    }
    if (!selectedId) selectedId = String(window.__kcfSelectedStudentId || '').trim();
    if (!selectedId || typeof findStudentById !== 'function') return null;
    return findStudentById(selectedId) || null;
  }

  function setKcfSelectedStudent(student){
    var id = String(student && student.id || '').trim();
    var name = String(student && student.name || '').trim();
    var division = normalizeKcfStudentType(student);
    window.__kcfSelectedStudentId = id;
    window.__kcfSelectedStudentName = name;
    window.__kcfSelectedStudentDivision = division;
    if (typeof window.setKinderChatFeedbackManualSelection === 'function') {
      try { window.setKinderChatFeedbackManualSelection(student); } catch (err) {}
    }
  }

  function clearKcfSelectedStudent(){
    window.__kcfSelectedStudentId = '';
    window.__kcfSelectedStudentName = '';
    window.__kcfSelectedStudentDivision = '';
    if (typeof window.clearKinderChatFeedbackManualSelection === 'function') {
      try { window.clearKinderChatFeedbackManualSelection(); } catch (err) {}
    }
  }

  window.getKinderChatFeedbackSaveStudentCandidates = function(studentName, studentDivision){
    var name = String(studentName || '').trim();
    if (!name) return [];
    var all = findKcfStudentsByName(name);
    var division = String(studentDivision || '').trim();
    if (!division) return all;
    var byDivision = all.filter(function(student){ return normalizeKcfStudentType(student) === division; });
    return byDivision.length ? byDivision : all;
  };

  window.getKinderChatFeedbackStudentMetaLine = function(student){
    student = student || {};
    var type = normalizeKcfStudentType(student);
    var parts = [];
    if (type === 'elementary') {
      var school = String(student.school || '').trim();
      var grade = String(student.grade || '').replace(/[^0-9]/g, '');
      var classNo = String(student.className || student.class_no || '').replace(/[^0-9]/g, '');
      if (school) parts.push(school.replace(/초등학교$/,'초'));
      if (grade) parts.push(grade + '학년');
      if (classNo) parts.push(classNo + '반');
    } else {
      var kindergarten = String(student.kindergarten || student.kindergartenName || student.kinder || '').trim();
      var age = String(student.age || student.studentAge || student.birthAge || '').replace(/[^0-9]/g, '');
      if (kindergarten) parts.push(kindergarten);
      if (age) parts.push(age + '세');
    }
    var teacher = String(student.teacher || student.homeroom_teacher || student.homeroomTeacher || student.teacherName || '').trim();
    var days = String(student.lesson_day || student.lessonDay || student.days || student.day || '').trim();
    if (teacher) parts.push(teacher);
    if (days) parts.push(days);
    if (!parts.length) parts.push(getKcfStudentDivisionLabel(student));
    return parts.join(' · ');
  };

  window.getKinderChatFeedbackStudentManageStudents = function(){
    var students = getKcfAllActiveStudents();
    if (typeof kcfStudentManageSortDay !== 'undefined' && kcfStudentManageSortDay) {
      students = students.filter(function(student){
        return typeof kinderChatFeedbackStudentMatchesDay === 'function'
          ? kinderChatFeedbackStudentMatchesDay(student, kcfStudentManageSortDay)
          : true;
      });
    }
    return students.slice().sort(function(a,b){
      var typeA = normalizeKcfStudentType(a);
      var typeB = normalizeKcfStudentType(b);
      if (typeA !== typeB) return typeA === 'kinder' ? -1 : 1;
      var ga = Number(String(typeA === 'kinder' ? a.age : a.grade || '').replace(/[^0-9]/g,'')) || 999;
      var gb = Number(String(typeB === 'kinder' ? b.age : b.grade || '').replace(/[^0-9]/g,'')) || 999;
      if (ga !== gb) return ga - gb;
      return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
    });
  };

  window.renderKinderChatFeedbackStudentManagePopup = function(){
    var popup = document.getElementById('kcfStudentManagePopup');
    if (!popup) return;
    var manageMode = (typeof isKinderChatFeedbackStudentManageMode === 'function') && isKinderChatFeedbackStudentManageMode();
    var title = manageMode ? '원생 설정' : '원생 목록';
    var students = window.getKinderChatFeedbackStudentManageStudents();
    if (!students.length) {
      var emptyText = (typeof kcfStudentManageSortDay !== 'undefined' && kcfStudentManageSortDay && !manageMode) ? kcfStudentManageSortDay + '요일 등원 학생이 없습니다.' : '등록된 학생이 없습니다.';
      popup.innerHTML = renderKinderChatFeedbackStudentManageHeader(title) + '<div class="memoStudentSelectList"><div class="memoStudentSelectEmpty">' + escapeHtml(emptyText) + '</div></div>' + renderKinderChatFeedbackStudentManageControls();
      return;
    }
    var rows = students.map(function(student){
      var studentId = escapeHtml(String(student.id || ''));
      var meta = window.getKinderChatFeedbackStudentMetaLine(student);
      var textBlock = '<span class="memoStudentSelectName">' + escapeHtml(getKcfStudentPickerName(student)) + '</span>' + (meta ? '<span class="memoStudentSelectMeta">' + escapeHtml(meta) + '</span>' : '');
      if (manageMode) {
        return '<div class="memoStudentSelectOption manageMode"><span class="memoStudentSelectTextBlock">' + textBlock + '</span><button type="button" class="memoStudentInfoDotsBtn" onclick="openKinderChatFeedbackStudentInfoFromManage(\'' + studentId + '\', event)" aria-label="학생정보 수정">•••</button></div>';
      }
      return '<div class="memoStudentSelectOption"><button type="button" class="memoStudentSelectNameBtn" onclick="selectKinderChatFeedbackStudentFromManage(\'' + studentId + '\', event)">' + textBlock + '</button></div>';
    }).join('');
    popup.innerHTML = renderKinderChatFeedbackStudentManageHeader(title) + '<div class="memoStudentSelectList">' + rows + '</div>' + renderKinderChatFeedbackStudentManageControls();
  };

  window.selectKinderChatFeedbackStudentFromManage = function(studentId, event){
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    var student = (typeof findStudentById === 'function') ? findStudentById(studentId) : null;
    if (!student) return;
    setKcfSelectedStudent(student);
    var input = document.getElementById('kcfInput');
    if (input) {
      if (typeof autoResizeKinderChatFeedbackInput === 'function') autoResizeKinderChatFeedbackInput(input);
      if (typeof saveKinderChatFeedbackDraft === 'function') saveKinderChatFeedbackDraft();
      try { input.focus(); } catch (err) {}
    }
    if (typeof closeKinderChatFeedbackStudentManagePopup === 'function') closeKinderChatFeedbackStudentManagePopup();
  };

  function renderKcfCommandRoute(commandRoute, fallbackText){
    if (!commandRoute) return;
    if (typeof addKinderChatMessage === 'function') {
      addKinderChatMessage('user', String(commandRoute.text || fallbackText || ''));
      var rawMessage = String(commandRoute.message || '');
      if (rawMessage) {
        if (
          commandRoute.kind === 'command_confirmation'
          && typeof window.renderKinderChatFeedbackCommandConfirmation === 'function'
        ) {
          var displayMessage = rawMessage
            .replace(/\n?['‘’"]?확인['‘’"]?\s*또는\s*['‘’"]?취소['‘’"]?라고\s*입력해\s*주세요\.?/g, '')
            .trim();
          addKinderChatMessage('bot', displayMessage || '이 작업을 진행할까요?');
          try { window.renderKinderChatFeedbackCommandConfirmation(commandRoute); } catch (err) {}
        } else {
          addKinderChatMessage('bot', rawMessage);
        }
      }
    }
  }

  function clearKcfInlineInput(input){
    if (!input) return;
    input.value = '';
    if (typeof clearKinderChatFeedbackDraft === 'function') clearKinderChatFeedbackDraft();
    if (typeof autoResizeKinderChatFeedbackInput === 'function') autoResizeKinderChatFeedbackInput(input);
    try { input.dispatchEvent(new Event('input', { bubbles:true })); } catch (err) {}
  }

  function buildKcfDirectLiveRequestContent(body, studentName, studentDivision){
    var lines = [];
    var name = String(studentName || '').trim();
    var text = String(body || '').trim();
    if (name) lines.push('아이 이름: ' + name);
    lines.push('학생 부서: ' + (studentDivision === 'kinder' ? '유치부' : '초등부'));
    if (text) lines.push(text);
    return lines.join('\n');
  }

  function startKcfFeedbackRequestGuaranteed(requestOptions, canUseKinderChatLive){
    var primaryError = null;

    if (typeof window.startTodayFeedbackRequest === 'function') {
      try {
        var feedbackItem = window.startTodayFeedbackRequest(requestOptions);
        if (feedbackItem) return feedbackItem;
      } catch (err) {
        primaryError = err;
        console.warn('1분 피드백 공통 AI 요청 시작 실패, LIVE 직접 연결로 재시도합니다:', err);
      }
    }

    if (canUseKinderChatLive && typeof window.startKinderChatFeedbackLiveRequest === 'function') {
      try {
        return window.startKinderChatFeedbackLiveRequest(Object.assign({}, requestOptions, {
          requestContent: buildKcfDirectLiveRequestContent(
            requestOptions && requestOptions.userText,
            requestOptions && requestOptions.studentName,
            requestOptions && requestOptions.studentDivision
          )
        }));
      } catch (err) {
        primaryError = primaryError || err;
        console.warn('1분 피드백 LIVE AI 직접 연결 실패:', err);
      }
    }

    throw primaryError || new Error('1분 피드백 AI 연결 함수를 불러오지 못했습니다.');
  }

  const growthObservationSubmitLocks=new Set();
  async function continueKinderChatFeedbackSubmit(body, student, autoSubmitContext){
    var input = document.getElementById('kcfInput');
    var text = String(body || (input ? input.value || '' : '')).trim();
    if (!text || !student) return;
    var originalAcademy=String(window.getOlliCurrentAcademyId?.()||'');
    var submitLock=originalAcademy+':'+String(student.id||student.__olliTrialSessionId||student.name||'');
    if(growthObservationSubmitLocks.has(submitLock))return;
    growthObservationSubmitLocks.add(submitLock);
    try {
    var feedbackJobId = 'fbjob_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    var studentType = normalizeKcfStudentType(student);
    var studentName = String(student.name || '').trim();
    var photoSnapshot = null;
    var observationRef = null;
    if (studentType === 'kinder' && !student.__olliTrialSessionId && window.OlliGrowthObservation) {
      var observationContext = await window.OlliGrowthObservation.weeklyContext(student, autoSubmitContext);
      var observationGate = await window.OlliGrowthObservation.beforeFeedback({
        ...observationContext, division:'kinder',feedbackType:'class',flow:'create',
        studentId:String(student.id||''),studentName:studentName
      });
      if (!observationGate.proceed) return;
      observationRef=observationGate.ref||null;
      window.OlliGrowthObservation.ensureFeedbackScope(observationRef,student.id);
    }

    if(originalAcademy&&originalAcademy!==String(window.getOlliCurrentAcademyId?.()||''))throw new Error('학원이 변경되어 전송하지 않았습니다.');
    if (typeof kcfPendingPhoto !== 'undefined' && kcfPendingPhoto) {
      setKinderChatFeedbackWarning('사진을 저장하고 있어요.');
      try {
        photoSnapshot = await uploadKinderChatFeedbackPhotoToSupabase(kcfPendingPhoto, feedbackJobId, studentName);
        setKinderChatFeedbackWarning('');
      } catch (err) {
        setKinderChatFeedbackWarning(err.message || '사진을 저장하지 못했습니다.');
        return;
      }
    }

    try {
      if (typeof addKinderChatDocumentMessage === 'function') {
        addKinderChatDocumentMessage(studentName, getKcfStudentFeedbackLabel(student, 'class'), text, 'minute', photoSnapshot);
      }
    } catch (err) {
      console.warn('1분 피드백 사용자 메시지 표시 실패, AI 요청은 계속합니다:', err);
    }

    var canUseKinderChatLive =
      typeof window.getKinderChatFeedbackTopMode === 'function' &&
      window.getKinderChatFeedbackTopMode() === 'live' &&
      typeof window.startKinderChatFeedbackLiveRequest === 'function';
    if (!canUseKinderChatLive && typeof addKinderChatMessage === 'function') {
      try {
        addKinderChatMessage('bot', '관찰 내용을 부모님께 잘 전달될 수 있도록 정리해둘게요.\n다음 학생 기록을 이어서 작성해 주세요.');
      } catch (err) {
        console.warn('1분 피드백 안내 메시지 표시 실패, AI 요청은 계속합니다:', err);
      }
    }
    var requestOptions = {
      id: feedbackJobId,
      promptType: getKcfStudentPromptType(student, 'class'),
      userText: text,
      studentName: studentName,
      studentId: student.id || '',
      trialSessionId: String(student.__olliTrialSessionId || ''),
      ...(observationRef ? {growthObservationRef:observationRef} : {}),
      rosterSelectionId: String(autoSubmitContext && autoSubmitContext.studentId || ''),
      studentDivision: studentType,
      feedbackType: 'class',
      label: getKcfStudentFeedbackLabel(student, 'class'),
      sourcePage: 'kinderChatFeedback',
      silent: true,
      attachments: photoSnapshot ? [photoSnapshot] : []
    };
    if(originalAcademy&&originalAcademy!==String(window.getOlliCurrentAcademyId?.()||''))throw new Error('학원이 변경되어 전송하지 않았습니다.');
    var feedbackItem = startKcfFeedbackRequestGuaranteed(requestOptions, canUseKinderChatLive);
    if (!feedbackItem) throw new Error('1분 피드백 AI 요청을 시작하지 못했습니다.');

    // From this point the AI request has already started successfully.
    // Post-submit UI cleanup must never be reported as an AI connection failure.
    if (window.KcfAutoMode && typeof window.KcfAutoMode.onFeedbackRequestStarted === 'function') {
      try { window.KcfAutoMode.onFeedbackRequestStarted(requestOptions, feedbackItem); }
      catch (err) { console.warn('1분 피드백 요청 시작 후 상태 반영 실패:', err); }
    }

    var autoSelection = null;
    try {
      autoSelection = window.KcfAutoMode && typeof window.KcfAutoMode.getSelection === 'function'
        ? window.KcfAutoMode.getSelection()
        : null;
    } catch (err) {
      console.warn('1분 피드백 요청 시작 후 학생 선택 상태 확인 실패:', err);
    }
    if (!autoSelection || !autoSelection.studentId) {
      try { clearKcfSelectedStudent(); }
      catch (err) { console.warn('1분 피드백 요청 시작 후 학생 선택 해제 실패:', err); }
    }
    if (input) {
      try {
        input.value = '';
        if (typeof autoResizeKinderChatFeedbackInput === 'function') autoResizeKinderChatFeedbackInput(input);
      } catch (err) {
        console.warn('1분 피드백 요청 시작 후 입력창 초기화 실패:', err);
      }
    }
    try { if (typeof clearKinderChatFeedbackPhoto === 'function') clearKinderChatFeedbackPhoto(); }
    catch (err) { console.warn('1분 피드백 요청 시작 후 사진 초기화 실패:', err); }
    try { if (typeof clearKinderChatFeedbackDraft === 'function') clearKinderChatFeedbackDraft(); }
    catch (err) { console.warn('1분 피드백 요청 시작 후 임시 입력 초기화 실패:', err); }
    try { if (typeof clearKinderChatFeedbackKeyword === 'function') clearKinderChatFeedbackKeyword(); }
    catch (err) { console.warn('1분 피드백 요청 시작 후 키워드 초기화 실패:', err); }
    if (window.KcfAutoMode && typeof window.KcfAutoMode.completeSuccessfulSubmit === 'function') {
      try { window.KcfAutoMode.completeSuccessfulSubmit(autoSubmitContext || null); }
      catch (err) { console.warn('1분 피드백 요청 시작 후 Class 상태 정리 실패:', err); }
    } else if (window.KcfTeacherSheet && typeof window.KcfTeacherSheet.onSuccessfulSubmit === 'function') {
      try { window.KcfTeacherSheet.onSuccessfulSubmit(); }
      catch (err) { console.warn('1분 피드백 요청 시작 후 입력 바텀시트 닫기 실패:', err); }
    }

    try { if (typeof updateKinderChatFeedbackBadge === 'function') updateKinderChatFeedbackBadge(); }
    catch (err) { console.warn('1분 피드백 요청 시작 후 배지 갱신 실패:', err); }
    } finally {growthObservationSubmitLocks.delete(submitLock);}
  }

  window.submitKinderChatFeedback = async function(){
    var input = document.getElementById('kcfInput');
    if (!input) return;
    var text = String(input.value || '').trim();
    var compactCommand = text.replace(/\s+/g, '');
    var guideCommand = compactCommand === '가이드'
      ? 'show'
      : ((compactCommand === '가이드삭제' || compactCommand === '가이드숨김') ? 'hide' : '');
    if (guideCommand) {
      if (typeof window.setKinderChatFeedbackGuideVisibility === 'function') {
        try { window.setKinderChatFeedbackGuideVisibility(guideCommand === 'show'); } catch (err) {}
      }
      clearKcfInlineInput(input);
      if (typeof setKinderChatFeedbackWarning === 'function') setKinderChatFeedbackWarning('');
        return;
    }
    if (window.KcfAutoMode && typeof window.KcfAutoMode.isEditing === 'function' && window.KcfAutoMode.isEditing()) {
      if (typeof window.KcfAutoMode.saveSubmittedRecordEdit === 'function') await window.KcfAutoMode.saveSubmittedRecordEdit();
      return;
    }
    if (text === '학생') {
      clearKcfInlineInput(input);
      if (typeof setKinderChatFeedbackWarning === 'function') setKinderChatFeedbackWarning('');
      if (typeof openKinderChatFeedbackStudentManagePopup === 'function') openKinderChatFeedbackStudentManagePopup();
        return;
    }
    if (!text) {
      setKinderChatFeedbackWarning('수업기록을 적어주세요.');
      return;
    }

    var autoSubmitContext = window.KcfAutoMode && typeof window.KcfAutoMode.captureSubmitContext === 'function'
      ? window.KcfAutoMode.captureSubmitContext()
      : null;
    var selectedStudent = getKcfSelectedStudent();
    var feedbackText = text;

    if (
      window.__olliCommandsMovedToTalk !== true &&
      window.OlliCommandRouter &&
      typeof window.OlliCommandRouter.route === 'function'
    ) {
      try {
        var commandRoute = await window.OlliCommandRouter.route(text, {
          source: 'one_minute_feedback',
          selectedStudent: selectedStudent || null,
          autoSubmitContext: autoSubmitContext || null
        });
        if (commandRoute && commandRoute.handled === true) {
          renderKcfCommandRoute(commandRoute, text);
          if (commandRoute.clearInput !== false) clearKcfInlineInput(input);
          if (typeof setKinderChatFeedbackWarning === 'function') setKinderChatFeedbackWarning('');
                return;
        }
      } catch (err) {
        console.warn('올리 명령 라우터 처리 실패, 기존 피드백 흐름을 계속합니다:', err);
      }
    }

    // A Class card can come from today's server schedule before the local roster
    // catches up. Its ID is authoritative; never resolve a different student by name.
    var cardId = String(autoSubmitContext && autoSubmitContext.studentId || '').trim();
    if (window.__olliPhoneInlineStudentFeedbackEnabled === true && cardId &&
        !selectedStudent?.__olliTrialSessionId &&
        String(selectedStudent?.id || '') !== cardId) {
      var academyBeforeLookup = String(window.getOlliCurrentAcademyId?.() || '');
      try {
        if (!academyBeforeLookup || typeof getOrCreateStudentForSupabaseSave !== 'function')
          throw new Error('학원 또는 학생 확인 기능이 준비되지 않았습니다.');
        selectedStudent = await getOrCreateStudentForSupabaseSave(
          autoSubmitContext.studentName, autoSubmitContext.studentDivision, cardId,
          {readOnlyExisting:true});
        var currentSelection = window.KcfAutoMode?.getSelection?.();
        if (academyBeforeLookup !== String(window.getOlliCurrentAcademyId?.() || '') ||
            cardId !== String(currentSelection?.studentId || '') ||
            text !== String(input.value || '').trim() ||
            cardId !== String(selectedStudent?.id || '')) {
          setKinderChatFeedbackWarning('학생 또는 작성 내용이 변경되었어요. 확인 후 다시 전송해 주세요.');
          return;
        }
      } catch (err) {
        setKinderChatFeedbackWarning('선택한 학생의 서버 정보를 확인하지 못했어요. 작성한 수업기록은 그대로 남아 있으니 다시 전송해 주세요.');
        return;
      }
    }

    if (!selectedStudent && window.__olliPhoneInlineStudentFeedbackEnabled === true) {
      var inlineTarget = resolveKcfInlineFeedbackTarget(text);
      if (inlineTarget.matched && inlineTarget.ambiguous) {
        if (!inlineTarget.body) {
          setKinderChatFeedbackWarning('학생 이름 다음에 수업기록을 적어주세요.');
          return;
        }
        if (typeof window.openKinderChatFeedbackSaveStudentPicker === 'function') {
          window.openKinderChatFeedbackSaveStudentPicker('', inlineTarget.candidates, {
            mode:'submit',
            submitText:inlineTarget.body,
            autoSubmitContext:autoSubmitContext || null
          });
          setKinderChatFeedbackWarning('');
          return;
        }
        setKinderChatFeedbackWarning('학생 선택창을 열지 못했어요. 다시 전송해 주세요.');
        return;
      }
      if (inlineTarget.student) {
        if (!inlineTarget.body) {
          setKinderChatFeedbackWarning('학생 이름 다음에 수업기록을 적어주세요.');
          return;
        }
        selectedStudent = inlineTarget.student;
        feedbackText = inlineTarget.body;
      }
    }

    if (!selectedStudent) {
      if (window.__olliCommandsMovedToTalk === true) {
        var unregisteredName = getKcfUnregisteredInlineStudentName(text);
        var message = unregisteredName
          ? unregisteredName + ' 학생이 등록된 학생 목록에 없어요. 이름을 확인하거나 학생을 먼저 등록해 주세요. 작성한 수업기록은 입력창에 그대로 남아 있어요.'
          : '수업기록을 연결할 학생을 찾지 못했어요. 등록된 학생을 선택하거나 이름을 확인해 주세요. 작성한 수업기록은 입력창에 그대로 남아 있어요.';
        if (window.KcfTeacherSheet && typeof window.KcfTeacherSheet.getMode === 'function' &&
            window.KcfTeacherSheet.getMode() === 'continuous') {
          setKinderChatFeedbackWarning(message);
        } else if (typeof addKinderChatMessage === 'function') {
          addKinderChatMessage('bot', message);
        }
        // No student was resolved: leave the unsent class record editable.
        return;
      }
      if (window.KcfTeacherSheet && typeof window.KcfTeacherSheet.getMode === 'function' &&
          window.KcfTeacherSheet.getMode() === 'continuous') {
        setKinderChatFeedbackWarning('학생 이름을 먼저 적고 수업기록을 입력해 주세요.');
        return;
      }
      if (typeof addKinderChatMessage === 'function') {
        addKinderChatMessage('user', text);
        addKinderChatMessage('bot', '아직 이 문장은 실행 가능한 명령으로 연결되지 않았어요.');
      }
      clearKcfInlineInput(input);
      if (typeof setKinderChatFeedbackWarning === 'function') setKinderChatFeedbackWarning('');
        return;
    }
    setKinderChatFeedbackWarning('');
    try {
      await continueKinderChatFeedbackSubmit(feedbackText, selectedStudent, autoSubmitContext);
    } catch (err) {
      console.error('1분 피드백 AI 요청 시작 실패:', err);
      if (typeof setKinderChatFeedbackWarning === 'function') {
        setKinderChatFeedbackWarning('AI 연결에 실패했어요. 수업기록은 그대로 두었으니 다시 전송해 주세요.');
      }
      try {
        if (typeof showPushToast === 'function') showPushToast('1분 피드백 AI 연결을 확인해 주세요.');
      } catch (_) {}
    }
  };

  window.submitKinderChatFeedbackCommandChoice = async function(choice){
    var input = document.getElementById('kcfInput');
    if (!input || typeof window.submitKinderChatFeedback !== 'function') return false;
    var normalized = String(choice || '').trim().toLowerCase();
    var commandText = normalized === 'confirm' ? '확인' : '취소';
    input.value = commandText;
    try { input.dispatchEvent(new Event('input', { bubbles:true })); } catch (err) {}
    await window.submitKinderChatFeedback();
    return true;
  };

  window.openKinderChatFeedbackSaveStudentPicker = function(itemId, candidates, options){
    var overlay = document.getElementById('kcfSaveStudentPickerOverlay');
    var list = document.getElementById('kcfSaveStudentPickerList');
    if (!overlay || !list || !Array.isArray(candidates) || !candidates.length) return false;
    var opts = options || {};
    var mode = opts.mode === 'submit' ? 'submit' : 'save';
    window.kcfPendingSaveStudentPicker = {
      mode: mode,
      itemId: String(itemId || ''),
      selectedStudentId: String(candidates[0].id || ''),
      submitText: mode === 'submit' ? String(opts.submitText || '').trim() : '',
      autoSubmitContext: mode === 'submit' ? (opts.autoSubmitContext || null) : null
    };
    var titleEl = overlay.querySelector('.kcfSaveStudentPickerTitle');
    var guideEl = overlay.querySelector('.kcfSaveStudentPickerGuide');
    var saveBtn = overlay.querySelector('.kcfSaveStudentSaveBtn');
    if (titleEl) titleEl.textContent = '학생을 선택해 주세요';
    if (guideEl) {
      guideEl.textContent = mode === 'submit'
        ? '같은 이름의 학생이 있어요. 피드백을 보낼 학생을 선택해 주세요.'
        : '같은 이름의 학생이 있어요. 기록실에 저장할 학생을 선택해 주세요.';
    }
    if (saveBtn) saveBtn.textContent = mode === 'submit' ? '피드백 전송' : '기록실 저장';
    list.innerHTML = candidates.map(function(student, index){
      var id = String(student.id || '');
      var active = index === 0 ? ' active' : '';
      return '<button type="button" class="kcfSaveStudentOption' + active + '" data-student-id="' + escapeHtml(id) + '" onclick="selectKinderChatFeedbackSaveStudent(\'' + escapeHtml(id) + '\')"><span class="kcfSaveStudentCheck" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.2 4.2L19 7"></path></svg></span><span><span class="kcfSaveStudentName">' + escapeHtml(getKcfStudentPickerName(student)) + '</span><span class="kcfSaveStudentMeta">' + escapeHtml(window.getKinderChatFeedbackStudentMetaLine(student)) + '</span></span></button>';
    }).join('');
    overlay.classList.add('show');
    return true;
  };

  window.selectKinderChatFeedbackSaveStudent = function(studentId){
    if (!window.kcfPendingSaveStudentPicker) window.kcfPendingSaveStudentPicker = { mode:'save', itemId:'', selectedStudentId:'', submitText:'', autoSubmitContext:null };
    window.kcfPendingSaveStudentPicker.selectedStudentId = String(studentId || '');
    document.querySelectorAll('#kcfSaveStudentPickerOverlay .kcfSaveStudentOption').forEach(function(btn){
      btn.classList.toggle('active', String(btn.dataset.studentId || '') === String(studentId || ''));
    });
  };

  window.closeKinderChatFeedbackSaveStudentPicker = function(event){
    if (event && event.target && event.target.id !== 'kcfSaveStudentPickerOverlay') return;
    var overlay = document.getElementById('kcfSaveStudentPickerOverlay');
    if (overlay) overlay.classList.remove('show');
  };

  window.confirmKinderChatFeedbackSaveStudentPicker = async function(){
    var pending = window.kcfPendingSaveStudentPicker || { mode:'save', itemId:'', selectedStudentId:'', submitText:'', autoSubmitContext:null };
    var selectedId = String(pending.selectedStudentId || '');
    if (!selectedId) return;

    if (pending.mode === 'submit') {
      var student = typeof findStudentById === 'function' ? findStudentById(selectedId) : null;
      var submitText = String(pending.submitText || '').trim();
      if (!student || !submitText) {
        if (typeof setKinderChatFeedbackWarning === 'function') setKinderChatFeedbackWarning('선택한 학생 정보를 확인하지 못했어요. 다시 전송해 주세요.');
        return;
      }
      window.closeKinderChatFeedbackSaveStudentPicker();
      if (typeof setKinderChatFeedbackWarning === 'function') setKinderChatFeedbackWarning('');
      try {
        await continueKinderChatFeedbackSubmit(submitText, student, pending.autoSubmitContext || null);
      } catch (err) {
        console.error('동명이인 선택 후 1분 피드백 AI 요청 시작 실패:', err);
        if (typeof setKinderChatFeedbackWarning === 'function') {
          setKinderChatFeedbackWarning('AI 연결에 실패했어요. 수업기록은 그대로 두었으니 다시 전송해 주세요.');
        }
        try {
          if (typeof showPushToast === 'function') showPushToast('1분 피드백 AI 연결을 확인해 주세요.');
        } catch (_) {}
      }
      return;
    }

    window.closeKinderChatFeedbackSaveStudentPicker();
    if (pending.itemId && typeof saveTodayFeedbackItem === 'function') saveTodayFeedbackItem(pending.itemId, null, selectedId);
  };
})();
