import { fromCognitoIdentityPool } from '@aws-sdk/credential-provider-cognito-identity';
import { AwsClient } from 'aws4fetch';
import type { ServerMessage, VehicleType } from '../shared/core.ts';

const api=import.meta.env.VITE_AWS_API_URL?.replace(/\/$/,'');
const region=import.meta.env.VITE_AWS_REGION;
const identityPoolId=import.meta.env.VITE_AWS_IDENTITY_POOL_ID;
const credentials=identityPoolId&&region?fromCognitoIdentityPool({identityPoolId,clientConfig:{region}}):null;

export class CloudConnection {
  private timer:ReturnType<typeof setInterval>|null=null;
  private closed=false;
  private busy=false;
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
  private async refresh(){
    if(this.closed||this.busy)return;this.busy=true;
    try{const snapshot=await this.request('/snapshot');if(!this.closed)this.onMessage(snapshot as ServerMessage);}
    catch(e){if(!this.closed)this.onMessage({type:'error',message:(e as Error).message});}
    finally{this.busy=false;}
  }
  async send(message:Record<string,unknown>){
    if(this.closed)return;
    try{
      if(message.type==='telemetry')await this.request('/telemetry','PUT',{telemetry:message.telemetry});
      else if(message.type==='pause')await this.request('/pause','POST');
      else if(message.type==='sos')await this.request('/sos','POST',{category:message.category,key:message.key});
      else if(message.type==='respond')await this.request(`/sos/${encodeURIComponent(String(message.id))}/respond`,'POST',{accept:message.accept});
      else if(message.type==='cancel'||message.type==='resolve')await this.request(`/sos/${encodeURIComponent(String(message.id))}/${message.type}`,'POST');
      await this.refresh();
    }catch(e){if(!this.closed)this.onMessage({type:'error',message:(e as Error).message});}
  }
  close(){this.closed=true;if(this.timer)clearInterval(this.timer);void this.request('/sessions','DELETE').catch(()=>{});}
}
