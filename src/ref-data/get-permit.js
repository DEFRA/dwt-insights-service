import Joi from 'joi'

import { config } from '#/config.js'
import { refDataAuthHeaders } from '#/ref-data/ref-data-auth-headers.js'

// How long to wait for ref data, which may fetch the permit list from NRW
// (allowing 10 seconds for that) when it doesn't have the permit. Short enough
// to finish within the consumer's 15 seconds to stop
const requestTimeoutMs = 12_000

const notFoundStatus = 404

/**
 * A permit as DWT Ref Data returns it: its internal format, with when ref data
 * got it from the source. Only the fields used here are listed
 * @typedef {object} Permit
 * @property {string} permitNumber
 * @property {string} source - Where ref data got it, e.g. natural_resources_wales_api
 * @property {string} createdAt - When ref data got it from the source
 */

// Only the fields used here are checked, and any others are allowed. Required,
// so an empty body isn't taken as no permit
const permitSchema = Joi.object({
  permitNumber: Joi.string().required(),
  source: Joi.string().required(),
  createdAt: Joi.string().isoDate().required()
})
  .unknown()
  .required()

/**
 * Looks a permit up in DWT Ref Data by its number.
 * @param {string} permitNumber - The permit's number, e.g. EPR/AB1234CD
 * @returns {Promise<Permit | null>} The permit, or null when ref data doesn't
 * have it
 * @throws {Error} When ref data can't be reached, fails, or gives something
 * other than a permit, so the movement event is tried again rather than
 * treated as having no permit
 */
export async function getPermit(permitNumber) {
  // Encoded, as permit numbers can have slashes in
  const baseUrl = config.get('refData.url')
  const url = `${baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl}/permit/${encodeURIComponent(permitNumber)}`

  // Before the request, so a failure to get a token says so
  const headers = await refDataAuthHeaders()

  let response
  try {
    response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(requestTimeoutMs)
    })
  } catch (fetchError) {
    const reason = fetchError.cause?.code ?? fetchError.message
    throw new Error(`Could not reach DWT Ref Data: ${reason}`, {
      cause: fetchError
    })
  }

  if (response.status === notFoundStatus) {
    return null
  }

  if (!response.ok) {
    throw new Error(
      `DWT Ref Data responded ${response.status} to a permit lookup`
    )
  }

  let body
  try {
    body = await response.json()
  } catch (readError) {
    // No body, as before ref data looked permits up, is an invalid permit,
    // but running out of time while reading it isn't
    if (readError.name === 'TimeoutError') {
      throw new Error(`Could not reach DWT Ref Data: ${readError.message}`, {
        cause: readError
      })
    }
  }

  // Not putting the body in the error, as a permit has the operator's details
  const { error, value } = permitSchema.validate(body)

  if (error) {
    throw new Error(`DWT Ref Data gave an invalid permit: ${error.message}`)
  }

  return value
}
