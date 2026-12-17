import { useState } from 'react';
import { ArrowRight, MapPin, Navigation, Route, X } from 'lucide-react';
import type { Telemetry } from '../shared/core.ts';
import type { PlannedRoute } from '../shared/route.ts';
import { CloudConnection } from './cloudConnection.ts';

export function RoutePlanner({current,connection,route,onRoute}:{current:Telemetry|null;connection:CloudConnection|null;route:PlannedRoute|null;onRoute:(route:PlannedRoute|null)=>void}){
  const [start,setStart]=useState(''),[destination,setDestination]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const plan=async()=>{
    if(!connection){setError('Route planning is available on the hosted RoadMesh app.');return;}
    if(!destination.trim()){setError('Enter a destination.');return;}
    if(!start.trim()&&!current){setError('Wait for your location or enter a starting place.');return;}
    setBusy(true);setError('');
    try{onRoute(await connection.planRoute(start.trim(),destination.trim()));}
    catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  };
  return <section className="route-panel" aria-label="Plan a road route">
    <div className="route-panel-heading"><span className="route-symbol"><Route size={19}/></span><div><strong>Plan your route</strong><span>See participating vehicles near your selected road route</span></div></div>
    <div className="route-fields"><label><span>START</span><div><Navigation size={17}/><input value={start} onChange={e=>setStart(e.target.value)} placeholder={current?'Your current location':'Enter starting place'} maxLength={100}/></div></label><ArrowRight className="route-between" size={18}/><label><span>DESTINATION</span><div><MapPin size={17}/><input value={destination} onChange={e=>setDestination(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')void plan();}} placeholder="City, place or address" maxLength={100}/></div></label><button className="route-submit" onClick={()=>void plan()} disabled={busy}>{busy?'Finding route…':'Show route'} <ArrowRight size={16}/></button></div>
    {error&&<div className="route-error" role="alert">{error}</div>}
    {route&&<div className="route-result"><div><strong>{route.start.label} → {route.destination.label}</strong><span>{(route.distanceM/1000).toFixed(1)} km · about {Math.max(1,Math.round(route.durationS/60))} min · vehicles within ~150 m of route</span></div><button onClick={()=>onRoute(null)} aria-label="Clear route"><X size={16}/></button></div>}
    <p className="route-note">Route proximity is an estimate. Other drivers’ destinations are unknown. Nearby range remains 2 km from you.</p>
  </section>;
}
