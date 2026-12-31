describe('#config', () => {
  const env = { ...process.env }

  afterEach(() => {
    process.env = { ...env }
    vi.resetModules()
  })

  const refDataUrl = async (environment, url) => {
    vi.resetModules()
    process.env.ENVIRONMENT = environment
    if (url) {
      process.env.DWT_REF_DATA_SERVICE_URL = url
    } else {
      delete process.env.DWT_REF_DATA_SERVICE_URL
    }
    const { config } = await import('./config.js')
    return config.get('refData.url')
  }

  test.each([
    ['dev', 'https://dwt-ref-data-service.dev.cdp-int.defra.cloud'],
    ['prod', 'https://dwt-ref-data-service.prod.cdp-int.defra.cloud'],
    ['local', 'http://localhost:3002']
  ])('Should call ref data in %s at %s', async (environment, url) => {
    expect(await refDataUrl(environment)).toBe(url)
  })

  test('Should call ref data where DWT_REF_DATA_SERVICE_URL says', async () => {
    expect(await refDataUrl('dev', 'http://ref-data:3001')).toBe(
      'http://ref-data:3001'
    )
  })
})
