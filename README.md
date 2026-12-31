# dwt-insights-service

Produces insights from waste movement records for regulators to analyse, starting with checking the permit numbers on them.

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Local development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
  - [Testing](#testing)
  - [Production](#production)
  - [Npm scripts](#npm-scripts)
  - [Update dependencies](#update-dependencies)
  - [Formatting](#formatting)
    - [Windows prettier issue](#windows-prettier-issue)
- [API endpoints](#api-endpoints)
- [Movement events](#movement-events)
- [Insights](#insights)
- [Development helpers](#development-helpers)
  - [MongoDB Locks](#mongodb-locks)
  - [Proxy](#proxy)
- [Docker](#docker)
  - [Development image](#development-image)
  - [Production image](#production-image)
  - [Docker Compose](#docker-compose)
  - [Dependabot](#dependabot)
  - [SonarCloud](#sonarcloud)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Requirements

### Node.js

Please install [Node.js](http://nodejs.org/) `>= v24` and [npm](https://nodejs.org/) `>= v11`. You will find it
easier to use the Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd dwt-insights-service
nvm use
```

## Local development

### Setup

Install application dependencies:

```bash
npm install
```

### Git hooks

Install git hooks (optional)

```bash
npm run git:hooks
```

### Development

To run the application in `development` mode run:

```bash
npm run dev
```

It needs a queue to read movement events from, so set the local stack's settings first (see [Movement events](#movement-events)), for example in a `.env` file, which `npm run dev` loads.

### Testing

To test the application run:

```bash
npm run test
```

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json).
To view them in your command line run:

```bash
npm run
```

### Update dependencies

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

## API endpoints

| Endpoint       | Description |
| :------------- | :---------- |
| `GET: /health` | Health      |

## Movement events

The service reads movement events from its queue, `dwt_insights_service_movements`, which is subscribed to waste-movement-backend's topic, `waste_movement_backend_events` ([DWT ADR 6](https://eaflood.atlassian.net/wiki/spaces/SP2/pages/6606391670)). Each event is a CloudEvent in its JSON format, carrying the whole movement at a revision:

```json
{
  "specversion": "1.0",
  "id": "4f0c2a8e-6a51-4d4b-9a9e-2f1d1b7c3e10",
  "source": "waste-movement-backend",
  "type": "uk.gov.defra.dwt.movement.received",
  "subject": "<the movement's id>",
  "time": "2026-12-15T12:00:00.000Z",
  "datacontenttype": "application/json",
  "revision": 2,
  "data": { "movement": {} }
}
```

It makes an [insight](#insights) from each movement event, then deletes it from the queue. Events of other kinds are deleted without being handled, as consumers ignore what they don't need. A message it can't handle stays on the queue, so SQS delivers it again after 60 seconds, and after three attempts moves it to `dwt_insights_service_movements-deadletter`. Each failure is logged with whatever it could read of the event's id, movement and revision.

To publish one to the local stack:

```bash
AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test aws sns publish \
  --endpoint-url http://localhost:3006 --region eu-west-2 \
  --topic-arn arn:aws:sns:eu-west-2:000000000000:waste_movement_backend_events \
  --message '{"specversion":"1.0","id":"event-1","source":"waste-movement-backend","type":"uk.gov.defra.dwt.movement.received","subject":"movement-1","revision":1,"data":{"movement":{}}}'
```

To run the service outside Docker against the local stack, set:

```bash
AWS_ENDPOINT_URL=http://localhost:3006
AWS_ACCESS_KEY_ID=test
AWS_SECRET_ACCESS_KEY=test
# The shared stack's MongoDB is a replica set that names itself mongodb:27017,
# which only resolves inside Docker
MONGO_URI=mongodb://localhost:27017/?directConnection=true
# 3001 is taken by the shared stack's external API
PORT=3008
```

The service won't start if it can't find its queue. Set `MOVEMENT_EVENTS_CONSUMER_ENABLED=false` to run it without one.

## Insights

For each movement event, the service looks the receiver's permit (`receiver.authorisationNumber`) up in [DWT Ref Data](https://github.com/DEFRA/dwt-ref-data-service) and, if ref data has it, saves an insight to the `insights` collection:

```json
{
  "insightId": "0b6f7d7e-…",
  "movementId": "26ABCDEF",
  "movementRevision": 1,
  "createdAt": "2026-12-31T10:00:00.000Z",
  "permits": [
    {
      "role": "receiver",
      "permitNumber": "EPR/AB1234CD",
      "hasValidPermit": true,
      "permitRegulator": "NRW",
      "permitDataReceivedAt": "2026-12-30T09:00:00.000Z"
    }
  ]
}
```

- Ref data only has Welsh permits so far, so `hasValidPermit` is only ever `true`. When ref data doesn't have the permit there's no insight, as the permit may still be valid (an English one, for example).
- `permitDataReceivedAt` is when ref data got the permit from its source.
- There's one insight for each revision of a movement, so an event delivered twice is saved once.
- If ref data can't be reached or fails, the event stays on the queue to be tried again.

- The permit number is looked up in capitals and without surrounding spaces, as a movement can have it in any case.

It calls ref data in its own environment, or at `DWT_REF_DATA_SERVICE_URL` if set, with an AWS STS token for `DWT_REF_DATA_SERVICE_STS_AUDIENCE` (CDP's service-to-service auth). Without an audience it sends no token, for a ref data running locally.

Ref data isn't in the shared stack, so locally the service expects it on `http://localhost:3002`. Run [dwt-ref-data-service](https://github.com/DEFRA/dwt-ref-data-service) there with `PORT=3002`, or set `DWT_REF_DATA_SERVICE_URL`. Inside Docker, `localhost` is the container, so use `http://host.docker.internal:3002`.

## Development helpers

### MongoDB Locks

If you require a write lock for Mongo you can acquire it via `server.locker` or `request.locker`:

```javascript
async function doStuff(server) {
  const lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  try {
    // do stuff
  } finally {
    await lock.free()
  }
}
```

Keep it small and atomic.

You may use **using** for the lock resource management.
Note test coverage reports do not like that syntax.

```javascript
async function doStuff(server) {
  await using lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  // do stuff

  // lock automatically released
}
```

Helper methods are also available in `/src/helpers/mongo-lock.js`.

### Proxy

We are using forward-proxy which is set up by default. Services are automatically configured with the proxy environment variables when deployed.

Node.js 24 uses these variables to route outbound HTTP(S) requests through the proxy:

NODE_USE_ENV_PROXY=1
HTTPS_PROXY=...
NO_PROXY=...

No additional proxy configuration is required in the service.

## Docker

Build:

```bash
docker build --no-cache --tag dwt-insights-service .
```

Run:

```bash
docker run -e PORT=3001 -p 3001:3001 dwt-insights-service
```

### Docker Compose

The stack is defined once in digital-waste-tracking-uat ([shared-compose/](https://github.com/DEFRA/digital-waste-tracking-uat/tree/main/shared-compose)) and shared with the other service repos. `compose.yml` includes it and `compose.override-shared.yml` adds this service, built from your checkout, with the debugger on `127.0.0.1:9230`.

```bash
docker compose up --build -d dwt-insights-service
```

The shared stack publishes the same ports whichever repo runs it, so stop any other repo's copy first.

The service is available at `http://localhost:3008`. The shared stack's Floci has the movement events topic and this service's queue, so you can publish an event to see it handled (see [Movement events](#movement-events)).

### Dependabot

We have added an example dependabot configuration file to the repository. You can enable it by renaming
the [.github/example.dependabot.yml](.github/example.dependabot.yml) to `.github/dependabot.yml`

### SonarCloud

Instructions for setting up SonarCloud can be found in [sonar-project.properties](./sonar-project.properties)

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
