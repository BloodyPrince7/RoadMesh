import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVehicleNearRoute } from '../shared/route.ts';
import type { NearbyVehicle } from '../shared/core.ts';

const route:[[number,number],[number,number]]=[[28.60,77.20],[28.62,77.20]];
const vehicle:NearbyVehicle={id:'v',alias:'Car',vehicleType:'car',latitude:28.61,longitude:77.2004,headingDeg:0,distanceM:100,bearingDeg:0,speedMps:8,ageMs:1000,accuracyM:10,confidence:'good',connected:true,closingSeconds:null};
test('route filter includes nearby same-direction vehicles and parked vehicles',()=>{
  assert.equal(isVehicleNearRoute(vehicle,route),true);
  assert.equal(isVehicleNearRoute({...vehicle,headingDeg:null,speedMps:0},route),true);
});
test('route filter excludes parallel distant roads and opposite direction travel',()=>{
  assert.equal(isVehicleNearRoute({...vehicle,longitude:77.204},route),false);
  assert.equal(isVehicleNearRoute({...vehicle,headingDeg:180},route),false);
});
