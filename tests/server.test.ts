import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { setTimeout as delay } from 'node:timers/promises';
import type { Snapshot, Telemetry } from '../shared/core.ts';

test('live clients automatically see nearby users and SOS stays within radius',async()=>{
  const port=19000+Math.floor(Math.random()*1000);
  const server=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...process.env,PORT:String(port)},stdio:'ignore'});
  const sockets:WebSocket[]=[];
  async function until(fn:()=>boolean){for(let i=0;i<70;i++){if(fn())return;await delay(50);}throw Error('Timed out waiting for state');}
  async function connect(alias:string,latitude:number){
    let ws:WebSocket|undefined;
    for(let i=0;i<30;i++){
      try{ws=new WebSocket(`ws://localhost:${port}/ws`);await new Promise<void>((resolve,reject)=>{ws!.once('open',resolve);ws!.once('error',reject);});break;}
      catch{await delay(100);}
    }
    if(!ws)throw Error('Server did not start');
    sockets.push(ws);const messages:any[]=[];ws.on('message',raw=>messages.push(JSON.parse(String(raw))));
    ws.send(JSON.stringify({type:'join',alias,vehicleType:'car'}));
    await until(()=>messages.some(m=>m.type==='joined'));
    const id=messages.find(m=>m.type==='joined').clientId as string;
    const t:Telemetry={schemaVersion:1,sessionId:id,seq:1,sampledAtMs:Date.now(),receivedAtMs:0,latitude,longitude:77.209,speedMps:0,headingDeg:null,accuracyM:8,vehicleType:'car',sharingEnabled:true,source:'live'};
    ws.send(JSON.stringify({type:'telemetry',telemetry:t}));
    await until(()=>messages.some(m=>m.type==='snapshot'&&m.self));
    return {ws,messages,id,t};
  }
  const latest=(messages:any[])=>messages.filter(m=>m.type==='snapshot').at(-1) as Snapshot;
  try{
    const car=await connect('Car One',28.61305);
    const page=await fetch(`http://localhost:${port}/`);
    assert.equal(page.status,200);
    assert.match(await page.text(),/RoadMesh/);
    assert.equal(latest(car.messages).nearby.length,0); // no synthetic vehicles
    const truck=await connect('Truck Two',28.61415);
    const edge=await connect('Edge Car',28.6292);
    const far=await connect('Far Away',28.66);
    await until(()=>latest(car.messages).nearby.length===2);
    assert.equal(latest(car.messages).nearby[0].alias,'Truck Two');
    assert.ok(latest(car.messages).nearby.some(v=>v.alias==='Edge Car'));
    assert.equal(latest(far.messages).nearby.length,0);
    car.ws.send(JSON.stringify({type:'sos',category:'breakdown',key:'request-1'}));
    await until(()=>latest(truck.messages).sos.some(s=>s.status==='OPEN'));
    await until(()=>latest(edge.messages).sos.some(s=>s.status==='OPEN'));
    assert.equal(latest(far.messages).sos.length,0);
    const id=latest(truck.messages).sos[0].id;
    truck.ws.send(JSON.stringify({type:'respond',id,accept:true}));
    await until(()=>latest(car.messages).sos.some(s=>s.status==='ACCEPTED'));
    assert.equal(latest(car.messages).sos[0].responderId,truck.id);
    car.ws.send(JSON.stringify({type:'resolve',id}));
    await until(()=>latest(truck.messages).sos.some(s=>s.status==='RESOLVED'));
    truck.ws.send(JSON.stringify({type:'telemetry',telemetry:{...truck.t,seq:1}}));
    await until(()=>truck.messages.some(m=>m.type==='error'&&String(m.message).includes('Duplicate')));
  }finally{sockets.forEach(s=>s.close());server.kill();}
});
