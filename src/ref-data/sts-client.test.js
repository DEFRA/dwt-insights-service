import { STSClient } from '@aws-sdk/client-sts'

import { createStsClient } from './sts-client.js'

describe('#createStsClient', () => {
  test('Should give up after two short attempts', async () => {
    const client = createStsClient()

    expect(client).toBeInstanceOf(STSClient)
    expect(await client.config.maxAttempts()).toBe(2)
  })
})
