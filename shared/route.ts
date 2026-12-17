import { angleDiff, bearingDeg, type NearbyVehicle } from './core.ts';

export type RoutePoint = [latitude:number,longitude:number];
export interface PlannedRoute {
  start:{label:string;point:RoutePoint};
  destination:{label:string;point:RoutePoint};
  points:RoutePoint[];
  distanceM:number;
  durationS:number;
}

export function isVehicleNearRoute(v:NearbyVehicle,points:RoutePoint[]):boolean {
  if(points.length<2)return false;
  const latScale=111195,lonScale=latScale*Math.max(.1,Math.cos(v.latitude*Math.PI/180));
  const toleranceM=Math.min(200,Math.max(150,v.accuracyM+50));
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i];
    const ax=(a[1]-v.longitude)*lonScale,ay=(a[0]-v.latitude)*latScale;
    const bx=(b[1]-v.longitude)*lonScale,by=(b[0]-v.latitude)*latScale;
    const dx=bx-ax,dy=by-ay,length2=dx*dx+dy*dy;
    if(length2===0)continue;
    const t=Math.max(0,Math.min(1,-(ax*dx+ay*dy)/length2));
    if(Math.hypot(ax+t*dx,ay+t*dy)>toleranceM)continue;
    if(v.headingDeg!==null&&v.speedMps!==null&&v.speedMps>=2&&angleDiff(v.headingDeg,bearingDeg({latitude:a[0],longitude:a[1]},{latitude:b[0],longitude:b[1]}))>70)continue;
    return true;
  }
  return false;
}
