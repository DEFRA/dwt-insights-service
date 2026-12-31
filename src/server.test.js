vi.mock('#/plugins/movement-events-consumer.js', () => ({
  movementEventsConsumer: {
    plugin: { name: 'movement-events-consumer', register: vi.fn() }
  }
}))
vi.mock('#/insights/generate-insight.js', () => ({
  generateInsight: vi.fn()
}))

describe('#createServer', () => {
  let server
  let config

  afterEach(async () => {
    await server?.stop({ timeout: 0 })
    config.set('movementEvents.isConsumerEnabled', false)
  })

  test('Should make an insight from each movement event, when reading them', async () => {
    // Imported here, after vitest-mongodb has set where Mongo is
    ;({ config } = await import('#/config.js'))
    const { createServer } = await import('#/server.js')
    const { movementEventsConsumer } =
      await import('#/plugins/movement-events-consumer.js')
    const { generateInsight } = await import('#/insights/generate-insight.js')
    config.set('movementEvents.isConsumerEnabled', true)

    server = await createServer()

    const [, options] = movementEventsConsumer.plugin.register.mock.calls[0]
    expect(options).toMatchObject({
      queueName: 'dwt_insights_service_movements',
      region: 'eu-west-2'
    })

    const event = { movementId: '26ABCDEF', revision: 1, movement: {} }
    await options.handleMovementEvent(event)

    expect(generateInsight).toHaveBeenCalledWith(event, {
      db: server.db,
      logger: server.logger
    })
  })
})
