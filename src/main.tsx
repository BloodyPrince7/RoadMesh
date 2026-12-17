import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import L from 'leaflet';
import { AlertTriangle, ArrowRight, CarFront, Check, ChevronDown, CircleHelp, Clock3, Crosshair, LockKeyhole, MapPin, Menu, Navigation, Pause, Play, Radio, Send, ShieldCheck, Truck, Users, Wifi, X } from 'lucide-react';
import type { NearbyVehicle, ServerMessage, Snapshot, SosCategory, Telemetry, VehicleType } from '../shared/core.ts';
import { vehicleMarker } from './vehicleMarker.ts';
import { CloudConnection } from './cloudConnection.ts';
import { RoutePlanner } from './RoutePlanner.tsx';
import { isVehicleNearRoute, type PlannedRoute } from '../shared/route.ts';
import 'leaflet/dist/leaflet.css';
import './style.css';

const categories:SosCategory[]=['breakdown','flat tyre','fuel shortage','accident','medical concern','other'];
const kinds:VehicleType[]=['car','truck','bus','motorcycle','unknown'];
const label=(v:string)=>v[0].toUpperCase()+v.slice(1);
const distance=(m:number)=>m<1000?`${Math.round(m)} m`:`${(m/1000).toFixed(1)} km`;
const speed=(m:number|null)=>m===null?'Speed unavailable':`${Math.round(m*3.6)} km/h`;

function RoadMap({snapshot,route,onRecenter}:{snapshot:Snapshot|null;route:PlannedRoute|null;onRecenter:(fn:()=>void)=>void}){
  const div=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null),markers=useRef<L.LayerGroup|null>(null),routeLayer=useRef<L.LayerGroup|null>(null),centered=useRef(false);
  useEffect(()=>{
    if(!div.current)return;
    const m=L.map(div.current,{zoomControl:false,attributionControl:true}).setView([22.9,79.5],5);
    L.tileLayer(import.meta.env.VITE_MAP_TILE_URL||'https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(m);
    L.control.zoom({position:'bottomright'}).addTo(m);
    map.current=m;markers.current=L.layerGroup().addTo(m);routeLayer.current=L.layerGroup().addTo(m);
    onRecenter(()=>{if(snapshot?.self)m.flyTo([snapshot.self.latitude,snapshot.self.longitude],16);});
    return()=>{m.remove();map.current=null;};
  },[]);
  useEffect(()=>{
    const m=map.current,layer=routeLayer.current;if(!m||!layer)return;
    layer.clearLayers();if(!route)return;
    const line=L.polyline(route.points,{color:'#087b99',weight:6,opacity:.92,lineCap:'round',lineJoin:'round'}).addTo(layer);
    L.circleMarker(route.start.point,{radius:7,color:'#fff',weight:3,fillColor:'#12a3b3',fillOpacity:1}).bindTooltip('Start').addTo(layer);
    L.circleMarker(route.destination.point,{radius:7,color:'#fff',weight:3,fillColor:'#d74757',fillOpacity:1}).bindTooltip('Destination').addTo(layer);
    m.fitBounds(line.getBounds(),{padding:[35,35],maxZoom:16});
  },[route]);
  useEffect(()=>{
    const m=map.current,layer=markers.current;if(!m||!layer)return;layer.clearLayers();
    const self=snapshot?.self;
    if(self){
      const point:L.LatLngExpression=[self.latitude,self.longitude];
      const ageMs=Math.max(0,(snapshot?.serverTimeMs??Date.now())-self.sampledAtMs),stale=ageMs>8000;
      L.circle(point,{radius:Math.min(self.accuracyM,200),color:stale?'#94a3b8':'#2563eb',weight:1,fillColor:stale?'#94a3b8':'#3b82f6',fillOpacity:.08,interactive:false}).addTo(layer);
      L.marker(point,{icon:L.divIcon({className:`vehicle-marker-wrap ${stale?'stale':''}`,html:vehicleMarker(self.vehicleType,true,self.headingDeg),iconSize:[40,54],iconAnchor:[20,27]})}).bindPopup(`<strong>You · ${self.alias}</strong><br/>${stale?`Last GPS fix ${Math.ceil(ageMs/1000)}s ago · `:''}GPS accuracy ±${Math.round(self.accuracyM)} m`).addTo(layer);
      if(!centered.current){m.setView(point,16);centered.current=true;}
    }
    for(const v of snapshot?.nearby??[]){
      const stale=v.confidence==='stale',color=stale?'stale':v.confidence==='limited'?'limited':'fresh';
      const point:L.LatLngExpression=[v.latitude,v.longitude];
      L.circle(point,{radius:Math.min(v.accuracyM+8,200),color:stale?'#94a3b8':'#0891b2',weight:1,fillOpacity:.06,interactive:false}).addTo(layer);
      L.marker(point,{icon:L.divIcon({className:`vehicle-marker-wrap ${color}`,html:vehicleMarker(v.vehicleType,false,v.headingDeg),iconSize:[40,54],iconAnchor:[20,27]})}).bindPopup(`<strong>${v.alias.replace(/[&<>"']/g,'')}</strong><br/>About ${distance(v.distanceM)} away<br/>${v.confidence==='stale'?'Position uncertain':label(v.confidence)} · peer update ${Math.ceil(v.ageMs/1000)}s ago · ±${Math.round(v.accuracyM)} m`).addTo(layer);
    }
  },[snapshot]);
  useEffect(()=>{onRecenter(()=>{const s=snapshot?.self;if(s)map.current?.flyTo([s.latitude,s.longitude],16);});},[snapshot?.self?.latitude,snapshot?.self?.longitude]);
  return <div className="map" ref={div} aria-label="Map of your location and nearby participating vehicles"/>;
}

