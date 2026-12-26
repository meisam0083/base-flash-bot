import { calculateArbitrage } from './src/calculator.js';
(() => {
 const $=id=>document.getElementById(id), storageKey='baseFlashBot.simulations.v2';
 const WETH='0x4200000000000000000000000000000000000006',USDC='0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
 const money=n=>new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:5}).format(n);
 const readHistory=()=>{try{return JSON.parse(localStorage.getItem(storageKey)||'[]')}catch{return[]}};
 const writeHistory=a=>localStorage.setItem(storageKey,JSON.stringify(a.slice(0,15)));
 function renderHistory(){const items=readHistory(),root=$('history');root.replaceChildren();if(!items.length){root.textContent='هنوز شبیه‌سازی ثبت نشده است.';root.className='history-empty';return}root.className='';items.forEach(item=>{const row=document.createElement('div');row.className='history-row';[item.date,item.route,(item.net>=0?'+':'')+money(item.net)+' USD'].forEach(v=>{const e=document.createElement('span');e.textContent=v;row.append(e)});row.lastChild.style.color=item.net>=0?'#5ee0b4':'#ff9aa6';root.append(row)})}
 function showResult(d){const ok=d.net>0;$('result-title').textContent=ok?'سود تخمینی مثبت است':'این مسیر فعلاً سودده نیست';$('result-state').textContent=ok?'مثبت':'منفی / صفر';$('result-state').className='state '+(ok?'positive':'negative');$('net-profit').textContent=(d.net>=0?'+':'')+money(d.net)+' USD';$('net-profit').style.color=ok?'#5ee0b4':'#ff8997';$('gross').textContent=money(d.gross)+' $';$('costs').textContent=money(d.totalCosts)+' $';$('roi').textContent=money(d.roi)+' %';$('result-note').textContent='برآورد نظری با ورودی‌های شماست؛ هزینه واقعی اجرا، عمق نقدینگی، MEV، تغییر قیمت و امکان بازپرداخت اتمیک هنوز به‌طور کامل لحاظ نشده‌اند.'}
 $('sim-form').addEventListener('submit',e=>{e.preventDefault();const v={buyPrice:Number($('buy-price').value),sellPrice:Number($('sell-price').value),amount:Number($('amount').value),feePercent:Number($('fees').value),slippagePercent:Number($('slippage').value),gasUsd:Number($('gas').value)};try{const r=calculateArbitrage(v);showResult(r);const h=readHistory();h.unshift({date:new Date().toLocaleString('fa-IR'),route:money(v.buyPrice)+' → '+money(v.sellPrice),net:r.net});writeHistory(h);renderHistory()}catch(err){$('result-note').textContent=err.message}});
 $('reset-btn').addEventListener('click',()=>setTimeout(()=>{$('result-title').textContent='منتظر ورود اطلاعات';$('result-state').textContent='بدون محاسبه';$('result-state').className='state neutral';$('net-profit').textContent='— USD';$('net-profit').style.color='';$('gross').textContent='—';$('costs').textContent='—';$('roi').textContent='—';$('result-note').textContent='برای شروع، قیمت خرید و فروش را وارد کن.'},0));
 $('clear-history').addEventListener('click',()=>{localStorage.removeItem(storageKey);renderHistory()});
 function card(p){const c=document.createElement('article');c.className='pair-card';const title=document.createElement('strong');title.textContent=(p.baseToken?.symbol||'?')+'/'+(p.quoteToken?.symbol||'?');const dex=document.createElement('span');dex.textContent=p.dexId||'DEX';const price=document.createElement('b');price.textContent=p.priceUsd?'$'+money(Number(p.priceUsd)):'قیمت ناموجود';const liquidity=document.createElement('small');liquidity.textContent='نقدینگی: '+(p.liquidity?.usd?'$'+money(Number(p.liquidity.usd)):'نامشخص');const link=document.createElement('a');link.href=p.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent='مشاهده استخر';const meta=document.createElement('div');meta.className='pair-meta';meta.append(dex,liquidity);c.append(title,price,meta,link);return c}
 async function scan(){const btn=$('scan-btn'),root=$('pairs');btn.disabled=true;btn.textContent='در حال اسکن…';$('scan-status').textContent='در حال دریافت فهرست استخرهای Base از DexScreener…';try{const res=await fetch('https://api.dexscreener.com/token-pairs/v1/base/'+WETH,{headers:{accept:'application/json'}});if(!res.ok)throw Error('پاسخ سرویس قیمت: '+res.status);const data=await res.json();const pools=(Array.isArray(data)?data:[]).filter(p=>p.chainId==='base'&&p.baseToken?.address?.toLowerCase()===WETH.toLowerCase()&&p.quoteToken?.address?.toLowerCase()===USDC.toLowerCase()&&Number(p.liquidity?.usd||0)>0&&p.priceUsd).sort((a,b)=>Number(b.liquidity.usd)-Number(a.liquidity.usd)).slice(0,12);root.replaceChildren();if(!pools.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='استخر WETH/USDC با داده معتبر پیدا نشد.';root.append(empty)}else pools.forEach(p=>root.append(card(p)));$('scan-status').textContent=pools.length+' استخر معتبر · آخرین بررسی '+new Date().toLocaleTimeString('fa-IR');if(pools.length>1){const prices=pools.map(p=>Number(p.priceUsd)).filter(Number.isFinite),spread=(Math.max(...prices)-Math.min(...prices))/Math.min(...prices)*100,n=document.createElement('div');n.className='spread-note';n.textContent='اختلاف خام قیمت کمترین و بیشترین استخر: '+spread.toFixed(4)+'٪ · این عدد سود قابل اجرا نیست.';root.append(n)}}catch(err){root.replaceChildren();const e=document.createElement('div');e.className='empty error';e.textContent='دریافت داده ناموفق بود: '+err.message+' اتصال اینترنت یا دسترسی به API را بررسی کن.';root.append(e);$('scan-status').textContent='اسکن ناموفق بود.'}finally{btn.disabled=false;btn.textContent='اسکن دوباره'}}
 $('scan-btn').addEventListener('click',scan);renderHistory();if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));


 async function refreshLiquidationMonitor(){
  try{
   const [sr,lr]=await Promise.all([fetch('/api/status',{cache:'no-store'}),fetch('/api/loans',{cache:'no-store'})]);
   const status=await sr.json();
   $('network-status').textContent=status.ready?'متصل':'تنظیم نشده';
   $('engine-mode').textContent=status.ready?'● رصد زنده · فقط‌خواندنی':'● بدون اتصال موتور';
   $('network-status').textContent=status.ready?'متصل':'در حال اتصال';
   $('latest-block').textContent=status.latestBlock||'—';
   $('opportunity-count').textContent='—';
   if(!lr.ok) throw new Error(status.error||'سرویس رصد هنوز پیکربندی نشده است');
   const data=await lr.json(), rows=data.loans||[];
   $('loan-count').textContent=String(data.status?.candidateCount ?? rows.length);
   $('opportunity-count').textContent=String(rows.filter(r=>(r.liquidationOpportunities||[]).some(o=>o.profitable===true)).length);
   const body=$('loan-rows');body.replaceChildren();
   $('loan-empty').hidden=rows.length>0;
   if(!rows.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=7;td.className='empty-row';td.textContent='در آخرین بررسی، موقعیت نزدیک لیکوییدیشن پیدا نشد.';tr.append(td);body.append(tr)}
   const tokenAmount=(raw,decimals)=>{const n=Number(raw)/10**Number(decimals||0);return Number.isFinite(n)?new Intl.NumberFormat('en-US',{maximumFractionDigits:6}).format(n):'—'};
   rows.forEach(r=>{
    const tr=document.createElement('tr'),plans=(r.liquidationOpportunities||[]).filter(o=>o.netProfitRaw!==undefined);
    const best=plans[0],reward=best?tokenAmount(best.collateralToLiquidatorRaw,best.collateralTokenDecimals)+' '+best.collateralSymbol:'—';
    const profit=best?best.netProfit+' '+best.debtSymbol:'—';
    const status=best?(best.profitable?'سود مثبت تخمینی':'غیرسودده'):r.liquidationAnalysisStatus==='unavailable'?'تحلیل نامشخص':Number(r.healthFactor)<1?'مسیر معتبر پیدا نشد':r.status==='near-liquidation'?'نزدیک لیکوییدیشن':'سالم';
    [r.protocol,money(r.debtUsd),money(r.collateralUsd),Number(r.healthFactor).toFixed(4),reward,profit,status].forEach(v=>{const td=document.createElement('td');td.textContent=String(v);tr.append(td)});
    body.append(tr);
   });
   const backlog=Number(data.status?.catchUpRemainingBlocks||0);
   const scanAt=data.status?.scheduledScan?.updatedAt || data.updatedAt;
   const scanTime=scanAt ? new Date(scanAt).toLocaleTimeString('fa-IR') : 'هنوز اسکن ثبت نشده';
   const freshness=data.stale?'داده قدیمی · ':'';
   $('protocol-status').textContent='Aave V3 · '+freshness+(backlog>0?'در حال تکمیل ایندکس تاریخی':'آخرین بررسی '+scanTime);
   if(!rows.length){
    const note=data.message || (data.stale?'آخرین snapshot قدیمی است؛ منتظر اجرای اسکن زمان‌بندی‌شده بمان.':'در آخرین بررسی، موقعیت نزدیک لیکوییدیشن پیدا نشد.');
    $('loan-empty').querySelector('p').textContent=note;
   }
  }catch(err){
   $('engine-mode').textContent='● موتور پیکربندی نشده';
   $('protocol-status').textContent='تنظیمات سرور لازم است';
   const empty=$('loan-empty');empty.hidden=false;empty.querySelector('p').textContent=err.message;
  }
 }
 refreshLiquidationMonitor();setInterval(refreshLiquidationMonitor,30000);

 async function refreshGeminiStatus(){
  const badge=$('gemini-status'),button=$('gemini-analyze');
  try{const response=await fetch('/api/gemini/status',{cache:'no-store'}),status=await response.json();
   badge.textContent=status.configured?'Gemini آماده · '+(status.model||'مدل پیش‌فرض'):'کلید API تنظیم نشده';
   badge.className='chip '+(status.configured?'':'amber');button.disabled=!status.configured;
   $('gemini-hint').textContent=status.configured?'تحلیل فقط با درخواست دستی اجرا می‌شود؛ خروجی صرفاً مشورتی است.':'متغیر GEMINI_API_KEY را در محیط امن سرور تنظیم کن.';
  }catch{badge.textContent='وضعیت اتصال نامشخص';button.disabled=true}
 }
 $('gemini-analyze').addEventListener('click',async()=>{
  const button=$('gemini-analyze'),result=$('gemini-result');button.disabled=true;button.textContent='در حال تحلیل…';result.textContent='در حال ارسال خلاصه ناشناس موقعیت‌ها به Gemini…';
  try{const response=await fetch('/api/gemini/analyze',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});const data=await response.json();if(!response.ok)throw new Error(data.error||'تحلیل ناموفق بود');
   result.replaceChildren();const summary=document.createElement('p');summary.className='gemini-summary';summary.textContent=data.summary;result.append(summary);
   (data.observations||[]).forEach(item=>{const card=document.createElement('article');card.className='gemini-observation '+item.severity;const heading=document.createElement('b');heading.textContent=item.severity==='critical'?'ریسک مهم':item.severity==='caution'?'نیازمند بررسی':'نکته';const title=document.createElement('p');title.textContent=item.observation;const rationale=document.createElement('small');rationale.textContent=item.rationale;card.append(heading,title,rationale);if(item.suggested_checks?.length){const list=document.createElement('ul');item.suggested_checks.forEach(check=>{const li=document.createElement('li');li.textContent=check;list.append(li)});card.append(list)}result.append(card)});
   const note=document.createElement('small');note.className='gemini-disclaimer';note.textContent='خروجی مشورتی است و مبنای اجرای تراکنش یا تأیید سود نیست.'+(data.cached?' · نتیجه از حافظه موقت':'');result.append(note);
  }catch(error){result.textContent='تحلیل انجام نشد: '+error.message}
  finally{button.disabled=false;button.textContent='تحلیل دوباره';refreshGeminiStatus()}
 });
 refreshGeminiStatus();

 const walletInput=$('wallet-address'),walletStatus=$('wallet-status'),walletKey='baseLiquidator.payoutWallet';
 if(walletInput){walletInput.value=localStorage.getItem(walletKey)||'';$('wallet-form').addEventListener('submit',e=>{e.preventDefault();const address=walletInput.value.trim();if(!/^0x[a-fA-F0-9]{40}$/.test(address)){walletStatus.textContent='آدرس معتبر EVM وارد کن (۴۲ کاراکتر و شروع با 0x).';walletStatus.style.color='#ff9aa6';return}localStorage.setItem(walletKey,address);walletStatus.textContent='آدرس دریافت ذخیره شد. هنوز هیچ تراکنشی فعال نیست.';walletStatus.style.color='#5ee0b4'})}
})()
