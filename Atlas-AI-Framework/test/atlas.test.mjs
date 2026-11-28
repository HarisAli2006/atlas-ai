import test from 'node:test';
import assert from 'node:assert/strict';
import { AtlasAgent } from '../src/agent.mjs';
import { createRegistry } from '../src/tools.mjs';
import { OllamaModel } from '../src/models.mjs';
import { createAtlasServer } from '../src/server.mjs';

test('multi-step lead qualification', async () => {
  const result = await new AtlasAgent().run('Qualify lead L-101');
  assert.equal(result.status, 'completed');
  assert.deepEqual(result.steps.map(s => s.tool), ['lookup_lead', 'qualify_lead']);
  assert.equal(result.steps[1].output.score, 100);
});

test('calculator', async () => {
  const result = await new AtlasAgent().run('Calculate 25 * 12');
  assert.equal(result.steps[0].output.result, 300);
});
test('knowledge retrieval', async () => {
  const res = await new AtlasAgent().run('Explain tool routing');
  assert.ok(res.steps[0].output.results.length);
});
test('strict arguments', async () => {
  const registry = createRegistry();
  await assert.rejects(registry.execute('calculate', { operation:'add', a:'2', b:3 }), { code:'INVALID_INPUT' });
  await assert.rejects(registry.execute('calculate', { operation:'add', a:2,b:3,extra:true }), { code:'INVALID_INPUT' });
  await assert.rejects(registry.execute('missing', {}), { code:'UNKNOWN_TOOL' });
  await assert.rejects(registry.execute('calculate', { operation:'divide',a:3,b:0 }), { code:'DIVIDE_BY_ZERO' });
});
test('correct invalid decision, then successful tool decision', async () => {
  const choices = [null, {kind:'tool',tool:'calculate',input:{operation:'add',a:2,b:3}}, {kind:'final',answer:'5'}];
  const result = await new AtlasAgent({ model:{ async next(){ return choices.shift(); }}}).run('Add 2 and 3');
  assert.equal(result.feedback[0].code,'INVALID_DECISION');
  assert.equal(result.steps[0].output.result,5);
  assert.equal(result.answer,'5');
});
test('bounded repeated calls', async () => {
  const model = { async next(){ return {kind:'tool', tool:'calculate',input:{operation:'add',a:1,b:1}}; } };
  const result = await new AtlasAgent({model,maxSteps:3}).run('Repeat');
  assert.equal(result.status,'step_limit');
  assert.equal(result.steps.length,1);
  assert.equal(result.feedback[0].code,'DUPLICATE_CALL');
});
test('fixed origin for web research', async () => {
  const registry = createRegistry({fetchImpl:async (url, opts) => {
    assert.equal(url.hostname,'en.wikipedia.org');
    assert.equal(opts.redirect,'error');
    return new Response(JSON.stringify({query:{search:[{title:'AI',snippet:'<b>Test</b>',pageid:123}]}}));
  }});
  const result=await registry.execute('web_research',{query:'AI'});
  assert.equal(result.results[0].snippet,'Test');
});
test('Ollama HTTP contract and configured fallback', async () => {
  let attempts=0;
  const model=new OllamaModel({ model:'primary',fallback:'backup',fetchImpl:async (url,opts)=>{
    assert.equal(url.pathname,'/api/chat');
    const payload=JSON.parse(opts.body);
    assert.equal(payload.stream,false);
    assert.ok(payload.format.properties.kind);
    attempts++;
    if(payload.model==='primary') return new Response('',{status:503});
    return new Response(JSON.stringify({message:{content:JSON.stringify({kind:'final',answer:'verified mock'})}}));
  }});
  const res=await new AtlasAgent({model}).run('hello');
  assert.equal(res.answer,'verified mock');
  assert.equal(attempts,2);
});
test('HTTP API and bearer token', async (t) => {
  const server=createAtlasServer({agent:new AtlasAgent(),token:'test-token'});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/health')).status,401);
  const headers={Authorization:'Bearer test-token','Content-Type':'application/json'};
  const health=await fetch(base+'/health',{headers});
  assert.equal((await health.json()).status,'ok');
  const reply=await fetch(base+'/run',{method:'POST',headers,body:JSON.stringify({goal:'Calculate 2+3'})});
  assert.equal(reply.status,200);
  assert.equal((await reply.json()).steps[0].output.result,5);
  const invalid=await fetch(base+'/run',{method:'POST',headers,body:JSON.stringify({goal:''})});
  assert.equal(invalid.status,400);
});
