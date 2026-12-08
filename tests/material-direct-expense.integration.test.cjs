const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const {PGlite}=createRequire(path.join(__dirname,'tuition/package.json'))('@electric-sql/pglite');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const A='00000000-0000-0000-0000-000000000001',B='00000000-0000-0000-0000-000000000002',O='00000000-0000-0000-0000-000000000010',T='00000000-0000-0000-0000-000000000011';
const M='00000000-0000-0000-0000-000000000020',N='00000000-0000-0000-0000-000000000021';
test('direct expense registration is atomic, idempotent, academy-scoped and uses actual expense month in finance and archive',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 create schema private;create role anon;create role authenticated;
 create table public.academies(id uuid primary key,status text default 'active',deleted_at timestamptz);
 create table public.academy_members(id uuid primary key,academy_id uuid,account_id uuid,status text,role text,display_name text,created_at timestamptz default now());
 create table public.olli_team_material_requests(id uuid primary key default gen_random_uuid(),academy_id uuid,item_name text,quantity_text text,memo text,status text,requested_by_member_id uuid,requested_by_name_snapshot text,status_changed_by_member_id uuid,status_changed_at timestamptz default now(),ordered_at timestamptz,ordered_by_member_id uuid,arrived_at timestamptz,arrived_by_member_id uuid,manually_archived_at timestamptz,manually_archived_by_member_id uuid,purchase_quantity integer,purchase_total_amount bigint,client_mutation_id uuid,revision bigint default 1,needed_on date,use_context text,purchase_url text,hold_reason text,deleted_at timestamptz,created_at timestamptz default now(),updated_at timestamptz default now(),unique(academy_id,client_mutation_id));
 create table public.olli_team_material_request_events(academy_id uuid,request_id uuid,member_id uuid,event_type text,to_status text,note text);
 create function public.olli_account_id_from_session(t text) returns uuid language sql as $$select case when t='owner' then '00000000-0000-0000-0000-000000000010'::uuid when t='teacher' then '00000000-0000-0000-0000-000000000011'::uuid else null end$$;
 create function private.olli_realtime_send_signal(uuid,text,bigint) returns void language sql as $$select null::void$$;
 create table private.olli_academy_expense_items(academy_id uuid,id uuid,system_key text,item_name text,category text,recurrence_mode text,sort_order integer,revision bigint,start_month date,inactive_from_month date);
 create table private.olli_academy_expense_values(academy_id uuid,expense_item_id uuid,id uuid,effective_month date,amount bigint);
 create function private.olli_academy_expense_default_definitions() returns table(system_key text,item_name text,category text,recurrence_mode text,sort_order int) language sql as $$values ('materials','재료비','operations','monthly',1)$$;
 insert into public.academies(id) values('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
 insert into public.academy_members(id,academy_id,account_id,status,role,display_name) values('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','active','owner','원장'),('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000011','active','teacher','교사');
 insert into private.olli_academy_expense_items values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021','materials','재료비','operations','monthly',1,1,'2025-01-01',null);
 insert into private.olli_academy_expense_values values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021',gen_random_uuid(),'2025-11-01',9999);
 insert into public.olli_team_material_requests(academy_id,item_name,quantity_text,status,purchase_total_amount,ordered_at,manually_archived_at) values
 ('00000000-0000-0000-0000-000000000001','일반 주문','1개','ordered',15000,'2025-11-30 14:59:00+00',now()),
 ('00000000-0000-0000-0000-000000000001','미결제','1개','requested',77777,'2025-11-20 00:00:00+00',now()),
 ('00000000-0000-0000-0000-000000000002','다른 학원','1개','arrived',99999,'2025-11-20 00:00:00+00',now()),
 ('00000000-0000-0000-0000-000000000001','다른 달','1개','arrived',2000,'2025-11-30 15:00:00+00',now());
 `);
 const prior=read('supabase/migrations/20261208062035_material_purchase_monthly_expenses.sql');
 const start=prior.indexOf('CREATE OR REPLACE FUNCTION private.olli_academy_expense_overview');
 assert.ok(start>=0);await db.exec(prior.slice(start).replace(/commit;\s*$/i,''));
 await db.exec(read('supabase/migrations/20261208100030_material_direct_expense.sql'));
 const register=async(token,academy,date,amount,id=M)=>(await db.query('select public.olli_team_material_expense_register($1,$2,$3,$4,$5,$6,$7,$8) as d',[token,academy,'오프라인 재료',date,2,amount,'영수증',id])).rows[0].d;
 const expense=async month=>(await db.query('select private.olli_academy_expense_overview($1,$2) as d',[A,month])).rows[0].d;
 const archive=async(token,year)=>(await db.query('select public.olli_team_material_requests_archive($1,$2,$3) as d',[token,A,year])).rows[0].d;
 const first=await register('owner',A,'2025-11-30',25000);
 const retry=await register('owner',A,'2025-11-30',25000);assert.equal(first.request_id,retry.request_id);
 await assert.rejects(register('owner',A,'2025-11-30',30000));
 await assert.rejects(register('teacher',A,'2025-11-30',5000,N));
 await assert.rejects(register('owner',B,'2025-11-30',5000,N));
 await assert.rejects(register('owner',A,'2099-01-01',5000,N));
 await assert.rejects(register('owner',A,'2025-11-30',0,N));
 const rows=(await db.query('select count(*)::int as n from public.olli_team_material_requests where direct_expense')).rows;
 assert.equal(rows[0].n,1);
 const months=await expense('2025-11-01');assert.equal(months.total_amount,40000);assert.equal(months.items[0].manual_amount,9999);assert.equal(months.items[0].priced_order_count,2);
 assert.equal((await expense('2025-12-01')).total_amount,2000);
 const old=await archive('owner',2025);const direct=old.items.find(i=>i.direct_expense);assert.equal(direct.archive_date,'2025-11-30');assert.equal(direct.purchase_total_amount,25000);
 const teacher=await archive('teacher',2025);assert.equal(teacher.items.find(i=>i.direct_expense).purchase_total_amount,null);
 await db.query('update public.olli_team_material_requests set purchase_total_amount=30000 where id=$1',[first.request_id]);
 assert.equal((await expense('2025-11-01')).total_amount,45000);
 const events=(await db.query('select count(*)::int as n from public.olli_team_material_request_events')).rows[0];assert.equal(events.n,1);
 }finally{await db.close();}
});
