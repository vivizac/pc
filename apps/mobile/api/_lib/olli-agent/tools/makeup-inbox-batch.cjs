'use strict';

const { automationReviewInbox } = require('./automation-review-inbox.cjs');

const MAX_BATCH=25;

// Trusted server poll input only. Adapter metadata must refer to immutable source IDs /
// ordered versions. Raw messages are not stored or interpreted as commands.
async function runMakeupInboxBatch({
  requestContext, readEvents, isPaused=()=>false, reviewInbox=automationReviewInbox,
}={}) {
  const summary={status:'complete',handled:0,skipped:0,retryRequired:false};
  if (!requestContext?.academyId || !requestContext?.sessionToken ||
      !['owner','manager'].includes(requestContext.memberRole) || typeof readEvents!=='function') {
    return { ...summary,status:'blocked' };
  }
  if (await isPaused()) return { ...summary,status:'paused' };
  let events;
  try {
    events=await readEvents({academyId:requestContext.academyId,limit:MAX_BATCH});
    if (!Array.isArray(events) || events.length>MAX_BATCH) throw new Error('Invalid source batch');
  } catch (_) {
    return {...summary,status:'source_unavailable',retryRequired:true};
  }
  for(const event of events){
    if (await isPaused()) return {...summary,status:'paused'};
    if (!event || event.academyId!==requestContext.academyId || !['makeup','trial'].includes(event.kind)) {
      summary.skipped++;
      continue;
    }
    try {
      await reviewInbox({
        requestContext,source:'inbox_readonly',
        body:{operation:event.kind==='trial'?'prepare_trial':'prepare',eventId:event.id,revision:event.revision,request:event.request},
      });
      summary.handled++;
    } catch(error) {
      if (['INVALID_EVENT','INVALID_REQUEST','EVENT_CONFLICT'].includes(error?.code)) {
        summary.skipped++;
        continue;
      }
      return {...summary,status:'review_unavailable',retryRequired:true};
    }
  }
  return summary;
}

module.exports={runMakeupInboxBatch};
