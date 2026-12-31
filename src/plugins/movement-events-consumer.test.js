import Hapi from '@hapi/hapi'
import {
  DeleteMessageCommand,
  GetQueueUrlCommand,
  ReceiveMessageCommand
} from '@aws-sdk/client-sqs'

import { movementEventsConsumer } from './movement-events-consumer.js'

const queueName = 'dwt_insights_service_movements'
const queueUrl = `https://sqs.eu-west-2.amazonaws.com/000000000000/${queueName}`

const event = {
  specversion: '1.0',
  id: 'event-1',
  source: 'waste-movement-backend',
  type: 'uk.gov.defra.dwt.movement.received',
  subject: 'movement-1',
  revision: 2,
  data: { movement: {} }
}

/**
 * A fake SQS client that delivers the given messages once, then none
 * @param {object[]} messages - The messages to deliver
 * @param {Error} [receiveError] - An error to fail every receive with instead
 * @returns {{ send: import('vitest').Mock }} The client
 */
function fakeSqs(messages, receiveError) {
  let delivered = false

  return {
    send: vi.fn(async (command) => {
      if (command instanceof GetQueueUrlCommand) {
        return { QueueUrl: queueUrl }
      }

      if (command instanceof ReceiveMessageCommand) {
        if (receiveError) {
          throw receiveError
        }

        // Long polling, so an empty queue doesn't spin
        await new Promise((resolve) => setTimeout(resolve, 10))
        const response = { Messages: delivered ? [] : messages }
        delivered = true
        return response
      }

      return {}
    })
  }
}

const sentCommands = (sqs, Command) =>
  sqs.send.mock.calls
    .map(([command]) => command)
    .filter((command) => command instanceof Command)

