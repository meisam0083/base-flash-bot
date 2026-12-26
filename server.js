import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMonitor, AAVE_POOL_DEPLOYMENT_BLOCK } from './src/aave-monitor.js';
import { createGeminiAnalyzer } from './src/gemini-advisor.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT || 3000);
let monitor = null;
let configError = null;
const gemini = createGeminiAnalyzer();
try {
  monitor = createMonitor({rpcUrl:process.env.BASE_RPC_URL,startBlock:BigInt(process.env.AAVE_START_BLOCK || AAVE_POOL_DEPLOYMENT_BLOCK),stateFile:process.env.AAVE_INDEX_FILE || path.join(root,'.data','aave-index.json'),confirmations:Number(process.env.AAVE_CONFIRMATIONS || 2)});
} catch (e) { configError=e.message; }

const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const json=(res,status,data)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','access-control-allow-origin':'same-origin'});res.end(JSON.stringify(data));};
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='GET' && url.pathname==='/api/status') return json(res,200,monitor?monitor.getStatus():{chainId:8453,network:'Base Mainnet',protocol:'Aave V3',ready:false,mode:'read-only',executionEnabled:false,error:configError});
  if(req.method==='GET' && url.pathname==='/api/gemini/status') return json(res,200,gemini.getStatus());
  if(req.method==='POST' && url.pathname==='/api/gemini/analyze') {
    if(!gemini.getStatus().configured) return json(res,503,{error:'Gemini API key is not configured on the server.',code:'GEMINI_NOT_CONFIGURED'});
    if(!monitor) return json(res,503,{error:configError || 'Aave monitor is unavailable.'});
    try {
      const loans=await monitor.getLoans();
      const result=await gemini.analyzeLoans(loans);
      return json(res,200,result);
    } catch(error) {
      const status=error.code==='GEMINI_RATE_LIMITED'?429:error.code==='NO_CANDIDATES'?404:error.code==='GEMINI_NOT_CONFIGURED'?503:502;
      return json(res,status,{error:error.message || 'Gemini analysis failed.',code:error.code || 'GEMINI_ANALYSIS_FAILED'});
    }
  }
  if(req.method==='GET' && url.pathname==='/api/loans') {
    if(!monitor) return json(res,503,{error:configError,loans:[]});
    const loans=await monitor.getLoans();
    return json(res,200,{loans,status:monitor.getStatus()});
  }
  if(req.method!=='GET') return json(res,405,{error:'Method not allowed'});
  const relative=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname.slice(1));
  if (relative.split(/[\\/]+/).some(part=>['.data','.git','.github','node_modules'].includes(part))) return json(res,404,{error:'Not found'});
  const file=path.resolve(root,relative);
  if(!file.startsWith(root+path.sep)) return json(res,403,{error:'Forbidden'});
  try {const body=await fs.readFile(file);res.writeHead(200,{'content-type':mime[path.extname(file)]||'application/octet-stream','cache-control':'no-cache'});res.end(body);}
  catch {res.writeHead(404,{'content-type':'text/plain; charset=utf-8'});res.end('Not found');}
});
server.listen(port,'0.0.0.0',()=>{
  console.log(`Base Liquidator listening on ${port}; read-only mode`);
  if (monitor) {
    monitor.tick().catch(()=>{});
    setInterval(()=>monitor.tick().catch(()=>{}),12_000);
  }
});