function App(){
  const [alias,setAlias]=useState(()=>`Vehicle ${Math.random().toString(36).slice(2,6).toUpperCase()}`);const [vehicleType,setVehicleType]=useState<VehicleType>('car');
  const [clientId,setClientId]=useState('');const [connected,setConnected]=useState(false);const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [error,setError]=useState('');const [gps,setGps]=useState('Waiting for location');const [sharing,setSharing]=useState(true);
  const [tab,setTab]=useState<'nearby'|'help'>('nearby');const [showSos,setShowSos]=useState(false);const [category,setCategory]=useState<SosCategory>('breakdown');
  const [plannedRoute,setPlannedRoute]=useState<PlannedRoute|null>(null);
  const [mobileMenu,setMobileMenu]=useState(false);const recenter=useRef<()=>void>(()=>{});
  const socket=useRef<WebSocket|CloudConnection|null>(null),watch=useRef<number|null>(null),seq=useRef(0);
  const send=(value:unknown)=>{if(socket.current instanceof CloudConnection)void socket.current.send(value as Record<string,unknown>);else if(socket.current?.readyState===WebSocket.OPEN)socket.current.send(JSON.stringify(value));};
  const leave=()=>{if(watch.current!==null)navigator.geolocation.clearWatch(watch.current);watch.current=null;socket.current?.close();socket.current=null;setConnected(false);setSnapshot(null);setPlannedRoute(null);setClientId('');setGps('Waiting for location');setSharing(true);seq.current=0;};
  const join=()=>{
    setError('');
    if(alias.trim().length<2){setError('Enter a vehicle name of at least 2 characters.');return;}
    const onMessage=(m:ServerMessage)=>{if(m.type==='error')setError(m.message);else if(m.type==='joined'){setClientId(m.clientId);setConnected(true);}else if(m.type==='snapshot')setSnapshot(m);};
    if(import.meta.env.VITE_AWS_API_URL){
      const cloud=new CloudConnection(onMessage);socket.current=cloud;
      void cloud.open(alias.trim(),vehicleType).catch(e=>setError((e as Error).message));return;
    }
    const ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws`);socket.current=ws;
    ws.onopen=()=>ws.send(JSON.stringify({type:'join',alias:alias.trim(),vehicleType}));
    ws.onmessage=e=>onMessage(JSON.parse(e.data) as ServerMessage);
    ws.onerror=()=>setError('Cannot connect to the RoadMesh server.');
    ws.onclose=()=>{setConnected(false);setGps('Connection lost');};
  };
  useEffect(()=>{
    if(!connected||!clientId||!sharing)return;
    if(!navigator.geolocation){setGps('Location unavailable in this browser');return;}
    setGps('Requesting location permission…');
    let active=true,lastFixAt=0,lastSampledAt=0,fallbackPending=false,permissionDenied=false;
    const onFix=(p:GeolocationPosition)=>{
      if(!active||p.timestamp<=lastSampledAt)return;
      if(Date.now()-p.timestamp>9000){if(!lastFixAt)lastFixAt=Date.now()-8000;setGps('Waiting for a fresh GPS fix');return;}
      lastFixAt=Date.now();lastSampledAt=p.timestamp;
      setGps(`Location active · ±${Math.round(p.coords.accuracy)} m`);
      const t:Telemetry={schemaVersion:1,sessionId:clientId,seq:++seq.current,sampledAtMs:p.timestamp,receivedAtMs:0,latitude:p.coords.latitude,longitude:p.coords.longitude,speedMps:p.coords.speed,headingDeg:p.coords.heading,accuracyM:p.coords.accuracy,vehicleType,sharingEnabled:true,source:'live'};
      send({type:'telemetry',telemetry:t});
    };
    const onError=(e:GeolocationPositionError)=>{
      if(!active)return;
      if(e.code===1){permissionDenied=true;setGps('Location permission denied');}
      else if(!lastFixAt||Date.now()-lastFixAt>12000)setGps(`Location error: ${e.message}`);
    };
    watch.current=navigator.geolocation.watchPosition(onFix,onError,{enableHighAccuracy:true,maximumAge:0,timeout:12000});
    const fallbackTimer=setInterval(()=>{
      if(!active||permissionDenied||fallbackPending||!lastFixAt||Date.now()-lastFixAt<7000)return;
      fallbackPending=true;
      navigator.geolocation.getCurrentPosition(p=>{fallbackPending=false;onFix(p);},e=>{fallbackPending=false;onError(e);},{enableHighAccuracy:true,maximumAge:0,timeout:10000});
    },3000);
    return()=>{active=false;clearInterval(fallbackTimer);if(watch.current!==null)navigator.geolocation.clearWatch(watch.current);watch.current=null;};
  },[connected,clientId,sharing,vehicleType]);
  useEffect(()=>()=>socket.current?.close(),[]);
  const toggleSharing=()=>{if(sharing){send({type:'pause'});setGps('Location sharing paused');}else setGps('Requesting location permission…');setSharing(!sharing);};
  const own=snapshot?.sos.find(s=>s.requesterId===clientId&&['OPEN','ACCEPTED'].includes(s.status));
  const incoming=snapshot?.sos.filter(s=>s.requesterId!==clientId&&s.status==='OPEN')??[];
  const accepted=snapshot?.sos.find(s=>s.responderId===clientId&&s.status==='ACCEPTED');
  const visibleNearby=plannedRoute?(snapshot?.nearby??[]).filter(v=>isVehicleNearRoute(v,plannedRoute.points)):snapshot?.nearby??[];
  const visibleSnapshot=snapshot?{...snapshot,nearby:visibleNearby}:null;
  const caution=visibleNearby.find(v=>v.closingSeconds!==null);
  const selfAgeMs=snapshot?.self?Math.max(0,snapshot.serverTimeMs-snapshot.self.sampledAtMs):null;
  const locationDelayed=selfAgeMs!==null&&selfAgeMs>8000;
  const locationStatus=locationDelayed?`GPS delayed · last fix ${Math.ceil(selfAgeMs!/1000)}s ago`:!snapshot?.self&&gps.startsWith('Location active')?'Waiting for a fresh GPS fix':gps;
  return <div className="app">
    <header className="header"><a className="brand" href="/"><span className="brand-icon"><Navigation size={19} fill="currentColor"/></span><span>road<span>mesh</span></span></a><div className="header-center"><span className="header-dot"/> CONNECTED ROADS / SAFER JOURNEYS</div>{connected?<div className="header-actions"><span className="room-tag"><Wifi size={13}/> Network active</span><button className="header-leave" onClick={leave}>End session</button></div>:<div className="header-actions"><span className="preview-tag">WINTER HACKS 2026 · ASTRA240</span></div>}<button className="mobile-menu" onClick={()=>setMobileMenu(!mobileMenu)}><Menu size={21}/></button></header>
    {mobileMenu&&connected&&<div className="mobile-menu-panel"><span>Network active</span><button onClick={leave}>End session</button></div>}
    {!connected?<main className="landing"><div className="landing-copy"><span className="kicker"><span className="kicker-line"/> WINTER ROAD AWARENESS NETWORK</span><h1>When visibility fades,<br/><em>stay connected.</em></h1><p>See participating vehicles near you on a live street map. Share your location by choice, and reach nearby drivers when you need help.</p><div className="benefits"><div><MapPin size={18}/><span>Live positions on a street map</span></div><div><Users size={18}/><span>Nearby vehicles appear automatically</span></div><div><CircleHelp size={18}/><span>Assistance requests when you need it</span></div></div><div className="landing-note"><ShieldCheck size={18}/><span>Only participating vehicles appear. This awareness tool cannot tell you that a road is clear.</span></div></div><div className="join-card"><div className="join-top"><span className="join-icon"><Navigation size={22}/></span><h2>Start your live map</h2><p>One step to see your nearby network</p></div><div className="join-form"><label htmlFor="alias">VEHICLE NAME</label><div className="input"><CarFront size={17}/><input id="alias" value={alias} onChange={e=>setAlias(e.target.value)} placeholder="e.g. Pankaj's car" maxLength={24}/></div><label htmlFor="kind">VEHICLE TYPE</label><div className="select"><select id="kind" value={vehicleType} onChange={e=>setVehicleType(e.target.value as VehicleType)}>{kinds.map(k=><option value={k} key={k}>{label(k)}</option>)}</select><ChevronDown size={17}/></div>{error&&<div className="error">{error}</div>}<button className="primary join" onClick={join}>Open live map <ArrowRight size={18}/></button><p className="consent"><LockKeyhole size={13}/> Your browser asks before location sharing starts</p></div></div></main>:<main className="workspace"><div className="workspace-title"><div><span className="kicker">LIVE NETWORK / 2 KM RADIUS</span><h1>Nearby awareness</h1><p>A live view of participating vehicles around your position</p></div><div className="workspace-actions"><span className={`location-pill ${snapshot?.self&&sharing&&!locationDelayed?'ok':'waiting'}`}><span className="status-dot"/>{sharing?locationStatus:'Sharing paused'}</span><button className="control" onClick={toggleSharing}>{sharing?<Pause size={16}/>:<Play size={16}/>} {sharing?'Pause sharing':'Resume sharing'}</button></div></div><RoutePlanner current={selfAgeMs!==null&&selfAgeMs<=5000?snapshot?.self??null:null} connection={socket.current instanceof CloudConnection?socket.current:null} route={plannedRoute} onRoute={setPlannedRoute}/>{error&&<div className="error inline" onClick={()=>setError('')}>{error}<X size={16}/></div>}{caution&&<div className="caution"><AlertTriangle size={19}/><div><strong>Potential closing motion near {caution.alias}</strong><span>Experimental advisory from recent GPS data. Keep your attention on the road.</span></div></div>}<div className="workspace-grid"><section className="map-panel"><RoadMap snapshot={visibleSnapshot} route={plannedRoute} onRecenter={fn=>{recenter.current=fn}}/><div className="map-overlay top"><span className="map-live"><span className="status-dot"/> LIVE MAP</span><span className="map-count"><Users size={14}/> {visibleNearby.length} nearby</span></div><div className="map-overlay bottom"><div className="map-accuracy"><Crosshair size={17}/><div><strong>{locationDelayed?locationStatus:snapshot?.self?`Accuracy ±${Math.round(snapshot.self.accuracyM)} m`:locationStatus}</strong><span>{locationDelayed?'Last known position; live GPS update pending':snapshot?.self?'Your location is approximate':'Nearby vehicles appear after location is available'}</span></div></div><button className="recenter" onClick={()=>recenter.current()} title="Center on my location"><Crosshair size={20}/></button></div></section><aside className="sidebar"><div className="side-tabs"><button className={tab==='nearby'?'active':''} onClick={()=>setTab('nearby')}><CarFront size={17}/> Nearby <span>{visibleNearby.length}</span></button><button className={tab==='help'?'active':''} onClick={()=>setTab('help')}><CircleHelp size={17}/> Help {incoming.length>0&&<b>{incoming.length}</b>}</button></div>{tab==='nearby'?<><div className="side-heading"><h2>{plannedRoute?"Near your route":"On the map"}</h2><p>{plannedRoute?"Positions close to your selected route":"Updates from the RoadMesh network"}</p></div><div className="vehicle-list">{visibleNearby.length?visibleNearby.map(v=><VehicleRow key={v.id} v={v}/>):<div className="empty"><span><MapPin size={25}/></span><strong>{snapshot?.self?plannedRoute?'No vehicles near this route':'No participating vehicles nearby':'Waiting for your location'}</strong><p>{snapshot?.self?'This does not mean the road is clear.':'Allow location access to see nearby vehicles.'}</p></div>}</div><div className="side-bottom"><button className="help-button" disabled={!snapshot?.self||!sharing||selfAgeMs===null||selfAgeMs>5000} onClick={()=>{setTab('help');setShowSos(true)}}><CircleHelp size={19}/><span>Request nearby help</span><ArrowRight size={17}/></button><p>Only use this while safely stopped.</p></div></>:<><div className="side-heading"><h2>Assistance requests</h2><p>Help from the nearby network</p></div><div className="help-content">{own?<div className="sos-state"><span className="sos-badge">{own.status}</span><h3>{label(own.category)}</h3><p>{own.status==='ACCEPTED'?`${own.responderAlias} accepted your request.`:'Waiting for a nearby participant. Help is not guaranteed.'}</p><button className="secondary" onClick={()=>send({type:own.status==='ACCEPTED'?'resolve':'cancel',id:own.id})}>{own.status==='ACCEPTED'?'Mark resolved':'Cancel request'}</button></div>:accepted?<div className="sos-state"><span className="sos-badge">ACCEPTED</span><h3>{label(accepted.category)}</h3><p>You accepted {accepted.requesterAlias}'s request. Coordinate only when stationary.</p><button className="secondary" onClick={()=>send({type:'resolve',id:accepted.id})}>Mark resolved</button></div>:null}{incoming.map(s=><div className="incoming" key={s.id}><span className="sos-badge">HELP REQUEST</span><h3>{label(s.category)}</h3><p>{s.requesterAlias} needs nearby help. Approximate location only.</p><small><Clock3 size={13}/> {Math.max(0,Math.ceil((s.expiresAtMs-(snapshot?.serverTimeMs??0))/1000))} sec remaining</small><div className="response-actions"><button className="primary" onClick={()=>send({type:'respond',id:s.id,accept:true})}><Check size={15}/> Accept</button><button className="secondary" onClick={()=>send({type:'respond',id:s.id,accept:false})}>Decline</button></div></div>)}{!own&&!accepted&&!incoming.length&&<div className="empty"><span><CircleHelp size={25}/></span><strong>No active requests</strong><p>Nearby assistance requests will appear here.</p></div>}</div><div className="side-bottom"><button className="help-button" onClick={()=>setShowSos(true)} disabled={!snapshot?.self||!sharing||selfAgeMs===null||selfAgeMs>5000}><CircleHelp size={19}/><span>Request nearby help</span><ArrowRight size={17}/></button><p>For urgent danger, call <a href="tel:112">112 emergency services</a>.</p></div></>}</aside></div><div className="safety-bar"><AlertTriangle size={15}/><span>RoadMesh shows participating vehicles only. An empty map is not an all clear. Do not operate this screen while driving.</span></div></main>}
    {showSos&&<div className="modal-cover" onClick={()=>setShowSos(false)}><div className="modal" onClick={e=>e.stopPropagation()}><button className="modal-close" onClick={()=>setShowSos(false)}><X size={19}/></button><span className="modal-symbol"><CircleHelp size={26}/></span><h2>Request nearby help</h2><p>Send an assistance request to participating vehicles within 2 km. Stop safely before using this.</p><label htmlFor="category">WHAT DO YOU NEED?</label><div className="select"><select id="category" value={category} onChange={e=>setCategory(e.target.value as SosCategory)}>{categories.map(c=><option value={c} key={c}>{label(c)}</option>)}</select><ChevronDown size={17}/></div><button className="danger" onClick={()=>{send({type:'sos',category,key:crypto.randomUUID()});setShowSos(false);setTab('help')}}><Send size={16}/> Send request</button><small>A request does not guarantee a response. Call <a href="tel:112">112</a> for urgent emergencies.</small></div></div>}
    <footer><span>© 2026 ROAD MESH / BUILT FOR WINTER HACKS 2026</span><span>CONNECTED ROADS. SAFER JOURNEYS.</span></footer>
  </div>;
}
function VehicleRow({v}:{v:NearbyVehicle}){return <div className="vehicle-row"><span className={`vehicle-icon ${v.confidence}`}>{v.vehicleType==='truck'?<Truck size={20}/>:<CarFront size={20}/>}</span><div className="vehicle-detail"><strong>{v.alias}</strong><span>{label(v.vehicleType)} · {speed(v.speedMps)}</span><small><span className={`fresh-dot ${v.confidence}`}/>{v.confidence==='stale'?`Position uncertain · peer update ${Math.ceil(v.ageMs/1000)}s ago`:v.confidence==='limited'?'Limited accuracy':'Recently updated'} · ±{Math.round(v.accuracyM)} m</small></div><strong className="vehicle-distance">{distance(v.distanceM)}</strong></div>}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