describe('#movementEventsConsumer', () => {
  let server
  let handleMovementEvent

  beforeEach(() => {
    handleMovementEvent = vi.fn().mockResolvedValue(undefined)
  })

  async function startServer(sqs) {
    server = Hapi.server()
    server.decorate('server', 'logger', {
      info: vi.fn(),
      error: vi.fn()
    })
    await server.register({
      plugin: movementEventsConsumer,
      options: { queueName, region: 'eu-west-2', sqs, handleMovementEvent }
    })
    await server.start()
  }

  afterEach(async () => {
    await server.stop()
  })

  test('Should look up the queue by its name', async () => {
    const sqs = fakeSqs([])
    await startServer(sqs)

    expect(sentCommands(sqs, GetQueueUrlCommand)[0].input).toEqual({
      QueueName: queueName
    })
    expect(server.logger.info).toHaveBeenCalledWith(
      `Reading movement events from ${queueName}`
    )
  })

  test('Should log that it cannot find the queue, and not start', async () => {
    const sqs = fakeSqs([])
    sqs.send.mockRejectedValue(new Error('The queue does not exist'))
    server = Hapi.server()
    server.decorate('server', 'logger', { info: vi.fn(), error: vi.fn() })

    await expect(
      server.register({
        plugin: movementEventsConsumer,
        options: { queueName, region: 'eu-west-2', sqs, handleMovementEvent }
      })
    ).rejects.toThrow('The queue does not exist')
    expect(server.logger.error.mock.calls[0][1]).toBe(
      `Could not find the movement events queue ${queueName}: The queue does not exist`
    )
  })

  test('Should log a movement event, handle it, and delete it from the queue', async () => {
    const sqs = fakeSqs([
      {
        MessageId: 'message-1',
        ReceiptHandle: 'receipt-1',
        Body: JSON.stringify(event)
      }
    ])
    await startServer(sqs)

    await vi.waitFor(() => {
      expect(sentCommands(sqs, DeleteMessageCommand)).toHaveLength(1)
    })
    expect(sentCommands(sqs, DeleteMessageCommand)[0].input).toEqual({
      QueueUrl: queueUrl,
      ReceiptHandle: 'receipt-1'
    })
    expect(server.logger.info).toHaveBeenCalledWith(
      'Movement event received: event event-1, movement movement-1, revision 2, type uk.gov.defra.dwt.movement.received'
    )
    expect(handleMovementEvent).toHaveBeenCalledWith({
      eventId: 'event-1',
      type: 'uk.gov.defra.dwt.movement.received',
      movementId: 'movement-1',
      revision: 2,
      time: undefined,
      movement: {}
    })
  })

  test('Should leave a movement event on the queue when handling it fails', async () => {
    handleMovementEvent.mockRejectedValue(
      new Error('DWT Ref Data responded 500 to a permit lookup')
    )
    const sqs = fakeSqs([
      {
        MessageId: 'message-1',
        ReceiptHandle: 'receipt-1',
        Body: JSON.stringify(event),
        Attributes: { ApproximateReceiveCount: '1' }
      }
    ])
    await startServer(sqs)

    await vi.waitFor(() => {
      expect(server.logger.error).toHaveBeenCalled()
    })
    expect(server.logger.error.mock.calls[0][1]).toBe(
      'Could not handle movement event (message message-1, event event-1, movement movement-1, revision 2, attempt 1): DWT Ref Data responded 500 to a permit lookup'
    )
    expect(sentCommands(sqs, DeleteMessageCommand)).toHaveLength(0)
  })

  test('Should log a message it cannot handle and leave it on the queue', async () => {
    const sqs = fakeSqs([
      {
        MessageId: 'message-1',
        ReceiptHandle: 'receipt-1',
        Body: JSON.stringify({ ...event, revision: undefined }),
        Attributes: { ApproximateReceiveCount: '3' }
      }
    ])
    await startServer(sqs)

    await vi.waitFor(() => {
      expect(server.logger.error).toHaveBeenCalled()
    })
    const [error, logLine] = server.logger.error.mock.calls[0]
    expect(error.message).toBe('Not a movement event: "revision" is required')
    expect(logLine).toBe(
      'Could not handle movement event (message message-1, event event-1, movement movement-1, revision unknown, attempt 3): Not a movement event: "revision" is required'
    )
    expect(sentCommands(sqs, DeleteMessageCommand)).toHaveLength(0)
  })

  test('Should delete an event that is not a movement event without handling it', async () => {
    const sqs = fakeSqs([
      {
        MessageId: 'message-1',
        ReceiptHandle: 'receipt-1',
        Body: JSON.stringify({
          ...event,
          type: 'uk.gov.defra.dwt.organisation.registered',
          data: {}
        })
      }
    ])
    await startServer(sqs)

    await vi.waitFor(() => {
      expect(sentCommands(sqs, DeleteMessageCommand)).toHaveLength(1)
    })
    expect(server.logger.info).toHaveBeenCalledWith(
      "Ignoring an event that isn't a movement event (message message-1, event event-1, movement movement-1, revision 2)"
    )
    expect(server.logger.error).not.toHaveBeenCalled()
    expect(handleMovementEvent).not.toHaveBeenCalled()
  })

  test('Should ask SQS how many times a message has been received', async () => {
    const sqs = fakeSqs([])
    await startServer(sqs)

    await vi.waitFor(() => {
      expect(sentCommands(sqs, ReceiveMessageCommand).length).toBeGreaterThan(0)
    })
    expect(
      sentCommands(sqs, ReceiveMessageCommand)[0].input
        .MessageSystemAttributeNames
    ).toContain('ApproximateReceiveCount')
  })

  test('Should log an error from SQS, then wait before polling again', async () => {
    const sqs = fakeSqs([], new Error('socket hang up'))
    await startServer(sqs)

    await vi.waitFor(() => {
      expect(server.logger.error).toHaveBeenCalled()
    })
    expect(server.logger.error.mock.calls[0][1]).toMatch(
      new RegExp(`^Movement events queue ${queueName} error: .*socket hang up`)
    )

    await new Promise((resolve) => setTimeout(resolve, 200))
    // The first poll after an error was already scheduled, so it goes at once
    expect(sentCommands(sqs, ReceiveMessageCommand).length).toBeLessThanOrEqual(
      2
    )
  })

  test('Should stop reading from the queue when the server stops', async () => {
    const sqs = fakeSqs([])
    await startServer(sqs)
    await server.stop()

    const receivesAtStop = sentCommands(sqs, ReceiveMessageCommand).length
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(sentCommands(sqs, ReceiveMessageCommand)).toHaveLength(
      receivesAtStop
    )
  })

  test('Should finish handling a message received while stopping, before the server stops', async () => {
    const sqs = fakeSqs([])
    // One long poll, which is cancelled if its abort signal fires, and which
    // otherwise receives a message once the test releases it
    let releaseReceive
    let receives = 0
    sqs.send.mockImplementation(async (command, { abortSignal } = {}) => {
      if (command instanceof GetQueueUrlCommand) {
        return { QueueUrl: queueUrl }
      }

      if (command instanceof ReceiveMessageCommand) {
        receives++

        return new Promise((resolve, reject) => {
          abortSignal?.addEventListener('abort', () =>
            reject(new Error('Request aborted'))
          )
          releaseReceive = () =>
            resolve({
              Messages: [
                {
                  MessageId: 'message-1',
                  ReceiptHandle: 'receipt-1',
                  Body: JSON.stringify(event)
                }
              ]
            })
        })
      }

      return {}
    })
    await startServer(sqs)
    await vi.waitFor(() => {
      expect(receives).toBe(1)
    })

    const stopping = server.stop()
    releaseReceive()
    await stopping

    expect(sentCommands(sqs, DeleteMessageCommand)).toHaveLength(1)
    expect(server.logger.info).toHaveBeenCalledWith(
      expect.stringContaining('Movement event received: event event-1')
    )
    expect(server.logger.error).not.toHaveBeenCalled()
    expect(receives).toBe(1)
  })

  test('Should wait 10 seconds for messages in each poll', async () => {
    const sqs = fakeSqs([])
    await startServer(sqs)

    await vi.waitFor(() => {
      expect(sentCommands(sqs, ReceiveMessageCommand).length).toBeGreaterThan(0)
    })
    expect(
      sentCommands(sqs, ReceiveMessageCommand)[0].input.WaitTimeSeconds
    ).toBe(10)
  })
})
