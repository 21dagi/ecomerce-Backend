import type { JobsOptions } from 'bullmq';

export const JOBS_QUEUE = 'gibe-jobs';

/**
 * Finished jobs are only kept to look into problems. Without a limit the
 * outbox drain alone adds 43,000 a day to Redis.
 */
export const KEEP_JOBS: JobsOptions = {
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 500 },
};

/** Tries for about four minutes, well within the time a driver has to answer. */
export const SMS_JOB: JobsOptions = {
  ...KEEP_JOBS,
  attempts: 4,
  backoff: { type: 'exponential', delay: 30_000 },
};
