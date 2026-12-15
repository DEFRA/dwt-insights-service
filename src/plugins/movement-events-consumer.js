import { GetQueueUrlCommand, SQSClient } from '@aws-sdk/client-sqs'
import { Consumer } from 'sqs-consumer'

import {
  describeMessage,
  parseMovementEvent
} from '#/movement-events/movement-event.js'

// How long to wait before polling again after an error from SQS
const retryAfterErrorMs = 10_000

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

          // Returning the message deletes it from the queue
          return message
        }
      })

      let isStopping = false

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
        // Stopping cancels the poll in progress, which isn't worth logging
        if (isStopping) {
          return
        }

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

      // Stops polling before Mongo closes on stop. Aborting cancels the long
      // poll, and any delete in progress, so a message being handled is
      // delivered again. Stop doesn't wait for a handler that's still running,
      // which is fine while handling only logs, but not once it writes to Mongo
      server.ext('onPreStop', () => {
        isStopping = true
        consumer.stop({ abort: true })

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
