import { GetQueueUrlCommand, SQSClient } from '@aws-sdk/client-sqs'
import { Consumer } from 'sqs-consumer'

import {
  describeMessage,
  parseMovementEvent
} from '#/movement-events/movement-event.js'

// How long to wait before polling again after an error from SQS
const retryAfterErrorMs = 10_000

// How long each poll waits for a message. Shorter than sqs-consumer's default
// of 20 seconds, as shutdown waits for the poll in progress to finish
const pollWaitSeconds = 10

// How long shutdown waits for the poll in progress, and the handling of any
// messages it received, to finish. After that the server has up to 10 seconds
// to finish HTTP requests (see pulse.js), which together fit within the 30
// seconds ECS allows by default between asking a task to stop and killing it.
// A message still being handled when this runs out is delivered again later
const stopWaitMs = 15_000

/**
 * Reads movement events from the insights service's queue, which is subscribed
 * to waste-movement-backend's events topic.
 *
 * A message is deleted once it's been handled. One that fails is left on the
 * queue, so SQS delivers it again after its visibility timeout, and after
 * three failed attempts moves it to the dead letter queue (CDP's defaults).
 * Events other than movement events are deleted without being handled.
 */
export const movementEventsConsumer = {
  plugin: {
    name: 'movement-events-consumer',
    /**
     * @param {import('@hapi/hapi').Server} server - The server
     * @param {object} options - The plugin's options
     * @param {string} options.queueName - The queue's name
     * @param {string} options.region - The queue's AWS region
     * @param {(event: import('#/movement-events/movement-event.js').MovementEvent) => Promise<unknown>} options.handleMovementEvent
     * - Handles each movement event. If it throws, the message stays on the
     * queue to be tried again
     * @param {SQSClient} [options.sqs] - The SQS client, for tests
     */
    register: async (server, options) => {
      const { queueName } = options
      const isOwnClient = !options.sqs
      const sqs =
        options.sqs ??
        new SQSClient({
          region: options.region,
          // Send requests to the endpoint, rather than the host in the queue's
          // URL. They're the same on AWS, but locally Floci's queue URLs name
          // its own host and port, not the one other containers reach it on
          useQueueUrlAsEndpoint: false
        })

      const queueUrl = await getQueueUrl(sqs, queueName, server.logger)

      const consumer = Consumer.create({
        queueUrl,
        sqs,
        // How many times the message has been received, to log on failure
        messageSystemAttributeNames: ['ApproximateReceiveCount'],
        waitTimeSeconds: pollWaitSeconds,
        pollingCompleteWaitTimeMs: stopWaitMs,
        handleMessage: async (message) => {
          const event = parseMovementEvent(message.Body)

          if (!event) {
            server.logger.info(
              `Ignoring an event that isn't a movement event (${describeMessage(message)})`
            )
            return message
          }

          server.logger.info(
            `Movement event received: event ${event.eventId}, movement ${event.movementId}, revision ${event.revision}, type ${event.type}`
          )

          await options.handleMovementEvent(event)

          // Returning the message deletes it from the queue
          return message
        }
      })

      consumer.on('processing_error', (error, message) => {
        const attempt = message.Attributes?.ApproximateReceiveCount ?? 'unknown'
        // The handler's own error, without the consumer's wrapping
        const cause = error.cause ?? error

        server.logger.error(
          cause,
          `Could not handle movement event (${describeMessage(message)}, attempt ${attempt}): ${cause.message}`
        )
      })

      // Errors from SQS itself, such as failing to receive or delete
      consumer.on('error', (error, message) => {
        // Wait before polling again, rather than retrying at once, which while
        // SQS can't be reached would log errors as fast as they happen
        consumer.updateOption('pollingWaitTimeMs', retryAfterErrorMs)

        const about =
          message && !Array.isArray(message)
            ? ` (${describeMessage(message)})`
            : ''

        server.logger.error(
          error,
          `Movement events queue ${queueName} error${about}: ${reasonFor(error)}`
        )
      })

      // Stop waiting between polls once SQS answers again. The consumer reads
      // the wait when a poll starts, so a change takes effect a poll later
      const pollWithoutWaiting = () =>
        consumer.updateOption('pollingWaitTimeMs', 0)
      consumer.on('empty', pollWithoutWaiting)
      consumer.on('response_processed', pollWithoutWaiting)

      server.ext('onPostStart', () => {
        consumer.start()
        server.logger.info(`Reading movement events from ${queueName}`)
      })

      // Before Mongo closes on stop, stop polling and wait for the poll in
      // progress, and the handling of any messages it received, to finish.
      // Cancelling the poll instead would lose an attempt at any message SQS
      // had just handed over, and could leave a message half handled
      server.ext('onPreStop', async () => {
        // Stopping again would never say it had stopped
        if (!consumer.status.isRunning) {
          return
        }

        await new Promise((resolve) => {
          consumer.once('stopped', resolve)
          consumer.stop()
        })

        if (isOwnClient) {
          sqs.destroy()
        }
      })
    }
  }
}

/**
 * Looks the queue up by name, logging a failure with the queue's name, as the
 * service can't start without it
 * @param {SQSClient} sqs - The SQS client
 * @param {string} queueName - The queue's name
 * @param {import('pino').Logger} logger - The logger
 * @returns {Promise<string>} The queue's URL
 */
async function getQueueUrl(sqs, queueName, logger) {
  try {
    const { QueueUrl: queueUrl } = await sqs.send(
      new GetQueueUrlCommand({ QueueName: queueName })
    )
    return queueUrl
  } catch (error) {
    logger.error(
      error,
      `Could not find the movement events queue ${queueName}: ${reasonFor(error)}`
    )
    throw error
  }
}

/**
 * Why an AWS call failed, for a log line. A refused connection has an empty
 * message, so its code is used instead
 * @param {any} error - The error
 * @returns {string} The reason
 */
function reasonFor(error) {
  return error.message || error.code || error.cause?.code || error.name
}
