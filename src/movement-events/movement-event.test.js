import { describeMessage, parseMovementEvent } from './movement-event.js'

const event = {
  specversion: '1.0',
  id: 'event-1',
  source: 'waste-movement-backend',
  type: 'uk.gov.defra.dwt.movement.received',
  subject: 'movement-1',
  time: '2026-12-15T12:00:00.000Z',
  datacontenttype: 'application/json',
  revision: 2,
  data: { movement: { wasteTrackingId: 'movement-1' } }
}

describe('#parseMovementEvent', () => {
  test('Should read a movement event', () => {
    expect(parseMovementEvent(JSON.stringify(event))).toEqual({
      eventId: 'event-1',
      type: 'uk.gov.defra.dwt.movement.received',
      movementId: 'movement-1',
      revision: 2,
      time: '2026-12-15T12:00:00.000Z',
      movement: { wasteTrackingId: 'movement-1' }
    })
  })

  test('Should ignore attributes it does not know', () => {
    const body = JSON.stringify({
      ...event,
      correlationid: 'request-1',
      data: { ...event.data, reason: 'Corrected the weight' }
    })

    expect(parseMovementEvent(body).movementId).toBe('movement-1')
  })

  test('Should pass values on as they were published', () => {
    const time = '2026-12-15T12:00:00.123456+01:00'
    const body = JSON.stringify({ ...event, time })

    expect(parseMovementEvent(body).time).toBe(time)
  })

  test('Should ignore another kind of event', () => {
    const body = JSON.stringify({
      ...event,
      type: 'uk.gov.defra.dwt.organisation.registered',
      data: {}
    })

    expect(parseMovementEvent(body)).toBeNull()
  })

  test.each([
    ['null', 'null', '"value" must be of type object'],
    ['text', '"text"', '"value" must be of type object'],
    ['an array', '[]', '"value" must be of type object'],
    [
      'an event with no type',
      JSON.stringify({ ...event, type: undefined }),
      '"type" is required'
    ],
    [
      'an SNS notification',
      JSON.stringify({
        Type: 'Notification',
        MessageId: 'message-1',
        Message: JSON.stringify(event)
      }),
      '"specversion" is required'
    ]
  ])(
    'Should reject JSON that is not an event, rather than ignore it: %s',
    (_, body, reason) => {
      expect(() => parseMovementEvent(body)).toThrow(
        `Not a movement event: ${reason}`
      )
    }
  )

  test('Should reject a body that is not JSON, without quoting it', () => {
    expect(() => parseMovementEvent('{"name": "Jo Bloggs"')).toThrow(
      /^Not a movement event: the body is not JSON$/
    )
  })

  test.each([
    ['specversion', { specversion: '0.3' }],
    ['id', { id: undefined }],
    ['subject', { subject: undefined }],
    ['revision', { revision: undefined }],
    ['revision', { revision: 0 }],
    ['revision', { revision: '2' }],
    ['time', { time: 1765800000 }],
    ['data.movement', { data: {} }]
  ])('Should reject an event with an invalid %s', (attribute, change) => {
    const body = JSON.stringify({ ...event, ...change })

    expect(() => parseMovementEvent(body)).toThrow(
      `Not a movement event: "${attribute}"`
    )
  })
})

describe('#describeMessage', () => {
  test('Should name the message, event, movement and revision', () => {
    const message = { MessageId: 'message-1', Body: JSON.stringify(event) }

    expect(describeMessage(message)).toBe(
      'message message-1, event event-1, movement movement-1, revision 2'
    )
  })

  test('Should keep a value on one line', () => {
    const message = {
      MessageId: 'message-1',
      Body: JSON.stringify({ ...event, subject: 'movement\n1' })
    }

    expect(describeMessage(message)).toBe(
      'message message-1, event event-1, movement movement\\n1, revision 2'
    )
  })

  test.each([
    ['not JSON', 'not json'],
    ['JSON null', 'null'],
    ['missing', undefined],
    ['JSON with ids that are not text', JSON.stringify({ id: {}, subject: [] })]
  ])('Should name only the message when its body is %s', (_, body) => {
    const message = { MessageId: 'message-1', Body: body }

    expect(describeMessage(message)).toBe(
      'message message-1, event unknown, movement unknown, revision unknown'
    )
  })
})
