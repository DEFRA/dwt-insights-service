vi.mock('@defra/hapi-auth-oidc', () => ({
  WebIdentityTokenProvider: vi.fn()
}))

const getCredentials = vi.fn()

describe('#refDataAuthHeaders', () => {
  let refDataAuthHeaders
  let WebIdentityTokenProvider
  let config

  beforeEach(async () => {
    // New modules each time, as it keeps its token provider. Its config and
    // the mocked provider are new too, so they're imported again with it
    vi.resetModules()
    ;({ refDataAuthHeaders } = await import('./ref-data-auth-headers.js'))
    ;({ WebIdentityTokenProvider } = await import('@defra/hapi-auth-oidc'))
    ;({ config } = await import('#/config.js'))
    WebIdentityTokenProvider.mockImplementation(function () {
      this.getCredentials = getCredentials
    })
    getCredentials.mockResolvedValue('a-token')
  })

  afterEach(() => {
    config.set('refData.stsAudience', null)
  })

  test('Should send no token without an STS audience, for a local ref data', async () => {
    expect(await refDataAuthHeaders()).toEqual({})
    expect(WebIdentityTokenProvider).not.toHaveBeenCalled()
  })

  test('Should send an STS token for the audience', async () => {
    config.set('refData.stsAudience', 'dwt-ref-data-service')

    expect(await refDataAuthHeaders()).toEqual({
      authorization: 'Bearer a-token'
    })
    expect(WebIdentityTokenProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        audience: ['dwt-ref-data-service'],
        earlyRefreshMs: 30_000
      })
    )
  })

  test('Should keep the token provider, which caches the token', async () => {
    config.set('refData.stsAudience', 'dwt-ref-data-service')

    await refDataAuthHeaders()
    await refDataAuthHeaders()

    expect(WebIdentityTokenProvider).toHaveBeenCalledTimes(1)
    expect(getCredentials).toHaveBeenCalledTimes(2)
  })

  test('Should fail when it has never had a token', async () => {
    config.set('refData.stsAudience', 'dwt-ref-data-service')
    getCredentials.mockResolvedValue(null)

    await expect(refDataAuthHeaders()).rejects.toThrow(
      'Failed to get an STS token for DWT Ref Data'
    )
  })
})
