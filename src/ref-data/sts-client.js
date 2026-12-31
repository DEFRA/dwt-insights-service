import { STSClient } from '@aws-sdk/client-sts'

/**
 * An AWS STS client for WebIdentityTokenProvider that gives up quickly. The
 * SDK's default has no request timeout, and a movement event waits on the
 * token, so a slow STS would hold up the queue. Two attempts of 3 seconds
 * each; without throwOnRequestTimeout, the SDK only logs a warning and waits on.
 * @returns {STSClient} The STS client
 */
export function createStsClient() {
  return new STSClient({
    maxAttempts: 2,
    requestHandler: {
      requestTimeout: 3000,
      connectionTimeout: 1000,
      throwOnRequestTimeout: true
    }
  })
}
