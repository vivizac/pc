(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('request-form');
  const items = $('items');
  const refresh = $('refresh');
  const preference = $('requested-time');
  for(let hour=1;hour<=12;hour++){
    for(const label of [hour+'시',hour+'시 30분']){
      const option=document.createElement('option');
      option.value=label;
      option.textContent=label;
      preference.append(option);
    }
  }
  const channelInput=form.elements.namedItem('channel');
  const referenceInput=form.elements.namedItem('reference');
  function updateReferenceField(){
    const isManual=channelInput.value==='manual';
    $('reference-field').hidden=isManual;
    referenceInput.disabled=isManual;
    if(isManual) referenceInput.value='';
  }
  channelInput.addEventListener('change',updateReferenceField);
  updateReferenceField();
  const channels={manual:'직접 확인',kakao:'카카오채널',gmail:'Gmail'};
  const intents={availability:'자리 문의',registration:'등록·이동 요청',unconfirmed:'요청 내용 확인 필요'};
  const divisions={kinder:'유치부',elementary:'초등부'};
  const pendingIntake = new Map();
  let pageCursors = [null];
  let busy = false;
  let viewKey = '';
  let isEnabled = false;
  const statuses = { candidate:'자리 후보', blocked:'예약 불가', needs_review:'추가 확인' };
  const states = { pending:'검토 대기', reviewed:'검토 완료', dismissed:'검토 제외' };
  const errors = {
    AUTOMATION_REVIEW_DISABLED:'아직 이 학원에서 업무 검토함을 사용할 수 없습니다.',
    OLLI_AGENT_CONTEXT_REQUIRED:'올리에 로그인한 뒤 다시 열어 주세요.',
    OLLI_AGENT_AI_DISABLED:'올리 AI가 꺼져 있습니다.',
    FORBIDDEN:'원장님 또는 매니저 계정에서만 열 수 있습니다.',
    STALE_REVIEW:'요청이 이미 변경됐어요. 새로고침한 뒤 다시 검토해 주세요.',
    EVENT_CONFLICT:'같은 문의 ID에 다른 내용이 기록되어 있어요. 기존 업무를 확인해 주세요.',
    INBOX_ITEM_NOT_FOUND:'현재 학원에서 이 업무를 찾을 수 없어요.',
    ACADEMY_MISMATCH:'이 업무는 다른 학원의 검토함에 있어요. 올리에서 학원을 전환한 뒤 다시 열어 주세요.',
    ACADEMY_CHANGED:'학원이 바뀌었어요. 검토함을 새로고침해 주세요.',
    INVALID_REQUEST:'날짜·시간·반 또는 문의 ID를 확인해 주세요.',
  };
  function session() {
    try {
      const current=window.OlliStorageCore?.AcademyContext?.getCurrent?.() || {};
      return {
        sessionToken:localStorage.getItem('olli_account_session_token_v1') || '',
        academyId:current.academyId || current.academy_id || localStorage.getItem('olli_current_academy_id') || '',
      };
    } catch (_) { return {}; }
  }
  function key(c) { return JSON.stringify([c.academyId,c.sessionToken]); }
  function clearIfSwitched() {
    if (key(session())===viewKey) return;
    items.replaceChildren();
    form.reset();
    updateReferenceField();
    $('academy-scope').textContent='';
    pendingIntake.clear();
    pageCursors=[null];
    $('pagination').replaceChildren();
    isEnabled=false;
    $('intake').hidden=true;
    if(viewKey) status('학원이 바뀌었어요. 새로고침해 주세요.');
  }
  function status(message, error=false) {
    $('status').textContent=message;
    $('status').classList.toggle('error',error);
  }
  async function call(body, context = session()) {
    if (!context.sessionToken || !context.academyId) throw new Error('OLLI_AGENT_CONTEXT_REQUIRED');
    const result=await fetch('/api/olli-agent',{
      method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
      body:JSON.stringify({mode:'automation_review',...context,...body}),
    });
    const parsed=await result.json();
    if (key(session())!==key(context)) throw new Error('ACADEMY_CHANGED');
    if (!result.ok || parsed.ok!==true) throw new Error(parsed.code || 'UNAVAILABLE');
    return parsed;
  }
  function element(tag, text, className) {
    const node=document.createElement(tag);
    if (text) node.textContent=text;
    if (className) node.className=className;
    return node;
  }
  function button(text, action, className) {
    const node=element('button',text,className); node.type='button';
    node.addEventListener('click',action); return node;
  }
  function consultationCheck(row,draft) {
    if(!['request','confirmation'].includes(draft.noticeKind)) {
      return element('p','변경·취소 알림은 기존 올리 상담 목록에서 해당 예약을 확인해 주세요.','stamp');
    }
    const check=element('form',null,'consultation-check');
    const day=element('input'); day.type='date'; day.name='date'; day.required=true;
    const time=element('input'); time.type='time'; time.name='time'; time.required=true;
    const dayLabel=element('label','확인한 상담 날짜'); dayLabel.append(day);
    const timeLabel=element('label','확인한 상담 시간'); timeLabel.append(time);
    const submit=element('button','상담 시간 확인'); submit.type='submit';
    const output=element('p',null,'status'); output.setAttribute('role','status');
    check.append(dayLabel,timeLabel,submit,output);
    check.addEventListener('submit',event=>{
      event.preventDefault();
      const date=day.value, selectedTime=time.value;
      run(async context=>{
        if(key(context)!==viewKey) throw new Error('ACADEMY_CHANGED');
        let response;
        try {
          response=await call({
            operation:'consultation_preview',eventKey:row.event_key,revision:row.revision,date,time:selectedTime,
          },context);
        } catch (error) {
          if(error.message!=='FORBIDDEN') throw error;
          output.textContent='이 상담 시간을 확인할 권한이 없어요.';
          return;
        }
        if(day.value!==date || time.value!==selectedTime) return;
        output.textContent=response.result?.message || '상담 시간을 확인하지 못했어요.';
      });
    });
    const clear=()=>{output.textContent='';};
    day.addEventListener('input',clear);
    time.addEventListener('input',clear);
    return check;
  }
  function sourceCheck(row,draft) {
    const check=element('form',null,'consultation-check');
    const name=element('input'); name.type='text'; name.maxLength=80; name.required=true;
    name.autocomplete='off';
    const day=element('input'); day.type='date'; day.required=true;
    const nameLabel=element('label','직원이 확인한 재원생 이름'); nameLabel.append(name);
    const dayLabel=element('label',draft.kind==='regular_move_preview'?'이동 시작일 전후 6일 이내 기존 수업 날짜':'원래 수업 날짜');
    dayLabel.append(day);
    const submit=element('button','기존 수업 찾기'); submit.type='submit';
    const choices=element('div',null,'actions');
    const output=element('p',null,'status'); output.setAttribute('role','status');
    check.append(nameLabel,dayLabel,submit,choices,output);
    const messages={
      selection_required:'학생이 맞는지 직접 확인하고 원래 수업을 선택해 주세요. 같은 이름과 같은 시간·반으로 구분할 수 없는 수업은 표시하지 않습니다.',
      source_verified:'선택한 학생의 기존 정규수업을 확인했어요. 보강 가능 여부나 이동 확정이 아니며 어떤 일정도 바꾸지 않았습니다.',
      source_unverified:'기존 수업을 하나로 확인하지 못했어요. 동명이인, 수업 날짜 또는 학생 상태를 직접 확인해 주세요.',
      too_many_matches:'구분할 수 있는 수업이 너무 많아요. 올리 학생 시간표에서 직접 확인해 주세요.',
      invalid_source:'기존 수업 날짜와 이름을 다시 확인해 주세요.',
      division_required:'이 초안에 수업 구분이 없어요. 필요하면 새 초안을 만들어 주세요.',
      move_start_required:'정규 이동 시작일과 자리 후보를 먼저 확인해 주세요.',
      move_source_date_required:'이동 시작일 전후 6일 안의 기존 수업 날짜를 선택해 주세요.',
    };
    const clear=()=>{output.textContent='';choices.replaceChildren();};
    const verify=(studentName,sourceDate,enrollmentId=null)=>run(async context=>{
      clear();
      if(key(context)!==viewKey) throw new Error('ACADEMY_CHANGED');
      const result=await call({operation:'source_check',eventKey:row.event_key,revision:row.revision,
        studentName,sourceDate,enrollmentId},context);
      if(name.value!==studentName||day.value!==sourceDate) return;
      output.textContent=messages[result.outcome] || '기존 수업을 확인하지 못했어요.';
      if(result.outcome==='selection_required' && Array.isArray(result.choices)){
        for(const option of result.choices){
          choices.append(button(option.timeLabel+' '+option.classGroup+'반 선택',
            ()=>verify(studentName,sourceDate,option.enrollmentId)));
        }
      }
      if(result.outcome==='source_verified') name.value='';
    });
    check.addEventListener('submit',event=>{
      event.preventDefault();
      verify(name.value,day.value);
    });
    name.addEventListener('input',clear);
    day.addEventListener('input',clear);
    return check;
  }
  function workAddress(academyId,eventKey) {
    const url=new URL(location.pathname,location.origin);
    url.searchParams.set('academy',academyId);
    url.searchParams.set('work',eventKey);
    return url;
  }
  function render(rows,canCheckConsultation,context,isDetail) {
    items.replaceChildren();
    if(!rows.length) items.append(element('p','이 학원에 접수된 업무가 없어요.','empty'));
    for(const row of rows) {
      const article=element('article');
      const draft=row.draft || {};
      const title=element('div',null,'row');
      title.append(element('h3',draft.kind==='naver_booking_notice'?'네이버 예약 알림':draft.kind==='trial_preview'?'체험수업 문의':draft.kind==='regular_move_preview'?'정규수업 이동 문의':'보강 문의'),element('span',statuses[draft.status] || '추가 확인',
        draft.status==='candidate'?'label':'label alert'));
      article.append(title,element('p',draft.message || '별도 확인이 필요합니다.'),
        element('p',states[row.review_state] || '검토 대기','stamp'));
      if(draft.intake){
        const summary=[channels[draft.intake.channel],intents[draft.intake.intent],
          divisions[draft.request?.division],draft.request?.date,draft.request?.timeLabel,
          draft.request?.classGroup ? draft.request.classGroup+'반' : '',
        ].filter(Boolean).join(' · ');
        article.append(element('p',summary,'stamp'));
      }
      if(draft.kind==='naver_booking_notice' && draft.noticeReceivedAt) {
        const received=new Date(draft.noticeReceivedAt);
        if(!Number.isNaN(received.getTime())) article.append(element('p','메일 수신 '+received.toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}),'stamp'));
      }
      if(Array.isArray(draft.slots) && draft.slots.length) {
        const list=element('ul');
        for(const s of draft.slots) list.append(element('li',
          [s.date,s.timeLabel,s.classGroup?s.classGroup+'반':'',s.remaining+'자리'].filter(Boolean).join(' · ')));
        article.append(list);
      }
      if(row.review_state==='pending'){
        if(draft.kind==='naver_booking_notice' && canCheckConsultation) article.append(consultationCheck(row,draft));
        if(['makeup_preview','regular_move_preview'].includes(draft.kind)) article.append(sourceCheck(row,draft));
        const actions=element('div',null,'actions');
        const decide=decision=>run(async context => {
          if(key(context)!==viewKey) throw new Error('ACADEMY_CHANGED');
          await call({operation:'review',eventKey:row.event_key,revision:row.revision,decision},context);
          await load(context,'검토 상태를 기록했어요. 수업 등록이나 답장은 하지 않았습니다.');
        });
        actions.append(button('검토 완료',()=>decide('reviewed'),'primary'),button('검토 제외',()=>decide('dismissed')));
        article.append(actions);
      }
      if(!isDetail){
        const link=element('a','업무 열기','card-link');
        link.href=workAddress(context.academyId,row.event_key);
        article.append(link);
      }
      items.append(article);
    }
  }
  async function load(context, note='', cursors=[null]) {
    const query=new URLSearchParams(location.search);
    const eventKey=query.get('work');
    $('back-to-list').hidden=!eventKey;
    if(eventKey && query.get('academy')!==context.academyId){
      throw new Error('ACADEMY_MISMATCH');
    }
    const result=await call(eventKey
      ? {operation:'get',eventKey}
      : {operation:'list',cursor:cursors.at(-1)},context);
    if(result.academyId!==context.academyId) throw new Error('ACADEMY_CHANGED');
    $('academy-scope').textContent=result.academyName
      ? result.academyName+' 업무'
      : '현재 선택한 학원의 업무';
    viewKey=key(context);
    pageCursors=cursors;
    isEnabled=true;
    $('intake').hidden=false;
    const rows=eventKey ? [result.item] : (Array.isArray(result.items)?result.items:[]);
    render(rows,result.canCheckConsultation===true,context,Boolean(eventKey));
    const pagination=$('pagination');
    pagination.replaceChildren();
    const turnPage=next=>run(current=>{
      if(key(current)!==viewKey) throw new Error('ACADEMY_CHANGED');
      return load(current,'',next);
    });
    if(pageCursors.length>1) pagination.append(button('이전',()=>turnPage(pageCursors.slice(0,-1))));
    if(result.nextCursor) pagination.append(button('다음',()=>turnPage([...pageCursors,result.nextCursor])));
    const summary=eventKey ? '업무 상세' : '검토 대기 '+(result.pendingCount ?? 0)+'건';
    status(note ? note+' '+summary : summary);
  }
  async function run(action) {
    if(busy) return;
    busy=true;
    const context=session();
    clearIfSwitched();
    document.querySelectorAll('button').forEach(b=>{b.disabled=true;});
    try { await action(context); }
    catch (error) {
      if (['ACADEMY_CHANGED','ACADEMY_MISMATCH','INBOX_ITEM_NOT_FOUND','OLLI_AGENT_CONTEXT_REQUIRED','AUTOMATION_REVIEW_DISABLED','FORBIDDEN','OLLI_AGENT_AI_DISABLED'].includes(error.message)) {
        items.replaceChildren();
        $('intake').hidden=true;
        $('academy-scope').textContent='';
        form.reset();
        updateReferenceField();
        pendingIntake.clear();
        pageCursors=[null];
        $('pagination').replaceChildren();
        isEnabled=false;
      }
      status(errors[error.message] || '업무를 불러오지 못했어요. 다시 시도해 주세요.',true);
    } finally {
      busy=false;
      document.querySelectorAll('button').forEach(b=>{b.disabled=false;});
    }
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();
    const data=new FormData(form);
    const request={division:data.get('division'),date:data.get('date'),
      requestedTimeLabel:data.get('requestedTimeLabel'),classGroup:data.get('classGroup')};
    const intake={channel:data.get('channel'),intent:data.get('intent'),
      reference:String(data.get('reference') || '').trim()};
    const operation=data.get('kind')==='trial'?'prepare_trial':data.get('kind')==='move'?'prepare_move':'prepare';
    run(async context=>{
      if(!isEnabled || key(context)!==viewKey) throw new Error('ACADEMY_CHANGED');
      const fingerprint=JSON.stringify({operation,request,intake});
      if(!pendingIntake.has(fingerprint)) pendingIntake.set(fingerprint,crypto.randomUUID());
      const result=await call({operation,eventId:pendingIntake.get(fingerprint),revision:1,request,intake},context);
      pendingIntake.delete(fingerprint);
      history.replaceState(null,'',workAddress(context.academyId,result.item.event_key));
      await load(context,intake.reference ? '문의 접수 내용을 확인했어요.' : '최신 시간표를 조회해 초안을 만들었어요.');
    });
  });
  refresh.addEventListener('click',()=>run(load));
  window.addEventListener('storage',clearIfSwitched);
  run(load);
})();
