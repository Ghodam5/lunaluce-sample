'use strict';
const test = require('node:test'), a = require('node:assert/strict');
const { makePlan } = require('./migrate-print-assignments.js');
const sourceSite = 'methodic-ivory-capybara-47.hostingersite.com';
const print = ([order]) => order.lines.map(l=>({quantity:l.quantity,parts:[{kind:'name',text:l.personalization}]}));
const row = (id,name,extra={}) => ({number:'001',orderId:'1',sourceSite,id,quantity:1,options:{'名入れのお名前':name},...extra});
const assignment = (...names) => ({'001':{worker:'w',createdAt:'date',revision:'old',order:{number:'001',lines:names.map(text=>({quantity:1,parts:[{kind:'name',text}]}))}}});
test('migration uses exact content rather than position, preserves assignee and baseline, and is idempotent',()=>{
  const old=assignment('B','A'), rows=[row('id-A','A'),row('id-B','B')];
  const {summary,output}=makePlan(old,{},rows,print);
  a.deepEqual(summary,{active:1,migrated:1,already:0,blocked:0});
  a.deepEqual(output['001'].lineIds,['id-B','id-A']);
  a.equal(output['001'].worker,old['001'].worker);
  a.deepEqual(output['001'].order,old['001'].order);
  a.notEqual(output['001'].revision,'old');
  a.deepEqual(makePlan(output,{},rows,print).summary,{active:1,migrated:0,already:1,blocked:0});
});
test('migration rejects missing, changed, ambiguous and duplicate display numbers and old edits',()=>{
  const old=assignment('A','B'), rows=[row('id-A','A'),row('id-B','B')];
  for(const [a0,e,r] of [[old,{},[]],[old,{},[row('id-A','A'),row('id-B','C')]],
      [assignment('A','A'),{},[row('id-A','A'),row('id-B','A')]],
      [old,{},[...rows,row('id-C','C',{orderId:'2'})]],[old,{'001':{order:{}}},rows]]) {
    a.equal(makePlan(a0,e,r,print).summary.blocked,1);
    a.equal(makePlan(a0,e,r,print).output['001'].lineIds,undefined);
  }
});
