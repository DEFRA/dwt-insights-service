import { randomUUID } from 'node:crypto'

export const insightsCollectionName = 'insights'

// Who regulates a permit, from where ref data got it
const permitRegulators = {
  natural_resources_wales_api: 'NRW'
}

/**
 * What a movement's receiver's permit says about it
 * @typedef {object} PermitInsight
 * @property {'receiver'} role - Whose permit it is on the movement
 * @property {string} permitNumber - The permit's number, as on the
 * movement but in capitals and without surrounding spaces
 * @property {true} hasValidPermit - Only ever true: a permit missing from ref
 * data may still be valid, as it only has Welsh permits so far
 * @property {string} [permitRegulator] - Who regulates it, e.g. NRW
 * @property {Date} permitDataReceivedAt - When ref data got the permit from
 * its source
 */

/**
 * An insight into a movement at one revision
 * @typedef {object} Insight
 * @property {string} insightId
 * @property {string} movementId
 * @property {number} movementRevision
 * @property {Date} createdAt
 * @property {PermitInsight[]} permits - The receiver's first, with room for
 * the movement's other permits later
 */

/**
 * Builds the insight for a movement whose receiver's permit ref data has.
 * @param {import('#/movement-events/movement-event.js').MovementEvent} event
 * - The movement event
 * @param {string} permitNumber - The receiver's permit number, as looked up
 * @param {import('#/ref-data/get-permit.js').Permit} receiverPermit - The
 * receiver's permit, from ref data
 * @param {Date} [now] - When the insight is made
 * @returns {Insight} The insight
 */
export function buildInsight(
  event,
  permitNumber,
  receiverPermit,
  now = new Date()
) {
  const permitRegulator = permitRegulators[receiverPermit.source]

  return {
    insightId: randomUUID(),
    movementId: event.movementId,
    movementRevision: event.revision,
    createdAt: now,
    permits: [
      {
        role: 'receiver',
        permitNumber,
        hasValidPermit: true,
        ...(permitRegulator && { permitRegulator }),
        permitDataReceivedAt: new Date(receiverPermit.fetchedAt)
      }
    ]
  }
}

/**
 * Saves an insight, unless there's already one for the movement at that
 * revision, as SQS can deliver the same event more than once
 * @param {import('mongodb').Db} db - The database
 * @param {Insight} insight - The insight
 * @returns {Promise<{ insight: Insight, isNew: boolean }>} The insight saved
 * for that revision, and whether it's this one rather than one already there
 */
export async function saveInsight(db, insight) {
  const result = await db.collection(insightsCollectionName).findOneAndUpdate(
    {
      movementId: insight.movementId,
      movementRevision: insight.movementRevision
    },
    { $setOnInsert: insight },
    {
      upsert: true,
      returnDocument: 'after',
      includeResultMetadata: true,
      projection: { _id: 0 }
    }
  )

  return {
    insight: /** @type {Insight} */ (result.value),
    isNew: !result.lastErrorObject?.updatedExisting
  }
}
