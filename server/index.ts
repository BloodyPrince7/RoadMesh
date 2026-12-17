import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { hasRecentSharedLocation, nearby, validateTelemetry, type Sos, type SosCategory, type Telemetry, type Vehicle, type VehicleType } from '../shared/core.ts';

type Client = { ws:WebSocket; id:string; alias:string; vehicleType:VehicleType; last?:Telemetry; lastSosAt:number; keys:Map<string,string> };
type Network = { clients:Map<string,Client>; recent:Map<string,Vehicle>; sos:Map<string,Sos>; declined:Map<string,Set<string>> };
const network:Network={clients:new Map(),recent:new Map(),sos:new Map(),declined:new Map()};
const send=(ws:WebSocket,value:unknown)=>{if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(value));};
const fail=(ws:WebSocket,message:string)=>send(ws,{type:'error',message});
function vehicle(c:Client,now:number):Vehicle|null {
  if(!c.last||!hasRecentSharedLocation(c.last,now))return null;
  return {...c.last,id:c.id,alias:c.alias,vehicleType:c.vehicleType,connected:c.ws.readyState===WebSocket.OPEN&&now-c.last.sampledAtMs<=5000};
}
function publish() {
  const now=Date.now();
  for(const [id,v] of network.recent)if(now-v.sampledAtMs>15000)network.recent.delete(id);
  for(const sos of network.sos.values())if(sos.status==='OPEN'&&now>=sos.expiresAtMs)sos.status='EXPIRED';
  const current=[...network.clients.values()].map(c=>vehicle(c,now)).filter((v):v is Vehicle=>!!v);
  const all=[...current,...network.recent.values()];
  for(const c of network.clients.values()){
    const self=vehicle(c,now);
    const list=self&&now-self.sampledAtMs<=10000?all.map(v=>nearby(self,v,now)).filter((v):v is NonNullable<typeof v>=>!!v).sort((a,b)=>a.distanceM-b.distanceM):[];
    const relevant=[...network.sos.values()].filter(s=>s.requesterId===c.id||s.responderId===c.id||(s.status==='OPEN'&&!network.declined.get(s.id)?.has(c.id)&&list.some(v=>v.id===s.requesterId)&&self&&now-self.sampledAtMs<=5000));
    send(c.ws,{type:'snapshot',self,nearby:list,sos:relevant,serverTimeMs:now,participants:self?list.length+1:0});
  }
}
const dist=resolve('dist');
const http=createServer(async(req,res)=>{
  const path=(req.url??'/').split('?')[0];
  if(path==='/health'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({name:'RoadMesh local server',status:'ok'}));return;}
  let file:string;
  try{file=path==='/'?resolve(dist,'index.html'):resolve(dist,'.'+decodeURIComponent(path));}
  catch{res.writeHead(400);res.end('Invalid path');return;}
  if(file!==resolve(dist,'index.html')&&!file.startsWith(dist+sep)){res.writeHead(403);res.end();return;}
  try{const data=await readFile(file);const ext=file.split('.').at(-1);res.writeHead(200,{'content-type':ext==='js'?'text/javascript':ext==='css'?'text/css':ext==='svg'?'image/svg+xml':'text/html'});res.end(data);}
  catch{res.writeHead(404);res.end('Not found');}
});
const wss=new WebSocketServer({server:http,path:'/ws',maxPayload:8192});
wss.on('connection',ws=>{
  let client:Client|undefined;
  ws.on('message',raw=>{
    let m:Record<string,unknown>;try{m=JSON.parse(String(raw));}catch{fail(ws,'Invalid message');return;}
    const now=Date.now();
    if(m.type==='join'){
      if(client){fail(ws,'Already joined');return;}
      const alias=String(m.alias??'').trim().replace(/\s+/g,' '),kind=m.vehicleType;
      if(!/^[\p{L}\p{N} ._-]{2,24}$/u.test(alias)){fail(ws,'Enter a 2–24 character vehicle name');return;}
      if(!['car','truck','bus','motorcycle','unknown'].includes(String(kind))){fail(ws,'Choose a vehicle type');return;}
      client={ws,id:randomUUID(),alias,vehicleType:kind as VehicleType,lastSosAt:0,keys:new Map()};
      network.clients.set(client.id,client);send(ws,{type:'joined',clientId:client.id});publish();return;
    }
    if(!client){fail(ws,'Start a session first');return;}
    if(m.type==='telemetry'){
      const t=m.telemetry as Telemetry;
      if(!t||t.sessionId!==client.id||t.source!=='live'||t.vehicleType!==client.vehicleType||!t.sharingEnabled){fail(ws,'Invalid telemetry ownership or mode');return;}
      const issue=validateTelemetry(t,client.last,now);if(issue){fail(ws,issue);return;}
      client.last={...t,receivedAtMs:now};publish();return;
    }
    if(m.type==='pause'){
      if(client.last)client.last={...client.last,sharingEnabled:false};publish();return;
    }
    if(m.type==='sos'){
      const category=m.category as SosCategory,key=String(m.key??'');
      if(!['breakdown','flat tyre','fuel shortage','accident','medical concern','other'].includes(category)){fail(ws,'Invalid SOS category');return;}
      if(!/^[\w-]{8,80}$/.test(key)){fail(ws,'Invalid request key');return;}
      if(client.keys.has(key)){publish();return;}
      if(now-client.lastSosAt<30000){fail(ws,'Please wait before another request');return;}
      if([...network.sos.values()].some(s=>s.requesterId===client!.id&&['OPEN','ACCEPTED'].includes(s.status))){fail(ws,'A request is already active');return;}
      const self=vehicle(client,now);if(!self||now-self.sampledAtMs>5000){fail(ws,'Fresh shared location required for SOS');return;}
      const id=randomUUID();network.sos.set(id,{id,requesterId:client.id,requesterAlias:client.alias,category,status:'OPEN',createdAtMs:now,expiresAtMs:now+120000});
      client.keys.set(key,id);client.lastSosAt=now;publish();return;
    }
    if(m.type==='respond'){
      const s=network.sos.get(String(m.id));if(!s||s.status!=='OPEN'||s.requesterId===client.id){fail(ws,'Request is unavailable');return;}
      const self=vehicle(client,now),requester=network.clients.get(s.requesterId),other=requester&&vehicle(requester,now);
      if(!self||!other||now-self.sampledAtMs>5000||now-other.sampledAtMs>5000||!nearby(self,other,now)){fail(ws,'Fresh nearby locations required');return;}
      if(m.accept===true){s.status='ACCEPTED';s.responderId=client.id;s.responderAlias=client.alias;}
      else if(m.accept===false)network.declined.set(s.id,(network.declined.get(s.id)??new Set()).add(client.id));
      else {fail(ws,'Invalid response');return;}
      publish();return;
    }
    if(m.type==='cancel'||m.type==='resolve'){
      const s=network.sos.get(String(m.id));if(!s||!(s.requesterId===client.id||s.responderId===client.id)){fail(ws,'Request unavailable');return;}
      if(m.type==='cancel'&&['OPEN','ACCEPTED'].includes(s.status))s.status='CANCELLED';
      else if(m.type==='resolve'&&s.status==='ACCEPTED')s.status='RESOLVED';
      else {fail(ws,'Invalid request transition');return;}
      publish();return;
    }
    fail(ws,'Unknown command');
  });
  ws.on('close',()=>{if(!client)return;const v=vehicle(client,Date.now());if(v)network.recent.set(client.id,{...v,connected:false});network.clients.delete(client.id);for(const s of network.sos.values())if(['OPEN','ACCEPTED'].includes(s.status)&&(s.requesterId===client.id||s.responderId===client.id))s.status='CANCELLED';publish();});
});
setInterval(publish,1000);
http.listen(Number(process.env.PORT)||8787,()=>console.log(`RoadMesh server on http://localhost:${process.env.PORT||8787}`));
