import { WebIdentityTokenProvider } from '@defra/hapi-auth-oidc'

import { config } from '#/config.js'
import { createLogger } from '#/common/helpers/logging/logger.js'
import { createStsClient } from '#/ref-data/sts-client.js'

const logger = createLogger()

// Renews the token a little before it expires, so a request doesn't arrive
// with one that has just run out
const earlyRefreshMs = 30_000

/** @type {WebIdentityTokenProvider | undefined} */
let tokenProvider

/**
 * The headers that authenticate a call to DWT Ref Data: an AWS STS token when
 * DWT_REF_DATA_SERVICE_STS_AUDIENCE is set (CDP's service-to-service auth),
 * and none otherwise, for a ref data running locally without auth. The token
 * is cached and renewed before it expires.
 * @returns {Promise<Record<string, string>>} The headers
 */
export async function refDataAuthHeaders() {
  const audience = config.get('refData.stsAudience')

  if (!audience) {
    return {}
  }

  tokenProvider ??= new WebIdentityTokenProvider({
    audience: [audience],
    earlyRefreshMs,
    stsClient: createStsClient()
  })

  const token = await tokenProvider.getCredentials(logger)

  // The provider logs why, and gives no token when it has never had one
  if (!token) {
    throw new Error('Failed to get an STS token for DWT Ref Data')
  }

  return { authorization: `Bearer ${token}` }
}
