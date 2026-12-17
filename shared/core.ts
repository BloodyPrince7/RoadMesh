export type VehicleType = 'car' | 'truck' | 'bus' | 'motorcycle' | 'unknown';
export type Mode = 'live';
export const NEARBY_RADIUS_M = 2000;
export const LOCATION_DISPLAY_WINDOW_MS = 30000;
export type SosCategory = 'breakdown' | 'flat tyre' | 'fuel shortage' | 'accident' | 'medical concern' | 'other';
export type SosStatus = 'OPEN' | 'ACCEPTED' | 'RESOLVED' | 'CANCELLED' | 'EXPIRED';
export interface Telemetry {
  schemaVersion: 1; sessionId: string; seq: number; sampledAtMs: number; receivedAtMs: number;
  latitude: number; longitude: number; speedMps: number | null; headingDeg: number | null;
  accuracyM: number; vehicleType: VehicleType; sharingEnabled: boolean; source: Mode;
}
export interface Vehicle extends Telemetry { id: string; alias: string; connected: boolean }
export interface NearbyVehicle { id: string; alias: string; vehicleType: VehicleType; latitude: number; longitude: number; headingDeg: number | null; distanceM: number; bearingDeg: number; speedMps: number | null; ageMs: number; accuracyM: number; confidence: 'good' | 'limited' | 'stale'; connected: boolean; closingSeconds: number | null }
export interface Sos { id: string; requesterId: string; requesterAlias: string; category: SosCategory; status: SosStatus; createdAtMs: number; expiresAtMs: number; responderId?: string; responderAlias?: string }
export interface Snapshot { type: 'snapshot'; self: Vehicle | null; nearby: NearbyVehicle[]; sos: Sos[]; serverTimeMs: number; participants: number }
export type ServerMessage = Snapshot | { type: 'joined'; clientId: string } | { type: 'error'; message: string };

const rad = (d: number) => d * Math.PI / 180;
const deg = (r: number) => r * 180 / Math.PI;
export function distanceM(a: Pick<Telemetry, 'latitude'|'longitude'>, b: Pick<Telemetry, 'latitude'|'longitude'>): number {
  const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat/2)**2 + Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(dLon/2)**2;
  return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearingDeg(a: Pick<Telemetry, 'latitude'|'longitude'>, b: Pick<Telemetry, 'latitude'|'longitude'>): number {
  const y = Math.sin(rad(b.longitude-a.longitude))*Math.cos(rad(b.latitude));
  const x = Math.cos(rad(a.latitude))*Math.sin(rad(b.latitude))-Math.sin(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.cos(rad(b.longitude-a.longitude));
  return (deg(Math.atan2(y,x))+360)%360;
}
export const angleDiff = (a: number, b: number) => Math.abs(((a-b+540)%360)-180);
export function validateTelemetry(t: Telemetry, previous: Telemetry | undefined, now: number): string | null {
  if (t.schemaVersion !== 1 || !Number.isSafeInteger(t.seq) || t.seq < 0) return 'Invalid schema or sequence';
  if (previous && t.seq <= previous.seq) return 'Duplicate or out-of-order telemetry';
  if (!Number.isFinite(t.sampledAtMs) || t.sampledAtMs > now+2000 || now-t.sampledAtMs > 10000) return 'Stale or future observation';
  if (!Number.isFinite(t.latitude) || Math.abs(t.latitude)>90 || !Number.isFinite(t.longitude) || Math.abs(t.longitude)>180) return 'Invalid coordinates';
  if (t.speedMps !== null && (!Number.isFinite(t.speedMps) || t.speedMps<0 || t.speedMps>70)) return 'Invalid speed';
  if (t.headingDeg !== null && (!Number.isFinite(t.headingDeg) || t.headingDeg<0 || t.headingDeg>=360)) return 'Invalid heading';
  if (!Number.isFinite(t.accuracyM) || t.accuracyM<0 || t.accuracyM>1000) return 'Invalid accuracy';
  if (!['car','truck','bus','motorcycle','unknown'].includes(t.vehicleType)) return 'Invalid vehicle type';
  return null;
}
export function hasRecentSharedLocation(t: Telemetry | undefined, now: number): boolean {
  return !!t?.sharingEnabled && now-t.sampledAtMs<=LOCATION_DISPLAY_WINDOW_MS;
}
export function nearby(self: Vehicle, other: Vehicle, now: number): NearbyVehicle | null {
  if (self.id===other.id || !other.sharingEnabled) return null;
  const d = distanceM(self,other); if (d>NEARBY_RADIUS_M) return null;
  const age = Math.max(0,now-other.sampledAtMs);
  const good = age<=5000 && now-self.sampledAtMs<=5000 && other.accuracyM<=20 && self.accuracyM<=20 && other.connected;
  const confidence = age>5000 || now-self.sampledAtMs>5000 || !other.connected ? 'stale' : good ? 'good' : 'limited';
  const bearing = bearingDeg(self,other);
  let closingSeconds: number|null = null;
  if (good && self.speedMps!==null && other.speedMps!==null && self.headingDeg!==null && other.headingDeg!==null && angleDiff(self.headingDeg,other.headingDeg)<25 && angleDiff(self.headingDeg,bearing)<30) {
    const closing = self.speedMps-other.speedMps;
    if (closing>2 && d/closing<15 && d>self.accuracyM+other.accuracyM) closingSeconds=d/closing;
  }
  return { id: other.id, alias: other.alias, vehicleType: other.vehicleType, latitude:Math.round(other.latitude*10000)/10000, longitude:Math.round(other.longitude*10000)/10000, headingDeg:other.headingDeg, distanceM:d, bearingDeg:bearing, speedMps:other.speedMps, ageMs:age, accuracyM:other.accuracyM, confidence, connected:other.connected, closingSeconds };
}
