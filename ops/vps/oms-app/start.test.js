'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
test('restart refreshes an already present work.js from the newly downloaded archive and fails closed on ambiguous archives',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'oms-start-'));
  try {
    const sh=fs.readFileSync(path.join(__dirname,'start.sh'),'utf8');
    cp.execFileSync('sh',['-n',path.join(__dirname,'start.sh')]);
    const fn=sh.match(/refresh_ops_files\(\) \{[\s\S]*?\n\}/)[0];
    const dest=path.join(dir,'dest'),src=path.join(dir,'src'),archive=path.join(src,'archive','ops/vps/oms-app');
    fs.mkdirSync(dest);fs.mkdirSync(archive,{recursive:true});
    fs.writeFileSync(path.join(dest,'work.js'),'old');
    fs.writeFileSync(path.join(archive,'work.js'),'new');
    fs.writeFileSync(path.join(archive,'migrate-print-assignments.js'),'migration');
    const run=()=>cp.spawnSync('sh',['-c',fn+'\nrefresh_ops_files "$1" "$2"','sh',src,dest]);
    a.equal(run().status,0);
    a.equal(fs.readFileSync(path.join(dest,'work.js'),'utf8'),'new');
    a.equal(fs.readFileSync(path.join(dest,'migrate-print-assignments.js'),'utf8'),'migration');
    const another=path.join(src,'another','ops/vps/oms-app');
    fs.mkdirSync(another,{recursive:true});fs.writeFileSync(path.join(another,'work.js'),'unexpected');
    a.notEqual(run().status,0);
    a.equal(fs.readFileSync(path.join(dest,'work.js'),'utf8'),'new');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
