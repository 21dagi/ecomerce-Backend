import { Test } from '@nestjs/testing';
import { expect, it } from 'vitest';
import { JobsProcessor } from '../../src/modules/notifications/jobs.processor.js';
import { WorkerModule } from '../../src/worker.module.js';

// The worker has its own module graph, so the API tests cannot catch a
// provider that is missing from it.
it('resolves every dependency of the background worker', async () => {
  const worker = await Test.createTestingModule({
    imports: [WorkerModule],
  }).compile();
  try {
    expect(worker.get(JobsProcessor)).toBeInstanceOf(JobsProcessor);
  } finally {
    await worker.close();
  }
});
