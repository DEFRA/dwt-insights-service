import { MongoClient } from 'mongodb'

import { buildInsight, insightsCollectionName, saveInsight } from './insight.js'

const event = {
  eventId: 'event-1',
  type: 'uk.gov.defra.dwt.movement.received',
  movementId: '26ABCDEF',
  revision: 2,
  movement: {}
}

const permit = {
  permitNumber: 'EPR/AB1234CD',
  permitType: 'Standard Rules',
  operator: { name: 'Operator Ltd' },
  source: 'natural_resources_wales_api',
  fetchedAt: '2026-12-30T09:00:00.000Z'
}

const now = new Date('2026-12-31T10:00:00.000Z')

describe('#buildInsight', () => {
  test("Should say the receiver's permit is a valid NRW permit, and when ref data got it", () => {
    expect(buildInsight(event, 'EPR/AB1234CD', permit, now)).toEqual({
      insightId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      movementId: '26ABCDEF',
      movementRevision: 2,
      createdAt: now,
      permits: [
        {
          role: 'receiver',
          permitNumber: 'EPR/AB1234CD',
          hasValidPermit: true,
          permitRegulator: 'NRW',
          permitDataReceivedAt: new Date('2026-12-30T09:00:00.000Z')
        }
      ]
    })
  })

  test("Should leave the regulator out when it doesn't know the permit's source", () => {
    const [receiver] = buildInsight(
      event,
      'EPR/AB1234CD',
      { ...permit, source: 'other' },
      now
    ).permits

    expect(receiver).not.toHaveProperty('permitRegulator')
  })

  test('Should give each insight its own id', () => {
    expect(buildInsight(event, 'EPR/AB1234CD', permit).insightId).not.toBe(
      buildInsight(event, 'EPR/AB1234CD', permit).insightId
    )
  })
})

describe('#saveInsight', () => {
  let client
  let db

  beforeAll(async () => {
    client = await MongoClient.connect(process.env.MONGO_URI)
    db = client.db('insight-test')
  })

  afterEach(async () => {
    await db.collection(insightsCollectionName).deleteMany({})
  })

  afterAll(async () => {
    await client.close()
  })

  const saved = () =>
    db
      .collection(insightsCollectionName)
      .find({}, { projection: { _id: 0 } })
      .toArray()

  test('Should save the insight', async () => {
    const insight = buildInsight(event, 'EPR/AB1234CD', permit, now)

    expect(await saveInsight(db, insight)).toEqual({ insight, isNew: true })
    expect(await saved()).toEqual([insight])
  })

  test('Should keep the first insight when the same revision comes again', async () => {
    const first = buildInsight(event, 'EPR/AB1234CD', permit, now)
    await saveInsight(db, first)

    expect(
      await saveInsight(db, buildInsight(event, 'EPR/AB1234CD', permit))
    ).toEqual({ insight: first, isNew: false })
    expect(await saved()).toEqual([first])
  })

  test("Should save an insight for each of a movement's revisions", async () => {
    await saveInsight(db, buildInsight(event, 'EPR/AB1234CD', permit, now))
    await saveInsight(
      db,
      buildInsight({ ...event, revision: 3 }, 'EPR/AB1234CD', permit, now)
    )

    expect((await saved()).map((insight) => insight.movementRevision)).toEqual([
      2, 3
    ])
  })
})
