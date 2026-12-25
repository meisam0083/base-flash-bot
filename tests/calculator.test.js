import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateArbitrage} from '../src/calculator.js';
test('calculates positive net result after costs',()=>{const r=calculateArbitrage({buyPrice:2000,sellPrice:2020,amount:1,feePercent:.1,slippagePercent:.1,gasUsd:1});assert.equal(r.gross,20);assert.equal(r.totalCosts,5);assert.equal(r.net,15)});
test('returns negative result when costs exceed spread',()=>{const r=calculateArbitrage({buyPrice:2000,sellPrice:2001,amount:1,feePercent:.2,slippagePercent:.2,gasUsd:1});assert.ok(r.net<0)});
test('rejects invalid prices and amount',()=>{assert.throws(()=>calculateArbitrage({buyPrice:0,sellPrice:2,amount:1,feePercent:0,slippagePercent:0,gasUsd:0}));assert.throws(()=>calculateArbitrage({buyPrice:2,sellPrice:3,amount:-1,feePercent:0,slippagePercent:0,gasUsd:0}))});
test('rejects negative costs',()=>assert.throws(()=>calculateArbitrage({buyPrice:2,sellPrice:3,amount:1,feePercent:-1,slippagePercent:0,gasUsd:0})));