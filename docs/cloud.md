# RoadMesh cloud operations

The deployed stack is `RoadMeshStack` in `ap-south-1`. The public site is [https://dezcjv88rdd4n.cloudfront.net/](https://dezcjv88rdd4n.cloudfront.net/).

## Architecture

- CloudFront serves the React app from a private S3 bucket over HTTPS.
- A Cognito Identity Pool issues guest identities and temporary IAM credentials without a login screen. Its guest role can invoke only this API's `prod` stage.
- API Gateway verifies signed requests and passes the Cognito identity to Lambda. Lambda derives the actor from that identity rather than a request field.
- DynamoDB stores current session telemetry and short-lived SOS records. A cell index narrows nearby lookup before the server applies the 500 m Haversine filter. DynamoDB TTL is asynchronous, so the API also checks timestamps explicitly.
- The frontend polls snapshots every two seconds. No precise GPS coordinates are written to application logs. Other users' map coordinates are rounded before delivery.

Guest identity proves that a browser obtained scoped AWS credentials; it does not verify a person, vehicle, or GPS sensor. A hostile client can report false coordinates. Keep the app labeled as experimental awareness and avoid claims of road clearance or collision prevention.

## Deploy an update

From the repository in PowerShell, make AWS credentials available through a profile or temporary process environment. Never put long-lived keys in `.env` or frontend code.

```powershell
npm install
./scripts/deploy.ps1
```

The deploy script uses the current AWS identity directly for CloudFormation. It does not create an account-wide CDK administrator role. It creates `roadmesh-cfn-assets-<account>-ap-south-1` as a private asset bucket outside the stack; retain it for later updates. It then updates the stack, uploads the static site, and invalidates CloudFront.

The stack outputs include `ApiUrl`, `IdentityPoolId`, `WebUrl`, `WebBucketName`, and `DistributionId`. To run the frontend locally against AWS, place the first two and `VITE_AWS_REGION=ap-south-1` in `.env.local` using the names shown in `.env.example`, then run `npm dev`. These values are public configuration, not secrets.

## Teardown

Deleting the stack removes the public API and site, Cognito Identity Pool, DynamoDB tables, and the site bucket. This also deletes active session and SOS data.

```powershell
aws cloudformation delete-stack --stack-name RoadMeshStack --region ap-south-1
aws cloudformation wait stack-delete-complete --stack-name RoadMeshStack --region ap-south-1
```

After the stack is gone, inspect the separate private asset bucket and remove it if no further deployment is needed. Do not delete a bucket that holds assets for another stack or update. AWS services can incur usage charges while the stack remains deployed.
