param([string]$Region='ap-south-1')
$ErrorActionPreference='Stop'
$env:ROAD_MESH_REGION=$Region
$account=aws sts get-caller-identity --query Account --output text
if ($LASTEXITCODE -ne 0) { throw 'AWS identity check failed.' }
$bucket="roadmesh-cfn-assets-$account-$Region"
$env:ROAD_MESH_ASSET_BUCKET=$bucket
npm run infra:synth -- --quiet
if ($LASTEXITCODE -ne 0) { throw 'Infrastructure synthesis failed.' }
node scripts/prepare-template.mjs
if ($LASTEXITCODE -ne 0) { throw 'Template preparation failed.' }
aws s3api head-bucket --bucket $bucket 2>$null
if ($LASTEXITCODE -ne 0) {
  aws s3api create-bucket --bucket $bucket --region $Region --create-bucket-configuration "LocationConstraint=$Region" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the asset bucket.' }
  aws s3api put-public-access-block --bucket $bucket --public-access-block-configuration 'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true' | Out-Null
  aws s3api put-bucket-encryption --bucket $bucket --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}' | Out-Null
}
$assets=Get-Content 'cdk.out/RoadMeshStack.assets.json' -Raw | ConvertFrom-Json
foreach($property in $assets.files.PSObject.Properties){
  $asset=$property.Value
  if($asset.source.packaging -ne 'zip'){continue}
  $source=Join-Path 'cdk.out' $asset.source.path
  $archive=Join-Path 'cdk.out' ($property.Name+'.zip')
  Compress-Archive -Path (Join-Path $source '*') -DestinationPath $archive -Force
  $destination=$asset.destinations.PSObject.Properties.Value | Select-Object -First 1
  aws s3 cp $archive "s3://$bucket/$($destination.objectKey)" --sse AES256 | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Asset upload failed.'}
}
aws cloudformation deploy --template-file 'cdk.out/deploy-template.json' --s3-bucket $bucket --stack-name RoadMeshStack --capabilities CAPABILITY_NAMED_IAM --region $Region --no-fail-on-empty-changeset
if($LASTEXITCODE -ne 0){throw 'Stack deployment failed.'}
$outputs=aws cloudformation describe-stacks --stack-name RoadMeshStack --region $Region --query 'Stacks[0].Outputs' --output json | ConvertFrom-Json
function Output([string]$key){($outputs | Where-Object OutputKey -eq $key | Select-Object -First 1).OutputValue}
$env:VITE_AWS_API_URL=Output 'ApiUrl'
$env:VITE_AWS_IDENTITY_POOL_ID=Output 'IdentityPoolId'
$env:VITE_AWS_REGION=$Region
npm run build
if($LASTEXITCODE -ne 0){throw 'Web build failed.'}
aws s3 sync dist "s3://$(Output 'WebBucketName')" --delete --region $Region
if($LASTEXITCODE -ne 0){throw 'Web upload failed.'}
aws cloudfront create-invalidation --distribution-id (Output 'DistributionId') --paths '/*' --region $Region | Out-Null
Write-Output (Output 'WebUrl')
