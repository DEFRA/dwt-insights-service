import { MongoClient } from 'mongodb'

import { insightsCollectionName } from './insight.js'
import { generateInsight } from './generate-insight.js'

const eventWithReceiver = (receiver) => ({
  eventId: 'event-1',
  type: 'uk.gov.defra.dwt.movement.received',
  movementId: '26ABCDEF',
  revision: 1,
  movement: { wasteTrackingId: '26ABCDEF', ...(receiver && { receiver }) }
})

const event = eventWithReceiver({
  siteName: 'Receiving site',
  authorisationNumber: 'EPR/AB1234CD'
})

const permit = {
  permitNumber: 'EPR/AB1234CD',
  source: 'natural_resources_wales_api',
  fetchedAt: '2026-12-30T09:00:00.000Z'
}

describe('#generateInsight', () => {
  let client
  let db
  let logger
  let lookUpPermit

  beforeAll(async () => {
    client = await MongoClient.connect(process.env.MONGO_URI)
    db = client.db('generate-insight-test')
  })

  beforeEach(() => {
    logger = { info: vi.fn() }
    lookUpPermit = vi.fn().mockResolvedValue(permit)
  })

  afterEach(async () => {
    await db.collection(insightsCollectionName).deleteMany({})
  })

  afterAll(async () => {
    await client.close()
  })

  const saved = () => db.collection(insightsCollectionName).find().toArray()

  test("Should look up the receiver's permit and save the insight", async () => {
    const insight = await generateInsight(event, { db, logger, lookUpPermit })

    expect(lookUpPermit).toHaveBeenCalledWith('EPR/AB1234CD')
    expect(insight).toMatchObject({
      movementId: '26ABCDEF',
      movementRevision: 1,
      permits: [
        { role: 'receiver', permitNumber: 'EPR/AB1234CD', hasValidPermit: true }
      ]
    })
    expect(await saved()).toHaveLength(1)
    expect(logger.info).toHaveBeenCalledWith(
      `Insight ${insight.insightId} saved for movement 26ABCDEF, revision 1`
    )
  })

  test('Should look the permit up in capitals and without spaces, as a movement can have it either way', async () => {
    const insight = await generateInsight(
      eventWithReceiver({
        siteName: 'Receiving site',
        authorisationNumber: ' epr/ab1234cd '
      }),
      { db, logger, lookUpPermit }
    )

    expect(lookUpPermit).toHaveBeenCalledWith('EPR/AB1234CD')
    expect(insight.permits[0].permitNumber).toBe('EPR/AB1234CD')
  })

  test('Should save it once when the same event comes again, giving the one saved', async () => {
    const first = await generateInsight(event, { db, logger, lookUpPermit })
    const again = await generateInsight(event, { db, logger, lookUpPermit })

    expect(again).toEqual(first)
    expect(await saved()).toHaveLength(1)
    expect(logger.info).toHaveBeenCalledWith(
      'Insight for movement 26ABCDEF, revision 1 already saved'
    )
  })

  test("Should make no insight when ref data doesn't have the permit", async () => {
    lookUpPermit.mockResolvedValue(null)

    expect(
      await generateInsight(event, { db, logger, lookUpPermit })
    ).toBeNull()
    expect(await saved()).toHaveLength(0)
    expect(logger.info).toHaveBeenCalledWith(
      "No insight for movement 26ABCDEF, revision 1: ref data doesn't have its receiver's permit"
    )
  })

  test.each([
    ['no receiver', eventWithReceiver()],
    ['no permit number', eventWithReceiver({ siteName: 'Receiving site' })],
    [
      'a blank permit number',
      eventWithReceiver({
        siteName: 'Receiving site',
        authorisationNumber: ' '
      })
    ]
  ])(
    'Should make no insight, without a lookup, for a movement with %s',
    async (_, noPermitEvent) => {
      expect(
        await generateInsight(noPermitEvent, { db, logger, lookUpPermit })
      ).toBeNull()
      expect(lookUpPermit).not.toHaveBeenCalled()
      expect(await saved()).toHaveLength(0)
      expect(logger.info).toHaveBeenCalledWith(
        'No insight for movement 26ABCDEF, revision 1: it has no receiver permit'
      )
    }
  )

  test('Should fail, saving nothing, when the lookup fails, so the event is tried again', async () => {
    lookUpPermit.mockRejectedValue(
      new Error('DWT Ref Data responded 500 to a permit lookup')
    )

    await expect(
      generateInsight(event, { db, logger, lookUpPermit })
    ).rejects.toThrow('DWT Ref Data responded 500 to a permit lookup')
    expect(await saved()).toHaveLength(0)
  })
})
