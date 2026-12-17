import { readFileSync, writeFileSync } from 'node:fs';
const bucket=process.env.ROAD_MESH_ASSET_BUCKET;
if(!bucket)throw Error('ROAD_MESH_ASSET_BUCKET is required');
const template=JSON.parse(readFileSync('cdk.out/RoadMeshStack.template.json','utf8'));
delete template.Parameters?.BootstrapVersion;
if(template.Parameters&&Object.keys(template.Parameters).length===0)delete template.Parameters;
delete template.Rules?.CheckBootstrapVersion;
if(template.Rules&&Object.keys(template.Rules).length===0)delete template.Rules;
for(const resource of Object.values(template.Resources)){
  if(resource.Type==='AWS::Lambda::Function'&&resource.Properties?.Code?.S3Bucket)resource.Properties.Code.S3Bucket=bucket;
}
writeFileSync('cdk.out/deploy-template.json',JSON.stringify(template,null,2));
