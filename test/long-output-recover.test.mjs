import test from 'node:test';
import assert from 'node:assert/strict';
import {BrowserBridge} from '../bridge.mjs';
const url='https://chatgpt.com/c/bound';
const make=()=>({request_id:'same',conversation_url:url,user_message_id:'u',submission_confirmed:true,submit_attempted:true,before_count:0,question:'question',answer:'long'.repeat(5000),status:'timeout'});
const identity=r=>[r.request_id,r.conversation_url,r.user_message_id,r.before_count,r.answer?.length];
for(const op of ['recover','wait']){
 test(op+' never clears a submitted identity or replays on temporary unavailability',async()=>{
  const b=new BrowserBridge({conversation_url:url},async()=>{}),r=make(),before=identity(r);
  let sends=0;
  b.page=async()=>({});b.conversationUnavailable=async()=>true;
  b.ask=async()=>{sends++};
  const save=async()=>{};
  try{if(op==='recover')await b.recover(r,save,1000);else await b.wait({},r,save,1000)}
  catch(e){assert.match(e.message,/原对话|不可用/)}
  assert.deepEqual(identity(r),before);assert.equal(sends,0);
  assert.equal(r.user_action.required,true);
 });
}
test('refresh waits for the same bubble after reload and does not erase a partial answer',async()=>{
 const b=new BrowserBridge({},async()=>{}),r=make(),before=identity(r);
 let reloads=0,reads=0;
 const page={url:()=>url,locator:()=>({evaluateAll:async()=>false,count:async()=>0}),reload:async()=>{reloads++}};
 b.page=async()=>page;b.conversationUnavailable=async()=>false;b.pageIssue=async()=>null;
 b.messages=async()=>reloads&&++reads<3?[]:[{role:'user',message_id:'u',text:'question'}];
 b.wait=async()=>{assert.ok(reads>=3);return r};
 await b.recover(r,async()=>{},3000,{refreshPage:true});
 assert.deepEqual(identity(r),before);assert.equal(reloads,1);
 b.messages=async()=>[{role:'user',message_id:'wrong',text:'question'}];
 await assert.rejects(b.recover(r,async()=>{},3000,{refreshPage:true}),/消息/);
 assert.equal(reloads,1);assert.deepEqual(identity(r),before);
});
test('blank rendering cannot overwrite long partial output or claim completion',async()=>{
 const b=new BrowserBridge({},async()=>{}),r=make(),before=identity(r);
 const root={evaluateAll:async()=>[],last(){return this},filter(){return this},locator(){return this},count:async()=>0,isVisible:async()=>false};
 const page={url:()=>url,locator:()=>root};
 b.messages=async()=>[{role:'user',message_id:'u',text:'question'}];
 await b.wait(page,r,async()=>{},100);
 assert.equal(r.status,'timeout');assert.deepEqual(identity(r),before);assert.equal(r.generation_complete,false);
});
