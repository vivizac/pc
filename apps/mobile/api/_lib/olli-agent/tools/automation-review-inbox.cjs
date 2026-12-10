'use strict';

const { createHash } = require('node:crypto');
const { callSupabaseRpc } = require('../supabase-rpc.cjs');
const { previewMakeupRequest,previewTrialRequest } = require('./makeup-automation-preview.cjs');
const { consultationReviewPreview } = require('./consultation-review-preview.cjs');
const { normalizeDateRange } = require('./availability-tools.cjs');
const { previewRegularMove } = require('./regular-move-review-preview.cjs');

function digest(input) {
  return createHash('sha256').update(input).digest('hex');
}
function invalid(code, statusCode = 400) {
  const error = new Error(code);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}
function normalizedRequest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('INVALID_REQUEST');
  const { division, date = null, recurring = false, weekday = 0, timeSlot = 0, classGroup = '' } = raw;
  if (
    !['kinder','elementary'].includes(division) ||
    !(date === null || (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date))) ||
    typeof recurring !== 'boolean' ||
    !Number.isInteger(weekday) || weekday < 0 || weekday > 6 ||
    !Number.isInteger(timeSlot) || timeSlot < 0 || timeSlot > 12 ||
    !['','A','B'].includes(classGroup)
  ) throw invalid('INVALID_REQUEST');
  return { division,date,recurring,weekday,timeSlot,classGroup };
}
function validRevision(value) {
  return Number.isInteger(value) && value > 0 && value <= 2147483647;
}
function httpCode(code) {
  if (code === 'FORBIDDEN') return 403;
  if (['EVENT_CONFLICT','STALE_REVIEW'].includes(code)) return 409;
  return 400;
}

// Internal staff review only. No external connector can use this route directly.
async function automationReviewInbox({
  requestContext, body, callRpc = callSupabaseRpc, createPreview = previewMakeupRequest,
  source = 'operator_preview',
}) {
  if (!requestContext?.academyId || !requestContext?.sessionToken ||
      !['owner','manager'].includes(requestContext.memberRole)) throw invalid('FORBIDDEN',403);
  if (!['operator_preview','inbox_readonly'].includes(source)) throw invalid('INVALID_SOURCE');
  const args = {
    p_session_token:requestContext.sessionToken,
    p_academy_id:requestContext.academyId,
  };
  let result;
  if (body.operation === 'consultation_preview') {
    return consultationReviewPreview({requestContext,body,callRpc});
  }
  if (body.operation === 'source_check') {
    if(source!=='operator_preview') throw invalid('FORBIDDEN',403);
    if(typeof body.eventKey!=='string'||!/^[a-f0-9]{64}$/.test(body.eventKey)||
      !validRevision(body.revision)||typeof body.studentName!=='string'||
      !body.studentName.trim()||body.studentName.length>80||
      (body.enrollmentId!=null && (typeof body.enrollmentId!=='string'||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.enrollmentId)))) throw invalid('INVALID_REQUEST');
    let date;
    try { date=normalizeDateRange(body.sourceDate,body.sourceDate).startDate; }
    catch (_) { throw invalid('INVALID_REQUEST'); }
    result=await callRpc('olli_automation_source_check',{
      ...args,p_event_key:body.eventKey,p_revision:body.revision,p_student_name:body.studentName.trim(),
      p_source_date:date,p_enrollment_id:body.enrollmentId??null,
    });
  } else if (body.operation === 'list') {
    const {cursor} = body;
    if (cursor != null && (typeof cursor.pending !== 'boolean' ||
      typeof cursor.eventKey !== 'string' || !/^[a-f0-9]{64}$/.test(cursor.eventKey) ||
      typeof cursor.updatedAt !== 'string' || cursor.updatedAt.length > 40 ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(cursor.updatedAt) ||
      !Number.isFinite(Date.parse(cursor.updatedAt)))) throw invalid('INVALID_REQUEST');
    const page = await callRpc('olli_automation_review_inbox',{
      ...args, p_action:'list',
      ...(cursor != null ? {p_draft:{
        pending:cursor.pending, eventKey:cursor.eventKey, updatedAt:cursor.updatedAt,
      }} : {}),
    });
    result = page?.ok === true ? {...page, canCheckConsultation:requestContext.memberRole==='owner'} : page;
  } else if (['prepare','prepare_trial','prepare_move'].includes(body.operation)) {
    const isTrial=body.operation==='prepare_trial';
    const isMove=body.operation==='prepare_move';
    if (typeof body.eventId !== 'string' || !/^[A-Za-z0-9_-]{12,100}$/.test(body.eventId) ||
        !validRevision(body.revision)) throw invalid('INVALID_EVENT');
    const request = normalizedRequest(body.request);
    const eventArgs = {
      ...args, p_event_key:digest(source+(isTrial?':trial:':isMove?':move:':':')+body.eventId),
      p_revision:body.revision, p_fingerprint:digest(JSON.stringify(request)),
    };
    const existing = await callRpc('olli_automation_review_inbox',{ ...eventArgs, p_action:'lookup' });
    if (existing?.ok !== true || existing.item) {
      result = existing;
    } else {
      const preview = await (isTrial?previewTrialRequest:isMove?previewRegularMove:createPreview)({ requestContext, request, callRpc });
      result = await callRpc('olli_automation_review_inbox',{
        ...eventArgs, p_action:'save',
        // No original message, student information, or execution authority is persisted.
        p_draft:{ ...preview, source,
          ...(!isTrial?{division:request.division}:{}),
          ...(isMove && preview.checkedThrough && request.date ? {moveStart:request.date}:{}),
        },
      });
    }
  } else if (body.operation === 'review') {
    if (typeof body.eventKey !== 'string' || !/^[a-f0-9]{64}$/.test(body.eventKey) ||
        !validRevision(body.revision) || !['reviewed','dismissed'].includes(body.decision)) {
      throw invalid('INVALID_REVIEW');
    }
    result = await callRpc('olli_automation_review_inbox',{
      ...args, p_action:'review', p_event_key:body.eventKey, p_revision:body.revision, p_decision:body.decision,
    });
  } else {
    throw invalid('INVALID_OPERATION');
  }
  if (result?.ok !== true) {
    const code = ['FORBIDDEN','EVENT_CONFLICT','STALE_REVIEW'].includes(result?.code)
      ? result.code : 'INBOX_UNAVAILABLE';
    throw invalid(code,code==='INBOX_UNAVAILABLE'?502:httpCode(code));
  }
  return result;
}

module.exports = { automationReviewInbox };
