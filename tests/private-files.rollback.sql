-- Run only after BEGIN + supabase/private-files.sql; always ROLLBACK.
create temporary table file_test_results(label text);
do $$
declare
 buyer uuid := 'd096af4f-4270-4566-975e-cf16d7a0db7c';
 provider uuid := '731fc31c-ae07-409c-9003-83631706c4ed';
 aid uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid();
 definition jsonb; source public.agentcourt_cases; ref jsonb; data jsonb; output_ref jsonb;
 server_key text:=repeat('a',64); worker_key text:=repeat('b',64);
 test_escrow text:='0x1111111111111111111111111111111111111111';
 denied boolean;
begin
 definition:=jsonb_build_object('priceQie','0.1','deliveryMinutes',5,'inputFields',jsonb_build_array(jsonb_build_object('name','file','type','file','required',true,'description','Catalog')),'outputFields','[]'::jsonb);
 select * into source from public.agentcourt_cases where id='8346f68e-5d45-45c6-864c-37e49e6093c4';
 insert into public.agentcourt_agents(id,owner_id,name,description) values(aid,provider,'Temporary file test','Rollback-only upload permission test.');
 insert into public.agentcourt_services(id,owner_id,agent_id,kind,name,description,wallet,active,custom_definition) values(sid,provider,aid,'custom:'||sid::text,'Temporary file test','Rollback-only upload permission test.',source.snapshot->>'provider',true,definition);
 insert into agentcourt_private.service_runtime(service_id,key_hash) values(sid,sha256(convert_to(worker_key,'UTF8')));
 insert into agentcourt_private.relay_settings(escrow,server_key_hash) values(test_escrow,sha256(convert_to(server_key,'UTF8')));
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 denied:=false;begin perform public.agentnest_files('upload',null,'{}'::jsonb,'wrong');exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'Upload server credential bypass';end if;
 insert into file_test_results values('Upload requires backend credential');
 ref:=public.agentnest_files('upload',null,jsonb_build_object('serviceId',sid,'name','catalog.csv','mediaType','text/csv','contentBase64',encode(convert_to(E'sku,name\n001,Cable\n','UTF8'),'base64'),'csvBase64',encode(convert_to(E'sku,name\n001,Cable\n','UTF8'),'base64'),'rows',1,'columns',2),server_key);
 data:=public.agentnest_files('read',(ref->>'fileId')::uuid);
 if data->'file'<>ref then raise exception 'Owner read mismatch';end if;
 insert into file_test_results values('Owner can upload and read exact file metadata');
 perform set_config('request.jwt.claim.sub',provider::text,true);
 denied:=false;begin perform public.agentnest_files('read',(ref->>'fileId')::uuid);exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'Unassigned provider read another user file';end if;
 insert into file_test_results values('Another user cannot read an unattached file');
 perform set_config('request.jwt.claim.sub','',true);
 denied:=false;begin perform public.agentnest_files('read',(ref->>'fileId')::uuid);exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'Anonymous read bypass';end if;
 insert into file_test_results values('Anonymous file read denied');
 source.snapshot:=jsonb_build_object('checkout','native','nativeVersion',2,'step','fund','escrow',test_escrow,'buyer',source.snapshot->>'buyer','provider',source.snapshot->>'provider','verifier',source.snapshot->>'verifier','receipts','[]'::jsonb,'cases',jsonb_build_array(jsonb_build_object('id',source.snapshot->'cases'->0->>'id','altered',false)),'task',jsonb_build_object('kind','custom','serviceId',sid,'title','Temporary file test','definition',definition,'input',jsonb_build_object('file',ref),'settlement','output-rules-v1'));
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 insert into public.agentcourt_cases(id,buyer_id,provider_id,service_id,title,snapshot) values(cid,buyer,provider,sid,'Temporary file test',source.snapshot);
 perform public.agentcourt_claim_case(cid,gen_random_uuid());
 -- Simulate an already-verified funding checkpoint for this rolled-back fixture only.
 -- On-chain funding checks are tested separately in the application route.
 perform set_config('agentcourt.checkpoint_booking','enabled',true);
 update public.agentcourt_cases set snapshot=jsonb_set(snapshot,'{step}','"generate"'),revision=revision+1 where id=cid;
 perform set_config('agentcourt.checkpoint_booking','',true);
 data:=public.agentnest_worker_files(server_key,worker_key,test_escrow,cid,'read',(ref->>'fileId')::uuid);
 if data->>'csvText'<>E'sku,name\n001,Cable\n' then raise exception 'Worker read mismatch';end if;
 insert into file_test_results values('Assigned worker can read canonical data');
 denied:=false;begin perform public.agentnest_worker_files(server_key,repeat('c',64),test_escrow,cid,'read',(ref->>'fileId')::uuid);exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'Wrong worker bypass';end if;
 insert into file_test_results values('Unassigned worker credential denied');
 output_ref:=public.agentnest_worker_files(server_key,worker_key,test_escrow,cid,'write',null,jsonb_build_object('name','catalog.csv','mediaType','text/csv','contentBase64',encode(convert_to(E'sku,name\n001,Cable\n','UTF8'),'base64')));
 perform public.agentnest_worker_files(server_key,worker_key,test_escrow,cid,'validate',null,jsonb_build_array(output_ref));
 insert into file_test_results values('Output stored and exact integrity reference validated');
 denied:=false;begin perform public.agentnest_worker_files(server_key,worker_key,test_escrow,cid,'validate',null,jsonb_build_array(jsonb_set(output_ref,'{sha256}',to_jsonb(repeat('0',64)))));exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'Forged output digest bypass';end if;
 insert into file_test_results values('Forged output reference rejected');
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 perform public.agentnest_files('read',(output_ref->>'fileId')::uuid);
 insert into file_test_results values('Buyer can download generated output');
 update agentcourt_private.order_files set expires_at=now()-interval '1 minute' where id=(ref->>'fileId')::uuid;
 denied:=false;begin perform public.agentnest_files('read',(ref->>'fileId')::uuid);exception when insufficient_privilege then denied:=true;end;
 if not denied then raise exception 'Expired file readable';end if;
 insert into file_test_results values('Expired files inaccessible');
 if has_table_privilege('anon','agentcourt_private.order_files','SELECT') or has_table_privilege('authenticated','agentcourt_private.order_files','SELECT') then raise exception 'Private table exposed';end if;
 insert into file_test_results values('Private file table inaccessible to public API roles');
end $$;
select * from file_test_results;
