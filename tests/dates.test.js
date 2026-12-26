import test from 'node:test';
import assert from 'node:assert/strict';
import {validISODate, parseOCRDates,diffDays} from '../server/dates.js';
test('validates actual calendar days',()=>{assert.equal(validISODate('2027-02-29'),false);assert.equal(validISODate('2028-02-29'),true);});
test('extracts EU dates and rejects impossible dates',()=>{const r=parseOCRDates('DLC 15/03/2027 EXP 31.02.2027',new Date('2027-01-01'));assert.deepEqual(r.map(x=>x.date),['2027-03-15']);});
test('valid expiry day deltas',()=>{assert.equal(diffDays('2027-01-01','2026-12-26'),6);assert.equal(diffDays('2026-12-25','2026-12-26'),-1);});
