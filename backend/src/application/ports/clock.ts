/** Source of the current time; injected so time-dependent rules can be tested deterministically. */
export interface Clock {
  now(): Date;
}
