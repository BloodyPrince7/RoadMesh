# RoadMesh — Connected Vehicle Safety Network

Built by **Team ASTRA240** for **Winter Hacks 2026**. Live app: https://dezcjv88rdd4n.cloudfront.net/

RoadMesh is a location-sharing web app for participating vehicles. It shows current, approximate positions on an interactive street map with top-view vehicle markers and lets nearby drivers exchange assistance requests. It cannot detect unconnected vehicles or establish that a road is clear.

The hosted app also lets users enter a start and destination. Amazon Location Service calculates a drivable route; while it is selected, the map and vehicle list show participating vehicles near that route within the existing 2 km nearby range. GPS position and heading only estimate route proximity; RoadMesh does not know another driver's destination.

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
npm dev
```

Open `http://localhost:5173` and select **Open live map**. A pseudonymous vehicle name and car type are prefilled; you can change them. The browser asks for location permission. Participating RoadMesh users within 2 km appear automatically, with no room code or scenario controls. Users who have not started sharing do not appear.

For a built version served by the local WebSocket server:

```bash
npm run build
npm start
```

Open `http://localhost:8787`. Use `PORT` to change the server port. Run `npm test` for the geospatial, validation, and multi-client protocol checks.

## AWS deployment

The hosted app is available at [RoadMesh on AWS](https://dezcjv88rdd4n.cloudfront.net/). It uses an HTTPS CloudFront site, a Cognito guest identity, an IAM-protected API Gateway endpoint, Lambda, and DynamoDB. There is no room code or login screen. The browser receives temporary, narrowly scoped AWS credentials; the CSV access key is never sent to the browser or copied into this repository.

Route planning uses Amazon Location Service Places V2 geocoding and Routes V2. These calls happen only when a user selects **Show route** and are available in cloud mode. The local WebSocket development mode still supports the live nearby map and SOS flow.

Set an AWS profile or temporary credential environment variables, then run `./scripts/deploy.ps1` in PowerShell to update the Mumbai stack and site. The script builds the cloud Lambda, creates a private asset bucket, applies the CloudFormation stack, builds the frontend with the stack's public endpoint values, uploads it to the private site bucket, and invalidates CloudFront. See [cloud operations](docs/cloud.md) for resource and teardown details.

## Location and maps

Browser GPS requires a secure context: `localhost` or HTTPS. A phone opening the dev server over a LAN IP may not be able to share location until the app is served over HTTPS. Location is shared only while the session is open and sharing is active. A brief GPS gap is shown as an uncertain position; shared positions expire after 30 seconds without a fresh fix.

The map uses Leaflet and OpenStreetMap tiles by default, with visible attribution. Set `VITE_MAP_TILE_URL` in `.env` to use a licensed tile provider for larger deployment. Follow the [OpenStreetMap tile usage policy](https://operations.osmfoundation.org/policies/tiles/) if using its public tile service.

## Scope and security

The AWS deployment uses anonymous guest identities and is a prototype, not a verified-vehicle service. Browser GPS can be spoofed. The app shows participating users only and is not a driving safety system. Do not operate it while driving. The local WebSocket server remains available for development and stores state in memory.

## Project structure

- `src/` — React interface and interactive map
- `shared/core.ts` — telemetry contract, validation, distance, and advisory rules
- `server/index.ts` — WebSocket sessions, proximity filtering, and SOS lifecycle
- `cloud/handler.ts` — AWS API, proximity lookup, and SOS state
- `infra/app.ts` — AWS resources and scoped IAM roles
- `tests/` — math, validation, and live multi-client flow

## How it works

1. The browser obtains a GPS fix after permission is granted and sends one current observation at a time.
2. Lambda validates ownership, sequence, age, coordinates, and sharing state, then stores the latest observation in DynamoDB.
3. A nearby snapshot returns participating vehicles within 2 km, with freshness and accuracy information.
4. When a route is selected, Amazon Location Service geocodes the places and returns road geometry. The browser filters the nearby snapshot to vehicles near that route; heading is considered when available.
5. A stationary user can send an expiring assistance request. A nearby participant may accept or decline.

The route filter estimates proximity to the selected road. It does **not** establish that another vehicle has the same destination or that the road ahead is clear.
