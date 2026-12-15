import Joi from 'joi'

// A movement event is a CloudEvent in its JSON format, as DWT ADR 6 sets out.
// Only the attributes used here are checked, and any others are allowed, as
// consumers read events tolerantly
const movementEventSchema = Joi.object({
  specversion: Joi.string().valid('1.0').required(),
  id: Joi.string().required(),
  type: Joi.string().required(),
  // The movement's id
  subject: Joi.string().required(),
  // The movement's revision after the change, counting up from one
  revision: Joi.number().integer().min(1).required(),
  // Optional and unused here, so not checked further
  time: Joi.string(),
  data: Joi.object({
    // The whole movement at that revision, as the producer's API returns it
    movement: Joi.object().required()
  })
    .unknown()
    .required()
}).unknown()

/**
 * @typedef {object} MovementEvent
 * @property {string} eventId - The event's id, the same on every delivery of it
 * @property {string} type - What happened, e.g. uk.gov.defra.dwt.movement.received
 * @property {string} movementId - The movement's id
 * @property {number} revision - The movement's revision after the change
 * @property {string} [time] - When the change happened
 * @property {object} movement - The whole movement at that revision
 */

// Movement event types, e.g. uk.gov.defra.dwt.movement.received
const movementEventTypePrefix = 'uk.gov.defra.dwt.movement.'

/**
 * Reads a movement event from a queue message's body.
 * @param {string} body - The message body, a CloudEvent in its JSON format
 * @returns {MovementEvent | null} The event, or null when it's another kind
 * of event, which consumers ignore
 * @throws {Error} When the body isn't JSON, isn't an event, or isn't a valid
 * movement event, so a message in an unexpected shape fails rather than being
 * ignored
 */
export function parseMovementEvent(body) {
  const event = parseJson(body)

  if (isOtherKindOfEvent(event)) {
    return null
  }

  // Not converting, so values are passed on exactly as they were published
  const { error, value } = movementEventSchema.validate(event, {
    convert: false
  })

  if (error) {
    throw new Error(`Not a movement event: ${error.message}`)
  }

  return {
    eventId: value.id,
    type: value.type,
    movementId: value.subject,
    revision: value.revision,
    time: value.time,
    movement: value.data.movement
  }
}

/**
 * Whether the body is an event, but not a movement event
 * @param {any} event - The parsed body
 * @returns {boolean} True for another kind of event
 */
function isOtherKindOfEvent(event) {
  return (
    typeof event?.specversion === 'string' &&
    typeof event.type === 'string' &&
    !event.type.startsWith(movementEventTypePrefix)
  )
}

/**
 * Parses a message body as JSON, without putting any of the body in the error,
 * as it may hold personal data and the error is logged
 * @param {string} body - The message body
 * @returns {any} The parsed body
 * @throws {Error} When the body isn't JSON
 */
function parseJson(body) {
  try {
    return JSON.parse(body)
  } catch {
    throw new Error('Not a movement event: the body is not JSON')
  }
}

/**
 * Describes the event in a message for a log line, from whatever can be read
 * from it, as a message that fails may not be valid.
 * @param {import('@aws-sdk/client-sqs').Message} message - The queue message
 * @returns {string} e.g. "event abc, movement 123, revision 2"
 */
export function describeMessage(message) {
  let event = {}

  try {
    event = JSON.parse(message.Body) ?? {}
  } catch {
    // Not JSON, so only the message's own id is known
  }

  return [
    `message ${message.MessageId}`,
    `event ${loggable(event.id)}`,
    `movement ${loggable(event.subject)}`,
    `revision ${loggable(event.revision)}`
  ].join(', ')
}

/**
 * A value from a message that may not be valid, as it can go in a log line
 * @param {any} value - The value
 * @returns {string} The value, or "unknown" when it isn't a string or number
 */
function loggable(value) {
  return ['string', 'number'].includes(typeof value)
    ? JSON.stringify(value).replaceAll('"', '')
    : 'unknown'
}
