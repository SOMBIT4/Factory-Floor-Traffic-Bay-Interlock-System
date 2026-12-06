/** Checks whether a dependency required to serve requests is reachable. */
export interface ReadinessProbe {
  readonly name: string;
  isReady(): Promise<boolean>;
}
