import convict from 'convict'
import convictFormatWithValidator from 'convict-format-with-validator'

import { convictValidateMongoUri } from '#/common/helpers/convict/validate-mongo-uri.js'

convict.addFormat(convictValidateMongoUri)
convict.addFormats(convictFormatWithValidator)

const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test'

export const config = convict({
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind',
    format: 'port',
    default: 3001,
    env: 'PORT'
  },
  serviceName: {
    doc: 'Api Service Name',
    format: String,
    default: 'dwt-insights-service'
  },
  cdpEnvironment: {
    doc: 'The CDP environment the app is running in. With the addition of "local" for local development',
    format: [
      'local',
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test',
      'prod'
    ],
    default: 'local',
    env: 'ENVIRONMENT'
  },
  log: {
    isEnabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: !isTest,
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: isProduction
        ? ['req.headers.authorization', 'req.headers.cookie', 'res.headers']
        : ['req', 'res', 'responseTime']
    }
  },
  mongo: {
    mongoUrl: {
      doc: 'URI for mongodb',
      format: String,
      default: 'mongodb://127.0.0.1:27017/',
      env: 'MONGO_URI'
    },
    databaseName: {
      doc: 'database for mongodb',
      format: String,
      default: 'dwt-insights-service',
      env: 'MONGO_DATABASE'
    },
    mongoOptions: {
      retryWrites: {
        doc: 'Enable Mongo write retries, overrides mongo URI when set.',
        format: Boolean,
        default: null,
        nullable: true,
        env: 'MONGO_RETRY_WRITES'
      },
      readPreference: {
        doc: 'Mongo read preference, overrides mongo URI when set.',
        format: [
          'primary',
          'primaryPreferred',
          'secondary',
          'secondaryPreferred',
          'nearest'
        ],
        default: null,
        nullable: true,
        env: 'MONGO_READ_PREFERENCE'
      }
    }
  },
  aws: {
    region: {
      doc: 'AWS region',
      format: String,
      default: 'eu-west-2',
      env: 'AWS_REGION'
    }
  },
  movementEvents: {
    isConsumerEnabled: {
      doc: 'Whether to read movement events from the queue',
      format: Boolean,
      default: !isTest,
      env: 'MOVEMENT_EVENTS_CONSUMER_ENABLED'
    },
    queueName: {
      doc: "The queue subscribed to waste-movement-backend's events topic",
      format: String,
      default: 'dwt_insights_service_movements',
      env: 'MOVEMENT_EVENTS_QUEUE_NAME'
    }
  },
  refData: {
    url: {
      doc: "DWT Ref Data Service URL, which insights look permits up in. Defaults to the environment's own",
      format: String,
      nullable: true,
      default: null,
      env: 'DWT_REF_DATA_SERVICE_URL'
    },
    stsAudience: {
      doc: "Call DWT Ref Data with an AWS STS token for this audience (CDP's service-to-service auth). Ref data must accept STS tokens for this audience, as its STS_AUDIENCE. Unset sends no token, for a ref data running locally without auth",
      format: String,
      nullable: true,
      default: null,
      env: 'DWT_REF_DATA_SERVICE_STS_AUDIENCE'
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy URL',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  tracing: {
    header: {
      doc: 'CDP tracing header name',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  }
})

// Ref data in the same environment, unless DWT_REF_DATA_SERVICE_URL says
// otherwise. Locally it isn't in the shared stack, so run it on port 3002
const refDataUrls = {
  local: 'http://localhost:3002'
}
const cdpEnvironment = config.get('cdpEnvironment')
config.set(
  'refData.url',
  // Not ??, so an empty DWT_REF_DATA_SERVICE_URL counts as unset
  config.get('refData.url') ||
    refDataUrls[cdpEnvironment] ||
    `https://dwt-ref-data-service.${cdpEnvironment}.cdp-int.defra.cloud`
)

config.validate({ allowed: 'strict' })
