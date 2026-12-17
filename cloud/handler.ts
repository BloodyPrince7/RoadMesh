import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { createHash } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand, QueryCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { GeoPlacesClient, GeocodeCommand } from '@aws-sdk/client-geo-places';
import { GeoRoutesClient, CalculateRoutesCommand } from '@aws-sdk/client-geo-routes';
import { distanceM, hasRecentSharedLocation, nearby, validateTelemetry, NEARBY_RADIUS_M, type Snapshot, type Sos, type SosCategory, type Telemetry, type Vehicle, type VehicleType } from '../shared/core.ts';

const db=DynamoDBDocumentClient.from(new DynamoDBClient({}),{marshallOptions:{removeUndefinedValues:true}});
const places=new GeoPlacesClient({}),routes=new GeoRoutesClient({});
const sessions=process.env.SESSIONS_TABLE!,sosTable=process.env.SOS_TABLE!;
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'Authorization,Content-Type,X-Amz-Date,X-Amz-Security-Token,X-Amz-Content-Sha256','access-control-allow-methods':'GET,POST,PUT,DELETE,OPTIONS','content-type':'application/json'};
const result=(statusCode:number,data:unknown):APIGatewayProxyResult=>({statusCode,headers,body:JSON.stringify(data)});
const parse=(event:APIGatewayProxyEvent):Record<string,unknown>=>{try{return JSON.parse(event.body||'{}');}catch{return {};}};
const sec=(ms:number)=>Math.floor(ms/1000);
type Session={pk:string;alias:string;vehicleType:VehicleType;telemetry?:Telemetry;cell?:string;expiresAt:number;lastSosAt?:number};
type SosItem=Sos&{latitude:number;longitude:number;expiresAt:number;declinedBy?:Set<string>};
const CELL_SCALE=40;
const cell=(lat:number,lon:number)=>`${Math.floor(lat*CELL_SCALE)}:${Math.floor(lon*CELL_SCALE)}`;
const asVehicle=(id:string,s:Session,now:number):Vehicle|null=>hasRecentSharedLocation(s.telemetry,now)?{...s.telemetry!,id,alias:s.alias,vehicleType:s.vehicleType,connected:now-s.telemetry!.sampledAtMs<=5000}:null;
async function getSession(id:string):Promise<Session|undefined>{return (await db.send(new GetCommand({TableName:sessions,Key:{pk:id}}))).Item as Session|undefined;}
async function getSos(id:string):Promise<SosItem|undefined>{return (await db.send(new GetCommand({TableName:sosTable,Key:{id}}))).Item as SosItem|undefined;}
async function queryNearby(self:Vehicle,now:number):Promise<Vehicle[]>{
  const latBase=Math.floor(self.latitude*CELL_SCALE),lonBase=Math.floor(self.longitude*CELL_SCALE);
  const latCells=Math.ceil(NEARBY_RADIUS_M*CELL_SCALE/111195);
  const lonCells=Math.min(10,Math.ceil(NEARBY_RADIUS_M*CELL_SCALE/(111195*Math.max(.1,Math.cos(self.latitude*Math.PI/180)))));
  const cells:string[]=[];for(let a=-latCells;a<=latCells;a++)for(let b=-lonCells;b<=lonCells;b++)cells.push(`${latBase+a}:${lonBase+b}`);
  const pages=await Promise.all(cells.map(c=>db.send(new QueryCommand({TableName:sessions,IndexName:'byCell',KeyConditionExpression:'cell = :cell',ExpressionAttributeValues:{':cell':c},Limit:100}))));
  return pages.flatMap(p=>(p.Items??[]) as Session[]).flatMap(s=>{const v=asVehicle(s.pk,s,now);return v?[v]:[]});
}
async function activeSos(now:number):Promise<SosItem[]>{
  const statuses=['OPEN','ACCEPTED'];const pages=await Promise.all(statuses.map(status=>db.send(new QueryCommand({TableName:sosTable,IndexName:'byStatus',KeyConditionExpression:'#status = :status AND expiresAt > :now',ExpressionAttributeNames:{'#status':'status'},ExpressionAttributeValues:{':status':status,':now':sec(now)},Limit:100}))));
  return pages.flatMap(p=>(p.Items??[]) as SosItem[]);
}
async function closeRequests(id:string,now:number){
  const requests=(await activeSos(now)).filter(s=>s.requesterId===id||s.responderId===id);
  await Promise.all(requests.map(s=>db.send(new UpdateCommand({TableName:sosTable,Key:{id:s.id},UpdateExpression:'SET #status = :cancelled',ConditionExpression:'#status IN (:open,:accepted)',ExpressionAttributeNames:{'#status':'status'},ExpressionAttributeValues:{':cancelled':'CANCELLED',':open':'OPEN',':accepted':'ACCEPTED'}})).catch(e=>{if((e as Error).name!=='ConditionalCheckFailedException')throw e;})));
}
async function snapshot(id:string,now:number):Promise<Snapshot>{
  const session=await getSession(id),self=session&&asVehicle(id,session,now)||null;
  if(!self){
    const own=(await activeSos(now)).filter(s=>s.requesterId===id||s.responderId===id);
    return {type:'snapshot',self:null,nearby:[],sos:own.map(({latitude:_lat,longitude:_lon,expiresAt:_expiry,declinedBy:_declined,...s})=>s),serverTimeMs:now,participants:0};
  }
  const [vehicles,requests]=await Promise.all([queryNearby(self,now),activeSos(now)]);
  const list=vehicles.map(v=>nearby(self,v,now)).filter((v):v is NonNullable<typeof v>=>!!v).sort((a,b)=>a.distanceM-b.distanceM);
  const relevant=requests.filter(s=>s.requesterId===id||s.responderId===id||(s.status==='OPEN'&&s.requesterId!==id&&!s.declinedBy?.has(id)&&distanceM(self,s)<=NEARBY_RADIUS_M));
  return {type:'snapshot',self,nearby:list,sos:relevant.map(({latitude:_lat,longitude:_lon,expiresAt:_expiry,declinedBy:_declined,...s})=>s),serverTimeMs:now,participants:list.length+1};
}
export async function handler(event:APIGatewayProxyEvent):Promise<APIGatewayProxyResult>{
  const id=event.requestContext.identity?.cognitoIdentityId;
  if(!id)return result(403,{message:'A guest identity is required'});
  const now=Date.now(),method=event.httpMethod,path=event.path.replace(/\/$/,'');
  try{
    if(method==='POST'&&path==='/route'){
      const body=parse(event),startText=String(body.start??'').trim(),destinationText=String(body.destination??'').trim();
      if(startText.length>100||destinationText.length<2||destinationText.length>100)return result(400,{message:'Enter a valid start and destination'});
      const session=await getSession(id),self=session&&asVehicle(id,session,now);
      const geocode=async(query:string)=>{
        const response=await places.send(new GeocodeCommand({QueryText:query,MaxResults:1,BiasPosition:self?[self.longitude,self.latitude]:undefined}));
        const item=response.ResultItems?.find(v=>v.Position?.length===2);
        return item?.Position?{label:item.Title??query,point:item.Position as [number,number]}:null;
      };
      const start=startText?await geocode(startText):self?{label:'Current location',point:[self.longitude,self.latitude] as [number,number]}:null;
      if(!start)return result(400,{message:'Start location unavailable. Enter a starting place.'});
      const destination=await geocode(destinationText);
      if(!destination)return result(404,{message:'Destination not found. Try a more specific place.'});
      const response=await routes.send(new CalculateRoutesCommand({Origin:start.point,Destination:destination.point,TravelMode:'Car',OptimizeRoutingFor:'FastestRoute',LegGeometryFormat:'Simple'}));
      const route=response.Routes?.[0],points=route?.Legs?.flatMap(leg=>leg.Geometry?.LineString??[])??[];
      if(points.length<2)return result(404,{message:'No drivable route found between these places.'});
      return result(200,{start:{label:start.label,point:[start.point[1],start.point[0]]},destination:{label:destination.label,point:[destination.point[1],destination.point[0]]},points:points.map(p=>[p[1],p[0]]),distanceM:route?.Summary?.Distance??0,durationS:route?.Summary?.Duration??0});
    }
    if(method==='POST'&&path==='/sessions'){
      const body=parse(event),alias=String(body.alias??'').trim().replace(/\s+/g,' '),kind=String(body.vehicleType??'');
      if(!/^[\p{L}\p{N} ._-]{2,24}$/u.test(alias)||!['car','truck','bus','motorcycle','unknown'].includes(kind))return result(400,{message:'Invalid vehicle profile'});
      const prior=await getSession(id);
      await db.send(new PutCommand({TableName:sessions,Item:{pk:id,alias,vehicleType:kind,expiresAt:sec(now+3600000),lastSosAt:prior?.lastSosAt}}));
      return result(200,{clientId:id});
    }
    if(method==='DELETE'&&path==='/sessions'){
      await closeRequests(id,now);
      await db.send(new DeleteCommand({TableName:sessions,Key:{pk:id}}));return result(200,{ok:true});
    }
    if(method==='PUT'&&path==='/telemetry'){
      const session=await getSession(id);if(!session)return result(403,{message:'Start a session first'});
      const t=parse(event).telemetry as Telemetry;
      if(!t||t.sessionId!==id||t.source!=='live'||t.vehicleType!==session.vehicleType||!t.sharingEnabled)return result(400,{message:'Invalid telemetry ownership'});
      const issue=validateTelemetry(t,session.telemetry,now);if(issue)return result(400,{message:issue});
      try{await db.send(new UpdateCommand({TableName:sessions,Key:{pk:id},UpdateExpression:'SET telemetry = :t, cell = :cell, expiresAt = :ttl',ConditionExpression:'attribute_exists(pk) AND (attribute_not_exists(telemetry.seq) OR telemetry.seq < :seq)',ExpressionAttributeValues:{':t':{...t,receivedAtMs:now},':cell':cell(t.latitude,t.longitude),':ttl':sec(now+3600000),':seq':t.seq}}));}
      catch(e){if((e as Error).name==='ConditionalCheckFailedException')return result(409,{message:'Duplicate or out-of-order telemetry'});throw e;}
      return result(200,{ok:true});
    }
    if(method==='POST'&&path==='/pause'){
      const session=await getSession(id);if(!session?.telemetry)return result(200,{ok:true});
      await closeRequests(id,now);
      await db.send(new UpdateCommand({TableName:sessions,Key:{pk:id},UpdateExpression:'SET telemetry.sharingEnabled = :off REMOVE cell',ConditionExpression:'attribute_exists(telemetry)',ExpressionAttributeValues:{':off':false}}));return result(200,{ok:true});
    }
    if(method==='GET'&&path==='/snapshot')return result(200,await snapshot(id,now));
    if(method==='POST'&&path==='/sos'){
      const body=parse(event),category=body.category as SosCategory,key=String(body.key??'');
      if(!['breakdown','flat tyre','fuel shortage','accident','medical concern','other'].includes(category)||!/^[\w-]{8,80}$/.test(key))return result(400,{message:'Invalid assistance request'});
      const sosId=createHash('sha256').update(id+':'+key).digest('hex').slice(0,32),existing=await getSos(sosId);if(existing)return result(200,{id:sosId});
      const session=await getSession(id),self=session&&asVehicle(id,session,now);if(!self||now-self.sampledAtMs>5000)return result(400,{message:'Fresh shared location required'});
      if(now-(session?.lastSosAt??0)<30000)return result(429,{message:'Please wait before another request'});
      const active=(await activeSos(now)).some(s=>s.requesterId===id);if(active)return result(409,{message:'A request is already active'});
      const item:SosItem={id:sosId,requesterId:id,requesterAlias:self.alias,category,status:'OPEN',createdAtMs:now,expiresAtMs:now+120000,expiresAt:sec(now+120000),latitude:self.latitude,longitude:self.longitude};
      try{await db.send(new PutCommand({TableName:sosTable,Item:item,ConditionExpression:'attribute_not_exists(id)'}));}
      catch(e){if((e as Error).name!=='ConditionalCheckFailedException')throw e;}
      await db.send(new UpdateCommand({TableName:sessions,Key:{pk:id},UpdateExpression:'SET lastSosAt = :now',ExpressionAttributeValues:{':now':now}}));
      return result(200,{id:sosId});
    }
    const action=path.match(/^\/sos\/([a-f0-9]{32})\/(respond|cancel|resolve)$/);
    if(method==='POST'&&action){
      const request=await getSos(action[1]);if(!request)return result(404,{message:'Request unavailable'});
      if(action[2]==='respond'){
        if(request.requesterId===id||request.status!=='OPEN'||request.expiresAt<=sec(now))return result(409,{message:'Request unavailable'});
        const session=await getSession(id),self=session&&asVehicle(id,session,now),requester=await getSession(request.requesterId),requesterVehicle=requester&&asVehicle(request.requesterId,requester,now);
        if(!self||!requesterVehicle||now-self.sampledAtMs>5000||now-requesterVehicle.sampledAtMs>5000||distanceM(self,requesterVehicle)>NEARBY_RADIUS_M)return result(403,{message:'Fresh nearby locations required'});
        if(parse(event).accept===true){
          try{await db.send(new UpdateCommand({TableName:sosTable,Key:{id:request.id},UpdateExpression:'SET #status = :accepted, responderId = :id, responderAlias = :alias',ConditionExpression:'#status = :open AND expiresAt > :now',ExpressionAttributeNames:{'#status':'status'},ExpressionAttributeValues:{':accepted':'ACCEPTED',':open':'OPEN',':id':id,':alias':self.alias,':now':sec(now)}}));}
          catch(e){if((e as Error).name==='ConditionalCheckFailedException')return result(409,{message:'Another responder accepted first'});throw e;}
        }else await db.send(new UpdateCommand({TableName:sosTable,Key:{id:request.id},UpdateExpression:'ADD declinedBy :id',ExpressionAttributeValues:{':id':new Set([id])}}));
        return result(200,{ok:true});
      }
      if(request.requesterId!==id&&request.responderId!==id)return result(403,{message:'Not your request'});
      if(action[2]==='cancel'&&['OPEN','ACCEPTED'].includes(request.status)){
        await db.send(new UpdateCommand({TableName:sosTable,Key:{id:request.id},UpdateExpression:'SET #status = :value',ConditionExpression:'#status IN (:open,:accepted)',ExpressionAttributeNames:{'#status':'status'},ExpressionAttributeValues:{':value':'CANCELLED',':open':'OPEN',':accepted':'ACCEPTED'}}));return result(200,{ok:true});
      }
      if(action[2]==='resolve'&&request.status==='ACCEPTED'){
        await db.send(new UpdateCommand({TableName:sosTable,Key:{id:request.id},UpdateExpression:'SET #status = :value',ConditionExpression:'#status = :accepted',ExpressionAttributeNames:{'#status':'status'},ExpressionAttributeValues:{':value':'RESOLVED',':accepted':'ACCEPTED'}}));return result(200,{ok:true});
      }
      return result(409,{message:'Invalid request transition'});
    }
    return result(404,{message:'Unknown endpoint'});
  }catch(e){console.error('RoadMesh request failed',{path,method,name:(e as Error).name});return result(500,{message:'Request failed'});}
}
