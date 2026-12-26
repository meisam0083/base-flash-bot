import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiAnalyzer } from '../src/gemini-advisor.js';

const loans = [{healthFactor:0.98,collateralUsd:12000,debtUsd:11000,valuationReconciliation:{matches:true},riskDataReadComplete:true,riskData:{valuationComplete:true},liquidationAnalysisStatus:'estimated-read-only',liquidationOpportunities:[]}];
const valid = {summary:'Snapshot needs independent verification.',observations:[{severity:'caution',observation:'Check reserve data.',rationale:'The estimate is indicative.',suggested_checks:['Run fork simulation.']}]};
const response = body => ({ok:true,status:200,json:async()=>({candidates:[{content:{parts:[{text:JSON.stringify(body)}]}}]})});

test('reports configuration without exposing the API key',()=>{
 const advisor=createGeminiAnalyzer({apiKey:'secret-test-key'});
 const status=advisor.getStatus();
 assert.equal(status.configured,true);
 assert.equal(JSON.stringify(status).includes('secret-test-key'),false);
});

test('missing API key fails safely',async()=>{
 const advisor=createGeminiAnalyzer({apiKey:''});
 await assert.rejects(advisor.analyzeLoans(loans),error=>error.code==='GEMINI_NOT_CONFIGURED');
});

test('sends anonymized data to Gemini and validates structured response',async()=>{
 let request;
 const advisor=createGeminiAnalyzer({apiKey:'test-key',now:()=>100000,fetchImpl:async(url,options)=>{request={url,options,body:JSON.parse(options.body)};return response(valid)}});
 const result=await advisor.analyzeLoans(loans);
 assert.equal(result.summary,valid.summary);
 assert.equal(result.advisoryOnly,true);
 assert.equal(result.cached,false);
 assert.equal(request.options.headers['x-goog-api-key'],'test-key');
 assert.equal(JSON.stringify(request.body).includes('0x'),false);
 assert.equal(request.body.generationConfig.responseMimeType,'application/json');
});

test('caches identical snapshots and avoids repeated API calls',async()=>{
 let calls=0;
 const advisor=createGeminiAnalyzer({apiKey:'test-key',now:()=>100000,fetchImpl:async()=>{calls++;return response(valid)}});
 await advisor.analyzeLoans(loans);
 const second=await advisor.analyzeLoans(loans);
 assert.equal(calls,1);
 assert.equal(second.cached,true);
});

test('rejects malformed JSON and schema-invalid output',async()=>{
 const malformed=createGeminiAnalyzer({apiKey:'test-key',now:()=>100000,fetchImpl:async()=>({ok:true,status:200,json:async()=>({candidates:[{content:{parts:[{text:'not-json'}]}}]})})});
 await assert.rejects(malformed.analyzeLoans(loans),/malformed JSON/);
 const invalid=createGeminiAnalyzer({apiKey:'test-key',now:()=>100000,fetchImpl:async()=>response({summary:'bad',observations:[{severity:'execute',observation:'x',rationale:'y',suggested_checks:[]}]})});
 await assert.rejects(invalid.analyzeLoans(loans),/invalid observation/);
});

test('maps HTTP 429 to a safe rate-limit error',async()=>{
 const advisor=createGeminiAnalyzer({apiKey:'test-key',now:()=>100000,fetchImpl:async()=>({ok:false,status:429})});
 await assert.rejects(advisor.analyzeLoans(loans),error=>error.code==='GEMINI_RATE_LIMITED');
});

test('handles timeout without breaking the caller',async()=>{
 const advisor=createGeminiAnalyzer({apiKey:'test-key',timeoutMs:5,now:()=>100000,fetchImpl:async(url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>{const error=new Error('aborted');error.name='AbortError';reject(error)}))});
 await assert.rejects(advisor.analyzeLoans(loans),error=>error.code==='GEMINI_TIMEOUT');
});
