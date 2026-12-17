import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bearingDeg, distanceM, hasRecentSharedLocation, nearby, validateTelemetry, type Vehicle } from '../shared/core.ts';

const now=Date.now();
const car:Vehicle={schemaVersion:1,sessionId:'car',seq:1,sampledAtMs:now,receivedAtMs:now,latitude:28.61305,longitude:77.209,speedMps:21,headingDeg:0,accuracyM:8,vehicleType:'car',sharingEnabled:true,source:'live',id:'car',alias:'CAR 01',connected:true};
const truck:Vehicle={...car,id:'truck',alias:'TRUCK 02',latitude:28.61415,speedMps:3,vehicleType:'truck'};

test('distance and bearing are consistent for a vehicle due north',()=>{
  assert.ok(distanceM(car,truck)>120 && distanceM(car,truck)<125);
  assert.ok(bearingDeg(car,truck)<1);
});
test('closing advisory requires fresh, accurate, same-direction telemetry',()=>{
  assert.ok((nearby(car,truck,now)?.closingSeconds??100)<15);
  assert.equal(nearby(car,{...truck,accuracyM:60},now)?.closingSeconds,null);
  assert.equal(nearby(car,{...truck,headingDeg:null},now)?.closingSeconds,null);
  assert.equal(nearby(car,{...truck,sampledAtMs:now-6000},now)?.closingSeconds,null);
  assert.equal(nearby(car,{...truck,headingDeg:180},now)?.closingSeconds,null);
});
test('nearby inclusion extends to 2 km and stops beyond it',()=>{
  assert.ok(nearby(car,{...truck,latitude:28.6292},now));
  assert.equal(nearby(car,{...truck,latitude:28.635},now),null);
});
test('brief GPS gaps retain a stale position but expired or paused locations disappear',()=>{
  assert.equal(hasRecentSharedLocation(car,now+29000),true);
  assert.equal(nearby({...car,sampledAtMs:now-29000},truck,now)?.confidence,'stale');
  assert.equal(hasRecentSharedLocation(car,now+31000),false);
  assert.equal(hasRecentSharedLocation({...car,sharingEnabled:false},now),false);
});
test('telemetry rejects duplicate, old, future and invalid samples',()=>{
  assert.equal(validateTelemetry(car,undefined,now),null);
  assert.match(validateTelemetry(car,car,now)??'',/Duplicate/);
  assert.match(validateTelemetry({...car,seq:2,sampledAtMs:now-11000},car,now)??'',/Stale/);
  assert.match(validateTelemetry({...car,seq:2,sampledAtMs:now+3000},car,now)??'',/future/);
  assert.match(validateTelemetry({...car,seq:2,latitude:91},car,now)??'',/coordinates/);
});
