import { fromCognitoIdentityPool } from '@aws-sdk/credential-provider-cognito-identity';
import { AwsClient } from 'aws4fetch';
import type { ServerMessage, Telemetry, VehicleType } from '../shared/core.ts';
import type { PlannedRoute } from '../shared/route.ts';

const api=import.meta.env.VITE_AWS_API_URL?.replace(/\/$/,'');
const region=import.meta.env.VITE_AWS_REGION;
const identityPoolId=import.meta.env.VITE_AWS_IDENTITY_POOL_ID;
const credentials=identityPoolId&&region?fromCognitoIdentityPool({identityPoolId,clientConfig:{region}}):null;

export class CloudConnection {
  private timer:ReturnType<typeof setInterval>|null=null;
  private closed=false;
  private busy=false;
  private pendingTelemetry:Telemetry|null=null;
  private telemetryTask:Promise<void>|null=null;
  constructor(private onMessage:(m:ServerMessage)=>void){}
  private async request(path:string,method='GET',body?:unknown):Promise<any>{
    if(!api||!region||!credentials)throw Error('AWS connection is not configured');
    const c=await credentials();
    const client=new AwsClient({accessKeyId:c.accessKeyId,secretAccessKey:c.secretAccessKey,sessionToken:c.sessionToken,service:'execute-api',region,retries:1});
    const response=await client.fetch(api+path,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok)throw Error(data.message||`AWS request failed (${response.status})`);
    return data;
  }
  async open(alias:string,vehicleType:VehicleType){
    const result=await this.request('/sessions','POST',{alias,vehicleType});
    if(this.closed)return;
    this.onMessage({type:'joined',clientId:result.clientId});
    await this.refresh();
    this.timer=setInterval(()=>void this.refresh(),2000);
  }
  async planRoute(start:string,destination:string):Promise<PlannedRoute>{
    return this.request('/route','POST',{start,destination}) as Promise<PlannedRoute>;
  }
  private async refresh(){
    if(this.closed||this.busy)return;this.busy=true;
    try{const snapshot=await this.request('/snapshot');if(!this.closed)this.onMessage(snapshot as ServerMessage);}
    catch(e){if(!this.closed)this.onMessage({type:'error',message:(e as Error).message});}
    finally{this.busy=false;}
  }
  private queueTelemetry(telemetry:Telemetry){
    this.pendingTelemetry=telemetry;
    if(!this.telemetryTask)this.telemetryTask=this.flushTelemetry().finally(()=>{this.telemetryTask=null;if(this.pendingTelemetry&&!this.closed)this.queueTelemetry(this.pendingTelemetry);});
  }
  private async flushTelemetry(){
    while(this.pendingTelemetry&&!this.closed){
      const telemetry=this.pendingTelemetry;this.pendingTelemetry=null;
      try{await this.request('/telemetry','PUT',{telemetry});}
      catch(e){if(!this.closed)this.onMessage({type:'error',message:(e as Error).message});}
    }
    await this.refresh();
  }
  async send(message:Record<string,unknown>){
    if(this.closed)return;
    if(message.type==='telemetry'){this.queueTelemetry(message.telemetry as Telemetry);return;}
    try{
      if(message.type==='pause'){
        this.pendingTelemetry=null;
        if(this.telemetryTask)await this.telemetryTask;
        await this.request('/pause','POST');
      }
      else if(message.type==='sos')await this.request('/sos','POST',{category:message.category,key:message.key});
      else if(message.type==='respond')await this.request(`/sos/${encodeURIComponent(String(message.id))}/respond`,'POST',{accept:message.accept});
      else if(message.type==='cancel'||message.type==='resolve')await this.request(`/sos/${encodeURIComponent(String(message.id))}/${message.type}`,'POST');
      await this.refresh();
    }catch(e){if(!this.closed)this.onMessage({type:'error',message:(e as Error).message});}
  }
  close(){this.closed=true;this.pendingTelemetry=null;if(this.timer)clearInterval(this.timer);void (async()=>{if(this.telemetryTask)await this.telemetryTask;await this.request('/sessions','DELETE');})().catch(()=>{});}
}
