async function e(){let e=`https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.6.1/dist/`,{PGlite:t}=await import(e+`index.js`),n=new t(`idb://hadara-demo`,{pgliteWasmModule:await WebAssembly.compileStreaming(fetch(e+`pglite.wasm`)),initdbWasmModule:await WebAssembly.compileStreaming(fetch(e+`initdb.wasm`)),fsBundle:await(await fetch(e+`pglite.data`)).blob()}),r=localStorage.getItem(`mock_uid`);await n.exec(`do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$; create schema if not exists auth; create table if not exists auth.users(id uuid primary key default gen_random_uuid(), email text);
   create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid',true),'')::uuid $$; grant usage on schema auth to authenticated; grant usage on schema public to authenticated, anon;`),await n.exec(`-- HADARA schema. Run once in the Supabase SQL editor (or \`supabase db push\`).
-- Isolation: every table has civ_id, RLS lets a user read only their own civilization, and all writes go through SECURITY DEFINER functions.

create table if not exists civilizations(
  id uuid primary key default gen_random_uuid(),
  owner uuid unique not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  what_it_does text not null check (char_length(what_it_does) <= 400),
  goal text not null check (char_length(goal) <= 300),
  created_at timestamptz not null default now(),
  lock_until timestamptz not null default 'epoch'
);
create table if not exists agents(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, name text, role text, personality text, status text, current_task text, last_seen timestamptz default now());
create table if not exists loops(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, agent_id uuid references agents(id) on delete cascade, name text, cadence_minutes int, prompt text, enabled boolean default true, last_run_at timestamptz, last_result text);
create table if not exists loop_runs(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, loop_id uuid references loops(id) on delete cascade, slot text, started_at timestamptz default now(), output text, status text, unique(loop_id,slot));
create table if not exists meetings(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, slot text, scheduled_at timestamptz, agenda text, status text, unique(civ_id,slot));
create table if not exists minutes(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, meeting_id uuid references meetings(id) on delete cascade, body text, published_at timestamptz);
create table if not exists decisions(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, minute_id uuid references minutes(id) on delete cascade, text text, status text, owner_agent_id uuid, needs_approval boolean, reason text, created_at timestamptz default now());
create table if not exists tasks(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, agent_id uuid, decision_id uuid references decisions(id) on delete cascade, title text, status text, due_at timestamptz, created_at timestamptz default now());
create table if not exists reports(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, task_id uuid, agent_id uuid, loop_id uuid, body text, created_at timestamptz default now());
create table if not exists events(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, type text, actor text, text text, created_at timestamptz default now(), dedupe text, unique(civ_id,dedupe));
create table if not exists approvals(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, kind text, decision_id uuid references decisions(id) on delete cascade, status text, created_at timestamptz default now());
create table if not exists invites(id uuid primary key default gen_random_uuid(), civ_id uuid not null references civilizations(id) on delete cascade, code text, used_at timestamptz);
create index if not exists ev_civ on events(civ_id,created_at desc);
create index if not exists agents_civ on agents(civ_id);

create or replace function my_civ() returns uuid language sql stable security definer set search_path=public as $$ select id from civilizations where owner = auth.uid() $$;

do $$ declare t text; begin
  foreach t in array array['civilizations','agents','loops','loop_runs','meetings','minutes','decisions','tasks','reports','events','approvals','invites'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists own_read on %I', t);
    if t='civilizations' then execute format('create policy own_read on %I for select to authenticated using (owner = auth.uid())', t);
    else execute format('create policy own_read on %I for select to authenticated using (civ_id = my_civ())', t); end if;
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
  end loop; end $$;

create or replace function _pick(arr text[], seed text) returns text language sql immutable as $$ select arr[1 + (abs(hashtext(seed)) % array_length(arr,1))] $$;
create or replace function _ev(p_civ uuid, p_type text, p_actor text, p_text text, p_dedupe text, p_at timestamptz default now()) returns void language sql security definer set search_path=public as $$
  insert into events(civ_id,type,actor,text,created_at,dedupe) values(p_civ,p_type,p_actor,p_text,p_at,p_dedupe) on conflict do nothing $$;

create or replace function _action(p_role text, p_seed text) returns text language sql immutable as $$
 select _pick(case p_role
  when 'مبيعات' then array['حدّثت قائمة العملاء المحتملين ورتبتهم بالأولوية','كتبت مسودة متابعة لـ٥ عملاء (متبعتتش)','راجعت أسباب فقد آخر الصفقات']
  when 'تسويق' then array['جهزت ٣ أفكار محتوى للأسبوع','حلّلت أنهي رسالة بتشد الجمهور أكتر','كتبت مسودة منشور (مش منشور، محتاج موافقة)']
  when 'مالية' then array['راجعت المصاريف الثابتة ولقيت بند يتراجع','جهزت جدول متابعة التحصيل','حسبت حد أدنى آمن للمصاريف الشهر ده']
  when 'تشغيل' then array['رتبت خطوات التسليم في قايمة واضحة','لقيت خطوة بتتكرر ممكن تتبسط','حدّثت جدول مهام الفريق']
  when 'خدمة عملاء' then array['جمعت أكتر ٣ أسئلة بتتكرر من العملاء','جهزت ردود جاهزة للأسئلة الشائعة','راجعت ملاحظات العملاء الأخيرة']
  else array['راجعت أولويات الأسبوع وربطتها بالهدف','حددت أهم عائق قدام الفريق','جهزت ملخص للقرارات المعلقة'] end, p_seed) $$;

create or replace function _report_text(p_goal text, p_role text, p_seed text) returns text language sql immutable as $$
 select _action(p_role,p_seed) || '، لخدمة هدف «' || p_goal || '». الخطوة الجاية: أتابع النتيجة في النبضة القادمة.' $$;

create or replace function create_civilization(p_name text, p_what text, p_goal text, p_roles jsonb) returns uuid language plpgsql security definer set search_path=public as $$
declare cid uuid; r jsonb; aid uuid; i int := 0; cads int[] := array[15,60,1440,15,60,1440];
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if exists(select 1 from civilizations where owner=auth.uid()) then raise exception 'already exists'; end if;
  if jsonb_typeof(p_roles)<>'array' or jsonb_array_length(p_roles) not between 1 and 8 then raise exception 'roles 1..8'; end if;
  insert into civilizations(owner,name,what_it_does,goal) values(auth.uid(), left(trim(p_name),80), left(trim(p_what),400), left(trim(p_goal),300)) returning id into cid;
  for r in select * from jsonb_array_elements(p_roles) loop
    i := i+1;
    insert into agents(civ_id,name,role,personality,status,current_task) values(cid,left(r->>'name',30),left(r->>'role',30),left(coalesce(r->>'personality',''),120),'مستني','بيستعد لأول نبضة') returning id into aid;
    insert into loops(civ_id,agent_id,name,cadence_minutes,prompt) values(cid,aid,'حلقة '||left(r->>'role',30),cads[((i-1)%6)+1],'خطوة عمل لدور '||(r->>'role')||' تخدم الهدف');
  end loop;
  perform _ev(cid,'birth','النظام','اتولدت حضارة «'||left(trim(p_name),80)||'» ومعاها '||i||' وكلاء.','birth');
  perform run_pulse(cid);
  return cid;
end $$;

create or replace function _run_meeting(p_civ uuid, p_slot text, p_at timestamptz) returns boolean language plpgsql security definer set search_path=public as $$
declare c civilizations; mid uuid; minid uuid; n int; ops text := ''; decs text := ''; k int := 0; d record; ag record; own uuid; needs boolean; did uuid; body text;
begin
  select * into c from civilizations where id=p_civ;
  insert into meetings(civ_id,slot,scheduled_at,agenda,status) values(p_civ,p_slot,p_at,'متابعة الهدف: '||c.goal,'اتعقد') on conflict do nothing returning id into mid;
  if mid is null then return false; end if;
  select count(*) into n from meetings where civ_id=p_civ;
  for ag in select * from agents where civ_id=p_civ order by name loop
    ops := ops || '**'||ag.name||' ('||ag.role||'):** '||_action(ag.role, ag.id::text||p_slot)||'، ورأيي إن '||_pick(array['نبدأ صغير ونقيس','نركز على أقرب نتيجة','نراجع قبل ما نكبر','نبسّط الأول'], ag.id::text||p_slot||'o')||E'.\\n';
  end loop;
  body := E'## أجندة\\nمتابعة الهدف: '||c.goal||E'\\n\\n## آراء الأعضاء\\n'||ops||E'\\n## سيناريوهات\\nسيناريو أ: نمشي على الخطة الحالية ونقيس بعد يوم.\\nسيناريو ب: نركز على أهم قرار واحد الأول ونأجل الباقي.\\n\\n';
  insert into minutes(civ_id,meeting_id,body,published_at) values(p_civ,mid,'',p_at) returning id into minid;
  for d in select * from (values
    ('نعمل متابعة مكتوبة لقايمة العملاء المحتملين الأسبوع ده','مبيعات'),
    ('نرسل رسالة باسم صاحب الشركة لأهم ٥ عملاء','مبيعات'),
    ('ننشر منشور تعريفي عن الخدمة على صفحة الشركة','تسويق'),
    ('نبسّط خطوات التسليم ونكتبها في قايمة واحدة','تشغيل'),
    ('نحدد حد أدنى للمصاريف الشهرية ونراجعه كل أسبوع','مالية'),
    ('نجهز ردود جاهزة لأكتر الأسئلة تكرارًا','خدمة عملاء'),
    ('نعدّل الأسعار أو نقدم خصم للعملاء الجداد','مالية'),
    ('نعمل ملخص أسبوعي للقرارات ونحطه في التاريخ','مدير')) v(t,r)
    order by hashtext(v.t||p_slot||p_civ::text) limit 3 loop
    k := k+1;
    select id into own from agents where civ_id=p_civ and role=d.r limit 1;
    if own is null then select id into own from agents where civ_id=p_civ order by name limit 1; end if;
    needs := d.t ~ 'فلوس|سعر|أسعار|خصم|ميزانية|إعلان|رسالة باسم|ننشر|نشر';
    insert into decisions(civ_id,minute_id,text,status,owner_agent_id,needs_approval,reason,created_at) values(p_civ,minid,d.t,'مقترح',own,needs,case when needs then 'فيها رسالة باسمك أو نشر خارجي أو فلوس، لازم موافقتك' else '' end,p_at) returning id into did;
    decs := decs || k||'. '||d.t||E'\\n';
    if needs then insert into approvals(civ_id,kind,decision_id,status,created_at) values(p_civ,'decision',did,'منتظر',p_at);
    else insert into tasks(civ_id,agent_id,decision_id,title,status,created_at) values(p_civ,own,did,d.t,'مفتوحة',p_at); end if;
  end loop;
  update minutes set body = body0.b from (select body || E'## القرارات\\n' || decs || E'\\n> ملحوظة: المحضر ده محاكاة AI، والقرارات مقترحة لحد ما تتنفذ فعلاً.' b) body0 where minutes.id=minid;
  perform _ev(p_civ,'meeting','الاجتماع','اتعقد اجتماع #'||n||' وطلع بـ'||k||' قرارات.','meeting:'||p_slot,p_at);
  return true;
end $$;

create or replace function run_pulse(p_civ uuid, p_force boolean default false) returns int language plpgsql security definer set search_path=public as $$
declare c civilizations; ran int := 0; l record; t record; ag agents; v_slot text; txt text; ins int; tz text := 'Africa/Cairo'; h int; x timestamptz; s text;
begin
  update civilizations set lock_until = now() + interval '1 minute' where id=p_civ and (p_force or lock_until < now()) returning * into c;
  if c.id is null then return 0; end if;
  for l in select * from loops where civ_id=p_civ and enabled loop
    v_slot := floor(extract(epoch from now())/(l.cadence_minutes*60))::text;
    if exists(select 1 from loop_runs where loop_id=l.id and loop_runs.slot=v_slot) then continue; end if;
    select * into ag from agents where id=l.agent_id; if ag.id is null then continue; end if;
    txt := _report_text(c.goal, ag.role, l.id::text||v_slot);
    insert into loop_runs(civ_id,loop_id,slot,output,status) values(p_civ,l.id,v_slot,txt,'تمت') on conflict do nothing;
    get diagnostics ins = row_count; if ins=0 then continue; end if;
    update loops set last_run_at=now(), last_result=txt where id=l.id;
    insert into reports(civ_id,agent_id,loop_id,body) values(p_civ,ag.id,l.id,txt);
    update agents set status='شغال', current_task=left(txt,90), last_seen=now() where id=ag.id;
    perform _ev(p_civ,'loop',ag.name,ag.name||' ('||ag.role||'): '||txt,'loop:'||l.id||':'||v_slot);
    ran := ran+1;
  end loop;
  for t in select * from tasks where civ_id=p_civ and status='مفتوحة' and created_at < now()-interval '20 seconds' order by created_at limit 3 loop
    select * into ag from agents where id=t.agent_id; if ag.id is null then continue; end if;
    insert into reports(civ_id,task_id,agent_id,body) values(p_civ,t.id,ag.id,'خلصت «'||t.title||'». '||_report_text(c.goal,ag.role,t.id::text));
    update tasks set status='خلصت' where id=t.id;
    update decisions set status='منفّذ' where id=t.decision_id;
    update agents set status='بيراجع' where id=ag.id;
    perform _ev(p_civ,'task',ag.name,ag.name||' خلّص مهمة: '||t.title,'task:'||t.id);
    ran := ran+1;
  end loop;
  if now() - c.created_at > interval '2 minutes' then
    if _run_meeting(p_civ,'first',c.created_at + interval '2 minutes') then ran := ran+1; end if;
  end if;
  foreach h in array array[9,14,20] loop
    x := (date_trunc('day', now() at time zone tz) + make_interval(hours=>h)) at time zone tz;
    if x <= now() and x > c.created_at then
      if _run_meeting(p_civ, to_char(x at time zone tz,'YYYY-MM-DD')||'-'||h, x) then ran := ran+1; end if;
    end if;
  end loop;
  update civilizations set lock_until='epoch' where id=p_civ;
  return ran;
end $$;

create or replace function pulse_now() returns int language plpgsql security definer set search_path=public as $$
declare c uuid := my_civ(); begin if c is null then return 0; end if; return run_pulse(c); end $$;
create or replace function pulse_all() returns void language plpgsql security definer set search_path=public as $$
declare c uuid; begin for c in select id from civilizations loop perform run_pulse(c); end loop; end $$;

create or replace function decide(p_decision uuid, p_approve boolean) returns boolean language plpgsql security definer set search_path=public as $$
declare c uuid := my_civ(); d decisions; a approvals;
begin
  select * into d from decisions where id=p_decision and civ_id=c and needs_approval; if d.id is null then return false; end if;
  select * into a from approvals where decision_id=d.id and civ_id=c and status='منتظر'; if a.id is null then return false; end if;
  update approvals set status = case when p_approve then 'موافق' else 'مرفوض' end where id=a.id;
  if p_approve then
    insert into tasks(civ_id,agent_id,decision_id,title,status) values(c,d.owner_agent_id,d.id,d.text,'مفتوحة');
    perform _ev(c,'approval','صاحب الشركة','وافق على: '||d.text,'appr:'||a.id);
  else
    update decisions set status='مرفوض' where id=d.id;
    perform _ev(c,'approval','صاحب الشركة','رفض: '||d.text,'appr:'||a.id);
  end if;
  return true;
end $$;

create or replace function toggle_loop(p_loop uuid) returns boolean language plpgsql security definer set search_path=public as $$
declare c uuid := my_civ(); l loops;
begin
  select * into l from loops where id=p_loop and civ_id=c; if l.id is null then return false; end if;
  update loops set enabled = not l.enabled where id=l.id;
  perform _ev(c,'loop','صاحب الشركة',(case when l.enabled then 'أوقف ' else 'شغّل ' end)||l.name,'tog:'||l.id||':'||extract(epoch from clock_timestamp())::text);
  return true;
end $$;

create or replace function delete_account() returns void language plpgsql security definer set search_path=public,auth as $$
begin if auth.uid() is null then return; end if; delete from auth.users where id=auth.uid(); end $$;

-- Demo civilization for the signed-in (anonymous or normal) user, with 3 days of history.
create or replace function seed_demo() returns uuid language plpgsql security definer set search_path=public as $$
declare cid uuid := my_civ(); b timestamptz := now() - interval '3 days'; back int; h int; x timestamptz; roles jsonb;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if cid is not null then return cid; end if;
  roles := '[{"role":"مدير","name":"كريم","personality":"هادي، بيشوف الصورة الكبيرة وبيحسم"},{"role":"مبيعات","name":"سلمى","personality":"جريئة، بتتابع كل عميل محتمل"},{"role":"تسويق","name":"يوسف","personality":"مبدع، بيحب الأفكار الجريئة والأرقام"},{"role":"مالية","name":"نورا","personality":"دقيقة وحذرة، مبتحبش المخاطرة"},{"role":"تشغيل","name":"عمر","personality":"عملي، بيحب الإجراءات الواضحة"},{"role":"خدمة عملاء","name":"هدى","personality":"صبورة، بتسمع قبل ما ترد"}]';
  cid := create_civilization('مكتب النيل للتسويق','وكالة تسويق صغيرة بتخدم متاجر أونلاين في مصر','نوصل لـ١٥ عميل ثابت في ٣ شهور',roles);
  update civilizations set created_at=b where id=cid;
  delete from events where civ_id=cid and dedupe='birth';
  perform _ev(cid,'birth','النظام','اتولدت حضارة «مكتب النيل للتسويق» ومعاها 6 وكلاء.','birth',b);
  for back in reverse 3..0 loop foreach h in array array[9,14,20] loop
    x := (date_trunc('day', now() at time zone 'Africa/Cairo') - make_interval(days=>back) + make_interval(hours=>h)) at time zone 'Africa/Cairo';
    if x < now() and x > b then perform _run_meeting(cid, 'seed-'||back||'-'||h, x); end if;
  end loop; end loop;
  update tasks set created_at = now() - interval '1 hour' where civ_id=cid;
  for back in 1..5 loop perform run_pulse(cid,true); end loop;
  return cid;
end $$;

revoke all on function run_pulse(uuid,boolean), pulse_all(), _run_meeting(uuid,text,timestamptz), _ev(uuid,text,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function create_civilization(text,text,text,jsonb), pulse_now(), decide(uuid,boolean), toggle_loop(uuid), delete_account(), seed_demo(), my_civ() to authenticated;

-- Pulse every 5 minutes (Supabase: enable the pg_cron extension first)
-- select cron.schedule('hadara-pulse','*/5 * * * *','select pulse_all()');
`),r&&await n.query(`insert into auth.users(id) values($1) on conflict do nothing`,[r]);let i=async(e,t=[])=>{await n.exec(`set role authenticated; set request.uid='${r}'`);try{return(await n.query(e,t)).rows}finally{await n.exec(`reset role; reset request.uid`)}},a=``,o=async e=>{r=(await n.query(`insert into auth.users(email) values($1) returning id`,[e||null])).rows[0].id,localStorage.setItem(`mock_uid`,r)};return{async getUser(){return r?{id:r}:null},async sendCode(){return a=`123456`,{devCode:a}},async verify(e,t){if(t!==a)throw Error(`bad code`);await o(e)},async anon(){await o()},async signOut(){r=null,localStorage.removeItem(`mock_uid`)},async select(e,t={}){if(!/^[a-z_]+$/.test(e))throw Error(`bad table`);let n=[],r=[];for(let[e,i]of Object.entries(t.eq||{}))r.push(i),n.push(`${e}=$${r.length}`);return t.ilike&&(r.push(t.ilike[1]),n.push(`${t.ilike[0]} ilike $${r.length}`)),i(`select * from ${e}${n.length?` where `+n.join(` and `):``}${t.order?` order by ${t.order[0]} ${t.order[1]?`asc`:`desc`}`:``}${t.limit?` limit ${t.limit}`:``}`,r)},async rpc(e,t={}){let n=Object.keys(t),r=n.map((e,t)=>`${e} => $${t+1}${e===`p_roles`?`::jsonb`:``}`).join(`,`);return(await i(`select ${e}(${r}) as r`,n.map(e=>e===`p_roles`?JSON.stringify(t[e]):t[e])))[0]?.r}}}export{e as mockBackend};
