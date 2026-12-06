import { describe, expect, it } from 'vitest';

import { ServiceBusyError } from '../../../src/application/errors.js';
import { InProcessJunctionExecutor } from '../../../src/infrastructure/executor/in-process-junction-executor.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('InProcessJunctionExecutor (ED-017)', () => {
  it('runs tasks for one junction strictly one at a time, in submission order', async () => {
    const executor = new InProcessJunctionExecutor();
    const log: string[] = [];
    let running = 0;
    let maxRunning = 0;

    const task = (name: string) => async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      log.push(`start ${name}`);
      await tick();
      await tick();
      log.push(`end ${name}`);
      running -= 1;
      return name;
    };

    const results = await Promise.all(
      ['a', 'b', 'c'].map((name) => executor.run('J1', task(name))),
    );

    expect(results).toEqual(['a', 'b', 'c']);
    expect(maxRunning).toBe(1);
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('runs different junctions in parallel', async () => {
    const executor = new InProcessJunctionExecutor();
    const gate = deferred();
    const blocked = executor.run('J1', () => gate.promise.then(() => 'J1'));

    // J2 completes while J1 is still blocked.
    await expect(executor.run('J2', () => Promise.resolve('J2'))).resolves.toBe('J2');

    gate.resolve();
    await expect(blocked).resolves.toBe('J1');
  });

  it('isolates failures: a rejected task does not block the next one', async () => {
    const executor = new InProcessJunctionExecutor();

    const failed = executor.run('J1', () => Promise.reject(new Error('boom')));
    const next = executor.run('J1', () => Promise.resolve('ok'));

    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });

  it('rejects with SERVICE_BUSY when the junction queue is full, without affecting others', async () => {
    const executor = new InProcessJunctionExecutor(2);
    const gate = deferred();
    const first = executor.run('J1', () => gate.promise);
    const second = executor.run('J1', () => Promise.resolve());

    await expect(executor.run('J1', () => Promise.resolve())).rejects.toBeInstanceOf(
      ServiceBusyError,
    );
    await expect(executor.run('J2', () => Promise.resolve('fine'))).resolves.toBe('fine');

    gate.resolve();
    await Promise.all([first, second]);
  });

  it('removes idle lanes so memory does not grow with junction count', async () => {
    const executor = new InProcessJunctionExecutor();

    await Promise.all(
      Array.from({ length: 50 }, (_, i) => executor.run(`J${String(i)}`, () => Promise.resolve())),
    );
    await tick();

    expect(executor.activeJunctions()).toBe(0);
    expect(executor.queued('J1')).toBe(0);
  });
});
