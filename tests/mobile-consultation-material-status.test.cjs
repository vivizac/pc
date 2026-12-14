const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const core = fs.readFileSync(path.join(root, 'apps/mobile/olli-student-core.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'apps/mobile/index.html'), 'utf8');

function between(begin, end) {
  const start = core.indexOf(begin);
  const stop = core.indexOf(end, start + begin.length);
  assert.ok(start >= 0 && stop > start, 'functions not found: ' + begin);
  return core.slice(start, stop);
}

test('uncached consultation cards show 자료부족 immediately while server refreshes', () => {
  const code = between('function getAcademyConsultationSummaryItemByKey(', 'function setAcademyConsultationSummaryItem(');
  const { getAcademyConsultationSummaryItemByKey } = vm.runInNewContext(
    code + '\n({getAcademyConsultationSummaryItemByKey})',
    {
      academyConsultationSummaryState: { transientItems: {} },
      readAcademyConsultationSummarySnapshot: () => ({ items: {} }),
      normalizeAcademyConsultationSummaryStableItem: () => null,
      getAcademyConsultationSummaryKey: () => 'student',
      window:{OlliConsultationServer:{readCachedStatus:()=>null}},
    }
  );
  assert.equal(getAcademyConsultationSummaryItemByKey('student').status, 'checking');
});

test('local-first labels show only 자료부족 before server response, retaining ready and errors', () => {
  const code = between('function getAcademyConsultationSummaryStatusLabel(', 'function isSummaryFeedbackRowForMonth(');
  const value = vm.runInNewContext(code + '\n({label:getAcademyConsultationSummaryStatusLabel,display:getAcademyConsultationSummaryDisplayStatus})');
  assert.equal(value.label('checking'), '확인중');
  assert.equal(value.label('insufficient'), '자료부족');
  assert.equal(value.label('error'), '확인오류');
  assert.equal(value.label('ready'), '준비완료');
  assert.equal(value.label('generating'), '생성중');
  assert.equal(value.display('checking'), 'checking');
  assert.equal(value.display('generating'), 'checking');
  assert.equal(value.display('ready'), 'ready');
  assert.equal(value.display('error'), 'error');
});

test('old insufficiency snapshot is invalidated when the material rule revision changes', () => {
  const code = between('function getAcademyConsultationSummaryInputsSignature(', 'function createEmptyAcademyConsultationSummarySnapshot(');
  const signature = vm.runInNewContext(code + '\ngetAcademyConsultationSummaryInputsSignature', {
    getOlliConsultationRulesMap: () => ({ repeat: true }),
    readElementaryGroupFeedbackMonthsMap: () => ({}),
    normalizeAcademyConsultationSummarySignatureValue: v => v,
  });
  const parsed = JSON.parse(signature());
  assert.equal(parsed.consultationMaterialsRevision, '20261024-exact-task-linked-summary-v3');
  const reader = between('function readAcademyConsultationSummarySnapshot(', 'function writeAcademyConsultationSummarySnapshot(');
  assert.match(reader, /raw.inputs_signature.*!== empty.inputs_signature/);
});

test('background fetch can run without a visible 확인중 status', () => {
  const source = between('async function runAcademyConsultationSummaryAutoCheck(', 'window.toggleAcademyConsultationSummaryPreview =');
  assert.doesNotMatch(source, /existingState.status === 'generating' \|\| existingState.status === 'checking'/);
  assert.match(source, /inspectConsultationSummaryFromServer/);
  assert.match(source, /await inspectConsultationSummaryFromServer/);
  assert.doesNotMatch(source,/await fetchConsultationSummaryFromServer/);
  assert.match(source, /status:'error'/);
});

test('mobile HTML requests the newly versioned script', () => {
  assert.match(html, /olli-student-core\.js\?v=20261119-quicknote-save-1/);
});

 test('server-confirmed readiness survives a failed local snapshot write', () => {
 const code=between('function normalizeAcademyConsultationSummaryStableItem(', 'function pruneAcademyConsultationSummarySnapshot(');
 const sandbox={academyConsultationSummaryState:{transientItems:{}},readAcademyConsultationSummarySnapshot:()=>({items:{}}),
 writeAcademyConsultationSummarySnapshot:()=>false,getAcademyConsultationMonthKey:()=> '2026-12',
 getAcademyConsultationSummaryInputsSignature:()=> 'rules',window:{OlliConsultationServer:{readCachedStatus:()=>null,writeCachedStatus:()=>false}}};
 vm.runInNewContext(code+';this.setItem=setAcademyConsultationSummaryItem;this.getItem=getAcademyConsultationSummaryItemByKey;',sandbox);
 const result=sandbox.setItem('academy|student|every_6|2026-12',{status:'ready',feedbackId:64,content:'saved on server'});
 assert.equal(result.persisted,false);
 assert.equal(sandbox.getItem('academy|student|every_6|2026-12').status,'ready');
 assert.equal(sandbox.getItem('academy|student|every_6|2026-12').feedbackId,64);
 });
