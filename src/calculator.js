export function calculateArbitrage({buyPrice,sellPrice,amount,feePercent,slippagePercent,gasUsd}) {
 const values=[buyPrice,sellPrice,amount,feePercent,slippagePercent,gasUsd];
 if(!values.every(Number.isFinite)) throw new Error('همه ورودی‌ها باید عدد معتبر باشند.');
 if(buyPrice<=0||sellPrice<=0||amount<=0) throw new Error('قیمت‌ها و مقدار دارایی باید بزرگ‌تر از صفر باشند.');
 if(feePercent<0||slippagePercent<0||gasUsd<0) throw new Error('هزینه‌ها نمی‌توانند منفی باشند.');
 const notional=buyPrice*amount, gross=(sellPrice-buyPrice)*amount;
 const feeCost=notional*feePercent/100, slippageCost=notional*slippagePercent/100;
 const totalCosts=feeCost+slippageCost+gasUsd, net=gross-totalCosts;
 return {notional,gross,feeCost,slippageCost,gasUsd,totalCosts,net,roi:net/notional*100};
}