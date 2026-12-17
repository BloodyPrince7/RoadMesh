import { App, CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as apigw from 'aws-cdk-lib/aws-apigateway';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as s3 from 'aws-cdk-lib/aws-s3';

class RoadMeshStack extends Stack {
  constructor(scope:Construct,id:string){super(scope,id,{env:{account:process.env.CDK_DEFAULT_ACCOUNT,region:process.env.ROAD_MESH_REGION||'ap-south-1'}});
    const sessions=new dynamodb.Table(this,'Sessions',{partitionKey:{name:'pk',type:dynamodb.AttributeType.STRING},billingMode:dynamodb.BillingMode.PAY_PER_REQUEST,timeToLiveAttribute:'expiresAt',removalPolicy:RemovalPolicy.DESTROY});
    sessions.addGlobalSecondaryIndex({indexName:'byCell',partitionKey:{name:'cell',type:dynamodb.AttributeType.STRING},projectionType:dynamodb.ProjectionType.ALL});
    const sos=new dynamodb.Table(this,'Sos',{partitionKey:{name:'id',type:dynamodb.AttributeType.STRING},billingMode:dynamodb.BillingMode.PAY_PER_REQUEST,timeToLiveAttribute:'expiresAt',removalPolicy:RemovalPolicy.DESTROY});
    sos.addGlobalSecondaryIndex({indexName:'byStatus',partitionKey:{name:'status',type:dynamodb.AttributeType.STRING},sortKey:{name:'expiresAt',type:dynamodb.AttributeType.NUMBER},projectionType:dynamodb.ProjectionType.ALL});
    const fn=new lambda.Function(this,'ApiHandler',{code:lambda.Code.fromAsset('cloud/dist'),handler:'index.handler',runtime:lambda.Runtime.NODEJS_22_X,memorySize:256,timeout:Duration.seconds(30),environment:{SESSIONS_TABLE:sessions.tableName,SOS_TABLE:sos.tableName}});
    fn.addToRolePolicy(new iam.PolicyStatement({actions:['dynamodb:GetItem','dynamodb:PutItem','dynamodb:UpdateItem','dynamodb:DeleteItem','dynamodb:Query'],resources:[sessions.tableArn,`${sessions.tableArn}/index/byCell`,sos.tableArn,`${sos.tableArn}/index/byStatus`]}));
    fn.addToRolePolicy(new iam.PolicyStatement({actions:['geo-places:Geocode','geo-routes:CalculateRoutes'],resources:['*']}));
    const api=new apigw.RestApi(this,'Api',{restApiName:'RoadMeshApi',deployOptions:{throttlingRateLimit:10,throttlingBurstLimit:20},defaultCorsPreflightOptions:{allowOrigins:apigw.Cors.ALL_ORIGINS,allowMethods:['GET','POST','PUT','DELETE','OPTIONS'],allowHeaders:['Authorization','Content-Type','X-Amz-Date','X-Amz-Security-Token','X-Amz-Content-Sha256']}});
    const integration=new apigw.LambdaIntegration(fn);
    const route=(resource:apigw.IResource,method:string)=>resource.addMethod(method,integration,{authorizationType:apigw.AuthorizationType.IAM});
    const sessionRoute=api.root.addResource('sessions');route(sessionRoute,'POST');route(sessionRoute,'DELETE');
    route(api.root.addResource('telemetry'),'PUT');route(api.root.addResource('pause'),'POST');route(api.root.addResource('snapshot'),'GET');route(api.root.addResource('route'),'POST');
    const sosRoute=api.root.addResource('sos');route(sosRoute,'POST');const sosId=sosRoute.addResource('{id}');route(sosId.addResource('respond'),'POST');route(sosId.addResource('cancel'),'POST');route(sosId.addResource('resolve'),'POST');
    const pool=new cognito.CfnIdentityPool(this,'GuestIdentityPool',{allowUnauthenticatedIdentities:true,identityPoolName:'RoadMeshGuest'});
    const guest=new iam.Role(this,'GuestApiRole',{assumedBy:new iam.FederatedPrincipal('cognito-identity.amazonaws.com',{'StringEquals':{'cognito-identity.amazonaws.com:aud':pool.ref},'ForAnyValue:StringLike':{'cognito-identity.amazonaws.com:amr':'unauthenticated'}},'sts:AssumeRoleWithWebIdentity')});
    guest.addToPolicy(new iam.PolicyStatement({actions:['execute-api:Invoke'],resources:[api.arnForExecuteApi('*','/*','prod')]}));
    new cognito.CfnIdentityPoolRoleAttachment(this,'GuestRoleAttachment',{identityPoolId:pool.ref,roles:{unauthenticated:guest.roleArn}});
    const bucket=new s3.Bucket(this,'WebBucket',{blockPublicAccess:s3.BlockPublicAccess.BLOCK_ALL,enforceSSL:true,removalPolicy:RemovalPolicy.DESTROY,autoDeleteObjects:true});
    const cdn=new cloudfront.Distribution(this,'WebCdn',{defaultRootObject:'index.html',defaultBehavior:{origin:origins.S3BucketOrigin.withOriginAccessControl(bucket),viewerProtocolPolicy:cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS},errorResponses:[{httpStatus:403,responseHttpStatus:200,responsePagePath:'/index.html'},{httpStatus:404,responseHttpStatus:200,responsePagePath:'/index.html'}]});
    new CfnOutput(this,'ApiUrl',{value:api.url});new CfnOutput(this,'IdentityPoolId',{value:pool.ref});new CfnOutput(this,'Region',{value:this.region});new CfnOutput(this,'WebBucketName',{value:bucket.bucketName});new CfnOutput(this,'WebUrl',{value:`https://${cdn.domainName}`});new CfnOutput(this,'DistributionId',{value:cdn.distributionId});
  }
}
new RoadMeshStack(new App(),'RoadMeshStack');
