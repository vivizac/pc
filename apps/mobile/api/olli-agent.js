function safeText(value, maxLength = 200) {
  return String(value == null ? '' : value).trim().slice(0, maxLength);
}

export default async function handler(req, res) {
  const requestStartedAt = process.hrtime.bigint();
  let requestMode = 'unknown';
  res.once('finish', () => {
    if (process.env.NODE_ENV === 'test' || process.env.OLLI_AGENT_PERF_LOGS === '0') return;
    const durationMs = Math.round((Number(process.hrtime.bigint() - requestStartedAt) / 1e6) * 10) / 10;
    console.info('[OLLI Agent Perf] ' + JSON.stringify({
      version:1,
      phase:'agent_request_total',
      status:res.statusCode >= 500 ? 'error' : 'ok',
      mode:requestMode,
      durationMs,
      httpStatus:res.statusCode,
    }));
  });
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const mode = safeText(body.mode, 40);
    requestMode = mode || 'probe';

    if (!['automation_review', 'interpret', 'context_read', 'context_resolve', 'context_makeup_prepare', 'route_outcome', 'probe', 'privacy_probe', 'profile_probe', 'schedule_probe', 'records_probe', 'feedback_analysis', 'availability_probe', 'attendance_probe', 'pickups_probe', 'timetable_read', 'schedule_read', 'attendance_read', 'pickup_read', 'timetable_admin_prepare', 'structured_timetable_admin_prepare', 'attendance_status_prepare', 'memo_prepare_probe', 'memo_prepare', 'structured_memo_prepare', 'batch_prepare', 'absence_prepare_probe', 'absence_prepare', 'class_once_prepare_probe', 'class_once_prepare', 'makeup_prepare_probe', 'makeup_update_prepare_probe', 'makeup_update_prepare', 'structured_makeup_update_prepare', 'structured_makeup_cancel_prepare', 'makeup_cancel_prepare_probe', 'makeup_cancel_prepare', 'makeup_prepare', 'trial_add_prepare_probe', 'trial_add_prepare', 'trial_cancel_prepare_probe', 'trial_cancel_prepare', 'structured_trial_cancel_prepare', 'trial_update_prepare_probe', 'trial_update_prepare', 'structured_trial_update_prepare', 'waitlist_add_prepare_probe', 'waitlist_add_prepare', 'waitlist_update_prepare_probe', 'waitlist_update_prepare', 'structured_waitlist_update_prepare', 'waitlist_cancel_prepare_probe', 'waitlist_cancel_prepare', 'structured_waitlist_cancel_prepare', 'move_prepare_probe', 'move_prepare', 'move_cancel_prepare_probe', 'move_cancel_prepare', 'structured_move_cancel_prepare', 'pickup_prepare_probe', 'pickup_update_prepare_probe', 'pickup_cancel_prepare_probe', 'pickup_cancel_prepare', 'pickup_update_prepare', 'pickup_prepare'].includes(mode)) {
      return res.status(400).json({
        error: '지원하지 않는 Olli Agent mode입니다. 현재 production prepare에는 memo_prepare, batch_prepare, absence_prepare, class_once_prepare, makeup/trial/waitlist/move/pickup prepare 계열이 포함됩니다.',
      });
    }

    if (mode==='automation_review') {
      res.setHeader('Cache-Control','no-store, private');
      const allowedAcademies=String(process.env.OLLI_AUTOMATION_REVIEW_ACADEMY_IDS || '').split(',')
        .map(id=>id.trim()).filter(id=>/^[a-f0-9-]{36}$/i.test(id));
      const requestedAcademy=safeText(body.academyId || body.academy_id,120);
      if(process.env.OLLI_AUTOMATION_REVIEW_ENABLED!=='1' || !allowedAcademies.includes(requestedAcademy)) {
        return res.status(404).json({ok:false,code:'AUTOMATION_REVIEW_DISABLED'});
      }
      const contextModule=await import('./_lib/olli-agent/request-context.cjs');
      try {
        const requestContext=await contextModule.loadOlliAgentRequestContext(body);
        const {automationReviewInbox}=await import('./_lib/olli-agent/tools/automation-review-inbox.cjs');
        return res.status(200).json(await automationReviewInbox({requestContext,body}));
      } catch(error) {
        const known=['INVALID_REQUEST','INVALID_EVENT','INVALID_REVIEW','INVALID_OPERATION','FORBIDDEN',
          'EVENT_CONFLICT','STALE_REVIEW','INBOX_UNAVAILABLE','OLLI_AGENT_CONTEXT_REQUIRED',
          'OLLI_AGENT_AI_DISABLED','OLLI_AGENT_MEMBER_NOT_FOUND'];
        const safe=known.includes(error?.code);
        return res.status(safe ? error.statusCode : 502).json({
          ok:false,code:safe ? error.code : 'AUTOMATION_REVIEW_UNAVAILABLE',
        });
      }
    }

    const contextModule = await import('./_lib/olli-agent/request-context.cjs');
    const requestContext = await contextModule.loadOlliAgentRequestContext(body);

    if (mode === 'feedback_analysis') {
      const message=safeText(body.message,5000);
      const sourceMessageText=safeText(body.sourceMessageText || body.source_message_text || message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      if(!message || !sourceMessageText){
        return res.status(400).json({
          error:'feedback_analysis에는 분석할 요청 메시지가 필요합니다.',
          code:'OLLI_FEEDBACK_ANALYSIS_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'feedback_analysis에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_FEEDBACK_ANALYSIS_SOURCE_MESSAGE_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      await runtimeModule.validatePickupSourceMessage({
        requestContext,
        sourceMessageId,
        sourceMessageText,
      });

      const privacyModule=await import('./_lib/olli-agent/privacy.cjs');
      const prepared=await privacyModule.prepareAgentPrivacyInput(
        message,
        requestContext
      );
      const agentContext=contextModule.toAgentRunContext(requestContext);
      const result=await runtimeModule.runFeedbackAnalysis({
        agentContext,
        requestContext,
        preparedPrivacy:prepared,
      });

      return res.status(200).json({
        ok:true,
        mode:'feedback_analysis',
        ready:result.ready===true,
        model:safeText(result.model,120),
        output:safeText(result.output,16000),
        period:result.period || null,
        recordCount:Number(result.recordCount||0),
        sampledRecordCount:Number(result.sampledRecordCount||0),
      });
    }

    if (mode === 'interpret') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      if(!message){
        return res.status(400).json({
          error:'interpret에는 원문 메시지가 필요합니다.',
          code:'OLLI_INTERPRETER_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'interpret에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_INTERPRETER_SOURCE_MESSAGE_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      await runtimeModule.validatePickupSourceMessage({
        requestContext,
        sourceMessageId,
        sourceMessageText:message,
      });

      const contextRouteModule=await import('./_lib/olli-agent/context-route.cjs');
      const resolveOlliSystemInterpretation=
        contextRouteModule.resolveOlliSystemInterpretation
        || contextRouteModule.default?.resolveOlliSystemInterpretation;
      if(typeof resolveOlliSystemInterpretation!=='function'){
        throw new Error('올리 공통 해석 모듈을 불러오지 못했습니다.');
      }

      const result=await resolveOlliSystemInterpretation({
        requestContext,
        sourceMessageId,
        currentMessage:message,
        conversation:Array.isArray(body.conversation) ? body.conversation : [],
      });

      return res.status(200).json({
        ok:true,
        mode:'interpret',
        systemLanguage:{
          lane:safeText(result?.lane,20),
          route:safeText(result?.route,20),
          intent:safeText(result?.intent,80),
          standaloneCommand:safeText(result?.standaloneCommand,5000),
          structuredCommand:{
            action:safeText(result?.structuredCommand?.action,40),
            studentName:safeText(result?.structuredCommand?.studentName,200),
            division:safeText(result?.structuredCommand?.division,20),
            dateExpression:safeText(result?.structuredCommand?.dateExpression,200),
            timeSlot:Number(result?.structuredCommand?.timeSlot || 0),
            classGroup:safeText(result?.structuredCommand?.classGroup,10),
            weekday:Number(result?.structuredCommand?.weekday || 0),
            classTime:Number(result?.structuredCommand?.classTime || 0),
            classMinute:Number(result?.structuredCommand?.classMinute || 0),
            pickupKind:safeText(result?.structuredCommand?.pickupKind,20),
            pickupLabel:safeText(result?.structuredCommand?.pickupLabel,500),
            pickupTime:safeText(result?.structuredCommand?.pickupTime,20),
            sourceDateExpression:safeText(result?.structuredCommand?.sourceDateExpression,200),
            sourceWeekday:Number(result?.structuredCommand?.sourceWeekday || 0),
            sourceTimeSlot:Number(result?.structuredCommand?.sourceTimeSlot || 0),
            sourceMinute:Number(result?.structuredCommand?.sourceMinute || 0),
            sourceClassGroup:safeText(result?.structuredCommand?.sourceClassGroup,10),
            targetDateExpression:safeText(result?.structuredCommand?.targetDateExpression,200),
            targetWeekday:Number(result?.structuredCommand?.targetWeekday || 0),
            targetTimeSlot:Number(result?.structuredCommand?.targetTimeSlot || 0),
            targetMinute:Number(result?.structuredCommand?.targetMinute || 0),
            targetClassGroup:safeText(result?.structuredCommand?.targetClassGroup,10),
            reason:safeText(result?.structuredCommand?.reason,1000),
            memoNote:safeText(result?.structuredCommand?.memoNote,1000),
            availabilityPurpose:safeText(result?.structuredCommand?.availabilityPurpose,40),
            rosterKind:safeText(result?.structuredCommand?.rosterKind,40),
          },
          readCommands:(Array.isArray(result?.readCommands)?result.readCommands:[]).slice(0,3).map((command)=>({
            action:safeText(command?.action,40),
            studentName:safeText(command?.studentName,200),
            division:safeText(command?.division,20),
            dateExpression:safeText(command?.dateExpression,200),
            timeSlot:Number(command?.timeSlot||0),
            classGroup:safeText(command?.classGroup,10),
            weekday:Number(command?.weekday||0),
            classTime:Number(command?.classTime||0),
            pickupKind:safeText(command?.pickupKind,20),
            availabilityPurpose:safeText(command?.availabilityPurpose,40),
            rosterKind:safeText(command?.rosterKind,40),
          })),
          batchCommands:(Array.isArray(result?.batchCommands)?result.batchCommands:[]).slice(0,3).map((command)=>({
            action:safeText(command?.action,40),
            studentName:safeText(command?.studentName,200),
            division:safeText(command?.division,20),
            dateExpression:safeText(command?.dateExpression,200),
            timeSlot:Number(command?.timeSlot||0),
            classGroup:safeText(command?.classGroup,10),
            weekday:Number(command?.weekday||0),
            classTime:Number(command?.classTime||0),
            classMinute:Number(command?.classMinute||0),
            pickupKind:safeText(command?.pickupKind,20),
            pickupLabel:safeText(command?.pickupLabel,500),
            pickupTime:safeText(command?.pickupTime,20),
            sourceDateExpression:safeText(command?.sourceDateExpression,200),
            sourceWeekday:Number(command?.sourceWeekday||0),
            sourceTimeSlot:Number(command?.sourceTimeSlot||0),
            sourceMinute:Number(command?.sourceMinute||0),
            sourceClassGroup:safeText(command?.sourceClassGroup,10),
            targetDateExpression:safeText(command?.targetDateExpression,200),
            targetWeekday:Number(command?.targetWeekday||0),
            targetTimeSlot:Number(command?.targetTimeSlot||0),
            targetMinute:Number(command?.targetMinute||0),
            targetClassGroup:safeText(command?.targetClassGroup,10),
            reason:safeText(command?.reason,1000),
            memoNote:safeText(command?.memoNote,1000),
          })),
          reply:safeText(result?.reply,5000),
          contextUsed:result?.contextUsed===true,
        },
      });
    }

    if (mode === 'structured_makeup_update_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
        ? body.structuredCommand
        : null;
      if(!message){
        return res.status(400).json({
          error:'structured_makeup_update_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_ROUTINE_MAKEUP_UPDATE_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId) || sourceMessageId<=0){
        return res.status(400).json({
          error:'structured_makeup_update_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_ROUTINE_MAKEUP_UPDATE_SOURCE_REQUIRED',
        });
      }
      if(safeText(structuredCommand?.action,40)!=='update_makeup'){
        return res.status(400).json({
          error:'structured_makeup_update_prepare에는 update_makeup 구조화 명령이 필요합니다.',
          code:'OLLI_ROUTINE_MAKEUP_UPDATE_COMMAND_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const result=await runtimeModule.runStructuredMakeupUpdatePrepare({
        requestContext,
        structuredCommand,
        sourceMessageId,
        sourceMessageText:message,
      });
      return res.status(200).json({
        ok:true,
        mode:'structured_makeup_update_prepare',
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'structured_makeup_cancel_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      const reasonMessageId=Number(body.reasonMessageId || body.reason_message_id || 0);
      const reasonMessageText=safeText(body.reasonMessageText || body.reason_message_text,5000);
      const reason=safeText(body.reason,300);
      const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
        ? body.structuredCommand
        : null;
      if(!message){
        return res.status(400).json({
          error:'structured_makeup_cancel_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_ROUTINE_MAKEUP_CANCEL_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId) || sourceMessageId<=0){
        return res.status(400).json({
          error:'structured_makeup_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_ROUTINE_MAKEUP_CANCEL_SOURCE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(reasonMessageId) || reasonMessageId<=0 || !reasonMessageText || !reason){
        return res.status(400).json({
          error:'structured_makeup_cancel_prepare에는 저장된 취소 사유 메시지와 사유가 필요합니다.',
          code:'OLLI_ROUTINE_MAKEUP_CANCEL_REASON_REQUIRED',
        });
      }
      if(safeText(structuredCommand?.action,40)!=='cancel_makeup'){
        return res.status(400).json({
          error:'structured_makeup_cancel_prepare에는 cancel_makeup 구조화 명령이 필요합니다.',
          code:'OLLI_ROUTINE_MAKEUP_CANCEL_COMMAND_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const result=await runtimeModule.runStructuredMakeupCancelPrepare({
        requestContext,
        structuredCommand,
        sourceMessageId,
        sourceMessageText:message,
        reasonMessageId,
        reasonMessageText,
        reason,
      });
      return res.status(200).json({
        ok:true,
        mode:'structured_makeup_cancel_prepare',
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        choiceRequired:result?.choiceRequired || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'structured_trial_cancel_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      const reasonMessageId=Number(body.reasonMessageId || body.reason_message_id || 0);
      const reasonMessageText=safeText(body.reasonMessageText || body.reason_message_text,5000);
      const reason=safeText(body.reason,300);
      const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
        ? body.structuredCommand
        : null;
      if(!message){
        return res.status(400).json({
          error:'structured_trial_cancel_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_ROUTINE_TRIAL_CANCEL_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'structured_trial_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_ROUTINE_TRIAL_CANCEL_SOURCE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(reasonMessageId)||reasonMessageId<=0||!reasonMessageText||!reason){
        return res.status(400).json({
          error:'structured_trial_cancel_prepare에는 저장된 취소 사유 메시지와 사유가 필요합니다.',
          code:'OLLI_ROUTINE_TRIAL_CANCEL_REASON_REQUIRED',
        });
      }
      if(safeText(structuredCommand?.action,40)!=='cancel_trial'){
        return res.status(400).json({
          error:'structured_trial_cancel_prepare에는 cancel_trial 구조화 명령이 필요합니다.',
          code:'OLLI_ROUTINE_TRIAL_CANCEL_COMMAND_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const result=await runtimeModule.runStructuredTrialCancelPrepare({
        requestContext,
        structuredCommand,
        sourceMessageId,
        sourceMessageText:message,
        reasonMessageId,
        reasonMessageText,
        reason,
      });
      return res.status(200).json({
        ok:true,
        mode:'structured_trial_cancel_prepare',
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        choiceRequired:result?.choiceRequired || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'structured_trial_update_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
        ? body.structuredCommand
        : null;
      if(!message){
        return res.status(400).json({
          error:'structured_trial_update_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_ROUTINE_TRIAL_UPDATE_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'structured_trial_update_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_ROUTINE_TRIAL_UPDATE_SOURCE_REQUIRED',
        });
      }
      if(safeText(structuredCommand?.action,40)!=='update_trial'){
        return res.status(400).json({
          error:'structured_trial_update_prepare에는 update_trial 구조화 명령이 필요합니다.',
          code:'OLLI_ROUTINE_TRIAL_UPDATE_COMMAND_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const result=await runtimeModule.runStructuredTrialUpdatePrepare({
        requestContext,
        structuredCommand,
        sourceMessageId,
        sourceMessageText:message,
      });
      return res.status(200).json({
        ok:true,
        mode:'structured_trial_update_prepare',
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'structured_waitlist_update_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
        ? body.structuredCommand
        : null;
      if(!message){
        return res.status(400).json({
          error:'structured_waitlist_update_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_ROUTINE_WAITLIST_UPDATE_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'structured_waitlist_update_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_ROUTINE_WAITLIST_UPDATE_SOURCE_REQUIRED',
        });
      }
      if(safeText(structuredCommand?.action,40)!=='update_waitlist'){
        return res.status(400).json({
          error:'structured_waitlist_update_prepare에는 update_waitlist 구조화 명령이 필요합니다.',
          code:'OLLI_ROUTINE_WAITLIST_UPDATE_COMMAND_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const result=await runtimeModule.runStructuredWaitlistUpdatePrepare({
        requestContext,
        structuredCommand,
        sourceMessageId,
        sourceMessageText:message,
      });
      return res.status(200).json({
        ok:true,
        mode:'structured_waitlist_update_prepare',
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        choiceRequired:result?.choiceRequired || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'structured_waitlist_cancel_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
        ? body.structuredCommand
        : null;
      if(!message){
        return res.status(400).json({
          error:'structured_waitlist_cancel_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_ROUTINE_WAITLIST_CANCEL_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'structured_waitlist_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_ROUTINE_WAITLIST_CANCEL_SOURCE_REQUIRED',
        });
      }
      if(safeText(structuredCommand?.action,40)!=='cancel_waitlist'){
        return res.status(400).json({
          error:'structured_waitlist_cancel_prepare에는 cancel_waitlist 구조화 명령이 필요합니다.',
          code:'OLLI_ROUTINE_WAITLIST_CANCEL_COMMAND_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const result=await runtimeModule.runStructuredWaitlistCancelPrepare({
        requestContext,
        structuredCommand,
        sourceMessageId,
        sourceMessageText:message,
      });
      return res.status(200).json({
        ok:true,
        mode:'structured_waitlist_cancel_prepare',
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'context_resolve') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      if(!message){
        return res.status(400).json({
          error:'context_resolve에는 원문 메시지가 필요합니다.',
          code:'OLLI_CONTEXT_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'context_resolve에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_CONTEXT_SOURCE_MESSAGE_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      await runtimeModule.validatePickupSourceMessage({
        requestContext,
        sourceMessageId,
        sourceMessageText:message,
      });

      const contextRouteModule=await import('./_lib/olli-agent/context-route.cjs');
      const resolveContextualReadRewrite=
        contextRouteModule.resolveContextualReadRewrite ||
        contextRouteModule.default?.resolveContextualReadRewrite;
      if(typeof resolveContextualReadRewrite!=='function'){
        throw new Error('문맥 해석 모듈을 불러오지 못했습니다.');
      }
      const result=await resolveContextualReadRewrite({
        requestContext,
        sourceMessageId,
        currentMessage:message,
        conversation:Array.isArray(body.conversation) ? body.conversation : [],
      });
      return res.status(200).json({
        ok:true,
        mode:'context_resolve',
        usedContext:result?.usedContext===true,
        resolvedText:safeText(result?.resolvedText,5000),
      });
    }

    if (mode === 'context_makeup_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      if(!message){
        return res.status(400).json({
          error:'context_makeup_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_CONTEXT_MAKEUP_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'context_makeup_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_CONTEXT_MAKEUP_SOURCE_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      await runtimeModule.validateMakeupSourceMessage({
        requestContext,
        sourceMessageId,
        sourceMessageText:message,
      });

      const contextRouteModule=await import('./_lib/olli-agent/context-route.cjs');
      const resolveContextualMakeupRewrite=
        contextRouteModule.resolveContextualMakeupRewrite ||
        contextRouteModule.default?.resolveContextualMakeupRewrite;
      if(typeof resolveContextualMakeupRewrite!=='function'){
        throw new Error('보강 문맥 해석 모듈을 불러오지 못했습니다.');
      }
      const resolved=await resolveContextualMakeupRewrite({
        requestContext,
        sourceMessageId,
        currentMessage:message,
        conversation:Array.isArray(body.conversation) ? body.conversation : [],
      });
      const resolvedText=safeText(resolved?.resolvedText,5000);
      if(resolved?.usedContext!==true || !resolvedText){
        return res.status(200).json({
          ok:true,
          mode:'context_makeup_prepare',
          handled:false,
        });
      }

      const routerModule=await import('../../../packages/common/olli-command-router-common.js');
      const routeModule=await import('../../../packages/common/olli-team-talk-agent-route-common.js');
      const router=routerModule.default || routerModule;
      const routeClassifier=routeModule.default || routeModule;
      const route=typeof routeClassifier?.classify==='function'
        ? routeClassifier.classify(resolvedText,{router})
        : null;
      if(safeText(route?.key,40)!=='makeup_add'){
        return res.status(200).json({
          ok:true,
          mode:'context_makeup_prepare',
          handled:false,
        });
      }

      const privacyModule=await import('./_lib/olli-agent/privacy.cjs');
      const prepared=await privacyModule.prepareAgentPrivacyInput(resolvedText,requestContext);
      const agentContext=contextModule.toAgentRunContext(requestContext);
      const result=await runtimeModule.runMakeupPrepareAgent({
        agentContext,
        requestContext,
        preparedPrivacy:prepared,
        requestId:'team-chat-message:'+sourceMessageId,
        replyToMessageId:sourceMessageId,
        requirePersistedMessage:true,
      });

      return res.status(200).json({
        ok:true,
        mode:'context_makeup_prepare',
        handled:true,
        ready:result.ready===true,
        message:result.persistedMessage,
        output:safeText(result.output,12000),
        interactionStatus:safeText(result.interactionStatus,40),
        interaction:result.interaction || null,
        recoveredAfterPersist:result.recoveredAfterPersist===true,
      });
    }

    if (mode === 'route_outcome') {
      const observabilityModule = await import('./_lib/olli-agent/observability.cjs');
      const emitRouteOutcomeLog =
        observabilityModule.emitRouteOutcomeLog ||
        observabilityModule.default?.emitRouteOutcomeLog;
      const accepted = typeof emitRouteOutcomeLog === 'function'
        ? emitRouteOutcomeLog({
            surface:safeText(body.surface, 20),
            outcome:safeText(body.outcome, 40),
            routeKey:safeText(body.routeKey || body.route_key, 80),
            sharedRouteKey:safeText(body.sharedRouteKey || body.shared_route_key, 80),
            classifierAvailable:body.classifierAvailable === true || body.classifier_available === true,
          })
        : false;
      if (!accepted) {
        return res.status(400).json({
          error:'지원하지 않는 route outcome 관찰 값입니다.',
          code:'OLLI_AGENT_ROUTE_OUTCOME_INVALID',
        });
      }
      return res.status(200).json({ ok:true, mode:'route_outcome' });
    }

    if (mode === 'context_read' || mode === 'timetable_read' || mode === 'schedule_read' || mode === 'attendance_read' || mode === 'pickup_read') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      if(!message){
        return res.status(400).json({
          error:mode+'에는 원문 메시지가 필요합니다.',
          code:'OLLI_AGENT_READ_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:mode+'에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_AGENT_READ_SOURCE_MESSAGE_REQUIRED',
        });
      }

      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      await runtimeModule.validatePickupSourceMessage({
        requestContext,
        sourceMessageId,
        sourceMessageText:message,
      });

      const privacyModule=await import('./_lib/olli-agent/privacy.cjs');
      const agentContext=contextModule.toAgentRunContext(requestContext);

      if(mode==='context_read'){
        let contextPrivacy;
        try{
          const sessionModule=await import('./_lib/olli-agent/session.cjs');
          const subjectSession=sessionModule.createOlliAgentSession({
            requestContext,
            surface:'team_talk',
            runKey:'team-chat-message:'+String(sourceMessageId),
          });
          contextPrivacy=await privacyModule.prepareAgentContextReadPrivacyInput(
            message,
            Array.isArray(body.conversation) ? body.conversation : [],
            requestContext,
            {session:subjectSession}
          );
        }catch(sessionError){
          if(!String(sessionError?.code||'').startsWith('OLLI_AGENT_SESSION_')) throw sessionError;
          contextPrivacy=await privacyModule.prepareAgentContextReadPrivacyInput(
            message,
            Array.isArray(body.conversation) ? body.conversation : [],
            requestContext
          );
        }

        const result=await runtimeModule.runContextualReadAgent({
          agentContext,
          requestContext,
          preparedPrivacy:contextPrivacy.preparedPrivacy,
          agentInput:contextPrivacy.agentInput,
        });
        if(result?.handled!==true){
          return res.status(200).json({
            ok:true,
            mode:'context_read',
            handled:false,
          });
        }
        return res.status(200).json({
          ok:true,
          mode:'context_read',
          handled:true,
          contextResolved:true,
          output:safeText(result?.output,12000),
        });
      }

      const executionMessage=message;
      const effectiveMode=mode;
      const readIntent=mode==='timetable_read'
        ? (body.readIntent && typeof body.readIntent==='object' ? body.readIntent : null)
        : null;

      if(effectiveMode==='timetable_read' && !readIntent){
        return res.status(400).json({
          error:'timetable_read에는 Router가 확정한 readIntent가 필요합니다.',
          code:'OLLI_AGENT_TIMETABLE_READ_INTENT_REQUIRED',
        });
      }

      let prepared;
      try{
        const sessionModule=await import('./_lib/olli-agent/session.cjs');
        const subjectSession=sessionModule.createOlliAgentSession({
          requestContext,
          surface:'team_talk',
          runKey:'team-chat-message:'+String(sourceMessageId),
        });
        const sessionPrivacy=await privacyModule.prepareAgentReadPrivacyInput(
          executionMessage,
          requestContext,
          {session:subjectSession}
        );
        prepared=sessionPrivacy.preparedPrivacy;
      }catch(sessionError){
        if(!String(sessionError?.code||'').startsWith('OLLI_AGENT_SESSION_')) throw sessionError;
        prepared=await privacyModule.prepareAgentPrivacyInput(executionMessage,requestContext);
      }
      let result;

      if(effectiveMode==='timetable_read'){
        result=await runtimeModule.runTimetableRead({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:executionMessage,
          readIntent,
          sourceValidated:true,
        });
      }else if(effectiveMode==='schedule_read'){
        result=await runtimeModule.runStudentScheduleRead({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:executionMessage,
          sourceValidated:true,
        });
      }else if(effectiveMode==='attendance_read'){
        result=await runtimeModule.runAttendanceRead({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:executionMessage,
          sourceValidated:true,
        });
      }else{
        result=await runtimeModule.runPickupRead({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:executionMessage,
          sourceValidated:true,
        });
      }

      return res.status(200).json({
        ok:true,
        mode:effectiveMode,
        handled:true,
        contextResolved:false,
        output:safeText(result?.output,12000),
      });
    }

    if (mode === 'timetable_admin_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      if(!message){
        return res.status(400).json({
          error:'timetable_admin_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_AGENT_TIMETABLE_ADMIN_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'timetable_admin_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_AGENT_TIMETABLE_ADMIN_SOURCE_REQUIRED',
        });
      }
      const privacyModule=await import('./_lib/olli-agent/privacy.cjs');
      const prepared=await privacyModule.prepareAgentPrivacyInput(message,requestContext);
      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const result=await runtimeModule.runTimetableAdminPrepare({
        requestContext,
        preparedPrivacy:prepared,
        sourceMessageId,
        sourceMessageText:message,
      });
      return res.status(200).json({
        ok:true,
        mode,
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        choiceRequired:result?.choiceRequired || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'structured_timetable_admin_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
        ? body.structuredCommand
        : null;
      if(!message){
        return res.status(400).json({
          error:'structured_timetable_admin_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_ROUTINE_TIMETABLE_ADMIN_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'structured_timetable_admin_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_ROUTINE_TIMETABLE_ADMIN_SOURCE_REQUIRED',
        });
      }
      const privacyModule=await import('./_lib/olli-agent/privacy.cjs');
      const prepared=await privacyModule.prepareAgentPrivacyInput(message,requestContext);
      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const result=await runtimeModule.runStructuredTimetableAdminPrepare({
        requestContext,
        preparedPrivacy:prepared,
        structuredCommand,
        sourceMessageId,
        sourceMessageText:message,
      });
      return res.status(200).json({
        ok:true,
        mode,
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'attendance_status_prepare') {
      const message=safeText(body.message,5000);
      const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
      if(!message){
        return res.status(400).json({
          error:'attendance_status_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_AGENT_ATTENDANCE_STATUS_MESSAGE_REQUIRED',
        });
      }
      if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
        return res.status(400).json({
          error:'attendance_status_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_AGENT_ATTENDANCE_STATUS_SOURCE_REQUIRED',
        });
      }
      const privacyModule=await import('./_lib/olli-agent/privacy.cjs');
      const prepared=await privacyModule.prepareAgentPrivacyInput(message,requestContext);
      const runtimeModule=await import('./_lib/olli-agent/runtime.cjs');
      const agentContext=contextModule.toAgentRunContext(requestContext);
      const result=await runtimeModule.runAttendanceStatusPrepare({
        agentContext,
        requestContext,
        preparedPrivacy:prepared,
        sourceMessageId,
        sourceMessageText:message,
      });
      return res.status(200).json({
        ok:true,
        mode,
        ready:result?.ready===true,
        message:result?.persistedMessage || null,
        recoveredAfterPersist:result?.recoveredAfterPersist===true,
      });
    }

    if (mode === 'batch_prepare') {
      const message = safeText(body.message, 5000);
      const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
      const rawCommands = Array.isArray(body.commands) ? body.commands : [];
      if (!message) {
        return res.status(400).json({
          error:'batch_prepare에는 원문 메시지가 필요합니다.',
          code:'OLLI_AGENT_BATCH_MESSAGE_REQUIRED',
        });
      }
      if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
        return res.status(400).json({
          error:'batch_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
          code:'OLLI_AGENT_BATCH_SOURCE_MESSAGE_REQUIRED',
        });
      }
      if (rawCommands.length < 2 || rawCommands.length > 3) {
        return res.status(400).json({
          error:'batch_prepare는 한 번에 2개 또는 3개 작업만 지원합니다.',
          code:'OLLI_AGENT_BATCH_COUNT_INVALID',
        });
      }

      const commands = rawCommands.map((item) => {
        const structured=item?.structuredCommand && typeof item.structuredCommand==='object'
          ? item.structuredCommand
          : {};
        const selection=item?.structuredSelection && typeof item.structuredSelection==='object'
          ? item.structuredSelection
          : null;
        return {
          intent:safeText(item?.intent, 80),
          text:safeText(item?.text, 5000),
          reason:safeText(item?.reason, 300),
          reasonMessageId:Number(item?.reasonMessageId || item?.reason_message_id || 0),
          reasonMessageText:safeText(item?.reasonMessageText || item?.reason_message_text, 5000),
          memoNote:safeText(item?.memoNote || item?.memo_note, 5000),
          needsClarification:item?.needsClarification === true,
          structuredCommand:{
            action:safeText(structured.action,40),
            studentName:safeText(structured.studentName || structured.student_name,200),
            division:safeText(structured.division,20),
            dateExpression:safeText(structured.dateExpression || structured.date_expression,200),
            timeSlot:Number(structured.timeSlot || structured.time_slot || 0),
            classGroup:safeText(structured.classGroup || structured.class_group,10).toUpperCase(),
            weekday:Number(structured.weekday || 0),
            classTime:Number(structured.classTime || structured.class_time || 0),
            classMinute:Number(structured.classMinute || structured.class_minute || 0),
            pickupKind:safeText(structured.pickupKind || structured.pickup_kind,20),
            pickupLabel:safeText(structured.pickupLabel || structured.pickup_label,500),
            pickupTime:safeText(structured.pickupTime || structured.pickup_time,20),
            sourceDateExpression:safeText(structured.sourceDateExpression || structured.source_date_expression,200),
            sourceWeekday:Number(structured.sourceWeekday || structured.source_weekday || 0),
            sourceTimeSlot:Number(structured.sourceTimeSlot || structured.source_time_slot || 0),
            sourceMinute:Number(structured.sourceMinute || structured.source_minute || 0),
            sourceClassGroup:safeText(structured.sourceClassGroup || structured.source_class_group,10).toUpperCase(),
            targetDateExpression:safeText(structured.targetDateExpression || structured.target_date_expression,200),
            targetWeekday:Number(structured.targetWeekday || structured.target_weekday || 0),
            targetTimeSlot:Number(structured.targetTimeSlot || structured.target_time_slot || 0),
            targetMinute:Number(structured.targetMinute || structured.target_minute || 0),
            targetClassGroup:safeText(structured.targetClassGroup || structured.target_class_group,10).toUpperCase(),
            reason:safeText(structured.reason,1000),
            memoNote:safeText(structured.memoNote || structured.memo_note,1000),
          },
          structuredSelection:selection
            ? {
                sessionDate:safeText(selection.sessionDate || selection.session_date,20),
                timeSlot:Number(selection.timeSlot || selection.time_slot || 0),
                classGroup:safeText(selection.classGroup || selection.class_group,10).toUpperCase(),
                division:safeText(selection.division,20),
                weekday:Number(selection.weekday || 0),
                classTime:Number(selection.classTime || selection.class_time || 0),
              }
            : null,
          contextText:safeText(item?.contextText || item?.context_text,5000),
          clarificationMessageId:Number(item?.clarificationMessageId || item?.clarification_message_id || 0),
          clarificationMessageText:safeText(item?.clarificationMessageText || item?.clarification_message_text,5000),
        };
      });

      const runtimeModule = await import('./_lib/olli-agent/runtime.cjs');
      const result = await runtimeModule.runBatchPrepare({
        requestContext,
        sourceMessageId,
        sourceMessageText:message,
        commands,
      });
      return res.status(200).json({
        ok:true,
        mode:'batch_prepare',
        ready:result.ready === true,
        messages:Array.isArray(result.messages) ? result.messages : [],
      });
    }

    if (mode === 'privacy_probe' || mode === 'profile_probe' || mode === 'schedule_probe' || mode === 'records_probe' || mode === 'availability_probe' || mode === 'attendance_probe' || mode === 'pickups_probe' || mode === 'memo_prepare_probe' || mode === 'memo_prepare' || mode === 'structured_memo_prepare' || mode === 'absence_prepare_probe' || mode === 'absence_prepare' || mode === 'class_once_prepare_probe' || mode === 'class_once_prepare' || mode === 'makeup_prepare_probe' || mode === 'makeup_update_prepare_probe' || mode === 'makeup_update_prepare' || mode === 'makeup_cancel_prepare_probe' || mode === 'makeup_cancel_prepare' || mode === 'makeup_prepare' || mode === 'trial_add_prepare_probe' || mode === 'trial_add_prepare' || mode === 'trial_cancel_prepare_probe' || mode === 'trial_cancel_prepare' || mode === 'trial_update_prepare_probe' || mode === 'trial_update_prepare' || mode === 'waitlist_add_prepare_probe' || mode === 'waitlist_add_prepare' || mode === 'waitlist_update_prepare_probe' || mode === 'waitlist_update_prepare' || mode === 'waitlist_cancel_prepare_probe' || mode === 'waitlist_cancel_prepare' || mode === 'move_prepare_probe' || mode === 'move_prepare' || mode === 'move_cancel_prepare_probe' || mode === 'move_cancel_prepare' || mode === 'structured_move_cancel_prepare' || mode === 'pickup_prepare_probe' || mode === 'pickup_update_prepare_probe' || mode === 'pickup_cancel_prepare_probe' || mode === 'pickup_cancel_prepare' || mode === 'pickup_update_prepare' || mode === 'pickup_prepare') {
      const message = safeText(body.message, 5000);
      if (!message) {
        return res.status(400).json({
          error: mode + '에는 확인할 메시지가 필요합니다.',
          code: 'OLLI_AGENT_MESSAGE_REQUIRED',
        });
      }

      let prepared;
      if (mode === 'memo_prepare_probe' || mode === 'memo_prepare' || mode === 'structured_memo_prepare') {
        const privacyModule = await import('./_lib/olli-agent/privacy.cjs');
        const memoNote = safeText(body.memoNote || body.memo_note, 5000);
        prepared = await privacyModule.prepareTimetableMemoPrivacyInput(
          message,
          memoNote,
          requestContext
        );
      } else if (mode === 'makeup_cancel_prepare_probe' || mode === 'makeup_cancel_prepare') {
        const privacyModule = await import('./_lib/olli-agent/privacy.cjs');
        const reason = safeText(body.reason, 300);
        prepared = await privacyModule.prepareMakeupCancelPrivacyInput(
          message,
          reason,
          requestContext
        );
      } else if (mode === 'absence_prepare_probe' || mode === 'absence_prepare') {
        const privacyModule = await import('./_lib/olli-agent/privacy.cjs');
        const reason = safeText(body.reason, 300);
        prepared = await privacyModule.prepareAbsencePrivacyInput(
          message,
          reason,
          requestContext
        );
      } else if (mode === 'trial_cancel_prepare_probe' || mode === 'trial_cancel_prepare') {
        const trialPrivacyModule = await import('./_lib/olli-agent/trial-guest-privacy.cjs');
        const reason = safeText(body.reason, 300);
        prepared = trialPrivacyModule.prepareTrialCancelPrivacyInput(message, reason);
      } else if (mode === 'trial_add_prepare_probe' || mode === 'trial_add_prepare' || mode === 'trial_update_prepare_probe' || mode === 'trial_update_prepare') {
        const trialPrivacyModule = await import('./_lib/olli-agent/trial-guest-privacy.cjs');
        prepared = trialPrivacyModule.prepareTrialGuestPrivacyInput(message, requestContext);
      } else if (
        mode === 'waitlist_add_prepare_probe' || mode === 'waitlist_add_prepare' ||
        mode === 'waitlist_update_prepare_probe' || mode === 'waitlist_update_prepare' ||
        mode === 'waitlist_cancel_prepare_probe' || mode === 'waitlist_cancel_prepare'
      ) {
        const privacyModule = await import('./_lib/olli-agent/privacy.cjs');
        prepared = await privacyModule.prepareAgentPrivacyInput(message, requestContext);
        if (!Array.isArray(prepared?.subjectRefs) || prepared.subjectRefs.length === 0) {
          const guestPrivacyModule = await import('./_lib/olli-agent/waitlist-guest-privacy.cjs');
          prepared = guestPrivacyModule.prepareWaitlistGuestPrivacyInput(message);
        }
      } else {
        const privacyModule = await import('./_lib/olli-agent/privacy.cjs');
        prepared = await privacyModule.prepareAgentPrivacyInput(
          message,
          requestContext
        );
      }

      if (mode === 'privacy_probe') {
        return res.status(200).json({
          ok: true,
          mode: 'privacy_probe',
          safeText: prepared.safeText,
          subjectRefs: prepared.subjectRefs,
          needsDisambiguation: prepared.needsDisambiguation,
          ambiguousCount: prepared.ambiguousCount,
          privacy: prepared.privacy,
        });
      }

      const runtimeModule = await import('./_lib/olli-agent/runtime.cjs');
      const agentContext = contextModule.toAgentRunContext(requestContext);
      let probe;
      if (mode === 'profile_probe') {
        probe = await runtimeModule.runStudentProfileProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
        });
      } else if (mode === 'schedule_probe') {
        probe = await runtimeModule.runStudentScheduleProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
        });
      } else if (mode === 'records_probe') {
        probe = await runtimeModule.runRecentRecordsProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
        });
      } else if (mode === 'availability_probe') {
        probe = await runtimeModule.runScheduleAvailabilityProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
        });
      } else if (mode === 'attendance_probe') {
        probe = await runtimeModule.runAttendanceProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
        });
      } else if (mode === 'pickups_probe') {
        probe = await runtimeModule.runPickupProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
        });
      } else if (mode === 'memo_prepare_probe') {
        const requestId = safeText(body.requestId || body.request_id, 160);
        const memoNote = safeText(body.memoNote || body.memo_note, 5000);
        if (!requestId) {
          return res.status(400).json({
            error: 'memo_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code: 'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe = await runtimeModule.runTimetableMemoPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          requestId,
          memoNote,
        });
      } else if (mode === 'memo_prepare') {
        const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
        const memoNote = safeText(body.memoNote || body.memo_note, 5000);
        if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
          return res.status(400).json({
            error: 'memo_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code: 'OLLI_AGENT_TIMETABLE_MEMO_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe = await runtimeModule.runTimetableMemoPrepare({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          sourceMessageId,
          sourceMessageText: message,
          memoNote,
        });
        return res.status(200).json({
          ok:true,
          mode:'memo_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          choiceRequired:probe.choiceRequired || null,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      } else if (mode === 'structured_memo_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
          ? body.structuredCommand
          : null;
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'structured_memo_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_ROUTINE_TIMETABLE_MEMO_SOURCE_REQUIRED',
          });
        }
        probe=await runtimeModule.runStructuredTimetableMemoPrepare({
          requestContext,
          preparedPrivacy:prepared,
          structuredCommand,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'structured_memo_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          choiceRequired:probe.choiceRequired || null,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'absence_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,180);
        const reason=safeText(body.reason,300);
        if(!requestId){
          return res.status(400).json({
            error:'absence_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        if(!reason){
          return res.status(400).json({
            error:'absence_prepare_probe에는 결석 사유가 필요합니다.',
            code:'OLLI_AGENT_ABSENCE_REASON_REQUIRED',
          });
        }
        probe=await runtimeModule.runAbsencePrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
          reason,
        });
      } else if (mode === 'absence_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        const reasonMessageId=Number(body.reasonMessageId || body.reason_message_id || 0);
        const reasonMessageText=safeText(body.reasonMessageText || body.reason_message_text,5000);
        const reason=safeText(body.reason,300);
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'absence_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_ABSENCE_SOURCE_MESSAGE_REQUIRED',
          });
        }
        if(!Number.isSafeInteger(reasonMessageId)||reasonMessageId<=0||!reasonMessageText||!reason){
          return res.status(400).json({
            error:'absence_prepare에는 저장된 결석 사유 메시지와 사유가 필요합니다.',
            code:'OLLI_AGENT_ABSENCE_REASON_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runAbsencePrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
          reasonMessageId,
          reasonMessageText,
          reason,
        });
        return res.status(200).json({
          ok:true,
          mode:'absence_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'class_once_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,160);
        if(!requestId){
          return res.status(400).json({
            error:'class_once_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe=await runtimeModule.runClassOncePrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
        });
      } else if (mode === 'class_once_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'class_once_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_CLASS_ONCE_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runClassOncePrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'class_once_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'makeup_prepare_probe') {
        const requestId = safeText(body.requestId || body.request_id, 160);
        if (!requestId) {
          return res.status(400).json({
            error: 'makeup_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code: 'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe = await runtimeModule.runMakeupPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          requestId,
        });
      } else if (mode === 'makeup_update_prepare_probe') {
        const requestId = safeText(body.requestId || body.request_id, 160);
        if (!requestId) {
          return res.status(400).json({
            error: 'makeup_update_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code: 'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe = await runtimeModule.runMakeupUpdatePrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          requestId,
        });
      } else if (mode === 'makeup_update_prepare') {
        const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
        if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
          return res.status(400).json({
            error: 'makeup_update_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code: 'OLLI_AGENT_MAKEUP_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe = await runtimeModule.runMakeupUpdatePrepare({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          sourceMessageId,
          sourceMessageText: message,
        });
        return res.status(200).json({
          ok:true,
          mode:'makeup_update_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      } else if (mode === 'makeup_cancel_prepare_probe') {
        const requestId = safeText(body.requestId || body.request_id, 180);
        const reason = safeText(body.reason, 300);
        if (!requestId) {
          return res.status(400).json({
            error: 'makeup_cancel_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code: 'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        if (!reason) {
          return res.status(400).json({
            error: 'makeup_cancel_prepare_probe에는 보강 취소 사유가 필요합니다.',
            code: 'OLLI_AGENT_MAKEUP_CANCEL_REASON_REQUIRED',
          });
        }
        probe = await runtimeModule.runMakeupCancelPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          requestId,
          reason,
        });
      } else if (mode === 'makeup_cancel_prepare') {
        const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
        const reasonMessageId = Number(body.reasonMessageId || body.reason_message_id || 0);
        const reasonMessageText = safeText(body.reasonMessageText || body.reason_message_text, 5000);
        const reason = safeText(body.reason, 300);
        if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
          return res.status(400).json({
            error: 'makeup_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code: 'OLLI_AGENT_MAKEUP_SOURCE_MESSAGE_REQUIRED',
          });
        }
        if (!Number.isSafeInteger(reasonMessageId) || reasonMessageId <= 0 || !reasonMessageText || !reason) {
          return res.status(400).json({
            error: 'makeup_cancel_prepare에는 저장된 보강 취소 사유 메시지와 사유가 필요합니다.',
            code: 'OLLI_AGENT_MAKEUP_REASON_MESSAGE_REQUIRED',
          });
        }
        probe = await runtimeModule.runMakeupCancelPrepare({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          sourceMessageId,
          sourceMessageText: message,
          reasonMessageId,
          reasonMessageText,
          reason,
        });
        return res.status(200).json({
          ok:true,
          mode:'makeup_cancel_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      } else if (mode === 'makeup_prepare') {
        const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
        if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
          return res.status(400).json({
            error: 'makeup_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code: 'OLLI_AGENT_MAKEUP_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe = await runtimeModule.runMakeupPrepare({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          sourceMessageId,
          sourceMessageText: message,
        });
        return res.status(200).json({
          ok:true,
          mode:'makeup_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          output:safeText(probe.output,12000),
          interactionStatus:safeText(probe.interactionStatus,40),
          interaction:probe.interaction || null,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      } else if (mode === 'trial_add_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,160);
        if(!requestId){
          return res.status(400).json({
            error:'trial_add_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe=await runtimeModule.runTrialAddPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
        });
      } else if (mode === 'trial_add_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'trial_add_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_TRIAL_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runTrialAddPrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'trial_add_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'trial_cancel_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,200);
        const reason=safeText(body.reason,300);
        if(!requestId){
          return res.status(400).json({
            error:'trial_cancel_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        if(!reason){
          return res.status(400).json({
            error:'trial_cancel_prepare_probe에는 체험 취소 사유가 필요합니다.',
            code:'OLLI_AGENT_TRIAL_CANCEL_REASON_REQUIRED',
          });
        }
        probe=await runtimeModule.runTrialCancelPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
          reason,
        });
      } else if (mode === 'trial_cancel_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        const reasonMessageId=Number(body.reasonMessageId || body.reason_message_id || 0);
        const reasonMessageText=safeText(body.reasonMessageText || body.reason_message_text,5000);
        const reason=safeText(body.reason,300);
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'trial_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_TRIAL_SOURCE_MESSAGE_REQUIRED',
          });
        }
        if(!Number.isSafeInteger(reasonMessageId)||reasonMessageId<=0||!reasonMessageText||!reason){
          return res.status(400).json({
            error:'trial_cancel_prepare에는 저장된 체험 취소 사유 메시지와 사유가 필요합니다.',
            code:'OLLI_AGENT_TRIAL_REASON_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runTrialCancelPrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
          reasonMessageId,
          reasonMessageText,
          reason,
        });
        return res.status(200).json({
          ok:true,
          mode:'trial_cancel_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'trial_update_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,160);
        if(!requestId){
          return res.status(400).json({
            error:'trial_update_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe=await runtimeModule.runTrialUpdatePrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
        });
      } else if (mode === 'trial_update_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'trial_update_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_TRIAL_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runTrialUpdatePrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'trial_update_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'waitlist_add_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,160);
        if(!requestId){
          return res.status(400).json({
            error:'waitlist_add_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe=await runtimeModule.runWaitlistAddPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
        });
      } else if (mode === 'waitlist_add_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'waitlist_add_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_WAITLIST_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runWaitlistAddPrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'waitlist_add_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'waitlist_update_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,160);
        if(!requestId){
          return res.status(400).json({
            error:'waitlist_update_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe=await runtimeModule.runWaitlistUpdatePrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
        });
      } else if (mode === 'waitlist_update_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        if(!Number.isSafeInteger(sourceMessageId) || sourceMessageId<=0){
          return res.status(400).json({
            error:'waitlist_update_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_WAITLIST_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runWaitlistUpdatePrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'waitlist_update_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      } else if (mode === 'waitlist_cancel_prepare_probe') {
        const requestId = safeText(body.requestId || body.request_id, 160);
        if (!requestId) {
          return res.status(400).json({
            error: 'waitlist_cancel_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code: 'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe = await runtimeModule.runWaitlistCancelPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          requestId,
        });
      } else if (mode === 'waitlist_cancel_prepare') {
        const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
        if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
          return res.status(400).json({
            error: 'waitlist_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code: 'OLLI_AGENT_WAITLIST_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe = await runtimeModule.runWaitlistCancelPrepare({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          sourceMessageId,
          sourceMessageText: message,
        });
        return res.status(200).json({
          ok:true,
          mode:'waitlist_cancel_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      } else if (mode === 'move_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,160);
        if(!requestId){
          return res.status(400).json({
            error:'move_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe=await runtimeModule.runMovePrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
        });
      } else if (mode === 'move_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'move_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_MOVE_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runMovePrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'move_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'move_cancel_prepare_probe') {
        const requestId=safeText(body.requestId || body.request_id,160);
        if(!requestId){
          return res.status(400).json({
            error:'move_cancel_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code:'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe=await runtimeModule.runMoveCancelPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          requestId,
        });
      } else if (mode === 'move_cancel_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'move_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_AGENT_MOVE_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe=await runtimeModule.runMoveCancelPrepare({
          agentContext,
          requestContext,
          preparedPrivacy:prepared,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'move_cancel_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          choiceRequired:probe.choiceRequired || null,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'structured_move_cancel_prepare') {
        const sourceMessageId=Number(body.sourceMessageId || body.source_message_id || 0);
        const structuredCommand=body.structuredCommand && typeof body.structuredCommand==='object'
          ? body.structuredCommand
          : null;
        if(!Number.isSafeInteger(sourceMessageId)||sourceMessageId<=0){
          return res.status(400).json({
            error:'structured_move_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code:'OLLI_ROUTINE_MOVE_CANCEL_SOURCE_REQUIRED',
          });
        }
        probe=await runtimeModule.runStructuredMoveCancelPrepare({
          requestContext,
          preparedPrivacy:prepared,
          structuredCommand,
          sourceMessageId,
          sourceMessageText:message,
        });
        return res.status(200).json({
          ok:true,
          mode:'structured_move_cancel_prepare',
          ready:probe.ready===true,
          message:probe.persistedMessage,
          choiceRequired:probe.choiceRequired || null,
          recoveredAfterPersist:probe.recoveredAfterPersist===true,
        });
      } else if (mode === 'pickup_prepare_probe') {
        const requestId = safeText(body.requestId || body.request_id, 160);
        if (!requestId) {
          return res.status(400).json({
            error: 'pickup_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code: 'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe = await runtimeModule.runPickupPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          requestId,
        });
      } else if (mode === 'pickup_update_prepare_probe') {
        const requestId = safeText(body.requestId || body.request_id, 160);
        if (!requestId) {
          return res.status(400).json({
            error: 'pickup_update_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code: 'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe = await runtimeModule.runPickupUpdatePrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          requestId,
        });
      } else if (mode === 'pickup_cancel_prepare_probe') {
        const requestId = safeText(body.requestId || body.request_id, 160);
        if (!requestId) {
          return res.status(400).json({
            error: 'pickup_cancel_prepare_probe에는 재시도 중복 방지용 requestId가 필요합니다.',
            code: 'OLLI_AGENT_REQUEST_ID_REQUIRED',
          });
        }
        probe = await runtimeModule.runPickupCancelPrepareProbe({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          requestId,
        });
      } else if (mode === 'pickup_cancel_prepare') {
        const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
        if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
          return res.status(400).json({
            error: 'pickup_cancel_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code: 'OLLI_AGENT_PICKUP_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe = await runtimeModule.runPickupCancelPrepare({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          sourceMessageId,
          sourceMessageText: message,
        });
        return res.status(200).json({
          ok:true,
          mode:'pickup_cancel_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      } else if (mode === 'pickup_update_prepare') {
        const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
        if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
          return res.status(400).json({
            error: 'pickup_update_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code: 'OLLI_AGENT_PICKUP_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe = await runtimeModule.runPickupUpdatePrepare({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          sourceMessageId,
          sourceMessageText: message,
        });
        return res.status(200).json({
          ok:true,
          mode:'pickup_update_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      } else {
        const sourceMessageId = Number(body.sourceMessageId || body.source_message_id || 0);
        if (!Number.isSafeInteger(sourceMessageId) || sourceMessageId <= 0) {
          return res.status(400).json({
            error: 'pickup_prepare에는 저장된 원문 Team Chat message id가 필요합니다.',
            code: 'OLLI_AGENT_PICKUP_SOURCE_MESSAGE_REQUIRED',
          });
        }
        probe = await runtimeModule.runPickupPrepare({
          agentContext,
          requestContext,
          preparedPrivacy: prepared,
          sourceMessageId,
          sourceMessageText: message,
        });
        return res.status(200).json({
          ok:true,
          mode:'pickup_prepare',
          ready:probe.ready === true,
          message:probe.persistedMessage,
          recoveredAfterPersist:probe.recoveredAfterPersist === true,
        });
      }

      return res.status(200).json({
        ok: true,
        mode,
        ready: probe.ready === true,
        model: probe.model,
        nodeVersion: probe.nodeVersion,
        output: probe.output,
        subjectRefs: prepared.subjectRefs,
        privacy: prepared.privacy,
      });
    }

    const runtimeModule = await import('./_lib/olli-agent/runtime.cjs');
    const agentContext = contextModule.toAgentRunContext(requestContext);
    const probe = await runtimeModule.runFoundationProbe(agentContext);

    return res.status(200).json({
      ok: true,
      mode: 'probe',
      ready: probe.ready === true,
      model: probe.model,
      nodeVersion: probe.nodeVersion,
      output: probe.output,
    });
  } catch (error) {
    const statusCode = Number(error?.statusCode || 500);
    console.error('[OLLI Agent] request failed:', safeText(error?.code || error?.name || 'ERROR', 80));

    return res.status(statusCode).json({
      error: error?.message || '올리 Agent 서버 오류가 발생했습니다.',
      code: safeText(error?.code || 'OLLI_AGENT_ERROR', 80),
    });
  }
}
