import { config } from '#/config.js'
import { refDataAuthHeaders } from '#/ref-data/ref-data-auth-headers.js'
import { getPermit } from './get-permit.js'

vi.mock('#/ref-data/ref-data-auth-headers.js', () => ({
  refDataAuthHeaders: vi.fn()
}))

const permit = {
  permitNumber: 'EPR/AB1234CD',
  source: 'natural_resources_wales_api',
  createdAt: '2026-12-30T09:00:00.000Z'
}

describe('#getPermit', () => {
  beforeEach(() => {
    globalThis.fetchMock.resetMocks()
    refDataAuthHeaders.mockResolvedValue({ authorization: 'Bearer a-token' })
  })

  test('Should look the permit up by its number, with the auth headers', async () => {
    globalThis.fetchMock.mockResponseOnce(JSON.stringify(permit))

    expect(await getPermit('EPR/AB1234CD')).toEqual(permit)

    const [url, options] = globalThis.fetchMock.mock.calls[0]
    // Encoded, so the slash stays part of the number
    expect(url).toBe(`${config.get('refData.url')}/permit/EPR%2FAB1234CD`)
    expect(options.headers).toEqual({ authorization: 'Bearer a-token' })
    expect(options.signal).toBeInstanceOf(AbortSignal)
  })

  test("Should give null when ref data doesn't have the permit", async () => {
    globalThis.fetchMock.mockResponseOnce('', { status: 404 })

    expect(await getPermit('EPR/AB1234CD')).toBeNull()
  })

  test.each([500, 401, 403])(
    'Should fail when ref data responds %s, so the event is tried again',
    async (status) => {
      globalThis.fetchMock.mockResponseOnce('', { status })

      await expect(getPermit('EPR/AB1234CD')).rejects.toThrow(
        `DWT Ref Data responded ${status} to a permit lookup`
      )
    }
  )

  test("Should fail, saying why, when ref data can't be reached", async () => {
    globalThis.fetchMock.mockRejectOnce(
      new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
    )

    await expect(getPermit('EPR/AB1234CD')).rejects.toThrow(
      'Could not reach DWT Ref Data: ECONNREFUSED'
    )
  })

  test('Should fail when ref data takes too long', async () => {
    globalThis.fetchMock.mockRejectOnce(
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError'
      )
    )

    await expect(getPermit('EPR/AB1234CD')).rejects.toThrow(
      'Could not reach DWT Ref Data: The operation was aborted due to timeout'
    )
  })

  test.each([
    ['no permit number', { ...permit, permitNumber: undefined }],
    ['no date it got it', { ...permit, createdAt: undefined }],
    ['a date it got it that is not a date', { ...permit, createdAt: 'soon' }],
    ['no source', { ...permit, source: undefined }]
  ])(
    'Should fail when ref data gives a permit with %s, so the event is tried again',
    async (_, invalidPermit) => {
      globalThis.fetchMock.mockResponseOnce(JSON.stringify(invalidPermit))

      await expect(getPermit('EPR/AB1234CD')).rejects.toThrow(
        /^DWT Ref Data gave an invalid permit: /
      )
    }
  )

  test('Should fail when ref data gives no permit at all, as before it looked permits up', async () => {
    globalThis.fetchMock.mockResponseOnce('')

    await expect(getPermit('EPR/AB1234CD')).rejects.toThrow(
      'DWT Ref Data gave an invalid permit: "value" is required'
    )
  })

  test('Should fail when ref data takes too long to send the permit', async () => {
    globalThis.fetchMock.mockImplementationOnce(async () => ({
      ok: true,
      status: 200,
      json: () =>
        Promise.reject(
          new DOMException(
            'The operation was aborted due to timeout',
            'TimeoutError'
          )
        )
    }))

    await expect(getPermit('EPR/AB1234CD')).rejects.toThrow(
      'Could not reach DWT Ref Data: The operation was aborted due to timeout'
    )
  })

  test('Should keep the fields it does not check', async () => {
    globalThis.fetchMock.mockResponseOnce(
      JSON.stringify({ ...permit, permitStatus: 'Active' })
    )

    expect(await getPermit('EPR/AB1234CD')).toEqual({
      ...permit,
      permitStatus: 'Active'
    })
  })

  test('Should cope with a slash on the end of the URL', async () => {
    const url = config.get('refData.url')
    config.set('refData.url', 'https://ref-data.example/')
    globalThis.fetchMock.mockResponseOnce(JSON.stringify(permit))

    try {
      await getPermit('EPR/AB1234CD')
    } finally {
      config.set('refData.url', url)
    }

    expect(globalThis.fetchMock.mock.calls[0][0]).toBe(
      'https://ref-data.example/permit/EPR%2FAB1234CD'
    )
  })

  test('Should fail without calling ref data when there is no token', async () => {
    refDataAuthHeaders.mockRejectedValue(
      new Error('Failed to get an STS token for DWT Ref Data')
    )

    await expect(getPermit('EPR/AB1234CD')).rejects.toThrow(
      'Failed to get an STS token for DWT Ref Data'
    )
    expect(globalThis.fetchMock).not.toHaveBeenCalled()
  })
})
