'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const consultationCore = fs.readFileSync(path.join(__dirname, '../packages/common/olli-consultation-task-core.js'), 'utf8');
const managementUI = fs.readFileSync(path.join(__dirname, '../apps/pc/pc-student-management.js'), 'utf8');

function renderConsultationCard(enrolledMonthsAgo, ruleLabels, isOwner = false) {
  const panel = { innerHTML: '' };
  const now = new Date();
  const enrollmentDate = enrolledMonthsAgo == null
    ? null
    : new Date(now.getFullYear(), now.getMonth() - enrolledMonthsAgo, 1);
  const student = { id: 'test-student', name: '테스트학생', type: 'kinder' };
  const context = {
    Date,
    console,
    window: { OlliConsultationMessages: { isOwner: () => isOwner } },
    document: {
      getElementById: (id) => id === 'pcAcademyDetailPanel' ? panel : null,
      querySelectorAll: () => []
    },
    getDueConsultationRuleLabelsForStudent: () => ruleLabels,
    getStudentEnrollmentDateForStats: () => enrollmentDate,
    getOlliConsultationRuleShortLabel: (label) => String(label).replace(/(후|마다)$/, ''),
    escapeHtml: (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  };
  vm.createContext(context);
  vm.runInContext(consultationCore, context, { filename: 'olli-consultation-task-core.js' });
  vm.runInContext(managementUI, context, { filename: 'pc-student-management.js' });
  context.window.OlliPcStudentManagement.renderConsultationPanel([student]);
  return panel.innerHTML;
}

for (const months of [1, 6, 12, 18, 24, 30]) {
  test(`consultation student card shows actual enrollment tenure at ${months} months`, () => {
    const html = renderConsultationCard(months, ['6개월마다', '12개월마다']);
    assert.match(html, new RegExp('recordAcademyRuleChip">' + months + '개월</span>'));
    assert.equal((html.match(/recordAcademyRuleChip/g) || []).length, 1, 'only the elapsed-month badge is shown');
    assert.match(html, /recordAcademyConsultStatusChip checking/);
    assert.match(html, /확인중/);
    assert.doesNotMatch(html, /자료부족/);
  });
}

test('consultation card keeps tenure and summary status without any completion button',()=>{
  const html=renderConsultationCard(24,['6개월마다']);
  assert.match(html,/recordAcademyRuleChip">24개월</);
  assert.match(html,/확인중/);
  assert.doesNotMatch(html,/자료부족/);
  assert.doesNotMatch(html,/aria-pressed="true"|onclick="toggleAcademyConsultationCompleted|>완료<\/button>/);
});
test('unknown enrollment date falls back to existing rule label', () => {
  const html = renderConsultationCard(null, ['6개월마다']);
  assert.match(html, /recordAcademyRuleChip">6개월</);
});

test('PC consultation list omits reservation notice card even for academy owners', () => {
  const html = renderConsultationCard(6, ['6개월마다'], true);
  assert.doesNotMatch(html, /상담 예약 안내|recordAcademyConsultCompleteBtn|OlliConsultationMessages\.open/);
  assert.match(html, /pcAcademyConsultationList/);
  assert.match(html, /recordAcademyConsultListItem/);
});

test('PC consultation panel retains fixed height and scrolls its student list', () => {
  const css = fs.readFileSync(path.join(__dirname, '../apps/pc/pc-student-management.css'), 'utf8');
  assert.match(css, /\.pcAcademyDetailPanel\{[^}]*height:100%;min-height:0;max-height:none/);
  assert.match(css, /\.recordBodyNew\.pcAcademyLayout \.pcAcademyDetailPanel\{display:flex;flex-direction:column;\}/);
  assert.match(css, /\.pcAcademyConsultationList\{[^}]*flex:1 1 auto;min-height:0;overflow-y:auto/);
  assert.doesNotMatch(css, /\.pcAcademyDetailPanel\{position:static;min-height:auto;max-height:none;\}/);
});


test('PC consultation month navigation remains read-only and crosses the year boundary', async () => {
  const now = new Date();
  const panel = {innerHTML:''};
  const enrolled = new Date(now.getFullYear(), now.getMonth()-12, 1);
  const student = {id:'test-student',name:'월조회학생',type:'kinder'};
  const statOnly = {...student,id:'stat',name:'통계학생',is_stat_only:true};
  const state = {section:'academy',academyFilter:'all',searchValues:{academy:''}};
  const requests = [];
  const window = {OlliPcCore:{state,renderContext(){}},OlliConsultationServer:{
    getPrimaryTask(_student,_months,date){return {key:'task-'+date.getFullYear()+'-'+date.getMonth()};},
    getCacheKey(_academy,task){return task?.key||'';},
    readCachedStatus(){return null;},
    async checkSummaryStatus(_student,task){requests.push(task.key);return {status:'ready'};}
  }};
  const context = {window,Date,console,document:{getElementById:id=>id==='pcAcademyDetailPanel'?panel:null,querySelectorAll:()=>[]},
    getAcademyManagementStudentsForStats:()=>[student,statOnly],
    getThisMonthConsultationDueStudents:()=>[student],
    getDueConsultationRuleLabelsForStudent:()=>['12개월마다'],
    getConsultationDueTasksForStudent:()=>[{label:'12개월마다'}],
    getStudentEnrollmentDateForStats:()=>enrolled};
  vm.createContext(context);
  vm.runInContext(consultationCore,context);vm.runInContext(managementUI,context);
  const api=window.OlliPcStudentManagement;
  api.renderConsultationPanel();
  assert.match(panel.innerHTML,/이번 달 상담이 필요한 학생/);
  assert.doesNotMatch(panel.innerHTML,/이번 달 종합피드백 생성/);
  const requestCount=requests.length;
  api.changeConsultationMonth(1);
  assert.match(panel.innerHTML,/월조회학생/);
  assert.doesNotMatch(panel.innerHTML,/통계학생/);
  assert.match(panel.innerHTML,/pcAcademyConsultFuture">예정/);
  assert.equal(requests.length,requestCount);
  const next=new Date(now.getFullYear(),now.getMonth()+1,1);
  assert.ok(panel.innerHTML.includes(next.getFullYear()+'년 '+(next.getMonth()+1)+'월'));
  api.changeConsultationMonth(-1);
  api.changeConsultationMonth(-1);
  const prev=new Date(now.getFullYear(),now.getMonth()-1,1);
  assert.ok(panel.innerHTML.includes(prev.getFullYear()+'년 '+(prev.getMonth()+1)+'월'));
  assert.match(panel.innerHTML,/recordAcademyRuleChip">11개월/);
  assert.ok(requests.includes('task-'+prev.getFullYear()+'-'+prev.getMonth()));
  api.changeConsultationMonth(0);
  assert.match(panel.innerHTML,/이번 달 상담이 필요한 학생/);
});
