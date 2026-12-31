import { buildInsight, saveInsight } from '#/insights/insight.js'
import { getPermit } from '#/ref-data/get-permit.js'

/**
 * Makes and saves the insight for a movement event: whether the movement's
 * receiver has a permit ref data knows about, which so far means a valid Welsh
 * permit. There's no insight when it doesn't, as a permit ref data doesn't
 * have may still be valid (it may be English, for example).
 * @param {import('#/movement-events/movement-event.js').MovementEvent} event
 * - The movement event
 * @param {object} deps
 * @param {import('mongodb').Db} deps.db - The database
 * @param {import('pino').Logger} deps.logger - The logger
 * @param {typeof getPermit} [deps.lookUpPermit] - Looks a permit up, for tests
 * @returns {Promise<import('#/insights/insight.js').Insight | null>} The
 * insight saved for the movement at that revision, or null when there's none
 * to make
 */
export async function generateInsight(
  event,
  { db, logger, lookUpPermit = getPermit }
) {
  const about = `movement ${event.movementId}, revision ${event.revision}`
  const permitNumber = receiverPermitNumber(event.movement)

  if (!permitNumber) {
    logger.info(`No insight for ${about}: it has no receiver permit`)
    return null
  }

  const permit = await lookUpPermit(permitNumber)

  if (!permit) {
    logger.info(
      `No insight for ${about}: ref data doesn't have its receiver's permit`
    )
    return null
  }

  const { insight, isNew } = await saveInsight(
    db,
    buildInsight(event, permitNumber, permit)
  )

  logger.info(
    isNew
      ? `Insight ${insight.insightId} saved for ${about}`
      : `Insight for ${about} already saved`
  )

  return insight
}

/**
 * The receiver's permit number, in capitals and without surrounding spaces,
 * as a movement's can be in any case and have spaces around it
 * @param {object} movement - The movement
 * @returns {string | null} The number, or null when there's none
 */
function receiverPermitNumber(movement) {
  const permitNumber = movement.receiver?.authorisationNumber

  if (typeof permitNumber !== 'string') {
    return null
  }

  return permitNumber.trim().toUpperCase() || null
}
