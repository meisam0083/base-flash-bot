(() => {
  const $ = (id) => document.getElementById(id);
  const form = $('sim-form');
  const storageKey = 'baseFlashBot.simulations.v1';
  const money = (n) => new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:4}).format(n);
  const readHistory = () => { try { return JSON.parse(localStorage.getItem(storageKey) || '[]'); } catch { return []; } };
  const writeHistory = (items) => localStorage.setItem(storageKey, JSON.stringify(items.slice(0,12)));
  function renderHistory(){
    const items = readHistory();
    $('history').innerHTML = '';
    if(!items.length){ $('history').textContent = 'هنوز شبیه‌سازی ثبت نشده است.'; $('history').className='history-empty'; return; }
    $('history').className='';
    items.forEach(item => {
      const row=document.createElement('div'); row.className='history-row';
      const date=document.createElement('span'); date.textContent=item.date;
      const route=document.createElement('span'); route.textContent=item.buy+' ← '+item.sell;
      const profit=document.createElement('strong'); profit.textContent=(item.net>=0?'+':'')+money(item.net)+' USD'; profit.style.color=item.net>=0?'#5ee0b4':'#ff9aa6';
      row.append(date,route,profit); $('history').append(row);
    });
  }
  function showResult(data){
    const profitable=data.net>0;
    $('result-title').textContent=profitable?'سود تخمینی مثبت است':'این مسیر فعلاً سودده نیست';
    $('result-state').textContent=profitable?'مثبت':'منفی / صفر';
    $('result-state').className='state '+(profitable?'positive':'negative');
    $('net-profit').innerHTML=(data.net>=0?'+':'')+money(data.net)+' <small>USD</small>';
    $('net-profit').style.color=profitable?'#5ee0b4':'#ff8997';
    $('gross').textContent=money(data.gross)+' $';
    $('costs').textContent=money(data.costs)+' $';
    $('roi').textContent=money(data.roi)+' %';
    $('result-note').textContent=profitable?'با فرض ثابت‌ماندن قیمت‌ها و هزینه‌های واردشده، نتیجه نظری مثبت است؛ قبل از هر تصمیم باید قیمت و نقدینگی واقعی و امکان اجرای اتمیک بررسی شود.':'با هزینه‌ها و لغزش واردشده، این مسیر سود خالص مثبت ندارد. اعداد ورودی را بررسی کن.';
  }
  form.addEventListener('submit',(event)=>{
    event.preventDefault();
    const buy=Number($('buy-price').value), sell=Number($('sell-price').value), amount=Number($('amount').value);
    const fees=Number($('fees').value), slip=Number($('slippage').value), gas=Number($('gas').value);
    if(![buy,sell,amount,fees,slip,gas].every(Number.isFinite)||buy<=0||sell<=0||amount<=0||fees<0||slip<0||gas<0){$('result-note').textContent='لطفاً مقادیر معتبر و بزرگ‌تر از صفر برای قیمت و مقدار وارد کن.';return;}
    const notional=buy*amount, gross=(sell-buy)*amount;
    const feeCost=notional*(fees/100), slipCost=notional*(slip/100), costs=feeCost+slipCost+gas;
    const net=gross-costs, roi=notional>0?(net/notional)*100:0;
    const data={buy,sell,net,gross,costs,roi};
    showResult(data);
    const history=readHistory(); history.unshift({buy:money(buy),sell:money(sell),net,date:new Date().toLocaleString('fa-IR')}); writeHistory(history); renderHistory();
  });
  $('reset-btn').addEventListener('click',()=>setTimeout(()=>{
    $('result-title').textContent='منتظر ورود اطلاعات';$('result-state').textContent='بدون محاسبه';$('result-state').className='state neutral';
    $('net-profit').innerHTML='— <small>USD</small>';$('net-profit').style.color='';$('gross').textContent='—';$('costs').textContent='—';$('roi').textContent='—';$('result-note').textContent='برای شروع، قیمت خرید و فروش را وارد کن.';
  },0));
  $('clear-history').addEventListener('click',()=>{localStorage.removeItem(storageKey);renderHistory();});
  renderHistory();
})();