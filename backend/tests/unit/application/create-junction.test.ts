import { describe, expect, it } from 'vitest';

import {
  InvalidJunctionConfigurationError,
  JunctionAlreadyExistsError,
} from '../../../src/application/errors.js';
import type {
  AuditEntry,
  JunctionRecord,
  JunctionRepository,
  NewJunction,
} from '../../../src/application/ports/junction-repository.js';
import { CreateJunction } from '../../../src/application/use-cases/create-junction.js';

const EMPTY_QUEUE = { count: 0, emergencyCount: 0, oldestArrivalAt: null };

/** In-memory repository: records what the use case asked it to persist. */
class FakeJunctionRepository implements JunctionRepository {
  readonly created: { junction: NewJunction; audit: AuditEntry }[] = [];

  create(junction: NewJunction, audit: AuditEntry): Promise<JunctionRecord> {
    if (this.created.some((entry) => entry.junction.id === junction.id)) {
      return Promise.reject(new JunctionAlreadyExistsError(junction.id));
    }
    this.created.push({ junction, audit });
    const now = new Date('2026-12-06T12:00:00.000Z');
    return Promise.resolve({
      id: junction.id,
      name: junction.name,
      timing: junction.timing,
      createdAt: now,
      updatedAt: now,
      queues: {
        NORTH: EMPTY_QUEUE,
        SOUTH: EMPTY_QUEUE,
        EAST: EMPTY_QUEUE,
        WEST: EMPTY_QUEUE,
      },
      waitingVehicles: [],
      state: {
        ...junction.initialState,
        desiredSince: now,
        actualSince: null,
        faultReason: null,
        revision: 0,
        updatedAt: now,
        goal: { aspect: 'ALL_RED', source: 'INITIALIZATION', since: now },
        pendingCommand: null,
        emergencyAxis: null,
        manualOverride: null,
      },
    });
  }

  findById(): Promise<JunctionRecord | null> {
    return Promise.resolve(null);
  }

  exists(id: string): Promise<boolean> {
    return Promise.resolve(this.created.some((entry) => entry.junction.id === id));
  }

  list(): Promise<JunctionRecord[]> {
    return Promise.resolve([]);
  }
}

describe('CreateJunction', () => {
  it('applies default timing, trims the name and starts in the fail-safe initial state', async () => {
    const repository = new FakeJunctionRepository();

    await new CreateJunction(repository).execute(
      { id: 'JUNCTION_X', name: '  Junction X  ', timing: { yellowMs: 6_000 } },
      { actor: 'api', requestId: 'req-1' },
    );

    expect(repository.created).toHaveLength(1);
    const [{ junction, audit }] = repository.created as [
      { junction: NewJunction; audit: AuditEntry },
    ];
    expect(junction).toEqual({
      id: 'JUNCTION_X',
      name: 'Junction X',
      timing: { yellowMs: 6_000, allRedMs: 2_000, minGreenMs: 10_000, maxGreenMs: 60_000 },
      initialState: {
        mode: 'AUTOMATIC',
        desiredAspect: 'ALL_RED',
        actualAspect: 'UNKNOWN',
        controllerStatus: 'UNKNOWN',
        syncStatus: 'UNKNOWN',
      },
    });
    expect(audit).toEqual({
      eventType: 'JUNCTION_CREATED',
      actor: 'api',
      mode: 'AUTOMATIC',
      requestId: 'req-1',
      details: {
        name: 'Junction X',
        timing: junction.timing,
        initial_state: junction.initialState,
      },
    });
  });

  it('rejects unsafe timing from callers that bypass HTTP validation (e.g. the seed)', async () => {
    const repository = new FakeJunctionRepository();

    const attempt = new CreateJunction(repository).execute(
      { id: 'JUNCTION_X', name: 'X', timing: { yellowMs: 3_000, allRedMs: 500 } },
      { actor: 'seed' },
    );

    await expect(attempt).rejects.toBeInstanceOf(InvalidJunctionConfigurationError);
    await expect(attempt).rejects.toMatchObject({
      fields: [
        { path: 'timing.yellowMs', message: expect.any(String) as string },
        { path: 'timing.allRedMs', message: expect.any(String) as string },
      ],
    });
    expect(repository.created).toHaveLength(0);
  });

  it.each([['lowercase'], ['A'], ['HAS SPACE'], ['X'.repeat(33)]])(
    'rejects the invalid junction id %s',
    async (id) => {
      const attempt = new CreateJunction(new FakeJunctionRepository()).execute(
        { id, name: 'Name' },
        { actor: 'seed' },
      );

      await expect(attempt).rejects.toMatchObject({ fields: [{ path: 'id' }] });
    },
  );

  it('rejects a blank name', async () => {
    const attempt = new CreateJunction(new FakeJunctionRepository()).execute(
      { id: 'JUNCTION_X', name: '   ' },
      { actor: 'seed' },
    );

    await expect(attempt).rejects.toMatchObject({ fields: [{ path: 'name' }] });
  });

  it('propagates the repository duplicate error unchanged', async () => {
    const repository = new FakeJunctionRepository();
    const useCase = new CreateJunction(repository);
    await useCase.execute({ id: 'JUNCTION_X', name: 'X' }, { actor: 'api' });

    await expect(
      useCase.execute({ id: 'JUNCTION_X', name: 'X' }, { actor: 'api' }),
    ).rejects.toBeInstanceOf(JunctionAlreadyExistsError);
  });
});
