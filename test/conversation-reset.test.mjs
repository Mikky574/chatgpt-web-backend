import test from 'node:test';
import assert from 'node:assert/strict';
import {BrowserBridge,isConversationUnavailable} from '../bridge.mjs';
import {runTask} from '../task-controller.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

test('permission error wins over its login suggestion, but ordinary auth/network failures do not reset',()=>{
 assert.equal(isConversationUnavailable('你无权访问此对话。请确认已登录正确的账户，或请对话所有者向你发送分享链接。'),true);
 for(const text of ['Unable to load conversation','无法获取对应对话','Conversation not found'])assert.equal(isConversationUnavailable(text),true);
 for(const text of ['请登录后重试','cloudflare_challenge','network error, please refresh','Too many requests'])assert.equal(isConversationUnavailable(text),false);
});

test('closed browser tab is reopened at the same conversation URL',async()=>{
 const old='https://chatgpt.com/c/original';let opened;
 const target={url:()=>old,isClosed:()=>false,goto:async url=>{opened=url},locator:()=>({first(){return this},waitFor:async()=>{}})};
 const b=new BrowserBridge({},async()=>{});b.requestPages=new Map([['r',{isClosed:()=>true}]]);
 b.connect=async()=>({contexts:()=>[{pages:()=>[],newPage:async()=>target}]});
 assert.equal(await b.page({request_id:'r',conversation_url:old}),target);assert.equal(opened,old);
});

test('authenticated home redirect counts as an inaccessible conversation, login failure does not',async()=>{
 const b=new BrowserBridge({},async()=>{}),record={conversation_url:'https://chatgpt.com/c/old'};
 let authenticated=true;const page={url:()=> 'https://chatgpt.com/',locator:()=>({evaluateAll:async()=>''}),evaluate:async()=>authenticated};
 assert.equal(await b.conversationUnavailable(page,record),true);authenticated=false;
 assert.equal(await b.conversationUnavailable(page,record),true); // Cached, no repeated auth request.
 b.authChecks.delete(page);assert.equal(await b.conversationUnavailable(page,record),false);
});

test('a submitted conversation can never be reset or replayed',async()=>{
 const old='https://chatgpt.com/c/old';
 const b=new BrowserBridge({conversation_url:old},async()=>{});
 const record={request_id:'same',conversation_url:old,user_message_id:'u',submission_confirmed:true};
 await assert.rejects(b.resetConversation(record,async()=>{}),/重发/);
 assert.equal(record.user_message_id,'u');assert.equal(record.conversation_url,old);
});

test('task accepts explicit unavailable-conversation transition and persists its new binding',async t=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'conversation-reset-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const old='https://chatgpt.com/c/old',next='https://chatgpt.com/c/new';const base={directory,operation:'ask',taskId:'task',packet:{task_id:'task',goal:'public'}};
 await runTask({...base,transport:async q=>({request_id:q.requestId,conversation_url:old,status:'completed',generation_complete:true})});
 const result=await runTask({...base,transport:async q=>({request_id:q.requestId,conversation_url:next,status:'completed',generation_complete:true,context_reset:{from_url:old,to_url:next,reason:'conversation_unavailable',history_transferred:false}})});
 assert.equal(result.conversation_url,next);assert.equal(result.conversation_resets.length,1);assert.equal(result.pending_request_id,null);
});

test('closed unconfirmed chat reopens original URL then authenticated home redirect pauses without replay',async()=>{
 const old='https://chatgpt.com/c/removed';let current='',opened=0,replayed=0;
 const page={url:()=>current,isClosed:()=>false,goto:async url=>{assert.equal(url,old);opened++;current='https://chatgpt.com/';},locator:()=>({first(){return this},waitFor:async()=>{},evaluateAll:async()=>''}),evaluate:async()=>true};
 const b=new BrowserBridge({},async()=>{});b.requestPages=new Map([['r',{isClosed:()=>true}]]);
 b.connect=async()=>({contexts:()=>[{pages:()=>[],newPage:async()=>page}]});
 b.messages=async()=>assert.fail('redirect must be handled before looking for old user message');
 b.ask=async()=>{replayed++};
 const record={request_id:'r',conversation_url:old,question:'current approved question',before_count:0,submit_attempted:true,submission_confirmed:false};
 await b.recover(record,async()=>{},120000);
 assert.equal(opened,1);assert.equal(replayed,0);assert.equal(record.conversation_url,old);assert.equal(record.status,'awaiting_user_input');
});

test('home redirect with visible rate limit or active HTTP cooldown does not reset a conversation',async()=>{
 const b=new BrowserBridge({},async()=>{});let checked=0;
 const page={url:()=> 'https://chatgpt.com/',locator:()=>({evaluateAll:async()=> 'Too many requests'}),evaluate:async()=>{checked++;return true;}};
 assert.equal(await b.conversationUnavailable(page,{conversation_url:'https://chatgpt.com/c/old'}),false);
 assert.equal(await b.conversationUnavailable(page,{network:{rate_limit_until:Date.now()+60000}}),false);
 assert.equal(checked,0);
});
